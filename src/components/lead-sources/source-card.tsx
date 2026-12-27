"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatDistanceToNow } from "date-fns";
import { AlertTriangle, Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { Input } from "@/components/ui/input";
import { getDateLocale } from "@/i18n/date-locale";
import { LEAD_KIND_NAMES, type LeadKind, type LeadSourceView } from "@/lib/leads/types";
import { messageOf, request } from "./request";
import { LeadSourceSettingsDialog } from "./settings-dialog";
import { ReplaceLinkDialog, TestLeadDialog } from "./source-dialogs";

const QUIET_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
const STEPS = ["one", "two", "three", "four"] as const;

export function SourceCard({
  kind,
  source,
  canEdit,
  onChanged,
}: {
  kind: LeadKind;
  source: LeadSourceView | undefined;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations("LeadSources");
  const tGate = useTranslations("GatedButton");
  const dateLocale = getDateLocale(useLocale());
  const [dialog, setDialog] = useState<"settings" | "test" | "replace" | null>(null);
  const [creating, setCreating] = useState(false);
  const [now] = useState(() => Date.now());
  const site = LEAD_KIND_NAMES[kind];
  const lastLead = source?.last_lead_at ? new Date(source.last_lead_at) : null;

  async function createLink() {
    setCreating(true);
    try {
      await request(`/api/leads/sources/${kind}/link`, "POST");
      await onChanged();
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
    } finally {
      setCreating(false);
    }
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t("link.copied"));
    } catch {
      toast.error(t("link.copyFailed"));
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">{site}</h2>
        <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
          {t(!source ? "status.notConnected" : source.auto_reply ? "status.repliesOn" : "status.repliesOff")}
        </span>
      </div>

      {!source ? (
        <>
          <p className="text-sm text-muted-foreground">{t(`intro.${kind}`)}</p>
          <GatedButton
            canAct={canEdit}
            gateReason={tGate("reasons.setUpLeadSources")}
            disabled={creating}
            onClick={() => void createLink()}
          >
            {creating && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("link.create")}
          </GatedButton>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {lastLead
              ? t("lastLead", { ago: formatDistanceToNow(lastLead, { addSuffix: true, locale: dateLocale }) })
              : t("noLeadYet")}
          </p>
          {lastLead && now - lastLead.getTime() > QUIET_AFTER_MS && (
            <p role="alert" className="flex items-start gap-2 text-sm text-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              {t(`quiet.${kind}`)}
            </p>
          )}
          {canEdit && (
            <>
              {source.link ? (
                <div className="space-y-1">
                  <div className="flex gap-2">
                    <Input
                      readOnly
                      value={source.link}
                      aria-label={t("link.label", { site })}
                      onFocus={(e) => e.target.select()}
                    />
                    <Button variant="outline" onClick={() => void copy(source.link!)}>
                      <Copy className="h-4 w-4" />
                      {t("link.copy")}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">{t("link.secret")}</p>
                </div>
              ) : (
                <p className="text-sm text-destructive">{t("link.noAddress")}</p>
              )}
              <details className="text-sm">
                <summary className="cursor-pointer font-medium text-foreground">{t("setup", { site })}</summary>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
                  {STEPS.map((step) => (
                    <li key={step}>{t(`steps.${kind}.${step}`)}</li>
                  ))}
                </ol>
              </details>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setDialog("settings")}>
                  {t("settings.open")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setDialog("test")}>
                  {t("test.open")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDialog("replace")}>
                  {t("link.replace")}
                </Button>
              </div>
            </>
          )}
        </>
      )}

      {source && dialog === "settings" && (
        <LeadSourceSettingsDialog source={source} onClose={() => setDialog(null)} onSaved={onChanged} />
      )}
      {dialog === "test" && <TestLeadDialog kind={kind} onClose={() => setDialog(null)} onDone={onChanged} />}
      {dialog === "replace" && <ReplaceLinkDialog kind={kind} onClose={() => setDialog(null)} onDone={onChanged} />}
    </section>
  );
}
