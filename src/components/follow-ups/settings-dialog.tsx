"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { listTimeZones } from "@/lib/automations/time-of-day";
import { MAX_MESSAGE_LENGTH, type FollowUpSettings } from "@/lib/follow-ups/types";
import { templateFits } from "@/lib/follow-ups/validate";
import { createClient } from "@/lib/supabase/client";
import type { MessageTemplate } from "@/types";
import { SELECT_CLASS } from "./select-class";

type Patch = Partial<FollowUpSettings>;

export function FollowUpSettingsDialog({
  settings,
  canEdit,
  onClose,
  onSaved,
}: {
  settings: FollowUpSettings;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("FollowUps");
  const { accountId } = useAuth();
  const [form, setForm] = useState(settings);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [saving, setSaving] = useState(false);
  const set = (patch: Patch) => setForm((prev) => ({ ...prev, ...patch }));

  useEffect(() => {
    if (!accountId) return;
    void createClient()
      .from("message_templates")
      .select("*")
      .eq("account_id", accountId)
      .order("name")
      .then(({ data, error }) => {
        if (error) toast.error(t("settings.templatesFailed"));
        else setTemplates((data ?? []) as MessageTemplate[]);
      });
  }, [accountId, t]);

  async function save() {
    setSaving(true);
    const res = await fetch("/api/follow-ups/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(form),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    setSaving(false);
    if (!res?.ok) {
      toast.error(body?.error ?? t("saveFailed"));
      return;
    }
    toast.success(t("settings.saved"));
    onClose();
    await onSaved();
  }

  const toggle = (key: "is_enabled" | "detect_promises" | "auto_send" | "report_enabled") => (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={`fus-${key}`}>{t(`settings.${key}`)}</Label>
        <p className="mt-1 text-xs text-muted-foreground">{t(`settings.${key}_hint`)}</p>
      </div>
      <Switch
        id={`fus-${key}`}
        checked={form[key]}
        disabled={!canEdit}
        onCheckedChange={(checked) => set({ [key]: checked })}
      />
    </div>
  );

  const templateSelect = (
    use: "message" | "report",
    name: string | null,
    language: string | null,
    onPick: (name: string | null, language: string | null) => void,
  ) => {
    const fitting = templates.filter((tpl) => templateFits(tpl, use));
    const value = name ? JSON.stringify([name, language]) : "";
    const known = fitting.some((tpl) => JSON.stringify([tpl.name, tpl.language ?? null]) === value);
    return (
      <div className="space-y-2">
        <Label htmlFor={`fus-tpl-${use}`}>{t(`settings.template_${use}`)}</Label>
        <select
          id={`fus-tpl-${use}`}
          value={value}
          disabled={!canEdit}
          onChange={(e) => {
            const [n, l] = e.target.value ? (JSON.parse(e.target.value) as [string, string | null]) : [null, null];
            onPick(n, l);
          }}
          className={SELECT_CLASS}
        >
          <option value="">{t("settings.noTemplate")}</option>
          {name && !known && <option value={value}>{name}</option>}
          {fitting.map((tpl) => (
            <option key={tpl.id} value={JSON.stringify([tpl.name, tpl.language ?? null])}>
              {tpl.name} ({tpl.language})
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          {t(`settings.template_${use}_hint`, { v1: "{{1}}", v2: "{{2}}", v3: "{{3}}" })}
        </p>
      </div>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("settings.title")}</DialogTitle>
          <DialogDescription>
            {t(canEdit ? "settings.description" : "settings.adminOnly")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {toggle("is_enabled")}
          {toggle("detect_promises")}
          {toggle("auto_send")}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="fus-time">{t("settings.sendTime")}</Label>
              <Input
                id="fus-time"
                type="time"
                value={form.send_time}
                disabled={!canEdit}
                onChange={(e) => set({ send_time: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fus-tz">{t("settings.timezone")}</Label>
              <select
                id="fus-tz"
                value={form.timezone}
                disabled={!canEdit}
                onChange={(e) => set({ timezone: e.target.value })}
                className={SELECT_CLASS}
              >
                {listTimeZones(form.timezone).map((zone) => (
                  <option key={zone}>{zone}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="fus-message">{t("settings.message")}</Label>
            <Textarea
              id="fus-message"
              value={form.message_text}
              maxLength={MAX_MESSAGE_LENGTH}
              disabled={!canEdit}
              onChange={(e) => set({ message_text: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">
              {t("settings.messageHint", { name: "{name}", topic: "{topic}" })}
            </p>
          </div>
          {templateSelect("message", form.template_name, form.template_language, (name, language) =>
            set({ template_name: name, template_language: language }),
          )}

          <div className="space-y-5 border-t border-border pt-5">
            {toggle("report_enabled")}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="fus-phone">{t("settings.reportPhone")}</Label>
                <Input
                  id="fus-phone"
                  type="tel"
                  value={form.report_phone ?? ""}
                  placeholder="+91 98765 43210"
                  disabled={!canEdit}
                  onChange={(e) => set({ report_phone: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="fus-report-time">{t("settings.reportTime")}</Label>
                <Input
                  id="fus-report-time"
                  type="time"
                  value={form.report_time}
                  disabled={!canEdit}
                  onChange={(e) => set({ report_time: e.target.value })}
                />
              </div>
            </div>
            {templateSelect(
              "report",
              form.report_template_name,
              form.report_template_language,
              (name, language) => set({ report_template_name: name, report_template_language: language }),
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t("form.close")}
          </Button>
          {canEdit && (
            <Button onClick={() => void save()} disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("settings.save")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
