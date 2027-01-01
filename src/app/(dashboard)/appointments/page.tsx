"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { CalendarCheck, Loader2, MoreHorizontal, Settings } from "lucide-react";
import { toast } from "sonner";

import { BookingDialog, type BookingDraft } from "@/components/appointments/booking-dialog";
import { AppointmentSettingsDialog } from "@/components/appointments/settings-dialog";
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
import { showDay, showTime } from "@/lib/appointments/format";
import type { Appointment, AppointmentService, AppointmentSettings } from "@/lib/appointments/types";
import { localDate } from "@/lib/follow-ups/time";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { contactHandle } from "@/lib/whatsapp/wa-identity";

type Row = Appointment & { contacts: Pick<PickedContact, "name" | "phone" | "wa_user_id"> | null };
interface PageData {
  settings: AppointmentSettings;
  services: AppointmentService[];
  upcoming: Row[];
  past: Row[];
}

const TABS = ["upcoming", "past"] as const;
type Tab = (typeof TABS)[number];
const PAGE_SIZE = 200;
const REFRESH_MS = 60_000;

export default function AppointmentsPage() {
  const t = useTranslations("Appointments");
  const canSend = useCan("send-messages");
  const canEdit = useCan("edit-settings");
  const { accountId } = useAuth();

  const [data, setData] = useState<PageData | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>("upcoming");
  const [booking, setBooking] = useState<BookingDraft | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const now = new Date().toISOString();
    const rows = () =>
      createClient()
        .from("appointments")
        .select("*, contacts(name, phone, wa_user_id)")
        .eq("account_id", accountId)
        .limit(PAGE_SIZE);
    try {
      const [config, upcoming, past] = await Promise.all([
        request<Pick<PageData, "settings" | "services">>("/api/appointments/settings"),
        // One that is going on right now still counts as upcoming.
        rows().eq("status", "booked").gt("ends_at", now).order("starts_at"),
        rows().or(`ends_at.lte.${now},status.neq.booked`).order("starts_at", { ascending: false }),
      ]);
      if (upcoming.error ?? past.error) throw upcoming.error ?? past.error;
      setData({ ...config, upcoming: upcoming.data as unknown as Row[], past: past.data as unknown as Row[] });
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

  // The link in a chat opens this page with ?contact=….
  const linkHandled = useRef(false);
  useEffect(() => {
    if (!data || linkHandled.current) return;
    linkHandled.current = true;
    const id = new URLSearchParams(window.location.search).get("contact");
    if (!id || !canSend) return;
    window.history.replaceState(null, "", "/appointments");
    void loadContact(id).then((contact) => setBooking({ contact }));
  }, [data, canSend]);

  async function setStatus(row: Row, status: "completed" | "no_show" | "cancelled") {
    setBusyId(row.id);
    try {
      const { told } = await request<{ told: boolean }>(`/api/appointments/${row.id}`, "PATCH", {
        status,
        notify: status === "cancelled",
      });
      if (told) toast.success(t("updated"));
      else toast.warning(t("cancelledNotTold"), { duration: 10_000 });
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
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

  const { settings, services } = data;
  const zone = settings.timezone;
  const today = localDate(new Date(), zone);
  const rows = data[tab];
  const days = [...new Set(rows.map((r) => localDate(new Date(r.starts_at), zone)))];

  function row(item: Row) {
    const name = (item.contacts && (item.contacts.name || contactHandle(item.contacts))) || t("unknownContact");
    return (
      <li
        key={item.id}
        className={cn(
          "flex flex-col gap-3 rounded-xl border border-border bg-card p-4 transition-opacity sm:flex-row sm:items-center",
          busyId === item.id && "opacity-60",
        )}
      >
        <p className="w-36 shrink-0 text-sm font-semibold tabular-nums text-foreground">
          {showTime(new Date(item.starts_at), zone)}
          <span className="font-normal text-muted-foreground"> – {showTime(new Date(item.ends_at), zone)}</span>
        </p>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {item.conversation_id ? (
              <Link
                href={`/inbox?c=${item.conversation_id}`}
                className="text-sm font-semibold text-foreground hover:text-primary"
              >
                {name}
              </Link>
            ) : (
              <span className="text-sm font-semibold text-foreground">{name}</span>
            )}
            {(tab === "past" || item.status !== "booked") && (
              <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                {t(`statuses.${item.status}`)}
              </span>
            )}
          </div>
          <p className="break-words text-xs text-muted-foreground">
            {[item.service_name, t(`sources.${item.source}`), item.notes].filter(Boolean).join(" · ")}
          </p>
          {item.status === "booked" && item.last_error && (
            <p className="break-words text-xs text-destructive">{t("reminderFailed", { reason: item.last_error })}</p>
          )}
        </div>
        {canSend && item.status === "booked" && (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busyId !== null}
              onClick={() => void setStatus(item, "completed")}
            >
              {t("actions.completed")}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={busyId !== null}
                render={<Button size="icon-sm" variant="ghost" aria-label={t("actions.more")} />}
              >
                <MoreHorizontal className="h-4 w-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {item.contact_id && tab === "upcoming" && (
                  <DropdownMenuItem
                    onClick={async () => setBooking({ contact: await loadContact(item.contact_id!), moving: item })}
                  >
                    {t("actions.move")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => void setStatus(item, "no_show")}>{t("actions.noShow")}</DropdownMenuItem>
                {tab === "upcoming" && (
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => window.confirm(t("cancelConfirm", { name })) && void setStatus(item, "cancelled")}
                  >
                    {t("actions.cancel")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-xl text-sm text-muted-foreground">
          {t(settings.is_enabled ? "subtitleOn" : "subtitleOff", { keyword: settings.keywords[0] ?? "" })}
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setSettingsOpen(true)}>
            <Settings className="h-4 w-4" />
            {t("settings.button")}
          </Button>
          {canSend && <Button onClick={() => setBooking({ contact: null })}>{t("new")}</Button>}
        </div>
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
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="flex h-44 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 text-center">
          <CalendarCheck className="h-6 w-6 text-primary" />
          <p className="max-w-md text-sm text-muted-foreground">
            {t(tab === "past" ? "empty.past" : services.length === 0 ? "empty.setup" : "empty.upcoming")}
          </p>
        </div>
      ) : (
        days.map((day) => (
          <section key={day} className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground">
              {day === today ? t("today") : showDay(new Date(`${day}T12:00:00Z`), "UTC")}
            </h2>
            <ul className="space-y-2">
              {rows.filter((r) => localDate(new Date(r.starts_at), zone) === day).map(row)}
            </ul>
          </section>
        ))
      )}

      {booking && (
        <BookingDialog
          draft={booking}
          services={services}
          timezone={zone}
          onClose={() => setBooking(null)}
          onSaved={load}
        />
      )}
      {settingsOpen && (
        <AppointmentSettingsDialog
          settings={settings}
          services={services}
          canEdit={canEdit}
          onClose={() => setSettingsOpen(false)}
          onSaved={load}
        />
      )}
    </div>
  );
}
