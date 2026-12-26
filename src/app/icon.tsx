import { ImageResponse } from "next/og";

import { BRAND, BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@/lib/brand";

// Favicon: the FLA monogram in champagne gold on matte black, matching
// the sidebar logo. Next.js renders this at build time and injects
// <link rel="icon"> into <head>.

export const runtime = "edge";
export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: BRAND.black,
          borderRadius: 12,
        }}
      >
        <svg width="52" height="27" viewBox={BRAND_MARK_VIEWBOX} fill={BRAND.gold}>
          <path d={BRAND_MARK_PATH} />
        </svg>
      </div>
    ),
    { ...size },
  );
}
