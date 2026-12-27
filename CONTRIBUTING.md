# Working on FLA WhatsApp CRM

```bash
cp .env.example .env.local   # fill in Supabase + Meta credentials
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server on port 3000. |
| `npm run build` | Production build. |
| `npm run typecheck` | TypeScript check. |
| `npm run lint` | ESLint. |
| `npm test` | Unit tests. |
| `npm run format` | Prettier. |

Branch off the latest `main`, keep one logical change per pull request,
and run typecheck, lint and tests before you open it. Report security
issues privately: see [SECURITY.md](./.github/SECURITY.md).

## Changing the brand

- Name, logo and favicon: `src/lib/brand.ts`.
- Sentences that mention the product: `messages/*.json`.
- Colours: `src/app/globals.css` and `src/lib/themes.ts`.

## Pulling in fixes from the original project

FLA WhatsApp CRM is built on the MIT-licensed
[wacrm](https://github.com/ArnasDon/wacrm), which ships regular security
fixes. Merge them in every few weeks:

```bash
git remote add upstream https://github.com/ArnasDon/wacrm.git  # once
git fetch upstream
git checkout -b update-from-upstream main
git merge upstream/main
```

Expect small conflicts where the brand differs. Code comments and old
migrations still say "wacrm" on purpose, to keep those conflicts few.
Never edit a migration that has already been applied.
