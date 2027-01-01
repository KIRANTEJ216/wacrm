"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { SELECT_CLASS } from "@/components/follow-ups/select-class";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { utilityTemplateFits, type TemplateNeeds } from "@/lib/whatsapp/utility-template";
import type { MessageTemplate } from "@/types";

/** The account's templates, for one or more TemplateSelect on the same screen. */
export function useTemplates(): MessageTemplate[] {
  const t = useTranslations("TemplateSelect");
  const { accountId } = useAuth();
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  useEffect(() => {
    if (!accountId) return;
    void createClient()
      .from("message_templates")
      .select("*")
      .eq("account_id", accountId)
      .order("name")
      .then(({ data, error }) => {
        if (error) toast.error(t("failed"));
        else setTemplates((data ?? []) as MessageTemplate[]);
      });
  }, [accountId, t]);
  return templates;
}

export function TemplateSelect({
  id,
  label,
  hint,
  templates,
  needs,
  name,
  language,
  disabled,
  onPick,
}: {
  id: string;
  label: string;
  hint: string;
  templates: MessageTemplate[];
  needs: TemplateNeeds;
  name: string | null;
  language: string | null;
  disabled?: boolean;
  onPick: (name: string | null, language: string | null) => void;
}) {
  const t = useTranslations("TemplateSelect");
  const keyOf = (n: string, l: string | null | undefined) => JSON.stringify([n, l ?? null]);
  const fitting = templates.filter((tpl) => utilityTemplateFits(tpl, needs));
  const value = name ? keyOf(name, language) : "";
  const known = fitting.some((tpl) => keyOf(tpl.name, tpl.language) === value);

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const [n, l] = e.target.value ? (JSON.parse(e.target.value) as [string, string | null]) : [null, null];
          onPick(n, l);
        }}
        className={SELECT_CLASS}
      >
        <option value="">{t("none")}</option>
        {name && !known && <option value={value}>{name}</option>}
        {fitting.map((tpl) => (
          <option key={tpl.id} value={keyOf(tpl.name, tpl.language)}>
            {tpl.name} ({tpl.language})
          </option>
        ))}
      </select>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
