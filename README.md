# TripMap · Travel Guide to Map Itinerary Planner

[English](./README.md) | [简体中文](./README.zh.md)

![TripMap Banner](./docs/images/hero.jpg)

A web app for travel in mainland China (single-city or multi-city trips) that turns travel guides into visual map itineraries. It combines map-based planning, accommodation and transport, collaboration, spending and optional AI assistance.

> **Scope**: Designed for **self-hosted invite-only circles** (multi-user accounts, per-trip invite-based access, revocable public read-only sharing, and site-wide service keys managed by admins). Supports **Passkeys (Face ID / Touch ID / Windows Hello)**, **GitHub / Google OAuth**, password fallback, and one-time invite/recovery links.

## Features

![TripMap Map Workspace Overview](./docs/images/overview.jpg)

- **Multi-city trips (1–5 cities)**: Plan an in-depth single-city trip or a cross-city itinerary (e.g. Chaoshan, Southern Fujian, Northeast China, Northwestern Yunnan). Supports parallel POI search across cities, per-city map view switching, and cross-city high-speed rail / flight arcs.
- **Drag-and-drop scheduling with auto lines**: Candidate pool + day-by-day schedule (Day 1 / Day 2 ...). Reordering recalculates distance and travel time between adjacent stops (driving/taxi, transit, walking, high-speed rail/flight), plus a daily sightseeing-vs-commute intensity hint to keep your pace realistic.
- **Bulk place extraction from guides**: Paste single-city or cross-city guide text to extract place names in bulk and geocode them using city context. Includes 5 icon categories (attraction, hotel, airport/station, food, photo spot) and "must-go / backup" status.
- **Hotel comparison and budget**: Compare multiple candidate hotels on the same map with 1km / 3km / 5km distance rings, record multi-night stays, hotel switches and luggage storage notes, set a hotel as the day's start/end point in one click, and estimate accommodation, transport and ticket budgets.
- **Flight and train lookup**: Look up flights and trains, parse booking text and attach transport to an itinerary. When lookup is unavailable, the app offers reference estimates; verify actual schedules with the carrier.
- **AI assistant (optional)**: Connect an LLM service compatible with the OpenAI Responses API. One assistant panel serves every page of a trip and keeps the conversation while you switch pages; it reads the page you are on, can open other pages, fills gaps in a day, re-plans the rest of a day (Plan B), extracts places/transport/bookings from guides or screenshots and drafts checklists. Every change appears as a preview card and is written only after you confirm it.
- **Collaboration and ledger**: Trip members can vote on places, mark arrivals and edit itineraries. Track multi-currency expenses, splits and settlements, link bookings to expenses, manage grouped checklists and export booking reminders (ICS).
- **Sharing, export and mobile**: Revocable public read-only links (`/s/:token`), PNG posters, A4 printing / save as PDF, Markdown copy and JSON backup/import. Mobile editing uses a bottom-tab workspace for maps, candidate places, schedules and expenses, synced with `/trip/:id/:section` URLs. TripMap requires an internet connection; offline PWA support has been removed.

## Tech Stack

- **Application framework**: Next.js 16 App Router (RSC/SSR, Route Handlers, Server Actions) + React 19 + TypeScript.
- **UI and maps**: Tailwind CSS v4 + HeroUI v3 + Lucide + Leaflet (AMap tiles / JS API) + `html-to-image`.
- **Server**: Better Auth, Zod request validation, OpenAI SDK / AI SDK, and database-backed per-IP rate limiting.
- **Database**: PostgreSQL + Prisma 7 (`prisma-client` generator + `@prisma/adapter-pg`), storing trips, system config and uploaded screenshots
- **Quality and observability**: TypeScript + Biome; Vercel Web Analytics and Speed Insights (collection depends on deployment configuration).

## Quick Start (Local Development)

### Requirements

- Node.js `26.x` (aligned with Vercel, `@types/node`, and direct TypeScript test loading)
- `pnpm` (declared as `pnpm@10.11.1`)
- A PostgreSQL database (local PostgreSQL, Prisma Postgres, Neon or Supabase)

### 1. Install dependencies

```bash
pnpm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env.local` and fill in your database connection and initial setup settings:

```bash
cp .env.example .env.local
```

Environment variables:

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` / `DATABASE_URL_POOLED` | At least one | PostgreSQL connection. Runtime prefers the pooled URL; `POSTGRES_URL` and `PRISMA_DATABASE_URL` are also supported |
| `DIRECT_URL` | No | Direct URL for migrations; also accepts `DATABASE_URL_UNPOOLED` or `POSTGRES_URL_NON_POOLING`. Recommended when using a pooler |
| `APP_ACCESS_CODE` | Required in production (first setup) | Initial setup secret verified once when creating the first admin account (prevents strangers from claiming a fresh deployment) |
| `BETTER_AUTH_SECRET` | Required in production | Generate once with `openssl rand -hex 32` and share across instances. Local sessions expire on restart if omitted |
| `APP_ORIGIN` | Set in production | Public origin for request validation, OAuth and Passkeys; Vercel can fall back to the deployment domain. `BETTER_AUTH_URL`, when set, takes precedence |
| `WEBAUTHN_RP_ID` / `WEBAUTHN_RP_NAME` | No | Passkey Relying Party domain and display name (defaults to the origin hostname and TripMap name) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | No | Enables GitHub OAuth linking and sign-in for linked accounts (callback: `{APP_ORIGIN}/api/auth/callback/github`) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | No | Enables Google OAuth linking and sign-in for linked accounts (callback: `{APP_ORIGIN}/api/auth/callback/google`) |
| `ALLOW_UNAUTHENTICATED` | No | Set to `true` to allow first-time admin setup in production without `APP_ACCESS_CODE` (not recommended for public deployments) |

### 3. Initialize database schema

```bash
pnpm db:deploy
```

### 4. Start the dev server

```bash
pnpm dev
```

Open `http://127.0.0.1:5173` and follow the first-run admin setup. To test Passkeys locally, use `http://localhost:5173` consistently so credentials match the relying-party domain.

## Deploy to Vercel

1. Fork or import this repository into Vercel.
2. Configure PostgreSQL connections in Vercel. Use a pooled URL at runtime and preferably a direct `DIRECT_URL` for migrations.
3. Set `APP_ACCESS_CODE` (first setup), `BETTER_AUTH_SECRET` and `APP_ORIGIN`.
4. Vercel runs `pnpm build:vercel`. The application build, type checking, Biome and the regression suite must all pass before Production runs `prisma migrate deploy`. Failed checks or migrations stop the release.
5. Preview does not automatically migrate its database; run `pnpm db:deploy` for local or isolated test databases. Migrations must remain compatible with the previous deployed app. Vercel rollback does not revert database changes.

### Legacy upgrades (existing older databases only)

- Back up PostgreSQL first. For legacy authentication, use transitional commit `6f83390` to sign in with passwords and relink social accounts and passkeys. Confirm Better Auth sign-in before upgrading to the version that removes legacy auth structures.
- A database created via `db push` is baselined only if its schema exactly matches `0000_baseline`. If comparison fails, check `pnpm exec prisma migrate status` and reconcile drift instead of resetting the database. Empty databases receive all migrations in order.

## Service Configuration (Optional)

As an administrator, open **Account Settings (账号设置) → Service Configuration (服务配置)** and configure and test the services you need:

- **AMap**: Web Service Key for server-side POI search, reverse geocoding, weather and routing; optional JS API Key and security code for browser SDK search and geolocation. Without a key, search can use Nominatim or preset city coordinates, and route times are estimates.
- **Flight schedules**: Optional AirLabs or Aviationstack API Key. Results are scheduled times; confirm with the airline.
- **LLM model**: Configure the `base_url`, `api_key` and model of an OpenAI Responses API-compatible service (`/v1/models`, `/v1/responses`). The assistant requires streaming and function calling; structured receipt or train-ticket recognition requires JSON mode, and screenshot recognition requires image input.
- **Web search**: Add an optional [Baidu Qianfan Search API key](https://cloud.baidu.com/doc/qianfan/s/nmweljpt3) under LLM settings. Ask for guides, discover nearby events or check closures and reservations from the day menu. The assistant can also run these checks while filling gaps. Search terms may include cities, dates and attractions. Members share the quota, and a day check may use several searches. Follow source links to confirm details.
- **Jev decisions (System One)** use a separate [TypeSafe key](https://console.typesafe.ai/) under LLM settings. Jev defaults to `https://api.typesafe.ai/v1` and `jev-1.16.0`. You can enter a model name and an HTTPS base URL compatible with [System One](https://docs.typesafe.ai/api/system-one). TripMap appends `/systemone`. Re-enter or clear the key when changing the address. Members share the quota:
  - **Text capabilities (enabled automatically with a Jev key)**: bill classification and one-click reclassification (`Choice` + companion `Noul`), semantic bill duplicate/booking matching, batch POI candidate disambiguation (`BatchImportModal`, AI `proposeDayPlan`) and OSM fallback POI category refinement, cached daily schedule risk `Noul` checks (`StopRiskBadges`), web search/event/inspection `Noul + Score` triage (plus a zero-LLM quick inspection modal when Qianfan search + Jev are configured without an LLM), automatic public share note privacy scanning (local regex + `Noul`, warning-only), city cover candidate metadata `Score`, and receipt category calibration. Bills and matching send only scrubbed descriptions (URLs, emails and 6+ digit numbers removed, though names may remain); share privacy scans send up to 40 public notes.
  - **Experimental Image & Box mode (off by default)**: enabling the Danger-Zone toggle sends `TypeSafe-Danger-Zone-Images: true` (requires Jev 1.14+, degrades silently on error or unsupported gateways) for receipt pre-screening (`Images + Noul`), receipt amount/date verification with bounding-box overlays (`Images + Box + Noul`), and real-image city cover scoring (`Images + Noul + Score`).
- **Cover images**: Wikipedia / Wikimedia are tried first; optionally configure an Unsplash Access Key, with AMap POIs or a default placeholder as fallback.

Server-side keys are stored in the database; only configured flags and hints are returned to the client, except the JS key and security code needed by the browser's AMap SDK. Provider quotas and access terms depend on each provider.

## Security Notes

- This project uses an **invite-only account system**: the first visitor initializes the admin account (automatically adopting any legacy `default` workspace trips), and then generates one-time invite links for friends. Private trips are only accessible to authorized members; site members can join specific trips through collaboration invites.
- Supports **Passkeys (WebAuthn)**, **GitHub / Google OAuth**, password fallback, and admin-issued 24-hour one-time recovery links for forgotten passwords.
- Always set a strong `APP_ACCESS_CODE` before first production setup, and never commit `.env` / `.env.local` to version control.
- The image upload endpoint (`/api/upload`) stores images in the `UploadedFile` PostgreSQL table, with a 4 MiB binary limit per image. Direct reads require uploader or linked trip access. Private image responses are not cached; uploaded place-guide images included in a share are served through a controlled proxy rather than exposing `/uploads/*` directly.
- The backend uses shared PostgreSQL counters for per-IP fixed-window rate limiting to login, LLM, upload, config save and third-party API proxy endpoints (see `server/rateLimit.ts`). Global security headers are configured in `next.config.ts`; server-side handlers enforce API authorization and caching rules.
- Public shares retain routes, places and itinerary notes, but omit private fields such as actual expenses, booking records and linked accounts. Anyone with the link can view it; review notes and selected images before sharing.
- With AI enabled, relevant trip context and submitted text/images are sent to the configured LLM service. Avoid sharing unnecessary sensitive information. Before enabling telemetry, review whether sensitive share or invite URLs are excluded from collection.

## Scripts

```bash
pnpm dev        # Start Next.js dev server (including Route Handlers)
pnpm build      # Generate Prisma Client and build the Next.js app
pnpm start      # Run the local production build
pnpm typecheck  # Generate Next.js types and run TypeScript checks
pnpm test       # Run regression tests (node --test tests/*.test.mjs, Node 26.x)
pnpm test:e2e   # After pnpm build, run the workspace regression in local Chrome on port 5187 with an in-memory database
pnpm lint       # Lint code with Biome (biome lint .)
pnpm lint:fix   # Auto-fix fixable lint issues
pnpm verify     # Build → typecheck → lint → regression tests
pnpm db:deploy  # Apply committed database migrations
```

## Optional Useful Travelogue Integration

Set `USEFUL_TRAVELOGUE_API_URL` to the trusted, updated UsefulTravelogueServer API base URL ending in `/api/v1` (HTTPS in production; HTTP loopback only outside production). After applying the database migration, trip owners can open **Costs → 好用旅记**, explicitly generate a five-minute QR code, then ask the book owner to scan and confirm it in the WeChat mini program. Alternatively, use a one-time pairing code generated by the book owner. Once linked, manually sync confirmed itinerary stops. Both trips must have the same start and end dates.

The integration sends the trip name, dates, scheduled place names and addresses, GCJ-02 coordinates, time periods, HH:mm start times (only the start of an explicit time range) and daily order. It does not send private notes, bookings, images, expenses or travelers. Candidate places are excluded. Sync updates previously imported stops via stable IDs and never automatically deletes schedules in the mini program; removed stops need manual review. TripMap's standalone ledger remains unchanged.

The QR image is generated locally and contains only the short scanning code, never the private status credential or link bearer. A pending QR session can be resumed by reopening the dialog; closing the dialog stops polling without cancelling it. Cancel or complete a pending session before switching to the pairing-code fallback or deleting the trip. After expiry, resolve its final status; if the old endpoint is unavailable, only forget it locally after checking/revoking any remotely confirmed association in the mini program.

The credential is stored in a separate server-side table and is never part of shared, exported or cloned trip data. Protect database access. Unlinking preserves imported data. Revoke old links before changing the service URL: credentials are never sent to a changed endpoint. Unlink before deleting a connected trip.

Use `pnpm build && pnpm test:e2e:travelogue` for the local browser regression; it requires OpenSSL and Chrome (or `CHROMIUM_EXECUTABLE`) and uses only a fixture server and an isolated database.

## License

[AGPL-3.0](./LICENSE)
