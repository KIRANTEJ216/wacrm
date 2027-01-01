"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { format } from "date-fns";
import { toast } from "sonner";
import { AlertTriangle, CalendarClock, Loader2, Plus, Settings } from "lucide-react";

import { FollowUpDialog, type DialogTarget } from "@/components/follow-ups/follow-up-dialog";
import { FollowUpSettingsDialog } from "@/components/follow-ups/settings-dialog";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { getDateLocale } from "@/i18n/date-locale";
import { formatAtRisk } from "@/lib/follow-ups/message";
import type { FollowUp, FollowUpSettings, FollowUpStats } from "@/lib/follow-ups/types";
import { cn } from "@/lib/utils";

export type FollowUpRow = FollowUp & {
  contact: { name: string | null; phone: string | null; wa_username: string | null } | null;
};

interface PageData {
  open: FollowUpRow[];
  history: FollowUpRow[];
  stats: FollowUpStats;
  lastReport: { report_date: string; status: string; error: string | null } | null;
}

type Tab = "review" | "scheduled" | "history";
const TABS: Tab[] = ["review", "scheduled", "history"];
const REFRESH_MS = 60_000;

async function readJson(path: string) {
  const res = await fetch(path, { cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error);
  return body;
}

export default function FollowUpsPage() {
  const t = useTranslations("FollowUps");
  const tGate = useTranslations("GatedButton");
  const dateLocale = getDateLocale(useLocale());
  const { defaultCurrency } = useAuth();
  const canSend = useCan("send-messages");
  const canEditSettings = useCan("edit-settings");

  const [data, setData] = useState<PageData | null>(null);
  const [settings, setSettings] = useState<FollowUpSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>("review");
  const [target, setTarget] = useState<DialogTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, config] = await Promise.all([
        readJson("/api/follow-ups"),
        readJson("/api/follow-ups/settings"),
      ]);
      setData(list as PageData);
      setSettings(config.settings as FollowUpSettings);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  async function act(row: FollowUpRow, action: "done" | "cancel") {
    setBusyId(row.id);
    const res = await fetch(`/api/follow-ups/${row.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    if (!res?.ok) toast.error(body?.error ?? t("saveFailed"));
    await load();
    setBusyId(null);
  }

  if (!data || !settings) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-3">
        {failed ? (
          <>
            <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
            <Button variant="outline" onClick={() => void load()}>
              {t("retry")}
            </Button>
          </>
        ) : (
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        )}
      </div>
    );
  }

  const review = data.open.filter((r) => r.status === "suggested" || r.status === "failed");
  const scheduled = data.open.filter((r) => r.status === "scheduled" || r.status === "sending");
  const rows = { review, scheduled, history: data.history }[tab];
  const tiles = [
    { label: t("stats.waiting"), value: String(data.stats.waiting) },
    { label: t("stats.missed"), value: String(data.stats.missed) },
    { label: t("stats.atRisk"), value: formatAtRisk(data.stats.atRisk, defaultCurrency) },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-xl text-sm text-muted-foreground">{t("subtitle")}</p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setSettingsOpen(true)}>
            <Settings className="h-4 w-4" />
            {t("settings.open")}
          </Button>
          <GatedButton
            canAct={canSend}
            gateReason={tGate("reasons.sendMessages")}
            onClick={() => setTarget({ mode: "new", settings })}
          >
            <Plus className="h-4 w-4" />
            {t("new")}
          </GatedButton>
        </div>
      </div>

      {!settings.is_enabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ring/30 bg-primary-soft p-4">
          <p className="text-sm text-foreground">{t("offNotice")}</p>
          {canEditSettings && (
            <Button size="sm" onClick={() => setSettingsOpen(true)}>
              {t("turnOn")}
            </Button>
          )}
        </div>
      )}
      {settings.is_enabled && !settings.template_name && (
        <Notice text={t("noTemplateNotice")} />
      )}
      {settings.report_enabled && data.lastReport?.status === "failed" && (
        <Notice
          text={t("reportFailedNotice", {
            date: data.lastReport.report_date,
            error: data.lastReport.error ?? "",
          })}
        />
      )}

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-xl border border-border bg-card p-4">
            <dt className="text-xs text-muted-foreground">{tile.label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{tile.value}</dd>
          </div>
        ))}
      </dl>

      <div role="tablist" className="flex gap-1 border-b border-border">
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2.5 text-sm font-medium transition-colors",
              tab === key
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`tabs.${key}`)}
            {key !== "history" && ` (${key === "review" ? review.length : scheduled.length})`}
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 text-center">
          <CalendarClock className="h-6 w-6 text-primary" />
          <p className="text-sm text-muted-foreground">{t(`empty.${tab}`)}</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const late = tab === "review" && new Date(row.due_at) < new Date();
            const actionable = canSend && tab !== "history" && row.status !== "sending";
            return (
              <li key={row.id} className="rounded-xl border border-border bg-card p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/inbox?c=${row.conversation_id}`}
                        className="text-sm font-semibold text-foreground hover:text-primary"
                      >
                        {row.contact?.name || row.contact?.phone || row.contact?.wa_username || t("unknownContact")}
                      </Link>
                      <Chip>{t(`kinds.${row.kind}`)}</Chip>
                      {tab === "history" && <Chip>{t(`statuses.${row.status}`)}</Chip>}
                    </div>
                    <p className={cn("text-xs", late ? "font-medium text-destructive" : "text-muted-foreground")}>
                      {format(new Date(row.sent_at ?? row.due_at), "PPp", { locale: dateLocale })}
                      {late && ` · ${t("late")}`}
                    </p>
                    {row.quote && (
                      <p className="text-sm text-foreground">{t("quote", { text: row.quote })}</p>
                    )}
                    <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
                      {row.message_text}
                    </p>
                    {row.reason && (
                      <p className="text-xs text-muted-foreground">
                        {t(`reasons.${row.reason}`)} {row.error}
                      </p>
                    )}
                  </div>
                  {actionable && (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant={tab === "review" ? "default" : "outline"}
                        disabled={busyId === row.id}
                        onClick={() => setTarget({ mode: "edit", row })}
                      >
                        {t(tab === "review" ? "approve" : "edit")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === row.id}
                        onClick={() => void act(row, "done")}
                      >
                        {t("markDone")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyId === row.id}
                        onClick={() => void act(row, "cancel")}
                      >
                        {t("cancel")}
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {target && (
        <FollowUpDialog target={target} onClose={() => setTarget(null)} onSaved={load} />
      )}
      {settingsOpen && (
        <FollowUpSettingsDialog
          settings={settings}
          canEdit={canEditSettings}
          onClose={() => setSettingsOpen(false)}
          onSaved={load}
        />
      )}
    </div>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-4">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
      <p className="text-sm text-foreground">{text}</p>
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
      {children}
    </span>
  );
}
