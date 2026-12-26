import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@/lib/brand";

/** FLA monogram. Decorative: always render the product name beside it. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox={BRAND_MARK_VIEWBOX}
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d={BRAND_MARK_PATH} />
    </svg>
  );
}
