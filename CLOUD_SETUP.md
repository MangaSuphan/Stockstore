# Stockstore Cloud sync + Google Drive backup setup

## Current project status (verified)
- Frontend `index.html` currently stores stock in browser IndexedDB (`mangasuphan_v1`); it does not sync to D1 yet.
- `worker.js` is a starter API requiring Worker secret `API_TOKEN` and D1 binding `DB`.
- Existing D1 database in the owner's Cloudflare account is named `mangasuphan_stockstore` (its database ID is not stored in this public repository).
- GitHub Pages deployment and Cloudflare Worker deployment are separate. A push to this repository updates Pages, but updates the Worker only after Cloudflare Workers Builds is connected to this repository.

## Deploy Worker from GitHub (avoid copying code into mobile editor)
1. Cloudflare Workers & Pages Git integration must connect the existing Worker to `MangaSuphan/Stockstore`, branch `main`, with the project root as build directory and deploy command `npx wrangler deploy`.
2. The Worker dashboard name must match the `name` value in Wrangler configuration.
3. Worker deployment also needs its D1 binding and `API_TOKEN` secret configured in Cloudflare. Do not place the token in `index.html` or any public GitHub file.
4. This repository currently has no Wrangler config containing the existing D1 database ID, so Git-based deployment cannot safely bind to that existing database until that ID is supplied/configured. Do not let automatic provisioning silently create a replacement database.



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
