"use client";

import { Fragment, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";

import { SELECT_CLASS } from "@/components/follow-ups/select-class";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency } from "@/lib/currency";
import { groupReport, type ReportGroup, type ReportRow } from "@/lib/leads/report";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const PERIODS = ["30", "90", "365", "all"] as const;
type Period = (typeof PERIODS)[number];

const money = (value: Record<string, number>) =>
  Object.entries(value)
    .map(([currency, total]) => formatCurrency(Number(total), currency))
    .join(" + ") || "–";

const share = (part: number, whole: number) => `${whole === 0 ? 0 : Math.round((part / whole) * 100)}%`;

/** Which source brings customers. People count in the period they were first saved. */
export function SourceReport() {
  const t = useTranslations("LeadSources.report");
  const { accountId } = useAuth();
  const [period, setPeriod] = useState<Period>("90");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; groups: ReportGroup[] | null } | null>(null);

  const key = `${period}|${attempt}`;
  useEffect(() => {
    if (!accountId) return;
    let current = true;
    const since = period === "all" ? null : new Date(Date.now() - Number(period) * 86_400_000).toISOString();
    void createClient()
      .rpc("lead_source_report", { p_account: accountId, p_since: since })
      .then(({ data, error }) => {
        if (current) setResult({ key, groups: error ? null : groupReport(data as ReportRow[]) });
      });
    return () => {
      current = false;
    };
  }, [accountId, period, key]);

  const loading = result?.key !== key;
  const groups = result?.groups;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-muted-foreground">{t("intro")}</p>
        <select
          aria-label={t("period")}
          value={period}
          onChange={(e) => setPeriod(e.target.value as Period)}
          className={cn(SELECT_CLASS, "w-auto")}
        >
          {PERIODS.map((p) => (
            <option key={p} value={p}>
              {t(`periods.${p}`)}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : !groups ? (
        <div className="flex h-40 flex-col items-center justify-center gap-3">
          <p className="text-sm text-muted-foreground">{t("failed")}</p>
          <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            {t("retry")}
          </Button>
        </div>
      ) : groups.length === 0 ? (
        <p className="flex h-40 items-center justify-center rounded-xl border border-dashed border-border px-4 text-center text-sm text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[42rem] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th scope="col" className="px-4 py-3 font-medium">{t("columns.source")}</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">{t("columns.people")}</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">{t("columns.customers")}</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">{t("columns.rate")}</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">{t("columns.won")}</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">{t("columns.open")}</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <Fragment key={group.source}>
                  <Line label={t(`sources.${group.source}`)} row={group} />
                  {group.ads.map((ad, i) => (
                    <Line key={i} label={ad.ad ?? t("unnamedAd")} row={ad} nested />
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t("note")}</p>
    </div>
  );
}

function Line({ label, row, nested = false }: { label: string; row: Omit<ReportRow, "source" | "ad">; nested?: boolean }) {
  const cell = "px-4 py-3 text-right tabular-nums";
  return (
    <tr className={cn("border-b border-border last:border-0", nested ? "text-muted-foreground" : "text-foreground")}>
      <th scope="row" className={cn("px-4 py-3 text-left", nested ? "max-w-xs truncate pl-9 font-normal" : "font-semibold")}>
        {label}
      </th>
      <td className={cell}>{row.people}</td>
      <td className={cn(cell, !nested && "font-semibold")}>{row.customers}</td>
      <td className={cell}>{share(row.customers, row.people)}</td>
      <td className={cn(cell, !nested && "font-semibold")}>{money(row.won)}</td>
      <td className={cell}>{money(row.open)}</td>
    </tr>
  );
}
