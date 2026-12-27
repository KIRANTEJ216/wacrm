"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import type { FollowUpRow } from "@/app/(dashboard)/follow-ups/page";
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
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { fillMessage } from "@/lib/follow-ups/message";
import { FOLLOW_UP_KINDS, MAX_MESSAGE_LENGTH, MAX_TOPIC_LENGTH, type FollowUpSettings } from "@/lib/follow-ups/types";
import { searchNewConversationContacts, type NewConversationContact } from "@/lib/inbox/new-conversation";
import { createClient } from "@/lib/supabase/client";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import { SELECT_CLASS } from "./select-class";

export type DialogTarget =
  | { mode: "new"; settings: FollowUpSettings }
  | { mode: "edit"; row: FollowUpRow };

const INPUT_FORMAT = "yyyy-MM-dd'T'HH:mm";
const DAY_MS = 86_400_000;

function initialDue(target: DialogTarget): string {
  const due = target.mode === "edit" ? new Date(target.row.due_at) : new Date(Date.now() + DAY_MS);
  return format(Math.max(due.getTime(), Date.now()), INPUT_FORMAT);
}

export function FollowUpDialog({
  target,
  onClose,
  onSaved,
}: {
  target: DialogTarget;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("FollowUps");
  const { accountId } = useAuth();
  const isNew = target.mode === "new";

  const [search, setSearch] = useState("");
  const [contacts, setContacts] = useState<NewConversationContact[]>([]);
  const [contactId, setContactId] = useState("");
  const [kind, setKind] = useState<string>("other");
  const [topic, setTopic] = useState("");
  const [due, setDue] = useState(() => initialDue(target));
  // null until the person edits it, so the draft follows the chosen lead and topic.
  const [typed, setTyped] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isNew || !accountId) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const found = await searchNewConversationContacts(createClient(), accountId, search);
        if (current) setContacts(found);
      } catch {
        if (current) toast.error(t("contactsFailed"));
      }
    }, search ? 250 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [isNew, accountId, search, t]);

  const contact = contacts.find((c) => c.id === contactId);
  const draft = isNew ? fillMessage(target.settings.message_text, contact?.name, topic) : target.row.message_text;
  const message = typed ?? draft;

  async function save() {
    setSaving(true);
    const payload = { message_text: message, due_at: due ? new Date(due).toISOString() : "" };
    const res = await fetch(isNew ? "/api/follow-ups" : `/api/follow-ups/${target.row.id}`, {
      method: isNew ? "POST" : "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        isNew ? { ...payload, contact_id: contactId, kind, topic } : { ...payload, action: "schedule" },
      ),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    setSaving(false);
    if (!res?.ok) {
      toast.error(body?.error ?? t("saveFailed"));
      return;
    }
    toast.success(t("scheduledToast"));
    onClose();
    await onSaved();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(isNew ? "new" : "form.editTitle")}</DialogTitle>
          <DialogDescription>{t("form.description")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {isNew && (
            <>
              <div className="space-y-2">
                <Label htmlFor="fu-search">{t("form.contact")}</Label>
                <Input
                  id="fu-search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("form.searchContact")}
                />
                <select
                  aria-label={t("form.contact")}
                  value={contact ? contactId : ""}
                  onChange={(e) => setContactId(e.target.value)}
                  className={SELECT_CLASS}
                >
                  <option value="">{t("form.chooseContact")}</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || contactHandle(c)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="fu-kind">{t("form.kind")}</Label>
                  <select
                    id="fu-kind"
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                    className={SELECT_CLASS}
                  >
                    {FOLLOW_UP_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {t(`kinds.${k}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="fu-topic">{t("form.topic")}</Label>
                  <Input
                    id="fu-topic"
                    value={topic}
                    maxLength={MAX_TOPIC_LENGTH}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder={t("form.topicPlaceholder")}
                  />
                </div>
              </div>
            </>
          )}
          <div className="space-y-2">
            <Label htmlFor="fu-due">{t("form.due")}</Label>
            <Input id="fu-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="fu-message">{t("form.message")}</Label>
            <Textarea
              id="fu-message"
              value={message}
              maxLength={MAX_MESSAGE_LENGTH}
              onChange={(e) => setTyped(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t("form.windowHint")}</p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t("form.close")}
          </Button>
          <Button onClick={() => void save()} disabled={saving || !due || !message.trim() || (isNew && !contact)}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("form.schedule")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
