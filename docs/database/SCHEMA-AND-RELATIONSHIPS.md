# Database Schema & Relationships

Source of truth used: `supabase/migrations/*.sql` (13 files, 2025-12-29 → 2026-02-04),
generated client types (`src/integrations/supabase/types.ts`), and read-only live
checks of public tables. **The live database has drifted beyond the repo** — treat
this document as the repo-known schema; Stage 2 must export the live schema
(`pg_dump --schema-only`) and diff before any migration is finalized.

## Entity-relationship diagram

```mermaid
erDiagram
    auth_users ||--o{ profiles : "id = auth user id (PK/FK)"
    auth_users ||--o{ user_roles : "user_id FK"
    auth_users ||--o{ site_content : "updated_by FK (nullable)"
    user_roles }o--|| app_role : "role enum: admin, user"

    job_openings ||--o{ job_applications : "PROPOSED job_opening_id FK (currently free-text position)"
    leads ||--|| lead_status : "status enum: new, in_progress, closed"
    job_applications ||--o{ storage_resumes : "resume_url = storage path (no FK, app-level link)"

    profiles {
        uuid id PK
        text email
        text full_name
        timestamptz created_at
        timestamptz updated_at
    }
    user_roles {
        uuid id PK
        uuid user_id FK-UNIQUE-with-role
        app_role role
        timestamptz created_at
    }
    leads {
        uuid id PK
        text name
        text email
        text phone
        text company
        text service
        text budget
        text message
        lead_status status
        text notes
        timestamptz created_at
        timestamptz updated_at
    }
    site_content {
        uuid id PK
        text section "UNIQUE — CMS section key"
        jsonb content "unvalidated document"
        uuid updated_by FK
        timestamptz updated_at
    }
    webhook_logs {
        uuid id PK
        text webhook_url
        text http_method
        jsonb payload "full PII payload — see remediation"
        int response_status
        text response_body
        bool success
        text error_message
        text page_url
        timestamptz created_at
    }
    job_applications {
        uuid id PK
        text name
        text email
        text phone
        text position "free text — no FK today"
        text experience
        text resume_url "storage path in resumes bucket"
        text cover_letter
        text linkedin_url
        text portfolio_url
        text status "UNCONSTRAINED text today"
        timestamptz created_at
        timestamptz updated_at
    }
    job_openings {
        uuid id PK
        text title
        text department
        text location
        text type
        text experience
        text description
        text[] requirements
        text[] responsibilities
        text salary_range
        bool is_active
        int sort_order
        timestamptz created_at
        timestamptz updated_at
    }
```

## Tables — repo-known definition

### `profiles`
PK `id` FK→`auth.users` ON DELETE CASCADE. `email`, `full_name` nullable.
Created by trigger `handle_new_user()` on auth signup (profile only — **no role row**).
`updated_at` trigger present. RLS: owner SELECT/UPDATE (`auth.uid()=id`), admin SELECT all.
Gap: UPDATE policy has no `WITH CHECK` (id could theoretically be mutated); no email-sync trigger on auth email change.

### `user_roles`
`UNIQUE(user_id, role)`, FK→`auth.users` CASCADE. Role enum `admin|user`.
RLS: own-row SELECT; admin (`has_role`) FOR ALL.
**Critical gap: no code path ever inserts a row** (not the signup trigger, not the frontend, no seed). This is the root disconnect between the admin UI and RLS.

### `has_role(_user_id, _role)` (security definer, STABLE)
Returns EXISTS on `user_roles`. Second migration restricts cross-user checks unless
`current_setting('role')` is `postgres|service_role`. Works for own-user checks via
PostgREST; fragile under nonstandard roles — Stage 4 keeps the function but regression-tests all four caller roles.

### `leads` (the inquiry table — all sources: contact, quiz, package builder, quote, newsletter)
`name/email/message NOT NULL`; `phone/company/service/budget/notes` nullable TEXT;
`status lead_status DEFAULT 'new'` (`new|in_progress|closed`); `updated_at` trigger.
RLS: anon+authenticated INSERT `WITH CHECK (true)`; admin SELECT/UPDATE via `has_role`.
Gaps: **no DELETE policy** (admin UI offers delete → fails), no CHECK constraints
(lengths/format), no `source`/`page_url`/UTM columns (cannot tell which form a lead came from), `budget` free-text (mixed formats: `₹50,000`, labels, numbers), only 3 statuses vs approved 6, no dedup, no `status_changed_at/by`, no indexes beyond PK.

### `site_content` (CMS document store)
`section TEXT UNIQUE`, `content JSONB`, `updated_by` FK→auth.users, `updated_at` trigger.
RLS: **public SELECT `USING (true)`**; admin (`has_role`) FOR ALL.
Code-known sections: `branding, homepage, services, about, contact, portfolio, seo,
header-footer, popup-offer, loading-page, webhook_settings, career_settings, robots, sitemap`.
Live-only sections (not read by this codebase): `custom_package_builder, wa_suppressions, wa-automation`.
Gaps: (1) public read exposes secrets inside `webhook_settings.webhookUrl` and
`career_settings` (admin email + webhook) — **verified live with anon key**;
(2) JSONB unvalidated — a malformed section crashes frontend render (e.g. `.map`/`.slice` on missing fields); (3) frontend never sets `updated_by`; (4) no versioning/history — one bad save overwrites live content.

### `webhook_logs`
Append-only log written by `send-webhook` edge function (service-role). RLS: admin SELECT/DELETE; **anon INSERT `WITH CHECK (true)`** (poisonable). Payload stores full lead PII indefinitely; webhook URL stored in clear. No `updated_at`.

### `job_applications`
All TEXT; `status TEXT DEFAULT 'new'` **unconstrained** (UI uses new/reviewing/shortlisted/rejected/hired — DB accepts anything). RLS: anon INSERT true; admin SELECT/UPDATE (inline EXISTS on `user_roles`, not `has_role` — style inconsistency). `updated_at` trigger. Gaps: no CHECK on status, no FK to `job_openings` (`position` free text — renames orphan applications), `resume_url` is a bare storage path.

### `job_openings`
Public SELECT where `is_active=true`; admin all-CRUD via `has_role`; `updated_at` trigger.
Live check: 0 openings visible to anon (none active, or empty — verify in Stage 2).
Gap: unique title not enforced; `sort_order` manual.

## Storage buckets

| Bucket | Visibility | Repo policies | Gaps |
|---|---|---|---|
| `portfolio` | public | public SELECT; admin INSERT/UPDATE/DELETE via `has_role` | Blocked for admins lacking `user_roles` row (same root cause) |
| `site-assets` | public | public SELECT; admin write via `has_role` | Same; holds logos/favicons/OG images referenced by hardcoded URLs in `index.html` |
| `resumes` | **private** | anon INSERT any path (bucket limits: 5 MB, pdf/doc/docx); admin SELECT via role EXISTS | Anon can fill storage with arbitrary paths; no per-application path convention enforced; delete policy: none (orphans when insert fails after upload) |

## Functions & triggers (repo-known)

- `handle_new_user()` — profile insert on signup (role insert proposed, migration 002).
- `update_updated_at_column()` — sets `NEW.updated_at=now()`, `search_path=''` (good).
- Triggers on: profiles, leads, site_content, job_applications, job_openings (updated_at).
- `has_role()` — see above. Exposed via RPC; generated types list it under Functions.

## Indexes (repo-known)

PKs everywhere; `UNIQUE site_content(section)`; `UNIQUE user_roles(user_id, role)`.
**Missing:** `leads(created_at DESC)`, `leads(status, created_at DESC)`, `leads(email)`,
`job_applications(created_at DESC)`, `job_applications(status)`, `webhook_logs(created_at DESC)`,
`job_openings(is_active, sort_order)`.

## Live-DB drift (must resolve in Stage 2)

1. Live `site_content` has 15 sections; 3 are unknown to this codebase (`wa-automation`,
   `wa_suppressions`, `custom_package_builder`) and 2 code-known sections (`homepage`, `about`) have **no live row** (frontend falls back to code defaults).
2. Live `branding.updated_at` is months after the last repo migration — production was edited after the last committed migration.
3. Generated `types.ts` shows `Relationships: []` for every table despite real FKs to `auth.users` — stale generation. Regenerate from the exported schema in Stage 2.
4. Unknown from anon access: actual `user_roles` contents, Auth settings, Edge Function
   secrets (`RESEND_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON`), RLS state of tables not in
   migrations. All must be inventoried in Stage 2 with owner-provided access.

## Proposed target changes (drafts in `docs/migrations-staging/`)

- Lead status enum → `new, pending, contacted, qualified, converted, closed` (+ legacy `in_progress` retained; UI maps it to *Contacted*; optional data migration in a later file).
- `leads`: `source`, `page_url`, length/format CHECKs, `status_changed_at/by`, `deleted_at`, indexes.
- New `integration_settings` (admin-SELECT, service-role-write) for webhook URLs/admin emails; secrets removed from public `site_content`.
- `submit_inquiry()` RPC as the only anon write path (validation, honeypot, rate-limit/dedup); direct anon INSERT revoked after cutover.
- `job_applications`: status CHECK, `job_opening_id` FK (nullable, backfilled by title match).
- `webhook_logs`: anon INSERT policy dropped (service-role only); payload minimisation.
- `profiles` UPDATE `WITH CHECK`; `handle_new_user` also inserts `user` role row.
- Audit: `status_changed_at/by` on leads + `updated_by` actually populated on `site_content` (frontend fix + optional trigger default to `auth.uid()`).
