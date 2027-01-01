"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { SELECT_CLASS } from "@/components/follow-ups/select-class";
import { TemplateSelect, useTemplates } from "@/components/forms/template-select";
import { messageOf, request } from "@/components/lead-sources/request";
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
import { listTimeZones } from "@/lib/automations/time-of-day";
import {
  BILLING_LIMITS,
  DOCUMENT_TEMPLATE,
  PAYMENT_TEMPLATE,
  type BillingSettings,
  type GatewayView,
} from "@/lib/billing/types";

const VARIABLES = { v1: "{{1}}", v2: "{{2}}", v3: "{{3}}", v4: "{{4}}" };
type TextField = "business_name" | "phone" | "email" | "gstin" | "quotation_prefix" | "invoice_prefix" | "upi_id";

export function BillingSettingsDialog({
  settings,
  gateway,
  accountName,
  canEdit,
  onClose,
  onSaved,
}: {
  settings: BillingSettings;
  gateway: GatewayView | null;
  accountName: string;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("Billing");
  const templates = useTemplates();
  const [form, setForm] = useState(settings);
  const [days, setDays] = useState(settings.reminder_days.join(", "));
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<BillingSettings>) => setForm((prev) => ({ ...prev, ...patch }));

  async function save() {
    setSaving(true);
    try {
      await request("/api/billing/settings", "PUT", {
        ...form,
        reminder_days: days.split(/[\s,]+/).filter(Boolean),
      });
      toast.success(t("settings.saved"));
      onClose();
      await onSaved();
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
      setSaving(false);
    }
  }

  const field = (key: TextField, placeholder?: string, maxLength: number = BILLING_LIMITS.contactLine) => (
    <div className="space-y-2">
      <Label htmlFor={`bs-${key}`}>{t(`settings.${key}`)}</Label>
      <Input
        id={`bs-${key}`}
        value={form[key] ?? ""}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={!canEdit}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("settings.title")}</DialogTitle>
          <DialogDescription>{t(canEdit ? "settings.description" : "settings.adminOnly")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-8">
          <Section title={t("settings.business")}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {field("business_name", accountName)}
              {field("gstin", "36AAPFU0939F1ZV", 15)}
              {field("phone")}
              {field("email")}
            </div>
            <div className="space-y-2">
              <Label htmlFor="bs-address">{t("settings.address")}</Label>
              <Textarea
                id="bs-address"
                rows={2}
                value={form.address ?? ""}
                maxLength={BILLING_LIMITS.address}
                disabled={!canEdit}
                onChange={(e) => set({ address: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              {field("quotation_prefix", "QT", BILLING_LIMITS.prefix)}
              {field("invoice_prefix", "INV", BILLING_LIMITS.prefix)}
            </div>
            <div className="space-y-2">
              <Label htmlFor="bs-terms">{t("settings.terms")}</Label>
              <Textarea
                id="bs-terms"
                value={form.terms ?? ""}
                maxLength={BILLING_LIMITS.notes}
                disabled={!canEdit}
                onChange={(e) => set({ terms: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">{t("settings.termsHint")}</p>
            </div>
            <TemplateSelect
              id="bs-doc-template"
              label={t("settings.documentTemplate")}
              hint={t("settings.documentTemplateHint", VARIABLES)}
              templates={templates}
              needs={DOCUMENT_TEMPLATE}
              name={form.document_template_name}
              language={form.document_template_language}
              disabled={!canEdit}
              onPick={(name, language) => set({ document_template_name: name, document_template_language: language })}
            />
          </Section>

          <Section title={t("settings.payments")}>
            {field("upi_id", "yourshop@bank")}
            <p className="-mt-2 text-xs text-muted-foreground">{t("settings.upiHint")}</p>
            <GatewayForm gateway={gateway} canEdit={canEdit} onSaved={onSaved} />
            <TemplateSelect
              id="bs-pay-template"
              label={t("settings.paymentTemplate")}
              hint={t("settings.paymentTemplateHint", VARIABLES)}
              templates={templates}
              needs={PAYMENT_TEMPLATE}
              name={form.payment_template_name}
              language={form.payment_template_language}
              disabled={!canEdit}
              onPick={(name, language) => set({ payment_template_name: name, payment_template_language: language })}
            />
          </Section>

          <Section title={t("settings.reminders")}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <Label htmlFor="bs-reminders">{t("settings.remindersEnabled")}</Label>
                <p className="mt-1 text-xs text-muted-foreground">{t("settings.remindersHint")}</p>
              </div>
              <Switch
                id="bs-reminders"
                checked={form.reminders_enabled}
                disabled={!canEdit}
                onCheckedChange={(checked) => set({ reminders_enabled: checked })}
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="bs-days">{t("settings.reminderDays")}</Label>
                <Input id="bs-days" value={days} disabled={!canEdit} onChange={(e) => setDays(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bs-time">{t("settings.reminderTime")}</Label>
                <Input
                  id="bs-time"
                  type="time"
                  value={form.reminder_time}
                  disabled={!canEdit}
                  onChange={(e) => set({ reminder_time: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bs-tz">{t("settings.timezone")}</Label>
                <select
                  id="bs-tz"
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
          </Section>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t("close")}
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

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      <h3 className="border-b border-border pb-2 text-sm font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** Saved on its own button, because the keys are checked with Razorpay first. */
function GatewayForm({
  gateway,
  canEdit,
  onSaved,
}: {
  gateway: GatewayView | null;
  canEdit: boolean;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("Billing");
  const [keyId, setKeyId] = useState(gateway?.key_id ?? "");
  const [keySecret, setKeySecret] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(method: "PUT" | "DELETE") {
    setBusy(true);
    try {
      await request(
        "/api/billing/gateway",
        method,
        method === "PUT" ? { key_id: keyId, key_secret: keySecret, webhook_secret: webhookSecret } : undefined,
      );
      setKeySecret("");
      setWebhookSecret("");
      if (method === "DELETE") setKeyId("");
      toast.success(t(method === "PUT" ? "razorpay.connected" : "razorpay.removed"));
      await onSaved();
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
    }
    setBusy(false);
  }

  return (
    <div className="space-y-4 rounded-xl border border-border p-4">
      <div>
        <p className="text-sm font-medium text-foreground">
          {t("razorpay.title")}
          {gateway && (
            <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
              {t(gateway.key_id.startsWith("rzp_test_") ? "razorpay.testMode" : "razorpay.live")}
            </span>
          )}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{t("razorpay.hint")}</p>
      </div>
      {canEdit && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="rz-key">{t("razorpay.keyId")}</Label>
              <Input
                id="rz-key"
                value={keyId}
                placeholder="rzp_live_…"
                autoComplete="off"
                onChange={(e) => setKeyId(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="rz-secret">{t("razorpay.keySecret")}</Label>
              <Input
                id="rz-secret"
                type="password"
                value={keySecret}
                placeholder={gateway ? t("razorpay.saved") : ""}
                autoComplete="new-password"
                onChange={(e) => setKeySecret(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="rz-hook">{t("razorpay.webhookSecret")}</Label>
            <Input
              id="rz-hook"
              type="password"
              value={webhookSecret}
              placeholder={gateway?.has_webhook_secret ? t("razorpay.saved") : ""}
              autoComplete="new-password"
              onChange={(e) => setWebhookSecret(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {t(gateway?.webhook_url ? "razorpay.webhookHint" : "razorpay.webhookLater")}
            </p>
          </div>
          {gateway?.webhook_url && (
            <div className="flex items-center gap-2">
              <Input readOnly value={gateway.webhook_url} aria-label={t("razorpay.webhookUrl")} />
              <Button
                size="icon"
                variant="outline"
                aria-label={t("copy")}
                onClick={() =>
                  void navigator.clipboard.writeText(gateway.webhook_url!).then(() => toast.success(t("copied")))
                }
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
          )}
          <div className="flex gap-2">
            <Button size="sm" disabled={busy || !keyId.trim() || (!gateway && !keySecret)} onClick={() => void run("PUT")}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t(gateway ? "razorpay.update" : "razorpay.connect")}
            </Button>
            {gateway && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => window.confirm(t("razorpay.removeConfirm")) && void run("DELETE")}
              >
                {t("razorpay.remove")}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
