# Stockstore Cloud sync + Google Drive backup setup

## Cloudflare D1 sync API
1. In Cloudflare Dashboard create a D1 database named `stockstore`.
2. Run `schema.sql` in its Console.
3. Create a Worker and paste `worker.js` (or deploy with Wrangler).
4. Bind the D1 database to the Worker variable named `DB`.
5. Add Worker secret `API_TOKEN` with a long random secret. Never put this secret in a public GitHub Pages frontend.
6. For safe use from a public website, put Cloudflare Access / authenticated proxy in front of API, or use a proper login + per-user authorization. The simple token Worker is a deployment starter and is NOT safe to expose with its token in browser code.

## Google Drive
Drive backup requires Google Cloud project, enable Google Drive API, configure OAuth consent and create a Web OAuth Client ID for the Pages origin. Drive authorization must be implemented client-side with Google Identity Services; do not put a client secret in the web app. A Drive backup file should be app-private (appDataFolder) or user-selected, with consent.

## Important
These files provide the D1 schema and starter API only. Stockstore frontend is not yet wired to a live D1 or Drive account. No cloud resources are created by committing files. IndexedDB remains the current working store until the authenticated sync client is integrated and the Worker is deployed.
