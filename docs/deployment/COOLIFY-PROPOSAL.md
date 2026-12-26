# Deployment Proposal — Coolify + Docker (proposals only, NOT applied)

Target decided by owner: **Coolify with Dockerfile**, Supabase (staging → production).
Current `Dockerfile`/`nginx.conf` remain untouched until Stage 10.

## Why the current Docker build can ship a broken site

`.dockerignore` excludes `.env`; the builder stage has no `ARG`/`ENV` for
`VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY`; Vite inlines env at
**build time**, so Coolify runtime variables have no effect on the built JS.
`createClient(undefined, undefined)` throws → blank page. (Locally masked because
the tracked `.env` is cloned — now untracked, so this must be fixed properly.)

## Proposed Dockerfile changes (Stage 10)

```dockerfile
FROM node:20-alpine AS builder
WORKDIR /app
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
    VITE_SUPABASE_PUBLISHABLE_KEY=$VITE_SUPABASE_PUBLISHABLE_KEY
COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps
COPY . .
RUN npm run build   # build script gains tsc gate in Stage 8/10
# production stage unchanged (nginx:alpine)
```

Coolify config: pass the two `VITE_*` values as **build-time** variables
(Coolify: "Build Variables" / available at build). The publishable key is safe to
embed (public-by-design; RLS is the boundary) — never pass service-role keys to
the frontend build. Add `.git` to `.dockerignore`. Keep single lockfile (npm).

## Proposed nginx changes (Stage 10)

- Security headers on all responses:
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` (or CSP
  `frame-ancestors 'none'`), `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy: camera=(), microphone=(), geolocation=()`, HSTS at the
  TLS-terminating layer (Coolify/Traefik) — note if terminated there instead.
- CSP: start in report-only on staging, then enforce:
  `default-src 'self'; script-src 'self' https://www.googletagmanager.com;
  style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
  font-src https://fonts.gstatic.com; img-src 'self' data: https:;
  connect-src 'self' https://<project>.supabase.co https://n8n.<domain>;
  object-src 'none'; base-uri 'self'; frame-ancestors 'none'`
  (tune against staging; Framer Motion/GSAP don't need unsafe-eval with Vite build).
- `index.html`: `Cache-Control: no-cache` (add `location = /index.html` block);
  keep immutable caching only for hashed `/assets/`.
- SPA fallback retained. `/sitemap.xml` and `/robots.txt`: serve build-generated
  files (Stage 9) — remove stale `public/*` copies at build by generating fresh
  ones into `dist` (script in proposal, implemented Stage 9/10) — **or** nginx
  proxy to the public edge functions. Pick one in Stage 10; build-generated is
  preferred (no runtime dependency for crawlers).
- Redirects: `/n8n-automation` → 301 `/services/n8n-automation` (or reverse —
  pick canonical in Stage 9), `/work` stays a real route (Stage 8).

## Environment variables (complete list)

| Variable | Where | Secret? | Notes |
|---|---|---|---|
| `VITE_SUPABASE_URL` | build (Docker ARG) + local `.env` | no (public) | staging value for staging builds |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | build (ARG) + local `.env` | no (public-by-design) | anon/publishable only, never service-role |
| `VITE_N8N_WEBHOOK_URL` | **removed** | — | webhook URL moves server-side (`integration_settings`) |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Edge Function secrets (auto-provided by Supabase) | yes (service) | never in frontend/repo |
| `RESEND_API_KEY` | Edge secrets | yes | rotation + verified sender (owner) |
| `TURNSTILE_SECRET_KEY` | Edge secrets | yes | Siteverify secret for `submit-inquiry` (Stage 5 Option B) |
| `VITE_TURNSTILE_SITE_KEY` | build (ARG) + local `.env` | no (public site key) | widget rendering only; separate staging/production keys |
| `ADMIN_NOTIFICATION_EMAIL` | Edge secrets (or `integration_settings`) | yes (operational) | inquiry email recipient — never in public `site_content` |
| `RESEND_FROM` | Edge secrets/env | no | verified-domain sender, e.g. `Canvas Cartel <hello@canvascartel.in>` (owner confirms verification) |
| `ALLOWED_ORIGINS` | Edge env | no | comma-separated browser origins allowed to call `submit-inquiry` |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Edge secrets | yes | only if `gsc-indexing-status` kept |
| `INTERNAL_FUNCTION_SECRET` (new) | Edge secrets | yes | shared secret for email/webhook server-to-server calls |
| `NODE_ENV=production` | Coolify runtime (informational) | no | does not affect static bundle |

`.env.example` will be updated in Stage 1/10 to the two `VITE_*` frontend vars only.

## Backup & rollback runbook (Stage 2/10)

- **Before any production migration:** Supabase dashboard backup/snapshot +
  `pg_dump` schema export stored outside the repo (owner-verified). Record timestamp + row counts for `leads`, `job_applications`, `site_content`.
- **Staging first:** apply `docs/migrations-staging/` files in order to staging,
  run TEST-PLAN §3 matrix, then promote identical files (copied into
  `supabase/migrations/` with timestamps) to production only with owner approval.
- **Rollback:** migrations are additive (enum additions, new columns/tables/policies).
  Additive enum values cannot be removed in-place — rollback = revert app code to
  previous image tag + leave additive schema (harmless), or restore DB backup for
  destructive steps (none planned). App rollback = redeploy previous Coolify image tag.
- **Verification after promotion:** owner-approved single test inquiry through
  contact form, confirmed in admin, then annotated/deleted; deep-link reloads;
  sitemap/robots fetch; headers check (`curl -I`).

## Netlify artefacts
`public/_headers` and `public/netlify.toml` are inert on Coolify (and the toml is
in the wrong location even for Netlify). Stage 10: delete both (hosting decided),
after confirming nothing depends on them.
