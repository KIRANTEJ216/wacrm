import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CircleCheck } from "lucide-react";
import QRCode from "qrcode";

import { supabaseAdmin } from "@/lib/automations/admin-client";
import { formatMoney } from "@/lib/billing/calc";
import type { PaymentRequest } from "@/lib/billing/types";
import { upiLink } from "@/lib/billing/upi";

// The page a customer opens from a UPI payment request. It needs no login:
// the long random token in the address is the key. It shows only what the
// customer already got in the chat.

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("PayPage");
  return { title: t("title"), robots: { index: false, follow: false } };
}

async function find(token: string): Promise<PaymentRequest | null> {
  if (!/^[\w-]{20,100}$/.test(token)) return null;
  const { data, error } = await supabaseAdmin()
    .from("payment_requests")
    .select("amount, currency, description, status, upi_id, payee_name")
    .eq("token", token)
    .eq("method", "upi")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as PaymentRequest | null;
}

export default async function PayPage({ params }: { params: Promise<{ token: string }> }) {
  const t = await getTranslations("PayPage");
  const payment = await find((await params).token);
  const open = payment?.status === "pending" && payment.upi_id;
  const link = open ? upiLink(payment) : "";
  const qr = open ? await QRCode.toString(link, { type: "svg", margin: 0, errorCorrectionLevel: "M" }) : "";

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center">
        {!payment ? (
          <p className="py-8 text-sm text-muted-foreground">{t("notFound")}</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t("payTo", { name: payment.payee_name ?? "" })}</p>
            <p className="mt-2 text-4xl font-bold tabular-nums tracking-tight text-foreground">
              {formatMoney(Number(payment.amount), payment.currency)}
            </p>
            <p className="mt-2 break-words text-sm text-foreground">{payment.description}</p>
            {open ? (
              <>
                <a
                  href={link}
                  className="mt-6 flex h-12 w-full items-center justify-center rounded-xl bg-foreground text-base font-semibold text-background sm:hidden"
                >
                  {t("openApp")}
                </a>
                <p className="mt-6 text-sm text-muted-foreground">{t("scan")}</p>
                <div
                  className="mx-auto mt-3 w-52 rounded-xl bg-white p-3"
                  // Drawn by our own library from our own data.
                  dangerouslySetInnerHTML={{ __html: qr }}
                />
                <p className="mt-4 text-xs text-muted-foreground">{t("upiId")}</p>
                <p className="select-all break-all text-sm font-medium text-foreground">{payment.upi_id}</p>
                <p className="mt-6 border-t border-border pt-4 text-xs text-muted-foreground">{t("after")}</p>
              </>
            ) : payment.status === "paid" ? (
              <p className="mt-6 flex items-center justify-center gap-2 text-sm font-medium text-primary">
                <CircleCheck className="h-5 w-5" />
                {t("paid")}
              </p>
            ) : (
              <p className="mt-6 text-sm text-muted-foreground">{t("closed")}</p>
            )}
          </>
        )}
      </div>
    </main>
  );
}
