# FLA WhatsApp CRM

> Every lead. Every conversation. Every opportunity.

The WhatsApp CRM by **FloLogix Automations**: shared inbox, contacts,
sales pipelines, broadcasts, no-code automations and AI agents, on the
official WhatsApp Business API.

## What it does

- **Shared inbox** on the official WhatsApp Business API — multiple
  agents working one number, per-conversation assignment, status, and
  notes.
- **Contacts + tags + custom fields**, CSV import, deduplication.
- **Sales pipelines** (Kanban) with deals linked to conversations.
- **Broadcasts** with Meta-approved templates, delivery + read
  tracking, per-recipient variable substitution.
- **No-code automations** — triggers on inbound messages, new
  contacts, keywords, or schedule; conditional branches, waits,
  tags, webhooks. Visual builder.
- **Catalog auto-replies** — list your services and products once, and
  customers browse categories, prices and photos inside WhatsApp by
  tapping.
- **AI reply assistant** — bring your own OpenAI or Anthropic key
  (stored encrypted; no per-seat AI fee, your data stays yours).
  One-click AI-drafted replies in the inbox, plus an optional
  auto-reply bot with a per-conversation cap and clean human handoff.
  Add a **knowledge base** (FAQs, policies, product docs) and it
  answers from your own content — hybrid retrieval (Postgres full-text,
  or semantic pgvector when an embeddings key is set).
- **Real-time dashboard** — response times, daily volume, pipeline
  value, cross-module activity feed.
- **Team accounts** — invite teammates by link, role-based access
  (owner / admin / agent / viewer), ownership transfer. Every install
  is account-scoped, so one shared inbox can be staffed by a whole
  team. Solo use stays single-user with zero setup.
- **Account management** — email, password, avatar, global sign-out.
- **Public REST API** (`/api/v1`) with scoped, revocable API keys —
  build your own automations on top of your CRM. See
  [docs/public-api.md](./docs/public-api.md).
- **MCP server** — drive your CRM from Claude, Cursor, and other AI
  assistants over the [Model Context Protocol](https://modelcontextprotocol.io).
  Read-only by default, opt-in writes. See [docs/mcp.md](./docs/mcp.md)
  (server in [`mcp-server/`](./mcp-server)).

## Quick start

Needs Node.js 22.12 or newer, a Supabase project and a Meta app with
WhatsApp enabled.

```bash
git clone https://github.com/KIRANTEJ216/wacrm.git fla-whatsapp-crm
cd fla-whatsapp-crm
npm install
cp .env.example .env.local   # fill in Supabase + Meta credentials
npx supabase link --project-ref <your-project-ref>
npx supabase db push         # applies supabase/migrations
npm run dev
```

Open <http://localhost:3000>.

The interface ships in English, Korean, Brazilian Portuguese and
Spanish. Set `NEXT_PUBLIC_APP_LOCALE` to `en`, `ko`, `pt` or `es`.

## Deploy

It runs anywhere Node.js 22 does: Hostinger, Vercel, Railway or your own
VPS. For containers, see [docs/docker.md](./docs/docker.md).

Set `NEXT_PUBLIC_SITE_URL` to your public address so invite links always
point to your own domain.

When you update a CRM that is already in use, read the "Migration
required" notes in [CHANGELOG.md](./CHANGELOG.md) first. Some database
migrations go in before the new app version and some only after it.

## Documentation

- [WhatsApp connection troubleshooting](./docs/whatsapp-connection-troubleshooting.md)
- [Several WhatsApp Business Accounts on one deployment](./docs/multi-waba.md)
- [Public API](./docs/public-api.md)
- [MCP server for AI assistants](./docs/mcp.md)
- [Auth emails](./docs/auth-emails.md)
- [Account security](./docs/account-security.md)
- [Rotating the encryption key](./docs/encryption-key-rotation.md)
- [Docker](./docs/docker.md)
- [Development and branding](./CONTRIBUTING.md)

## Stack

Next.js 16, React 19, TypeScript and Tailwind v4 on Supabase (Postgres,
Auth, Storage, row-level security), with Meta's WhatsApp Cloud API.

## License

[MIT](./LICENSE). Built on [wacrm](https://github.com/ArnasDon/wacrm) by
Arnas Donauskas; keep the licence file with any copy you distribute.

WhatsApp is a trademark of Meta. This product is not affiliated with or
endorsed by Meta.
