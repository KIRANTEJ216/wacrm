"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { format } from "date-fns";
import { Copy, FileText, Loader2, MoreHorizontal, Settings, Wallet } from "lucide-react";
import { toast } from "sonner";

import { DocumentDialog, type DocumentDraft } from "@/components/billing/document-dialog";
import { PaymentDialog, type PaymentDraft } from "@/components/billing/payment-dialog";
import { BillingSettingsDialog } from "@/components/billing/settings-dialog";
import { loadContact, type PickedContact } from "@/components/forms/contact-picker";
import { messageOf, request } from "@/components/lead-sources/request";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { getDateLocale } from "@/i18n/date-locale";
import { formatMoney } from "@/lib/billing/calc";
import type {
  BillingDocument,
  BillingSettings,
  GatewayView,
  PaymentMethod,
  PaymentRequest,
} from "@/lib/billing/types";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { contactHandle } from "@/lib/whatsapp/wa-identity";

type PaymentRow = PaymentRequest & { contacts: Pick<PickedContact, "name" | "phone" | "wa_user_id"> | null };
interface PageData {
  documents: BillingDocument[];
  payments: PaymentRow[];
  settings: BillingSettings;
  gateway: GatewayView | null;
  account_name: string;
}

const TABS = ["quotation", "invoice", "payments"] as const;
type Tab = (typeof TABS)[number];
const PAGE_SIZE = 200;
const REFRESH_MS = 60_000;

type Open =
  | { view: "document"; draft: DocumentDraft }
  | { view: "payment"; draft: PaymentDraft }
  | { view: "settings" };

export default function BillingPage() {
  const t = useTranslations("Billing");
  const dateLocale = getDateLocale(useLocale());
  const canSend = useCan("send-messages");
  const canEdit = useCan("edit-settings");
  const { accountId } = useAuth();

  const [data, setData] = useState<PageData | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>("quotation");
  const [open, setOpen] = useState<Open | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const db = createClient();
    try {
      const [config, documents, payments] = await Promise.all([
        request<Pick<PageData, "settings" | "gateway" | "account_name">>("/api/billing/settings"),
        db
          .from("billing_documents")
          .select("*")
          .eq("account_id", accountId)
          .order("created_at", { ascending: false })
          .limit(PAGE_SIZE),
        db
          .from("payment_requests")
          .select("*, contacts(name, phone, wa_user_id)")
          .eq("account_id", accountId)
          .order("created_at", { ascending: false })
          .limit(PAGE_SIZE),
      ]);
      if (documents.error ?? payments.error) throw documents.error ?? payments.error;
      setData({
        ...config,
        documents: documents.data as BillingDocument[],
        payments: payments.data as unknown as PaymentRow[],
      });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const terms = data?.settings.terms;
  // Links from a deal (?new=quotation&deal=…) and from a chat (?new=payment&contact=…).
  const linkHandled = useRef(false);
  useEffect(() => {
    if (!data || linkHandled.current) return;
    linkHandled.current = true;
    const params = new URLSearchParams(window.location.search);
    const kind = params.get("new");
    if (!canSend || (kind !== "quotation" && kind !== "payment")) return;
    window.history.replaceState(null, "", "/billing");
    void (async () => {
      const dealId = params.get("deal");
      const { data: deal } = dealId
        ? await createClient()
            .from("deals")
            .select("id, title, value, currency, contact_id")
            .eq("id", dealId)
            .maybeSingle()
        : { data: null };
      const contactId = deal?.contact_id ?? params.get("contact");
      const contact = contactId ? await loadContact(contactId) : null;
      if (kind === "payment") {
        setTab("payments");
        setOpen({ view: "payment", draft: { contact } });
        return;
      }
      setOpen({
        view: "document",
        draft: {
          kind,
          contact,
          dealId: deal?.id,
          currency: deal?.currency ?? "INR",
          items: deal
            ? [{ description: deal.title, hsn: "", quantity: 1, unit_price: Number(deal.value) || 0, tax_rate: 18 }]
            : undefined,
          notes: terms,
        },
      });
    })();
  }, [data, canSend, terms]);

  async function act(id: string, path: string, method: string, body: unknown, done: string) {
    setBusyId(id);
    try {
      const result = await request<{ status?: string }>(path, method, body);
      toast.success(result.status === "paid" ? t("payment.isPaid") : done);
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")), { duration: 8000 });
    }
    await load();
    setBusyId(null);
  }

  if (!data) {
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

  const { documents, payments, settings, gateway } = data;
  const methods: PaymentMethod[] = [...(gateway ? (["razorpay"] as const) : []), ...(settings.upi_id ? (["upi"] as const) : [])];
  const day = (value: string) => format(new Date(value), "PP", { locale: dateLocale });
  const time = (value: string) => format(new Date(value), "PPp", { locale: dateLocale });
  const shown = tab === "payments" ? [] : documents.filter((d) => d.kind === tab);
  const askedFor = (id: string) =>
    payments
      .filter((p) => p.document_id === id && (p.status === "pending" || p.status === "paid"))
      .reduce((sum, p) => sum + Number(p.amount), 0);

  const create = () =>
    setOpen(
      tab === "payments"
        ? { view: "payment", draft: { contact: null } }
        : { view: "document", draft: { kind: tab, contact: null, currency: "INR", notes: terms } },
    );

  async function toInvoice(doc: BillingDocument) {
    setOpen({
      view: "document",
      draft: {
        kind: "invoice",
        contact: doc.contact_id ? await loadContact(doc.contact_id) : null,
        currency: doc.currency,
        dealId: doc.deal_id ?? undefined,
        sourceId: doc.id,
        customer: doc.customer,
        taxMode: doc.tax_mode,
        items: doc.items,
        notes: doc.notes,
      },
    });
  }

  async function askPayment(doc: BillingDocument, amount: number) {
    setOpen({
      view: "payment",
      draft: {
        contact: doc.contact_id ? await loadContact(doc.contact_id) : null,
        documentId: doc.id,
        amount,
        description: t("payment.invoicePurpose", { number: doc.number }),
      },
    });
  }

  function documentRow(doc: BillingDocument) {
    const path = `/api/billing/documents/${doc.id}`;
    const live = doc.status === "open" || doc.status === "accepted";
    const unasked = Math.round((Number(doc.total) - askedFor(doc.id)) * 100) / 100;
    const invoiced =
      doc.kind === "quotation" && documents.some((d) => d.source_document_id === doc.id && d.status !== "cancelled");
    const canAsk = doc.kind === "invoice" && doc.status === "open" && doc.currency === "INR" && unasked > 0;
    return (
      <Row
        key={doc.id}
        title={doc.customer.name}
        amount={formatMoney(Number(doc.total), doc.currency)}
        chip={{ text: t(`documentStatus.${doc.kind}.${doc.status}`), good: doc.status === "paid" || doc.status === "accepted" }}
        details={[
          doc.number,
          day(doc.issue_date),
          doc.due_date && live && t(`due_${doc.kind}`, { date: day(doc.due_date) }),
          doc.sent_at ? t("sentAt", { date: time(doc.sent_at) }) : t("notSentYet"),
        ]}
        busy={busyId === doc.id}
      >
        <Button
          size="sm"
          variant="outline"
          nativeButton={false}
          render={<a href={`${path}/pdf`} target="_blank" rel="noreferrer" />}
        >
          <FileText className="h-4 w-4" />
          {t("actions.pdf")}
        </Button>
        {canSend && live && (
          <>
            <Button
              size="sm"
              variant={doc.sent_at ? "outline" : "default"}
              disabled={busyId !== null}
              onClick={() => void act(doc.id, `${path}/send`, "POST", undefined, t("sentToast", { number: doc.number }))}
            >
              {t(doc.sent_at ? "actions.sendAgain" : "actions.send")}
            </Button>
            <More label={t("actions.more")} disabled={busyId !== null}>
              {doc.kind === "quotation" && !invoiced && (
                <DropdownMenuItem onClick={() => void toInvoice(doc)}>{t("actions.toInvoice")}</DropdownMenuItem>
              )}
              {canAsk && (
                <DropdownMenuItem onClick={() => void askPayment(doc, unasked)}>{t("actions.askPayment")}</DropdownMenuItem>
              )}
              {doc.kind === "invoice" && (
                <DropdownMenuItem
                  onClick={() =>
                    window.confirm(t("confirm.invoicePaid", { number: doc.number })) &&
                    void act(doc.id, path, "PATCH", { action: "paid" }, t("updated"))
                  }
                >
                  {t("actions.markPaid")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                variant="destructive"
                onClick={() =>
                  window.confirm(t("confirm.cancelDocument", { number: doc.number })) &&
                  void act(doc.id, path, "PATCH", { action: "cancel" }, t("updated"))
                }
              >
                {t("actions.cancel")}
              </DropdownMenuItem>
            </More>
          </>
        )}
      </Row>
    );
  }

  function paymentRow(payment: PaymentRow) {
    const path = `/api/billing/payments/${payment.id}`;
    const pending = payment.status === "pending";
    const run = (action: string, done: string) => void act(payment.id, path, "PATCH", { action }, done);
    const name = (payment.contacts && (payment.contacts.name || contactHandle(payment.contacts))) || t("unknownContact");
    return (
      <Row
        key={payment.id}
        title={name}
        href={payment.conversation_id ? `/inbox?c=${payment.conversation_id}` : undefined}
        amount={formatMoney(Number(payment.amount), payment.currency)}
        chip={{ text: t(`paymentStatus.${payment.status}`), good: payment.status === "paid" }}
        details={[
          payment.description,
          t(`methods.${payment.method}`),
          payment.paid_at
            ? t(payment.paid_by ? "paidByHand" : "paidAt", { date: time(payment.paid_at) })
            : payment.sent_at
              ? t("sentAt", { date: time(payment.sent_at) })
              : pending && t("notSentYet"),
          pending &&
            settings.reminders_enabled &&
            payment.next_reminder_at &&
            t("nextReminder", { date: time(payment.next_reminder_at) }),
        ]}
        problem={pending ? payment.last_error : null}
        busy={busyId === payment.id}
      >
        {pending && payment.link_url && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void navigator.clipboard.writeText(payment.link_url!).then(() => toast.success(t("copied")))}
          >
            <Copy className="h-4 w-4" />
            {t("actions.copyLink")}
          </Button>
        )}
        {pending && canSend && (
          <>
            <Button size="sm" disabled={busyId !== null} onClick={() => run("send", t("payment.sent"))}>
              {t(payment.sent_at ? "actions.remind" : "actions.send")}
            </Button>
            <More label={t("actions.more")} disabled={busyId !== null}>
              {payment.method === "razorpay" && (
                <DropdownMenuItem onClick={() => run("check", t("payment.stillWaiting"))}>{t("actions.check")}</DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() => window.confirm(t("confirm.paymentPaid")) && run("paid", t("payment.isPaid"))}
              >
                {t("actions.markPaid")}
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onClick={() => window.confirm(t("confirm.cancelPayment")) && run("cancel", t("updated"))}
              >
                {t("actions.cancel")}
              </DropdownMenuItem>
            </More>
          </>
        )}
      </Row>
    );
  }

  const rows = tab === "payments" ? payments.map(paymentRow) : shown.map(documentRow);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-xl text-sm text-muted-foreground">{t("subtitle")}</p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setOpen({ view: "settings" })}>
            <Settings className="h-4 w-4" />
            {t("settings.button")}
          </Button>
          {canSend && <Button onClick={create}>{t(`new.${tab}`)}</Button>}
        </div>
      </div>

      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors",
              tab === key
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`tabs.${key}`)}
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="flex h-44 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 text-center">
          {tab === "payments" ? <Wallet className="h-6 w-6 text-primary" /> : <FileText className="h-6 w-6 text-primary" />}
          <p className="max-w-md text-sm text-muted-foreground">{t(`empty.${tab}`)}</p>
        </div>
      ) : (
        <ul className="space-y-3">{rows}</ul>
      )}

      {open?.view === "document" && <DocumentDialog draft={open.draft} onClose={() => setOpen(null)} onSaved={load} />}
      {open?.view === "payment" && (
        <PaymentDialog
          draft={open.draft}
          methods={methods}
          remindersOn={settings.reminders_enabled}
          onClose={() => setOpen(null)}
          onSaved={async () => {
            setTab("payments");
            await load();
          }}
        />
      )}
      {open?.view === "settings" && (
        <BillingSettingsDialog
          settings={settings}
          gateway={gateway}
          accountName={data.account_name}
          canEdit={canEdit}
          onClose={() => setOpen(null)}
          onSaved={load}
        />
      )}
    </div>
  );
}

function Row({
  title,
  href,
  amount,
  chip,
  details,
  problem,
  busy,
  children,
}: {
  title: string;
  href?: string;
  amount: string;
  chip: { text: string; good: boolean };
  details: (string | false | null)[];
  problem?: string | null;
  busy: boolean;
  children: React.ReactNode;
}) {
  return (
    <li className={cn("rounded-xl border border-border bg-card p-4 transition-opacity", busy && "opacity-60")}>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {href ? (
              <Link href={href} className="text-sm font-semibold text-foreground hover:text-primary">
                {title}
              </Link>
            ) : (
              <span className="text-sm font-semibold text-foreground">{title}</span>
            )}
            <span className="text-sm font-semibold tabular-nums text-foreground">{amount}</span>
            <span
              className={cn(
                "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                chip.good ? "border-primary/30 bg-primary/10 text-primary" : "border-border bg-muted text-foreground",
              )}
            >
              {chip.text}
            </span>
          </div>
          <p className="break-words text-xs text-muted-foreground">{details.filter(Boolean).join(" · ")}</p>
          {problem && <p className="break-words text-xs text-destructive">{problem}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      </div>
    </li>
  );
}

function More({ label, disabled, children }: { label: string; disabled: boolean; children: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={<Button size="icon-sm" variant="ghost" aria-label={label} />}
      >
        <MoreHorizontal className="h-4 w-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
