"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { SELECT_CLASS } from "@/components/follow-ups/select-class";
import { ContactPicker, type PickedContact } from "@/components/forms/contact-picker";
import { messageOf, request } from "@/components/lead-sources/request";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Textarea } from "@/components/ui/textarea";
import { showTime } from "@/lib/appointments/format";
import { APPOINTMENT_LIMITS, type Appointment, type AppointmentService } from "@/lib/appointments/types";
import { localDate } from "@/lib/follow-ups/time";
import { cn } from "@/lib/utils";

export interface BookingDraft {
  contact: PickedContact | null;
  /** The booking being moved. */
  moving?: Appointment;
}

export function BookingDialog({
  draft,
  services,
  timezone,
  onClose,
  onSaved,
}: {
  draft: BookingDraft;
  services: AppointmentService[];
  timezone: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("Appointments");
  const { moving } = draft;
  const active = services.filter((s) => s.is_active);
  const [contact, setContact] = useState(draft.contact);
  const [serviceId, setServiceId] = useState(
    active.find((s) => s.id === moving?.service_id)?.id ?? active[0]?.id ?? "",
  );
  const [date, setDate] = useState(() => localDate(moving ? new Date(moving.starts_at) : new Date(), timezone));
  const [found, setFound] = useState<{ key: string; slots: string[] } | null>(null);
  const [slot, setSlot] = useState("");
  const [notes, setNotes] = useState(moving?.notes ?? "");
  const [notify, setNotify] = useState(true);
  const [saving, setSaving] = useState(false);

  // The answer is kept with its question, so an old list never shows for a new day.
  const key = `${serviceId}|${date}`;
  const slots = found?.key === key ? found.slots : null;
  const movingId = moving?.id;
  useEffect(() => {
    if (!serviceId || !date) return;
    let current = true;
    const query = new URLSearchParams({ service: serviceId, date, ...(movingId && { replaces: movingId }) });
    void request<{ slots: string[] }>(`/api/appointments/slots?${query}`)
      .then((r) => current && setFound({ key, slots: r.slots }))
      .catch((err) => {
        if (!current) return;
        setFound({ key, slots: [] });
        toast.error(messageOf(err, t("loadFailed")));
      });
    return () => {
      current = false;
    };
  }, [key, serviceId, date, movingId, t]);

  async function save() {
    setSaving(true);
    try {
      const { told } = await request<{ told: boolean }>("/api/appointments", "POST", {
        contact_id: contact?.id,
        service_id: serviceId,
        starts_at: slot,
        notes,
        notify,
        replaces: moving?.id,
      });
      if (told) toast.success(t(moving ? "moved" : "bookedToast"));
      else toast.warning(t("bookedNotTold"), { duration: 10_000 });
      onClose();
      await onSaved();
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(moving ? "form.moveTitle" : "form.title")}</DialogTitle>
          <DialogDescription>{t("form.description", { timezone })}</DialogDescription>
        </DialogHeader>

        {active.length === 0 ? (
          <p className="rounded-lg border border-border bg-muted px-3 py-2.5 text-sm text-foreground">
            {t("form.noServices")}
          </p>
        ) : (
          <div className="space-y-4">
            <ContactPicker value={contact} onChange={setContact} locked={Boolean(moving)} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="ap-service">{t("form.service")}</Label>
                <select
                  id="ap-service"
                  value={serviceId}
                  onChange={(e) => {
                    setServiceId(e.target.value);
                    setSlot("");
                  }}
                  className={SELECT_CLASS}
                >
                  {active.map((s) => (
                    <option key={s.id} value={s.id}>
                      {t("form.serviceOption", { name: s.name, minutes: s.duration_minutes })}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="ap-date">{t("form.date")}</Label>
                <Input
                  id="ap-date"
                  type="date"
                  min={localDate(new Date(), timezone)}
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setSlot("");
                  }}
                />
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">{t("form.time")}</p>
              {!slots ? (
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
              ) : slots.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("form.noSlots")}</p>
              ) : (
                <div role="radiogroup" aria-label={t("form.time")} className="grid grid-cols-4 gap-2">
                  {slots.map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={slot === s}
                      onClick={() => setSlot(s)}
                      className={cn(
                        "rounded-lg border px-1 py-2 text-xs font-medium tabular-nums transition-colors",
                        slot === s
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border text-foreground hover:border-primary/40 hover:bg-muted",
                      )}
                    >
                      {showTime(new Date(s), timezone)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="ap-notes">{t("form.notes")}</Label>
              <Textarea
                id="ap-notes"
                rows={2}
                value={notes}
                maxLength={APPOINTMENT_LIMITS.notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            <label className="flex items-center gap-2.5 text-sm text-foreground">
              <Checkbox checked={notify} onCheckedChange={(checked) => setNotify(checked === true)} />
              {t("form.notify")}
            </label>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t("close")}
          </Button>
          {active.length > 0 && (
            <Button onClick={() => void save()} disabled={saving || !contact || !slot}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {t(moving ? "form.move" : "form.book")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
