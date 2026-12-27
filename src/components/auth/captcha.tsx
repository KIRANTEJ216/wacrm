"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
const SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface Turnstile {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let scriptPromise: Promise<Turnstile> | null = null;

function loadTurnstile(): Promise<Turnstile> {
  scriptPromise ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () =>
      window.turnstile
        ? resolve(window.turnstile)
        : reject(new Error("Turnstile did not start"));
    script.onerror = () => reject(new Error("Turnstile could not be loaded"));
    document.head.appendChild(script);
  }).catch((err) => {
    // Let the next form try again.
    scriptPromise = null;
    throw err;
  });
  return scriptPromise;
}

/**
 * Optional Cloudflare Turnstile check for the forms that call Supabase Auth.
 * Without NEXT_PUBLIC_TURNSTILE_SITE_KEY it renders nothing and is always
 * ready. Supabase verifies the token, so CAPTCHA protection must also be on
 * there; see docs/account-security.md.
 *
 * A token works once: call `reset` after every attempt.
 */
export function useCaptcha() {
  const t = useTranslations("Captcha");
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const [token, setToken] = useState<string>();
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!SITE_KEY) return;
    let cancelled = false;
    loadTurnstile()
      .then((turnstile) => {
        if (cancelled || !container.current) return;
        widgetId.current = turnstile.render(container.current, {
          sitekey: SITE_KEY,
          callback: setToken,
          "expired-callback": () => setToken(undefined),
          "error-callback": () => setToken(undefined),
        });
      })
      .catch((err) => {
        console.error("[captcha]", err);
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
      if (widgetId.current) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
    };
  }, []);

  const reset = useCallback(() => {
    if (!widgetId.current) return;
    setToken(undefined);
    window.turnstile?.reset(widgetId.current);
  }, []);

  return {
    captchaToken: token,
    captchaReady: !SITE_KEY || token !== undefined,
    resetCaptcha: reset,
    captcha: SITE_KEY ? (
      <div ref={container}>
        {loadFailed && (
          <p className="text-sm text-destructive">{t("loadFailed")}</p>
        )}
      </div>
    ) : null,
  };
}
