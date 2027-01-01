"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { format } from "date-fns";
import { Download, Inbox, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { messageOf, request } from "@/components/lead-sources/request";
import { SourceReport } from "@/components/lead-sources/source-report";
import { SourceCard } from "@/components/lead-sources/source-card";
import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import { getDateLocale } from "@/i18n/date-locale";
import { downloadCsv } from "@/lib/export/csv";
import { leadExportRows } from "@/lib/leads/export-leads";
import { createClient } from "@/lib/supabase/client";
import { INDIAMART_TYPES, LEAD_KIND_NAMES, LEAD_KINDS, type Lead, type LeadSourceView } from "@/lib/leads/types";
import { cn } from "@/lib/utils";

interface PageData {
  sources: LeadSourceView[];
  open: Lead[];
  recent: Lead[];
}

type Tab = "open" | "recent" | "report";
const TABS: Tab[] = ["open", "recent", "report"];
const REFRESH_MS = 60_000;

export default function LeadSourcesPage() {
  const t = useTranslations("LeadSources");
  const dateLocale = getDateLocale(useLocale());
  const canSend = useCan("send-messages");
  const canEdit = useCan("edit-settings");

  const [data, setData] = useState<PageData | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>("open");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await request<PageData>("/api/leads"));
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

  async function markHandled(id: string) {
    setBusyId(id);
    try {
      await request(`/api/leads/${id}`, "PATCH");
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
    }
    await load();
    setBusyId(null);
  }

  async function exportLeads() {
    setExporting(true);
    try {
      const rows = await leadExportRows(createClient());
      downloadCsv("leads", rows);
      toast.success(t("exported", { count: rows.length - 1 }));
    } catch {
      toast.error(t("exportFailed"));
    }
    setExporting(false);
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

  const rows = tab === "report" ? [] : data[tab];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-xl text-sm text-muted-foreground">{t("subtitle")}</p>
        {canEdit && data.recent.length > 0 && (
          <Button variant="outline" disabled={exporting} onClick={() => void exportLeads()}>
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {t("export")}
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        {LEAD_KINDS.map((kind) => (
          <SourceCard
            key={kind}
            kind={kind}
            source={data.sources.find((s) => s.kind === kind)}
            canEdit={canEdit}
            onChanged={load}
          />
        ))}
      </div>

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
            {key === "open" && ` (${data.open.length})`}
          </button>
        ))}
      </div>

      {tab === "report" ? (
        <SourceReport />
      ) : rows.length === 0 ? (
        <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 text-center">
          <Inbox className="h-6 w-6 text-primary" />
          <p className="text-sm text-muted-foreground">{t(`empty.${tab}`)}</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((lead) => (
            <LeadRow
              key={lead.id}
              lead={lead}
              when={format(new Date(lead.enquired_at), "PPp", { locale: dateLocale })}
              busy={busyId === lead.id}
              onHandled={tab === "open" && canSend ? () => void markHandled(lead.id) : null}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function LeadRow({
  lead,
  when,
  busy,
  onHandled,
}: {
  lead: Lead;
  when: string;
  busy: boolean;
  onHandled: (() => void) | null;
}) {
  const t = useTranslations("LeadSources");
  const title = lead.name || (lead.phone && `+${lead.phone}`) || lead.email || t("unknownBuyer");
  const type = INDIAMART_TYPES.find((v) => lead.kind === "indiamart" && v === lead.lead_type);
  // The lead's own problem first, then why no greeting went out.
  const reason = lead.reason ?? lead.reply_reason;

  return (
    <li className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {lead.conversation_id ? (
              <Link
                href={`/inbox?c=${lead.conversation_id}`}
                className="text-sm font-semibold text-foreground hover:text-primary"
              >
                {title}
              </Link>
            ) : (
              <span className="text-sm font-semibold text-foreground">{title}</span>
            )}
            <Chip>{LEAD_KIND_NAMES[lead.kind]}</Chip>
            {type && <Chip>{t(`types.${type}`)}</Chip>}
            {lead.is_test && <Chip>{t("test.chip")}</Chip>}
            <Chip>
              {t(lead.status === "done" && lead.reply_status ? `replies.${lead.reply_status}` : `statuses.${lead.status}`)}
            </Chip>
          </div>
          <p className="text-xs text-muted-foreground">
            {[when, lead.city, lead.phone && `+${lead.phone}`, lead.email].filter(Boolean).join(" · ")}
          </p>
          {lead.product && <p className="break-words text-sm text-foreground">{lead.product}</p>}
          {lead.message && (
            <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{lead.message}</p>
          )}
          {reason && (
            <p className="break-words text-xs text-muted-foreground">
              {t(`reasons.${reason}`)} {lead.error}
            </p>
          )}
        </div>
        {onHandled && (
          <Button size="sm" variant="outline" disabled={busy} onClick={onHandled} className="shrink-0">
            {t("markHandled")}
          </Button>
        )}
      </div>
    </li>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
      {children}
    </span>
  );
}
