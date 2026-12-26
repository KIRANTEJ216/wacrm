"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";

import { InteractivePreview } from "@/components/interactive/interactive-preview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { buildReply } from "@/lib/catalog/menu";
import { CATALOG_LIMITS, type Catalog, type CatalogSettings } from "@/lib/catalog/types";

type Draft = Omit<CatalogSettings, "enabled" | "keywords"> & { keywords: string };

/** The bot's wording, with a live preview of the first message. */
export function CatalogMessages({
  catalog,
  canEdit,
  busy,
  onSave,
}: {
  catalog: Catalog;
  canEdit: boolean;
  busy: boolean;
  onSave: (settings: CatalogSettings) => void;
}) {
  const t = useTranslations("Catalog");
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => ({
    ...catalog.settings,
    keywords: catalog.settings.keywords.join(", "),
  }));
  const set = (patch: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...patch }));

  const settings: CatalogSettings = {
    ...draft,
    enabled: catalog.settings.enabled,
    keywords: draft.keywords.split(",").map((k) => k.trim()).filter(Boolean),
  };
  const preview = buildReply({ ...catalog, settings }, { screen: "home" })?.message;

  return (
    <form
      className="space-y-4 rounded-xl border border-border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(settings);
      }}
    >
      <h2 className="text-sm font-semibold text-foreground">{t("messagesTitle")}</h2>
      {preview && preview.kind !== "text" && (
        <div className="flex justify-center rounded-lg bg-muted p-4">
          <InteractivePreview payload={preview} />
        </div>
      )}
      <fieldset disabled={!canEdit || busy} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-welcome`}>{t("welcomeMessage")}</Label>
          <Textarea
            id={`${id}-welcome`}
            required
            rows={3}
            maxLength={CATALOG_LIMITS.message}
            value={draft.welcome_message}
            onChange={(e) => set({ welcome_message: e.target.value })}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-services`}>{t("servicesLabel")}</Label>
            <Input
              id={`${id}-services`}
              required
              maxLength={CATALOG_LIMITS.label}
              value={draft.services_label}
              onChange={(e) => set({ services_label: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-products`}>{t("productsLabel")}</Label>
            <Input
              id={`${id}-products`}
              required
              maxLength={CATALOG_LIMITS.label}
              value={draft.products_label}
              onChange={(e) => set({ products_label: e.target.value })}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-enquiry`}>{t("enquiryMessage")}</Label>
          <Textarea
            id={`${id}-enquiry`}
            required
            rows={2}
            maxLength={CATALOG_LIMITS.message}
            value={draft.enquiry_message}
            onChange={(e) => set({ enquiry_message: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-keywords`}>{t("keywords")}</Label>
          <Textarea
            id={`${id}-keywords`}
            rows={2}
            aria-describedby={`${id}-keywords-hint`}
            value={draft.keywords}
            onChange={(e) => set({ keywords: e.target.value })}
          />
          <p id={`${id}-keywords-hint`} className="text-xs text-muted-foreground">
            {t("keywordsHint")}
          </p>
        </div>
        {canEdit && <Button type="submit">{t("save")}</Button>}
      </fieldset>
    </form>
  );
}
