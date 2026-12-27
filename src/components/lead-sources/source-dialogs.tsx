"use client";

import { useState } from "react";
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
import { LEAD_KIND_NAMES, type Lead, type LeadKind } from "@/lib/leads/types";
import { messageOf, request } from "./request";

interface Props {
  kind: LeadKind;
  onClose: () => void;
  onDone: () => Promise<void>;
}

/** Sends a made-up lead, and a real WhatsApp message, to the admin's own number. */
export function TestLeadDialog({ kind, onClose, onDone }: Props) {
  const t = useTranslations("LeadSources");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setResult(null);
    try {
      const { lead } = await request<{ lead: Lead }>(`/api/leads/sources/${kind}/test`, "POST", { phone });
      const reason = lead.reply_reason ?? lead.reason;
      setResult(
        lead.reply_status === "sent"
          ? t("test.sent")
          : [t("test.notSent"), reason && t(`reasons.${reason}`), lead.error].filter(Boolean).join(" "),
      );
      await onDone();
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("test.title", { site: LEAD_KIND_NAMES[kind] })}</DialogTitle>
          <DialogDescription>{t("test.description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="ls-test-phone">{t("test.phone")}</Label>
          <Input
            id="ls-test-phone"
            type="tel"
            value={phone}
            placeholder="+91 98765 43210"
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        {result && (
          <p role="status" className="break-words text-sm text-foreground">
            {result}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("close")}
          </Button>
          <Button onClick={() => void send()} disabled={busy || !phone.trim()}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("test.send")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Asks first: the site stops delivering until it has the new link. */
export function ReplaceLinkDialog({ kind, onClose, onDone }: Props) {
  const t = useTranslations("LeadSources");
  const [busy, setBusy] = useState(false);

  async function replace() {
    setBusy(true);
    try {
      await request(`/api/leads/sources/${kind}/link`, "POST");
      onClose();
      await onDone();
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("link.replaceTitle")}</DialogTitle>
          <DialogDescription>{t("link.replaceWarning", { site: LEAD_KIND_NAMES[kind] })}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("close")}
          </Button>
          <Button variant="destructive" onClick={() => void replace()} disabled={busy}>
            {t("link.replace")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
