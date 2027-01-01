"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import { Loader2, Plus, Trash2 } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { formatMoney, lineAmount, totalsOf } from "@/lib/billing/calc";
import { BILLING_LIMITS, TAX_MODES, type DocumentKind, type LineItem, type Party, type TaxMode } from "@/lib/billing/types";
import { CURRENCIES } from "@/lib/currency";
import { contactHandle } from "@/lib/whatsapp/wa-identity";

export interface DocumentDraft {
  kind: DocumentKind;
  contact: PickedContact | null;
  currency: string;
  dealId?: string;
  /** Set when an invoice is made from this quotation. */
  sourceId?: string;
  customer?: Party;
  taxMode?: TaxMode;
  items?: LineItem[];
  notes?: string | null;
}

/** As typed, so a half-written "1." stays as it is. */
type Row = Record<keyof LineItem, string> & { key: number };

let nextKey = 0;
const toRow = (item?: Partial<LineItem>): Row => ({
  key: nextKey++,
  description: item?.description ?? "",
  hsn: item?.hsn ?? "",
  quantity: String(item?.quantity ?? 1),
  unit_price: item?.unit_price === undefined ? "" : String(item.unit_price),
  tax_rate: String(item?.tax_rate ?? 18),
});
const toItem = (row: Row): LineItem => ({
  description: row.description,
  hsn: row.hsn,
  quantity: Number(row.quantity) || 0,
  unit_price: Number(row.unit_price) || 0,
  tax_rate: Number(row.tax_rate) || 0,
});

const customerOf = (c: PickedContact): Party => ({
  name: c.company || c.name || contactHandle(c),
  address: "",
  phone: c.phone ? `+${c.phone.replace(/^\+/, "")}` : "",
  email: c.email ?? "",
  gstin: "",
});

const PARTY_FIELDS = ["name", "gstin", "phone", "email"] as const;

export function DocumentDialog({
  draft,
  onClose,
  onSaved,
}: {
  draft: DocumentDraft;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("Billing");
  const [contact, setContact] = useState(draft.contact);
  const [customer, setCustomer] = useState<Party>(
    () =>
      draft.customer ??
      (draft.contact ? customerOf(draft.contact) : { name: "", address: "", phone: "", email: "", gstin: "" }),
  );
  const [issueDate, setIssueDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [dueDate, setDueDate] = useState("");
  const [currency, setCurrency] = useState(draft.currency);
  const [taxMode, setTaxMode] = useState<TaxMode>(draft.taxMode ?? "none");
  const [rows, setRows] = useState<Row[]>(() => (draft.items?.length ? draft.items.map(toRow) : [toRow()]));
  const [notes, setNotes] = useState(draft.notes ?? "");
  const [saving, setSaving] = useState<"save" | "send" | null>(null);

  const items = rows.map(toItem);
  const totals = totalsOf(items, taxMode);
  const patchRow = (key: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const ready = contact && customer.name.trim() && totals.total > 0 && rows.every((r) => r.description.trim());

  async function save(send: boolean) {
    if (!contact) return;
    setSaving(send ? "send" : "save");
    try {
      const saved = await request<{ id: string; number: string; unprintable: boolean }>(
        "/api/billing/documents",
        "POST",
        {
          kind: draft.kind,
          contact_id: contact.id,
          deal_id: draft.dealId,
          source_document_id: draft.sourceId,
          customer,
          issue_date: issueDate,
          due_date: dueDate,
          currency,
          tax_mode: taxMode,
          items,
          notes,
        },
      );
      if (saved.unprintable) toast.warning(t("unprintable"), { duration: 10_000 });
      if (send) {
        try {
          await request(`/api/billing/documents/${saved.id}/send`, "POST");
          toast.success(t("sentToast", { number: saved.number }));
        } catch (err) {
          // Saved under its number already, so the dialog must still close.
          toast.error(t("savedNotSent", { number: saved.number, reason: messageOf(err, "") }), { duration: 10_000 });
        }
      } else {
        toast.success(t("savedToast", { number: saved.number }));
      }
      onClose();
      await onSaved();
    } catch (err) {
      toast.error(messageOf(err, t("saveFailed")));
      setSaving(null);
    }
  }

  const grid = taxMode === "none"
    ? "sm:grid-cols-[minmax(0,1fr)_5.5rem_4.5rem_7rem_2.25rem]"
    : "sm:grid-cols-[minmax(0,1fr)_5.5rem_4.5rem_7rem_4.5rem_2.25rem]";

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t(`form.title_${draft.kind}`)}</DialogTitle>
          <DialogDescription>{t("form.description")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          <ContactPicker
            value={contact}
            locked={Boolean(draft.sourceId)}
            onChange={(c) => {
              setContact(c);
              if (c) setCustomer(customerOf(c));
            }}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {PARTY_FIELDS.map((field) => (
              <div key={field} className="space-y-2">
                <Label htmlFor={`bd-${field}`}>{t(`party.${field}`)}</Label>
                <Input
                  id={`bd-${field}`}
                  value={customer[field]}
                  maxLength={BILLING_LIMITS.name}
                  onChange={(e) => setCustomer((prev) => ({ ...prev, [field]: e.target.value }))}
                />
              </div>
            ))}
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="bd-address">{t("party.address")}</Label>
              <Textarea
                id="bd-address"
                rows={2}
                value={customer.address}
                maxLength={BILLING_LIMITS.address}
                onChange={(e) => setCustomer((prev) => ({ ...prev, address: e.target.value }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="space-y-2">
              <Label htmlFor="bd-date">{t("form.date")}</Label>
              <Input id="bd-date" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="bd-due">{t(`form.due_${draft.kind}`)}</Label>
              <Input
                id="bd-due"
                type="date"
                min={issueDate}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="bd-currency">{t("form.currency")}</Label>
              <select
                id="bd-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className={SELECT_CLASS}
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code}>{c.code}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="bd-tax">{t("form.tax")}</Label>
              <select
                id="bd-tax"
                value={taxMode}
                onChange={(e) => setTaxMode(e.target.value as TaxMode)}
                className={SELECT_CLASS}
              >
                {TAX_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(`taxModes.${mode}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-3">
            <div className={`hidden gap-2 text-xs font-medium text-muted-foreground sm:grid ${grid}`}>
              <span>{t("items.description")}</span>
              <span>{t("items.hsn")}</span>
              <span>{t("items.quantity")}</span>
              <span>{t("items.price")}</span>
              {taxMode !== "none" && <span>{t("items.tax")}</span>}
            </div>
            {rows.map((row) => (
              <div
                key={row.key}
                className={`grid grid-cols-2 gap-2 border-b border-border pb-3 sm:border-0 sm:pb-0 ${grid}`}
              >
                <Input
                  aria-label={t("items.description")}
                  placeholder={t("items.description")}
                  className="col-span-2 sm:col-span-1"
                  value={row.description}
                  maxLength={BILLING_LIMITS.description}
                  onChange={(e) => patchRow(row.key, { description: e.target.value })}
                />
                <Input
                  aria-label={t("items.hsn")}
                  placeholder={t("items.hsn")}
                  value={row.hsn}
                  maxLength={BILLING_LIMITS.hsn}
                  onChange={(e) => patchRow(row.key, { hsn: e.target.value })}
                />
                <Input
                  aria-label={t("items.quantity")}
                  inputMode="decimal"
                  value={row.quantity}
                  onChange={(e) => patchRow(row.key, { quantity: e.target.value })}
                />
                <Input
                  aria-label={t("items.price")}
                  placeholder="0.00"
                  inputMode="decimal"
                  value={row.unit_price}
                  onChange={(e) => patchRow(row.key, { unit_price: e.target.value })}
                />
                {taxMode !== "none" && (
                  <Input
                    aria-label={t("items.tax")}
                    inputMode="decimal"
                    value={row.tax_rate}
                    onChange={(e) => patchRow(row.key, { tax_rate: e.target.value })}
                  />
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("items.remove")}
                  disabled={rows.length === 1}
                  onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button
              size="sm"
              variant="outline"
              disabled={rows.length >= BILLING_LIMITS.items}
              onClick={() => setRows((prev) => [...prev, toRow({ tax_rate: Number(prev.at(-1)?.tax_rate) || 0 })])}
            >
              <Plus className="h-4 w-4" />
              {t("items.add")}
            </Button>
          </div>

          <dl className="ml-auto w-full max-w-xs space-y-1.5 text-sm tabular-nums">
            {totals.taxes.length > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <dt>{t("totals.subtotal")}</dt>
                <dd>{formatMoney(items.reduce((sum, i) => sum + lineAmount(i), 0), currency)}</dd>
              </div>
            )}
            {totals.taxes.map((tax) => (
              <div key={`${tax.label}${tax.rate}`} className="flex justify-between text-muted-foreground">
                <dt>
                  {tax.label} {tax.rate}%
                </dt>
                <dd>{formatMoney(tax.amount, currency)}</dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-border pt-2 text-base font-semibold text-foreground">
              <dt>{t("totals.total")}</dt>
              <dd>{formatMoney(totals.total, currency)}</dd>
            </div>
          </dl>

          <div className="space-y-2">
            <Label htmlFor="bd-notes">{t("form.notes")}</Label>
            <Textarea
              id="bd-notes"
              value={notes}
              maxLength={BILLING_LIMITS.notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={!ready || saving !== null} onClick={() => void save(false)}>
            {saving === "save" && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("form.save")}
          </Button>
          <Button disabled={!ready || saving !== null} onClick={() => void save(true)}>
            {saving === "send" && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("form.saveAndSend")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
