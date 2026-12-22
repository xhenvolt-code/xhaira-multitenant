# Xhaira

SACCO, community and investment management for organizations, built with Next.js, PostgreSQL (Neon) and MarzPay mobile money.

## Documentation

- [User guide](docs/USER_GUIDE.md): every feature, step by step, with troubleshooting and known issues. In the app: **Docs**.
- [Platform guide](docs/PLATFORM_GUIDE.md): for Xhenvolt platform administrators. In the app: **Platform Control > Platform guide**.

Both are generated from `src/content/guide`. Edit there, then run `npm run docs:build`.

The other Markdown files in this repository are historical build reports and may describe features that were removed or never finished. When they disagree with the guides, trust the guides.

## Development

```bash
npm install
npm run dev     # needs DATABASE_URL in .env.local
npm test
npm run build
```

Pushing to `main` deploys through Vercel. Database changes are SQL files in `migrations/` and are run by hand.
