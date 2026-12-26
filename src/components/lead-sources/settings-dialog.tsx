"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { SELECT_CLASS } from "@/components/follow-ups/select-class";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/use-auth";
import { replyTemplateFits } from "@/lib/leads/reply";
import { INDIAMART_TYPES, LEAD_KIND_NAMES, type LeadSourceSettings, type LeadSourceView } from "@/lib/leads/types";
import { createClient } from "@/lib/supabase/client";
import type { MessageTemplate } from "@/types";
import { messageOf, request } from "./request";

interface Options {
  templates: MessageTemplate[];
  people: { user_id: string; full_name: string | null }[];
  stages: { id: string; name: string; pipeline_id: string; pipeline: { name: string } | null }[];
}

export function LeadSourceSettingsDialog({
  source,
  onClose,
  onSaved,
}: {
  source: LeadSourceView;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("LeadSources");
  const { accountId } = useAuth();
  const [form, setForm] = useState<LeadSourceSettings>(source);
  const [options, setOptions] = useState<Options | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<LeadSourceSettings>) => setForm((prev) => ({ ...prev, ...patch }));

  useEffect(() => {
    if (!accountId) return;
    const db = createClient();
    void Promise.all([
      db.from("message_templates").select("*").eq("account_id", accountId).order("name"),
      db
        .from("profiles")
        .select("user_id, full_name")
        .eq("account_id", accountId)
        .neq("account_role", "viewer")
        .order("full_name"),
      db
        .from("pipeline_stages")
        .select("id, name, pipeline_id, pipeline:pipelines!inner(name, account_id)")
        .eq("pipeline.account_id", accountId)
        .order("pipeline_id")
        .order("position"),
    ]).then(([templates, people, stages]) => {
      if (templates.error || people.error || stages.error) {
        toast.error(t("settings.optionsFailed"));
        return;
      }
      setOptions({
        templates: templates.data as MessageTemplate[],
        people: people.data,
        stages: stages.data as unknown as Options["stages"],
      });
    });
  }, [accountId, t]);

  async function save() {
    setSaving(true);
    try {
      await request(`/api/leads/sources/${source.kind}`, "PUT", form);
      toast.success(t("settings.saved"));
      onClose();
      await onSaved();
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
    } finally {
      setSaving(false);
    }
  }

  const templateValue = form.template_name ? JSON.stringify([form.template_name, form.template_language]) : "";
  const templates = (options?.templates ?? []).filter(replyTemplateFits).map((tpl) => ({
    value: JSON.stringify([tpl.name, tpl.language ?? null]),
    label: `${tpl.name} (${tpl.language})`,
  }));
  const body = options?.templates.find(
    (tpl) => JSON.stringify([tpl.name, tpl.language ?? null]) === templateValue,
  )?.body_text;

  const checkbox = (id: string, label: string, checked: boolean, onChange: (checked: boolean) => void) => (
    <label key={id} className="flex items-center gap-2 text-sm text-foreground">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-primary"
      />
      {label}
    </label>
  );
  const toggled = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((v) => v !== id));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("settings.title", { site: LEAD_KIND_NAMES[source.kind] })}</DialogTitle>
          <DialogDescription>{t("settings.description")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="ls-auto">{t("settings.autoReply")}</Label>
              <p className="mt-1 text-xs text-muted-foreground">{t("settings.autoReplyHint")}</p>
            </div>
            <Switch id="ls-auto" checked={form.auto_reply} onCheckedChange={(on) => set({ auto_reply: on })} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="ls-template">{t("settings.template")}</Label>
            <select
              id="ls-template"
              value={templateValue}
              onChange={(e) => {
                const [name, language] = e.target.value
                  ? (JSON.parse(e.target.value) as [string, string | null])
                  : [null, null];
                set({ template_name: name, template_language: language });
              }}
              className={SELECT_CLASS}
            >
              <option value="">{t("settings.noTemplate")}</option>
              {templateValue && !templates.some((tpl) => tpl.value === templateValue) && (
                <option value={templateValue}>{form.template_name}</option>
              )}
              {templates.map((tpl) => (
                <option key={tpl.value} value={tpl.value}>
                  {tpl.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              {t("settings.templateHint", { v1: "{{1}}", v2: "{{2}}", v3: "{{3}}" })}
            </p>
            {body && (
              <p className="whitespace-pre-wrap rounded-lg border border-border bg-muted p-3 text-xs text-foreground">
                {body}
              </p>
            )}
          </div>

          {source.kind === "indiamart" && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium text-foreground">{t("settings.replyTypes")}</legend>
              {INDIAMART_TYPES.map((type) =>
                checkbox(type, t(`types.${type}`), form.reply_types.includes(type), (on) =>
                  set({ reply_types: toggled(form.reply_types, type, on) }),
                ),
              )}
            </fieldset>
          )}

          <fieldset className="space-y-2 border-t border-border pt-5">
            <legend className="sr-only">{t("settings.people")}</legend>
            <p className="text-sm font-medium text-foreground">{t("settings.people")}</p>
            <p className="text-xs text-muted-foreground">{t("settings.peopleHint")}</p>
            {options?.people.map((person) =>
              checkbox(
                person.user_id,
                person.full_name || t("settings.unnamed"),
                form.assign_user_ids.includes(person.user_id),
                (on) => set({ assign_user_ids: toggled(form.assign_user_ids, person.user_id, on) }),
              ),
            )}
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor="ls-stage">{t("settings.deal")}</Label>
            <select
              id="ls-stage"
              value={form.stage_id ?? ""}
              onChange={(e) => {
                const stage = options?.stages.find((s) => s.id === e.target.value);
                set({ pipeline_id: stage?.pipeline_id ?? null, stage_id: stage?.id ?? null });
              }}
              className={SELECT_CLASS}
            >
              <option value="">{t("settings.noDeal")}</option>
              {options?.stages.map((stage) => (
                <option key={stage.id} value={stage.id}>
                  {stage.pipeline?.name}: {stage.name}
                </option>
              ))}
            </select>
          </div>

          <p className="text-xs text-muted-foreground">{t("settings.consent")}</p>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t("close")}
          </Button>
          <Button onClick={() => void save()} disabled={saving || !options}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("settings.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
