# ApplyPipe — agent guide

ApplyPipe is a self-hosted job pipeline: scrape or paste roles, filter and track them, generate cover letters (OpenRouter), and manage work through a SQLite-backed queue. The stack is **Express + TypeScript** (`src/`), **Svelte 5 + Vite** (`frontend/`), and optional CLI entrypoints (`scraper.ts`, `pollWorker.ts`, `checkDb.ts`).

## How to run

- `npm run dev` — API, queue worker, and frontend (concurrently).
- `npm run scrape` — run job search for all users (CLI).
- Config via `.env` (see `.env.example`): `DB_PATH`, `OPENROUTER_*`, `ADZUNA_*`, `PORT`, `FRONTEND_DIST`.

## Architecture (keep it this way)

| Layer | Role |
|-------|------|
| `src/app.ts` | Wire middleware, DB, services, routes, static frontend. No business logic. |
| `src/routes/*` | HTTP: validate input, call services, map status codes. Thin. |
| `src/services/*` | Domain logic and SQL for one concern (jobs, queue, auth, search, AI, profile). |
| `src/middleware/*` | Cross-cutting HTTP (e.g. auth). |
| `src/db/database.ts` | Schema/migrations; `src/db/query.ts` — promisified `run` / `get` / `all`. |
| `src/scraper/sources/*` | One file per ATS/API source; implement `JobScraper` from `scraper/types.ts`. |
| `src/scraper/scraperProducer.ts` | Orchestrate scrapers → queue. |
| `src/pollWorker.ts` | Lease queue items; dispatch by `job_data.type` (`search`, `cover_letter`, legacy). |
| `frontend/src/components/*` | UI pieces; `frontend/src/lib/api.ts` — typed HTTP client + normalization. |

**Dependency injection style:** factories `createXService(db, …)` and `createXRoutes(…)` return plain objects or Express routers. Pass `sqlite3.Database` and config in; don’t hide globals in services.

**Queue:** Long work (search, cover letter, legacy manual ingest) is enqueued and processed by `pollWorker.ts`, not in request handlers.

## Coding principles (non-negotiable)

1. **SRP & KISS** — One reason to change per module. Prefer obvious flow over clever abstractions.
2. **Small, modular files** — Split when a file mixes concerns (e.g. route parsing vs persistence). New scrapers, handlers, or reusable helpers get their own module when it keeps callers simple.
3. **DRY** — If the same logic appears twice, extract once to a shared helper or service method. Don’t copy-paste validation, SQLite error checks, or JSON field normalization.
4. **Comments** — Code should read without narration. Comment only non-obvious rules (rate limits, queue semantics, deployment constraints, external API quirks).
5. **No attribution spam** — Do not add `Co-authored-by: Cursor` (or similar) to commits, PRs, or file headers.

## Commit messages

Keep them **short** (one line, ~72 characters when possible). Use **Conventional Commits** prefixes: `feat:`, `fix:`, `chore:`, `refactor:`, `docs:`.

- Subject only — no body unless the user asks for detail.
- Imperative mood, lowercase after the colon: `fix: reject duplicate job URLs`.
- Focus on **why** or user-visible outcome, not a file list.
- No `Co-authored-by` trailers.

## Conventions

- **TypeScript**, `commonjs` on the server; frontend is ESM (`frontend/`).
- **Naming:** `createGreenhouseScraper`, `createJobRoutes`, `createQueueService` — keep the pattern.
- **DB access:** use `run` / `get` / `all` from `db/query.ts`, not raw callbacks scattered in routes.
- **Errors:** routes return JSON `{ error: string }`; log with `utils/logger` (Winston). Worker calls `queueService.failJob` / `completeJob`.
- **Auth:** session cookie via `authService` + `requireAuth` on protected `/api/*` routes (not `/api/auth`).
- **API shape:** backend often uses snake_case in DB rows; services expose camelCase DTOs where the frontend expects it (`JobDto`, `normalizeJob` in the client).
- **Scrapers:** each source file exports `create*Scraper`; shared types in `scraper/types.ts`, HTML helpers in `scraper/html.ts`.
- **Frontend:** one component per UI area; keep API types and HTTP in `lib/api.ts` unless a call is truly local to one component.

## What not to do

- Don’t put SQL or OpenRouter calls directly in route handlers.
- Don’t grow `app.ts` or `pollWorker.ts` with new domain logic — add a service or a focused `handle*` function in a dedicated module if the worker gets heavy.
- Don’t add dependencies without a clear need.
- Don’t commit secrets (`.env`, keys). Don’t create git commits or PRs unless asked.

## Tests

No automated test suite yet (`npm test` is a stub). After meaningful changes, run `npm run dev` or the relevant script (`scrape`, `check`) and `cd frontend && npm run check` when touching the UI.

## Deployment note

Production can serve `frontend/dist` from Express (`FRONTEND_DIST` or default `frontend/dist`) for single-host setups (e.g. Raspberry Pi).