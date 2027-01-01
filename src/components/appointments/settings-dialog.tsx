"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Plus, Trash2 } from "lucide-react";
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
import {
  APPOINTMENT_LIMITS,
  APPOINTMENT_TEMPLATE,
  type AppointmentService,
  type AppointmentSettings,
} from "@/lib/appointments/types";
import { listTimeZones } from "@/lib/automations/time-of-day";
import { APP_FORMAT_LOCALE } from "@/lib/i18n/format-locale";

const VARIABLES = { v1: "{{1}}", v2: "{{2}}", v3: "{{3}}", v4: "{{4}}" };
/** Monday first, as the working week is read. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const SLOT_MINUTES = [10, 15, 20, 30, 45, 60, 90, 120];
const dayName = (day: number) =>
  new Intl.DateTimeFormat(APP_FORMAT_LOCALE, { weekday: "long", timeZone: "UTC" }).format(
    // 3 January 2027 was a Sunday.
    new Date(Date.UTC(2027, 0, 3 + day)),
  );
const split = (text: string) =>
  text
    .split(/[,\n]+/)
    .map((v) => v.trim())
    .filter(Boolean);

type ServiceRow = { key: number; id: string | null; name: string; minutes: string; is_active: boolean };
let nextKey = 0;
const toRow = (s?: AppointmentService): ServiceRow => ({
  key: nextKey++,
  id: s?.id ?? null,
  name: s?.name ?? "",
  minutes: String(s?.duration_minutes ?? 30),
  is_active: s?.is_active ?? true,
});

export function AppointmentSettingsDialog({
  settings,
  services,
  canEdit,
  onClose,
  onSaved,
}: {
  settings: AppointmentSettings;
  services: AppointmentService[];
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("Appointments");
  const templates = useTemplates();
  const [form, setForm] = useState(settings);
  const [rows, setRows] = useState<ServiceRow[]>(() => (services.length ? services.map(toRow) : [toRow()]));
  const [closed, setClosed] = useState(settings.closed_dates);
  const [keywords, setKeywords] = useState(settings.keywords.join(", "));
  const [reminders, setReminders] = useState(settings.reminder_hours.join(", "));
  const [notice, setNotice] = useState(String(settings.min_notice_minutes / 60));
  const [capacity, setCapacity] = useState(String(settings.slot_capacity));
  const [daysAhead, setDaysAhead] = useState(String(settings.days_ahead));
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<AppointmentSettings>) => setForm((prev) => ({ ...prev, ...patch }));
  const patchRow = (key: number, patch: Partial<ServiceRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function save() {
    setSaving(true);
    try {
      await request("/api/appointments/settings", "PUT", {
        ...form,
        closed_dates: closed.filter(Boolean),
        keywords: split(keywords),
        reminder_hours: split(reminders),
        min_notice_minutes: Math.round(Number(notice) * 60),
        slot_capacity: capacity,
        days_ahead: daysAhead,
        // An untouched empty line is not a service.
        services: rows
          .filter((r) => r.id || r.name.trim())
          .map((r) => ({ id: r.id, name: r.name, duration_minutes: r.minutes, is_active: r.is_active })),
      });
      toast.success(t("settings.saved"));
      onClose();
      await onSaved();
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
      setSaving(false);
    }
  }

  const setDay = (day: number, ranges: [string, string][]) =>
    set({ hours: { ...form.hours, [day]: ranges.length ? ranges : undefined } });
  const small = (id: string, label: string, value: string, onChange: (v: string) => void) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} inputMode="decimal" value={value} disabled={!canEdit} onChange={(e) => onChange(e.target.value)} />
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
          <Section title={t("settings.services")}>
            <div className="space-y-2">
              {rows.map((row) => (
                <div key={row.key} className="grid grid-cols-[minmax(0,1fr)_5.5rem_auto_2.25rem] items-center gap-2">
                  <Input
                    aria-label={t("settings.serviceName")}
                    placeholder={t("settings.serviceNamePlaceholder")}
                    value={row.name}
                    maxLength={APPOINTMENT_LIMITS.serviceName}
                    disabled={!canEdit}
                    onChange={(e) => patchRow(row.key, { name: e.target.value })}
                  />
                  <div className="relative">
                    <Input
                      aria-label={t("settings.minutes")}
                      inputMode="numeric"
                      value={row.minutes}
                      disabled={!canEdit}
                      className="pr-9"
                      onChange={(e) => patchRow(row.key, { minutes: e.target.value })}
                    />
                    <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-muted-foreground">
                      {t("settings.min")}
                    </span>
                  </div>
                  <Switch
                    aria-label={t("settings.serviceActive")}
                    checked={row.is_active}
                    disabled={!canEdit}
                    onCheckedChange={(checked) => patchRow(row.key, { is_active: checked })}
                  />
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("settings.removeService")}
                    disabled={!canEdit}
                    onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
            {canEdit && rows.length < APPOINTMENT_LIMITS.services && (
              <Button size="sm" variant="outline" onClick={() => setRows((prev) => [...prev, toRow()])}>
                <Plus className="h-4 w-4" />
                {t("settings.addService")}
              </Button>
            )}
          </Section>

          <Section title={t("settings.hours")}>
            <div className="space-y-2">
              {WEEK.map((day) => {
                const ranges = form.hours[day] ?? [];
                return (
                  <div key={day} className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
                    <label className="flex w-32 items-center gap-2.5 text-sm text-foreground">
                      <Switch
                        checked={ranges.length > 0}
                        disabled={!canEdit}
                        onCheckedChange={(open) => setDay(day, open ? [["10:00", "18:00"]] : [])}
                      />
                      {dayName(day)}
                    </label>
                    {ranges.length === 0 && <span className="text-sm text-muted-foreground">{t("settings.closed")}</span>}
                    {ranges.map((range, i) => (
                      <span key={i} className="flex items-center gap-1.5">
                        {([0, 1] as const).map((end) => (
                          <Input
                            key={end}
                            type="time"
                            aria-label={t(end === 0 ? "settings.opens" : "settings.closes", { day: dayName(day) })}
                            className="w-32"
                            value={range[end]}
                            disabled={!canEdit}
                            onChange={(e) =>
                              setDay(
                                day,
                                ranges.map((r, j) =>
                                  j === i ? (end === 0 ? [e.target.value, r[1]] : [r[0], e.target.value]) : r,
                                ),
                              )
                            }
                          />
                        ))}
                      </span>
                    ))}
                    {canEdit && ranges.length === 1 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setDay(day, [
                            [ranges[0][0], "13:00"],
                            ["14:00", ranges[0][1]],
                          ])
                        }
                      >
                        {t("settings.addBreak")}
                      </Button>
                    )}
                    {canEdit && ranges.length === 2 && (
                      <Button size="sm" variant="ghost" onClick={() => setDay(day, [[ranges[0][0], ranges[1][1]]])}>
                        {t("settings.removeBreak")}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">{t("settings.holidays")}</p>
              <div className="flex flex-wrap gap-2">
                {closed.map((date, i) => (
                  <span key={i} className="flex items-center gap-1">
                    <Input
                      type="date"
                      aria-label={t("settings.holidays")}
                      className="w-40"
                      value={date}
                      disabled={!canEdit}
                      onChange={(e) => setClosed((prev) => prev.map((d, j) => (j === i ? e.target.value : d)))}
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t("settings.removeHoliday")}
                      disabled={!canEdit}
                      onClick={() => setClosed((prev) => prev.filter((_, j) => j !== i))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </span>
                ))}
                {canEdit && (
                  <Button size="sm" variant="outline" onClick={() => setClosed((prev) => [...prev, ""])}>
                    <Plus className="h-4 w-4" />
                    {t("settings.addHoliday")}
                  </Button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="as-every">{t("settings.slotEvery")}</Label>
                <select
                  id="as-every"
                  value={form.slot_minutes}
                  disabled={!canEdit}
                  onChange={(e) => set({ slot_minutes: Number(e.target.value) })}
                  className={SELECT_CLASS}
                >
                  {SLOT_MINUTES.map((m) => (
                    <option key={m} value={m}>
                      {t("settings.everyMinutes", { count: m })}
                    </option>
                  ))}
                </select>
              </div>
              {small("as-capacity", t("settings.capacity"), capacity, setCapacity)}
              {small("as-notice", t("settings.notice"), notice, setNotice)}
              {small("as-ahead", t("settings.daysAhead"), daysAhead, setDaysAhead)}
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="as-tz">{t("settings.timezone")}</Label>
                <select
                  id="as-tz"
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

          <Section title={t("settings.chat")}>
            <Toggle
              id="as-enabled"
              label={t("settings.enabled")}
              hint={t("settings.enabledHint")}
              checked={form.is_enabled}
              disabled={!canEdit}
              onChange={(is_enabled) => set({ is_enabled })}
            />
            <div className="space-y-2">
              <Label htmlFor="as-keywords">{t("settings.keywords")}</Label>
              <Input id="as-keywords" value={keywords} disabled={!canEdit} onChange={(e) => setKeywords(e.target.value)} />
              <p className="text-xs text-muted-foreground">{t("settings.keywordsHint")}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="as-intro">{t("settings.intro")}</Label>
              <Textarea
                id="as-intro"
                rows={2}
                value={form.intro_message ?? ""}
                maxLength={APPOINTMENT_LIMITS.intro}
                placeholder={t("settings.introPlaceholder")}
                disabled={!canEdit}
                onChange={(e) => set({ intro_message: e.target.value })}
              />
            </div>
          </Section>

          <Section title={t("settings.reminders")}>
            <Toggle
              id="as-reminders"
              label={t("settings.remindersEnabled")}
              hint={t("settings.remindersHint")}
              checked={form.reminders_enabled}
              disabled={!canEdit}
              onChange={(reminders_enabled) => set({ reminders_enabled })}
            />
            {small("as-hours", t("settings.reminderHours"), reminders, setReminders)}
            <TemplateSelect
              id="as-template"
              label={t("settings.template")}
              hint={t("settings.templateHint", VARIABLES)}
              templates={templates}
              needs={APPOINTMENT_TEMPLATE}
              name={form.template_name}
              language={form.template_language}
              disabled={!canEdit}
              onPick={(template_name, template_language) => set({ template_name, template_language })}
            />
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

function Toggle({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={id}>{label}</Label>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}
