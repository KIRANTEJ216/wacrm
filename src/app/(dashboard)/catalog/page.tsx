"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ImageIcon, Loader2, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { CategoryDialog, ItemDialog } from "@/components/catalog/catalog-dialogs";
import { CatalogMessages } from "@/components/catalog/catalog-messages";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/hooks/use-can";
import { hasVisibleItems } from "@/lib/catalog/menu";
import type {
  Catalog,
  CatalogCategory,
  CatalogItem,
  CatalogKind,
  CatalogSettings,
} from "@/lib/catalog/types";

type PageData = Catalog & { connected: boolean };

type Editing =
  | { type: "category"; kind: CatalogKind; category?: CatalogCategory }
  | { type: "item"; categoryId: string; item?: CatalogItem };

type Deleting = { type: "category" | "item"; id: string; name: string };

const KINDS: { kind: CatalogKind; title: string; empty: string }[] = [
  { kind: "service", title: "services", empty: "emptyServices" },
  { kind: "product", title: "products", empty: "emptyProducts" },
];

export default function CatalogPage() {
  const t = useTranslations("Catalog");
  const canEdit = useCan("send-messages");
  const [data, setData] = useState<PageData | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/catalog", { cache: "no-store" });
      if (!res.ok) throw new Error();
      setData((await res.json()) as PageData);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveSettings(settings: CatalogSettings, success: string): Promise<void> {
    setBusy(true);
    try {
      const res = await fetch("/api/catalog", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error ?? t("saveError"));
        return;
      }
      setData((prev) => prev && { ...prev, settings: body.settings });
      toast.success(success);
    } catch {
      toast.error(t("saveError"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      const table = deleting.type === "category" ? "categories" : "items";
      const res = await fetch(`/api/catalog/${table}/${deleting.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      setDeleting(null);
      await load();
    } catch {
      toast.error(t("deleteError"));
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return failed ? (
      <div className="flex h-64 flex-col items-center justify-center gap-3">
        <p className="text-sm text-red-700 dark:text-red-400">{t("loadError")}</p>
        <Button variant="outline" onClick={() => void load()}>
          {t("retry")}
        </Button>
      </div>
    ) : (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const { settings, categories, items, connected } = data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      <section className="rounded-xl border border-border bg-card p-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">{t("autoReply")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {settings.enabled ? t("statusOn") : t("statusOff")}
            </p>
          </div>
          <Switch
            checked={settings.enabled}
            disabled={!canEdit || busy}
            aria-label={t("autoReply")}
            onCheckedChange={(enabled) =>
              void saveSettings({ ...settings, enabled }, enabled ? t("turnedOn") : t("turnedOff"))
            }
          />
        </div>
        {!connected && (
          <Warning>
            {t("notConnected")}{" "}
            <Link href="/settings?tab=whatsapp" className="font-medium underline">
              {t("connect")}
            </Link>
          </Warning>
        )}
        {settings.enabled && !hasVisibleItems(data) && <Warning>{t("nothingToShow")}</Warning>}
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-8">
          {KINDS.map(({ kind, title, empty }) => {
            const ofKind = categories.filter((c) => c.kind === kind);
            return (
              <section key={kind} className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold text-foreground">{t(title)}</h2>
                  {canEdit && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setEditing({ type: "category", kind })}
                    >
                      <Plus className="h-4 w-4" />
                      {t("addCategory")}
                    </Button>
                  )}
                </div>
                {ofKind.length === 0 && (
                  <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                    {t(empty)}
                  </p>
                )}
                {ofKind.map((category) => (
                  <CategoryCard
                    key={category.id}
                    category={category}
                    items={items.filter((i) => i.category_id === category.id)}
                    canEdit={canEdit}
                    onEdit={setEditing}
                    onDelete={setDeleting}
                  />
                ))}
              </section>
            );
          })}
        </div>

        <CatalogMessages
          catalog={data}
          canEdit={canEdit}
          busy={busy}
          onSave={(next) => void saveSettings(next, t("saved"))}
        />
      </div>

      {editing?.type === "category" && (
        <CategoryDialog
          kind={editing.kind}
          category={editing.category}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
      {editing?.type === "item" && (
        <ItemDialog
          categoryId={editing.categoryId}
          categories={categories}
          item={editing.item}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}

      <Dialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deleteTitle", { name: deleting?.name ?? "" })}</DialogTitle>
            <DialogDescription>
              {deleting?.type === "category" ? t("deleteCategoryDesc") : t("deleteItemDesc")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} disabled={busy}>
              {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-3 flex items-start gap-2 text-sm text-amber-700 dark:text-amber-300">
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

function CategoryCard({
  category,
  items,
  canEdit,
  onEdit,
  onDelete,
}: {
  category: CatalogCategory;
  items: CatalogItem[];
  canEdit: boolean;
  onEdit: (e: Editing) => void;
  onDelete: (d: Deleting) => void;
}) {
  const t = useTranslations("Catalog");
  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-foreground">{category.name}</h3>
          {category.description && (
            <p className="truncate text-xs text-muted-foreground">{category.description}</p>
          )}
        </div>
        {canEdit && (
          <RowActions
            name={category.name}
            onEdit={() => onEdit({ type: "category", kind: category.kind, category })}
            onDelete={() => onDelete({ type: "category", id: category.id, name: category.name })}
          />
        )}
      </div>
      <ul className="divide-y divide-border border-t border-border">
        {items.length === 0 && (
          <li className="px-4 py-3 text-sm text-muted-foreground">{t("emptyCategory")}</li>
        )}
        {items.map((item) => (
          <li key={item.id} className="flex items-center gap-3 px-4 py-2.5">
            {item.image_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={item.image_url}
                alt=""
                className="h-10 w-10 shrink-0 rounded-md object-cover"
              />
            ) : (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                <ImageIcon className="h-4 w-4" aria-hidden />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-foreground">{item.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {[item.price_text, item.description].filter(Boolean).join(" · ")}
              </p>
            </div>
            {!item.is_active && (
              <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                {t("hidden")}
              </span>
            )}
            {canEdit && (
              <RowActions
                name={item.name}
                onEdit={() => onEdit({ type: "item", categoryId: category.id, item })}
                onDelete={() => onDelete({ type: "item", id: item.id, name: item.name })}
              />
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="border-t border-border px-2 py-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onEdit({ type: "item", categoryId: category.id })}
          >
            <Plus className="h-4 w-4" />
            {t("addItem")}
          </Button>
        </div>
      )}
    </div>
  );
}

function RowActions({
  name,
  onEdit,
  onDelete,
}: {
  name: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("Catalog");
  return (
    <div className="flex shrink-0 gap-1">
      <Button variant="ghost" size="icon-sm" onClick={onEdit} aria-label={t("edit", { name })}>
        <Pencil className="h-4 w-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onDelete}
        aria-label={t("deleteName", { name })}
        className="text-red-700 hover:bg-red-500/10 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
      >
        <Trash2 className="h-4 w-4" />
      </Button>
    </div>
  );
}
