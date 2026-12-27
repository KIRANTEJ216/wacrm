/**
 * Single source of truth for the product's brand, following the
 * Flologix Brand Guidelines v1.0.
 *
 * User-facing sentences that mention the product live in
 * `messages/*.json`; everything else (page titles, logo) reads from
 * here. The favicon is `src/app/icon.png`.
 */
export const BRAND = {
  name: "FLA WhatsApp CRM",
  /** Lowercase id used for package names and storage keys. */
  slug: "fla-whatsapp-crm",
  company: "Flologix Automations",
  /** Logo, headings and body text; dark backgrounds. */
  ink: "#111111",
  /** Backgrounds and the reversed logo. */
  paper: "#ffffff",
  /** The logo's two nodes, links and highlights only. */
  nodeGreen: "#12b886",
} as const;
