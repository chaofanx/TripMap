# TripMap · Travel Guide to Map Itinerary Planner

[English](./README.md) | [简体中文](./README.zh.md)

![TripMap Banner](./docs/images/hero.jpg)

A web app for travel in mainland China (single-city or multi-city trips) that turns travel guides into visual map itineraries. It supports 1–5 destination cities, AMap (GCJ-02) markers with route estimates, side-by-side hotel comparison, flight/high-speed rail info, optional AI-assisted planning, and PNG export of daily itineraries.

> **Scope**: Designed for **self-hosted invite-only circles** (multi-user accounts with isolated trips, invite-based collaboration, and sanitized public read-only sharing + shared site-wide map/AI keys managed by admins). Supports **Passkeys (Face ID / Touch ID / Windows Hello)**, **GitHub / Google OAuth**, password fallback, and one-time invite/recovery links.

## Features

![TripMap Map Workspace Overview](./docs/images/overview.jpg)

- **Multi-city trips (1–5 cities)**: Plan an in-depth single-city trip or a cross-city itinerary (e.g. Chaoshan, Southern Fujian, Northeast China, Northwestern Yunnan). Supports parallel POI search across cities, per-city map view switching, and cross-city high-speed rail / flight arcs.
- **Drag-and-drop scheduling with auto lines**: Candidate pool + day-by-day schedule (Day 1 / Day 2 ...). Reordering recalculates distance and travel time between adjacent stops (driving/taxi, transit, walking, high-speed rail/flight), plus a daily sightseeing-vs-commute intensity hint to keep your pace realistic.
- **Bulk place extraction from guides**: Paste single-city or cross-city guide text to extract place names in bulk and geocode them using city context. Includes 5 icon categories (attraction, hotel, airport/station, food, photo spot) and "must-go / backup" status.
- **Hotel comparison and budget**: Compare multiple candidate hotels on the same map with 1km / 3km / 5km distance rings, record multi-night stays, hotel switches and luggage storage notes, set a hotel as the day's start/end point in one click, and estimate accommodation, transport and ticket budgets.
- **Flight and train lookup**: Look up flight schedules by flight number (optional AirLabs / Aviationstack) and train numbers, and attach them to trip start/end or cross-city stops.
- **AI assistant (optional)**: Connect an LLM service compatible with the OpenAI Responses API. One assistant panel serves every page of a trip and keeps the conversation while you switch pages; it reads the page you are on, can open other pages, fills gaps in a day, re-plans the rest of a day (Plan B), extracts places/transport/bookings from guides or screenshots and drafts checklists. Every change appears as a preview card and is written only after you confirm it.
- **Sharing, export, and mobile view**: Share a sanitized public read-only link (`/s/:token`) or export daily itineraries as a long PNG image, Markdown text, or JSON backup/import. On mobile devices the app provides a dedicated bottom-tab workspace supporting schedule editing, map picking, expense tracking, transports, bookings, and checklists synced with `/trip/:id/:section` URLs.

## Tech Stack

- **Frontend**: React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + React Router 8 + HeroUI v3 + Lucide + Zod + Leaflet (AMap tiles / official JS API loader) + `html-to-image`
- **Backend**: Shared Hono 5 / Node HTTP handler layer (mounted both as Vite dev middleware and as the Vercel Serverless Function `api/index.ts`), with Better Auth, Zod request validation, cookie parsing via `cookie`, the OpenAI Node SDK, and built-in IP-based rate limiting
- **Database**: PostgreSQL + Prisma 7 (`prisma-client` generator + `@prisma/adapter-pg`), storing trips, system config and uploaded screenshots
- **Code quality**: TypeScript + Biome (lint, `biome.json`)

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

Copy `.env.example` to `.env.local` and fill in your database connection string and access code:

```bash
cp .env.example .env.local
```

Environment variables:

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `DATABASE_URL_POOLED` | No | Pooled connection URL (preferred in serverless environments) |
| `APP_ACCESS_CODE` | Required in production (first setup) | Initial setup secret verified once when creating the first admin account (prevents strangers from claiming a fresh deployment) |
| `BETTER_AUTH_SECRET` | Required in production | Generate once with `openssl rand -hex 32` and share across instances. Local sessions expire on restart if omitted |
| `APP_ORIGIN` | Set in production | Public origin for request validation, OAuth and Passkeys. Vercel can fall back to the deployment domain |
| `WEBAUTHN_RP_ID` / `WEBAUTHN_RP_NAME` | No | Passkey Relying Party domain and display name (auto-derived from `APP_ORIGIN` / host if omitted) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | No | Enables GitHub OAuth sign-in / linking (callback: `{APP_ORIGIN}/api/auth/callback/github`) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | No | Enables Google OAuth sign-in / linking (callback: `{APP_ORIGIN}/api/auth/callback/google`) |
| `ALLOW_UNAUTHENTICATED` | No | Set to `true` to allow first-time admin setup in production without `APP_ACCESS_CODE` (not recommended for public deployments) |

### 3. Initialize database schema

```bash
pnpm db:deploy
```

### 4. Start the dev server

```bash
pnpm dev
```

Open `http://127.0.0.1:5173` in your browser.

## Deploy to Vercel

1. Fork or import this repository into Vercel.
2. Bind or fill in the PostgreSQL connection variables (`DATABASE_URL` / `DATABASE_URL_POOLED`) in the Vercel project.
3. Set `APP_ACCESS_CODE`, `BETTER_AUTH_SECRET` and `APP_ORIGIN`. When upgrading from legacy authentication, back up the database and use transitional release `6f83390` to sign in with passwords and relink social accounts and passkeys. Confirm all users can sign in through Better Auth before deploying this version and syncing the database. This version removes legacy auth tables and the old password field.
4. Vercel runs `pnpm build:vercel`. The application build, type checking, Biome and the regression suite must all pass before Production runs `prisma migrate deploy`. Failed checks or migrations stop the release.
5. Back up existing installations first. A database created with `db push` is baselined only if its schema exactly matches `0000_baseline`. If comparison fails, inspect `pnpm exec prisma migrate status` and reconcile drift before retrying. An empty database receives all migrations in order.
6. Run `pnpm db:deploy` for local or isolated test databases. Keep new migrations compatible with the previous app version. Rolling back Vercel does not revert the database.

## In-App API Key Settings (Optional but Recommended)

Open **"API 数据源"** (API Data Sources) at the top right of the app and configure the keys you need (all stored in your own database):

- **AMap (recommended)**:
  - **Web Service Key**: used server-side for accurate AMap POI search, reverse geocoding and driving/walking/transit route estimates (falls back to OpenStreetMap Nominatim if not configured).
  - **Web JS API Key + Security Key** (optional): used as a browser-side fallback for AMap JS SDK search and geolocation.
- **LLM (optional)**: Fill in the `base_url`, `api_key` and model name of an OpenAI Responses API-compatible service (`/v1/models`, `/v1/responses`) to enable the AI assistant. Choose a model that supports streaming and function calling; receipt and train-ticket recognition also use JSON mode (`text.format.type = json_object`). The `api_key` is stored only in the backend database and never returned in plain text to the frontend.
- **Flight lookup (optional)**: Fill in an AirLabs or Aviationstack free API key to fetch arrival/departure times and terminals from a flight number.

## Security Notes

- This project uses an **invite-only account system**: the first visitor initializes the admin account (automatically adopting any legacy `default` workspace trips), and then generates one-time invite links for friends. Trips are isolated per account while AMap/flight/LLM keys are configured once by admins and shared safely (non-admins cannot view or edit backend API keys).
- Supports **Passkeys (WebAuthn)**, **GitHub / Google OAuth**, password fallback, and admin-issued 24-hour one-time recovery links for forgotten passwords.
- Always set a strong `APP_ACCESS_CODE` before first production setup, and never commit `.env` / `.env.local` to version control.
- The image upload endpoint (`/api/upload`) stores images in the `UploadedFile` PostgreSQL table, with a 4 MiB binary limit per image. Direct reads require uploader or linked trip access. The app checks access online and keeps offline vouchers for up to 24 hours. Public read-only share endpoints (`/s/:token`) apply strict allowlist sanitization and never expose `/uploads/*` directly.
- The backend uses shared PostgreSQL counters for per-IP fixed-window rate limiting to login, LLM, upload, config save and third-party API proxy endpoints (see `server/rateLimit.ts`), and `vercel.json` plus API responses set CSP, HSTS, X-Frame-Options, X-Content-Type-Options and other security headers.

## Scripts

```bash
pnpm dev        # Start local dev server (with API middleware)
pnpm build      # Generate Prisma Client, type-check and build frontend bundle
pnpm typecheck  # TypeScript type-check only
pnpm test       # Run regression tests (node --test tests/*.test.mjs, Node 26.x)
pnpm test:e2e   # After pnpm build, run the workspace regression in local Chrome on port 5187 with an in-memory database
pnpm lint       # Lint code with Biome (biome lint .)
pnpm lint:fix   # Auto-fix fixable lint issues
pnpm verify     # Run deployment checks, tests and build
pnpm db:deploy  # Apply committed database migrations
```

## License

[AGPL-3.0](./LICENSE)
