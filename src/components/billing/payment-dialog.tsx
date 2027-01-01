"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { SELECT_CLASS } from "@/components/follow-ups/select-class";
import { ContactPicker, type PickedContact } from "@/components/forms/contact-picker";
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
import { BILLING_LIMITS, type PaymentMethod } from "@/lib/billing/types";

export interface PaymentDraft {
  contact: PickedContact | null;
  documentId?: string;
  amount?: number;
  description?: string;
}

export function PaymentDialog({
  draft,
  methods,
  remindersOn,
  onClose,
  onSaved,
}: {
  draft: PaymentDraft;
  /** The ones set up in settings. */
  methods: PaymentMethod[];
  remindersOn: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("Billing");
  const [contact, setContact] = useState(draft.contact);
  const [amount, setAmount] = useState(draft.amount ? String(draft.amount) : "");
  const [description, setDescription] = useState(draft.description ?? "");
  const [method, setMethod] = useState<PaymentMethod | undefined>(methods[0]);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const { sent } = await request<{ sent: boolean }>("/api/billing/payments", "POST", {
        contact_id: contact?.id,
        document_id: draft.documentId,
        amount,
        description,
        method,
      });
      if (sent) toast.success(t("payment.sent"));
      else toast.warning(t("payment.notSent"), { duration: 10_000 });
      onClose();
      await onSaved();
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("payment.title")}</DialogTitle>
          <DialogDescription>{t("payment.description")}</DialogDescription>
        </DialogHeader>

        {methods.length === 0 ? (
          <p className="rounded-lg border border-border bg-muted px-3 py-2.5 text-sm text-foreground">
            {t("payment.noMethod")}
          </p>
        ) : (
          <div className="space-y-4">
            <ContactPicker value={contact} onChange={setContact} locked={Boolean(draft.documentId)} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="pd-amount">{t("payment.amount")}</Label>
                <Input
                  id="pd-amount"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pd-method">{t("payment.method")}</Label>
                <select
                  id="pd-method"
                  value={method}
                  onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                  className={SELECT_CLASS}
                >
                  {methods.map((m) => (
                    <option key={m} value={m}>
                      {t(`methods.${m}`)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pd-for">{t("payment.purpose")}</Label>
              <Input
                id="pd-for"
                value={description}
                maxLength={BILLING_LIMITS.purpose}
                placeholder={t("payment.purposePlaceholder")}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {t(`payment.hint_${method}`)} {t(remindersOn ? "payment.remindersOn" : "payment.remindersOff")}
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t("close")}
          </Button>
          {methods.length > 0 && (
            <Button
              onClick={() => void save()}
              disabled={saving || !contact || !(Number(amount) > 0) || !description.trim()}
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("payment.send")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
