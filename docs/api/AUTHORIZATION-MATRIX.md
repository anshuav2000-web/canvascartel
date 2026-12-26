# Authorization Matrix (current vs target)

Roles: **A** anonymous (anon key only) · **U** authenticated non-admin ·
**D** authenticated admin (`user_roles.role='admin'`) · **S** service_role (server only).
✓ allowed · ✗ denied · ⚠ allowed but should not be · — n/a.

## Current state (verified from migrations + code)

| Resource / action | A | U | D | S | Notes |
|---|---|---|---|---|---|
| `site_content` SELECT (all sections incl. secrets) | ✓ ⚠ | ✓ ⚠ | ✓ | ✓ | Public policy `USING(true)` exposes `webhook_settings`/`career_settings` secrets to anon (live-verified) |
| `site_content` INSERT/UPDATE/DELETE | ✗ | ✗ (0-row silent in UI) | ✓ | ✓ | Admin **without** a `user_roles` row is treated as U here — the core lockout |
| `leads` INSERT | ✓ ⚠ | ✓ ⚠ | ✓ | ✓ | `WITH CHECK(true)` — unlimited unauthenticated spam |
| `leads` SELECT | ✗ (returns []) | ✗ (returns []) | ✓ | ✓ | RLS filters silently; UI replaces [] with fake rows |
| `leads` UPDATE (status/notes) | ✗ | ✗ (0 rows, UI says success) | ✓ | ✓ | |
| `leads` DELETE | ✗ | ✗ | **✗ (no policy)** | ✓ | Admin UI delete always fails |
| `job_applications` INSERT | ✓ ⚠ | ✓ | ✓ | ✓ | `true`, no validation |
| `job_applications` SELECT/UPDATE | ✗ | ✗ | ✓ | ✓ | Inline EXISTS policy |
| `job_openings` SELECT active | ✓ | ✓ | ✓ | ✓ | |
| `job_openings` SELECT inactive / CRUD | ✗ | ✗ | ✓ | ✓ | |
| `job_openings` INSERT/UPDATE/DELETE | ✗ | ✗ | ✓ | ✓ | |
| `webhook_logs` SELECT/DELETE | ✗ | ✗ | ✓ | ✓ | |
| `webhook_logs` INSERT | ✓ ⚠ | ✓ ⚠ | ✓ | ✓ | Anyone can poison logs |
| `profiles` SELECT (own / all) | ✗ | own ✓ / all ✗ | ✓ / ✓ | ✓ | |
| `profiles` UPDATE | ✗ | own ✓ (no WITH CHECK ⚠) | ✓ | ✓ | |
| `user_roles` SELECT (own / all) | ✗ | own ✓ / all ✗ | ✓ / ✓ | ✓ | Frontend never reads own row (uses hardcoded true) |
| `user_roles` INSERT/UPDATE/DELETE | ✗ | ✗ | ✓ | ✓ | No UI/flow uses this |
| Storage `portfolio`/`site-assets` SELECT | ✓ (public bucket) | ✓ | ✓ | ✓ | |
| Storage `portfolio`/`site-assets` write | ✗ | ✗ | ✓ | ✓ | |
| Storage `resumes` INSERT | ✓ ⚠ any path | ✓ | ✓ | ✓ | Bucket mime/size limits apply |
| Storage `resumes` SELECT/download | ✗ | ✗ | ✓ | ✓ | |
| RPC `has_role` | limited | own ✓ | own ✓ | ✓ | Cross-user guard inside function |
| Edge: `send-webhook` | ✓ ⚠ **SSRF** | ✓ ⚠ | ✓ | ✓ | `verify_jwt=false`, caller URL |
| Edge: `send-lead-notification` | ✓ ⚠ **email relay** | ✓ ⚠ | ✓ | ✓ | Caller picks recipients/content |
| Edge: `send-application-notification` | ✓ ⚠ **email relay** | ✓ ⚠ | ✓ | ✓ | Same |
| Edge: `generate-sitemap` / `generate-robots` | ✓ (intended public) | ✓ | ✓ | ✓ | Only broken part is domain wiring on Docker |
| Edge: `analyze-seo` | ✓ ⚠ invoke | ✓ ⚠ | ✓ | ✓ | Write silently fails (anon key) |
| Edge: `ping-search-engines` | ✓ ⚠ invoke | ✓ ⚠ | ✓ | ✓ | Same |
| Edge: `gsc-indexing-status` | ✓ ⚠ invoke | ✓ ⚠ | ✓ | ✓ | Burns Google API quota if secret set |
| Auth `signUp` (create account) | ✓ ⚠ | — | — | — | Open until owner verifies admin, then disable |
| Admin UI routes (`/admin/*`) | →`/auth` | **✓ (bug: any user)** | ✓ | — | `ProtectedRoute` ignores `isAdmin`; `useAuth` hardcodes `isAdmin=true` |
| Public pages/content reads | ✓ | ✓ | ✓ | ✓ | |

## Target state (after staging verification)

| Resource / action | A | U | D | S | Change |
|---|---|---|---|---|---|
| `site_content` SELECT (public sections only) | ✓ | ✓ | ✓ | ✓ | Move secrets out; public sections remain public |
| `integration_settings` SELECT | ✗ | ✗ | ✓ | ✓ | New table, no anon policy |
| `integration_settings` write | ✗ | ✗ | ✗ (S only) | ✓ | Secrets managed server-side/settings UI via edge fn |
| `leads` INSERT (table) | ✗ | ✗ | ✗ | ✓ | Revoked; intake only via `submit-inquiry` Edge Function (Turnstile-verified) → `submit_inquiry` RPC (EXECUTE: **service_role only**) |
| RPC `submit_inquiry` EXECUTE | ✗ | ✗ | ✗ | ✓ | Browser roles cannot bypass the Edge Function (Option B, owner-approved) |
| Edge `submit-inquiry` (POST) | ✓ with valid Turnstile token only | ✓ with token | ✓ with token | ✓ | Public-by-necessity endpoint; acceptance gated by Siteverify + RPC validation/rate-limit |
| `leads` SELECT/UPDATE | ✗ | ✗ | ✓ | ✓ | Unchanged |
| `leads` DELETE (soft) | ✗ | ✗ | ✓ | ✓ | New policy setting `deleted_at` |
| `webhook_logs` INSERT | ✗ | ✗ | ✗ | ✓ | Anon policy dropped |
| `job_applications` INSERT | ✓ (validated by DB CHECKs) | ✓ | ✓ | ✓ | Direct insert retained initially; CHECK constraints added |
| Edge: `send-webhook` | ✗ | ✗ | ✓ (test) | ✓ (secret) | `verify_jwt=true` + role/secret check; URL server-side |
| Edge: email notifications | ✗ | ✗ | ✗ | ✓ (secret) | Browser never calls; triggered post-insert server-side |
| Edge: `analyze-seo`/`ping`/`gsc` | ✗ | ✗ | ✓ | ✓ | `verify_jwt=true` + admin claim check |
| Edge: `generate-sitemap`/`robots` | ✓ | ✓ | ✓ | ✓ | Remain public (content is public) |
| Auth `signUp` | ✗ **after admin verified** | — | — | — | Owner-gated step; never before bootstrap |
| Admin UI routes | →`/auth` | →403/sign-out prompt | ✓ | — | Real `isAdmin` from `user_roles` |

## Regression tests required per cell-change

For every row whose target differs from current, TEST-PLAN.md §3 (authorization
tests) must pass on staging as A, U, and D before production promotion.
