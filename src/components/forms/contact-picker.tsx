"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { SELECT_CLASS } from "@/components/follow-ups/select-class";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { searchNewConversationContacts, type NewConversationContact } from "@/lib/inbox/new-conversation";
import { createClient } from "@/lib/supabase/client";
import { contactHandle } from "@/lib/whatsapp/wa-identity";

export interface PickedContact {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  company: string | null;
  wa_user_id: string | null;
}

export async function loadContact(id: string): Promise<PickedContact | null> {
  const { data } = await createClient()
    .from("contacts")
    .select("id, name, phone, email, company, wa_user_id")
    .eq("id", id)
    .maybeSingle();
  return data as PickedContact | null;
}

/** Search, then choose. Once chosen it shows the person, with a way to change them. */
export function ContactPicker({
  value,
  onChange,
  locked = false,
}: {
  value: PickedContact | null;
  onChange: (contact: PickedContact | null) => void;
  locked?: boolean;
}) {
  const t = useTranslations("ContactPicker");
  const { accountId } = useAuth();
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<NewConversationContact[]>([]);

  useEffect(() => {
    if (value || !accountId) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const contacts = await searchNewConversationContacts(createClient(), accountId, search);
        if (current) setFound(contacts);
      } catch {
        if (current) toast.error(t("failed"));
      }
    }, search ? 250 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [value, accountId, search, t]);

  if (value) {
    return (
      <div className="space-y-2">
        <Label>{t("label")}</Label>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted px-3 py-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-foreground">{value.name || contactHandle(value)}</p>
            {value.name && <p className="truncate text-xs text-muted-foreground">{contactHandle(value)}</p>}
          </div>
          {!locked && (
            <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
              {t("change")}
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="contact-search">{t("label")}</Label>
      <Input
        id="contact-search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={t("search")}
      />
      <select
        aria-label={t("label")}
        value=""
        onChange={async (e) => {
          const contact = await loadContact(e.target.value);
          if (contact) onChange(contact);
          else toast.error(t("failed"));
        }}
        className={SELECT_CLASS}
      >
        <option value="">{t("choose")}</option>
        {found.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name || contactHandle(c)}
          </option>
        ))}
      </select>
    </div>
  );
}
