"use client";

import { useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  CATALOG_LIMITS,
  type CatalogCategory,
  type CatalogItem,
  type CatalogKind,
} from "@/lib/catalog/types";
import { MEDIA_MAX_BYTES_BY_KIND, uploadAccountMedia } from "@/lib/storage/upload-media";

/** WhatsApp only accepts these two as photos. */
const PHOTO_TYPES = ["image/jpeg", "image/png"];

function useSave(
  table: "categories" | "items",
  id: string | undefined,
  onClose: () => void,
  onSaved: () => Promise<void>,
) {
  const t = useTranslations("Catalog");
  const [saving, setSaving] = useState(false);

  async function save(body: object) {
    setSaving(true);
    try {
      const res = await fetch(id ? `/api/catalog/${table}/${id}` : `/api/catalog/${table}`, {
        method: id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? t("saveError"));
        return;
      }
      await onSaved();
      onClose();
    } catch {
      toast.error(t("saveError"));
    } finally {
      setSaving(false);
    }
  }

  return { saving, save };
}

function FormDialog({
  title,
  saving,
  disabled,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  saving: boolean;
  disabled?: boolean;
  onClose: () => void;
  onSubmit: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("Catalog");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[65vh] space-y-4 overflow-y-auto px-0.5">{children}</div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={saving || disabled}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CategoryDialog({
  kind,
  category,
  onClose,
  onSaved,
}: {
  kind: CatalogKind;
  category?: CatalogCategory;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("Catalog");
  const id = useId();
  const [name, setName] = useState(category?.name ?? "");
  const [description, setDescription] = useState(category?.description ?? "");
  const { saving, save } = useSave("categories", category?.id, onClose, onSaved);

  return (
    <FormDialog
      title={category ? t("editCategory") : t("newCategory")}
      saving={saving}
      onClose={onClose}
      onSubmit={() => void save({ kind, name, description })}
    >
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>{t("name")}</Label>
        <Input
          id={`${id}-name`}
          required
          maxLength={CATALOG_LIMITS.categoryName}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-description`}>{t("description")}</Label>
        <Input
          id={`${id}-description`}
          maxLength={CATALOG_LIMITS.categoryDescription}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
    </FormDialog>
  );
}

export function ItemDialog({
  categoryId,
  categories,
  item,
  onClose,
  onSaved,
}: {
  categoryId: string;
  categories: CatalogCategory[];
  item?: CatalogItem;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("Catalog");
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [draft, setDraft] = useState({
    category_id: categoryId,
    name: item?.name ?? "",
    price_text: item?.price_text ?? "",
    description: item?.description ?? "",
    image_url: item?.image_url ?? null,
    is_active: item?.is_active ?? true,
  });
  const set = (patch: Partial<typeof draft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const { saving, save } = useSave("items", item?.id, onClose, onSaved);

  async function upload(file: File) {
    if (!PHOTO_TYPES.includes(file.type)) {
      toast.error(t("photoType"));
      return;
    }
    if (file.size > MEDIA_MAX_BYTES_BY_KIND.image) {
      toast.error(t("photoTooLarge"));
      return;
    }
    setUploading(true);
    try {
      const { mediaUrl } = await uploadAccountMedia("chat-media", file);
      set({ image_url: mediaUrl });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("uploadError"));
    } finally {
      setUploading(false);
    }
  }

  return (
    <FormDialog
      title={item ? t("editItem") : t("newItem")}
      saving={saving}
      disabled={uploading}
      onClose={onClose}
      onSubmit={() => void save(draft)}
    >
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>{t("name")}</Label>
        <Input
          id={`${id}-name`}
          required
          maxLength={CATALOG_LIMITS.itemName}
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-price`}>{t("price")}</Label>
        <Input
          id={`${id}-price`}
          maxLength={CATALOG_LIMITS.price}
          placeholder={t("pricePlaceholder")}
          value={draft.price_text}
          onChange={(e) => set({ price_text: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-description`}>{t("description")}</Label>
        <Textarea
          id={`${id}-description`}
          rows={4}
          maxLength={CATALOG_LIMITS.itemDescription}
          value={draft.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-category`}>{t("category")}</Label>
        <select
          id={`${id}-category`}
          value={draft.category_id}
          onChange={(e) => set({ category_id: e.target.value })}
          className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-medium text-foreground">{t("photo")}</p>
        <div className="flex items-center gap-3">
          {draft.image_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={draft.image_url}
              alt=""
              className="h-14 w-14 shrink-0 rounded-md object-cover"
            />
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={uploading}
            onClick={() => fileInput.current?.click()}
          >
            {uploading && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("choosePhoto")}
          </Button>
          {draft.image_url && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => set({ image_url: null })}
            >
              {t("removePhoto")}
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{t("photoHint")}</p>
        <input
          ref={fileInput}
          type="file"
          accept={PHOTO_TYPES.join(",")}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void upload(file);
          }}
        />
      </div>
      <div className="flex items-center justify-between">
        <Label htmlFor={`${id}-active`}>{t("visible")}</Label>
        <Switch
          id={`${id}-active`}
          checked={draft.is_active}
          onCheckedChange={(is_active) => set({ is_active })}
        />
      </div>
    </FormDialog>
  );
}
