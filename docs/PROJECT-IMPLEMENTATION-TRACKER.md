# Master Implementation Tracker

Statuses: Not started · In progress · Blocked · Implemented · Tested · Verified · Approved.
Evidence levels (never conflate): **S**tatic review · **T**ypeScript · **B**uild ·
**U**nit · **I**ntegration (staging) · **L**ive staging · **P**roduction. Nothing is
"Verified" below S/B/T until staging execution exists.

## Stage board

| Stage (master prompt) | Scope | Status | Evidence | Gate / blocker |
|---|---|---|---|---|
| 1 — Complete audit | Repo/DB/API/admin/security/perf/SEO/deploy audit re-verified against source | **Implemented** (docs) | S+T+B: tsc 38 errors (4 dead files only), eslint 7e/10w, build OK (2,068 KB chunk), npm audit 2C/19H/7M, live anon read-only checks | Re-run fully at Stage 3 start against exported schema |
| 2 — Infrastructure & security prerequisites | Staging project, prod backup+restore check, Coolify/n8n rotations, admin+role verification, Resend verification, staging env | **Blocked** (staging instance verified; owner decisions: staging backup N/R — fresh DB; prod backup deferred, not blocking staging prep, still required before prod promotion) | L(read-only): staging health 200 empty DB; production cloud health 200, 15 sections; hosts differ; staging env gitignored; Resend DNS records present; token sweep clean in tree | Remaining: fill `.env.staging.db.local` (staging DB creds), prod backup+restore evidence, Coolify/n8n rotations, admin verification, Resend dashboard confirm, explicit SQL-execution approval |
| 3 — Live schema comparison & staging migrations | Export live+staging schema, diff, apply 001→002→003→004→005→006→008→009 (+010 later) staging-only | **Tested** (staging) | L: 21/21 applied+verified one-per-invocation (CLI 3.8.0, B12 via approved repair); final audit clean (21 history, 11 tables RLS-all, RPC EXECUTE svc-only, REST anon denied); prod unchanged (15 sections). See STAGING-EXECUTION-FINAL-REPORT.md | Prod schema export deferred with prod backup (promotion gate); 010 at Stage 8 |
| 4 — AuthN/Z & admin security | Real server-side roles, route/API protection, signup policy, session hardening | **Tested** (staging) | L+T+B: DB-backed isAdmin, enforced ProtectedRoute, login-only UI; staging admin/user sign-ins, role visibility, leads admin5/user0 proven; tsc 0 new errors | Browser logout/expiry UI test pending (Stage 12); prod signup-disable at promotion |
| 5 — Inquiry system (Option B v2) | Edge Fn (limiter+validation+honeypot) → RPC → n8n webhook (env+secret) / Resend → outbox | **Blocked** (DB layer tested; Edge deploy pending) | L: RPC/limiter/outbox/honeypot/dedup/rate-limit EXECUTE-denies passed on staging + cleaned; Turnstile fully removed (code/env/Dockerfile/builds 0 refs); browser webhook paths deleted; builds separated sslip=15/0 supabase.co | Owner: N8N_WEBHOOK_URL (staging test workflow) into local edge file + Coolify edge env (secret already generated locally — copy exact), Resend trio, ALLOWED_ORIGINS→Coolify, deploy submit-inquiry to staging (Studio/volume after §4 inspection) |
| 6 — Notification processor | pg_cron/pg_net/secret fn, SKIP LOCKED, backoff, dead-letter | **Not started** (spec: ARCH §3b) | S | Extension availability unverified until staging |
| 7 — Secret migration | integration_settings cutover, legacy strip, bundle scans | **Blocked** (inventory ready) | S: SECRET-CONSUMERS.md (13 consumers) | Needs Stages 3/5; legacy strip gate §1.11 |
| 8 — Admin dashboard completion | All 20 routes CRUD/search/filter/pagination/states + **Link Preview Manager** (`/admin/link-previews`) | **Blocked** (mapping + LP design ready) | S | Needs Stages 3–5, 7 |
| 9 — Repair existing features | QuoteCalculator, Quiz, PackageBuilder, Blog, forms | **Blocked** (specs ready) | S+T: QuoteCalculator/MetaTags/Preloader/LeadForm syntax errors | Needs staging inquiry path (Stage 5) |
| 10 — SEO & quality | Prerendered metadata (Link Preview integration), sitemap/robots, schema, headings, alt, noindex admin | **Blocked** (design ready) | S+B | Needs LP table (010) + prerender build step |
| 11 — Performance & accessibility | Code-split, dep diet (28 audit vulns), fonts/images, LCP/CLS, a11y pass | **Not started** (baseline measured: 510 KB gzip JS) | B | Can start on staging build |
| 12 — Complete testing | Build/tsc/lint/audit gates, unit/integration/E2E/security/functional | **In progress** (plan ready, gates measured at baseline) | TEST-PLAN.md | Harness lands Stage 3 |
| 13 — Production preparation | Dockerfile build-args, nginx headers/CSP, env checklist, rollback/smoke/monitoring | **In progress** | B: Dockerfile ARG build-vars + nginx security headers/index-no-cache applied & build passes; clean repo pushed to private https://github.com/anshuav2000-web/canvascartel (HEAD 6771291, secret-scanned, no .env, replaced older Nov snapshot history); domain currently at 185.158.133.1 (not Coolify server) — cutover gated. **Decision A (owner): Supabase Cloud stays production; self-hosted remains staging-only. Promotion plan: docs/deployment/PRODUCTION-PROMOTION-PLAN.md** | Owner: gh auth login → repo push; Coolify app via UI (temp URL, cloud env); edge secrets; prod backup+migrations+function deploy approvals; DNS cutover approval |
| 14 — Final admin quality review | Consistency, states, dialogs, no placeholder controls | **Not started** | — | After Stage 8 |

## Stage 1 re-verification (this session, against actual source)
- Confirmed: `useAuth.tsx:25` hardcoded admin; `ProtectedRoute` has 0 `isAdmin` references; all 8 edge functions `verify_jwt=false`; fake-data fallbacks in `LeadTable.tsx:55`, `DashboardStats.tsx:15`, `Leads.tsx:66,97`; tsc 38 errors confined to QuoteCalculator (22), MetaTags (6), Preloader (6), LeadForm (4) — all dead/unrouted; build passes only because `vite build` skips typecheck.
- npm audit (fresh): **2 critical, 19 high, 7 moderate** (28 total) — dependency remediation is Stage 11 scope; details to be triaged by package at staging before any dependency changes.
- Live DB (read-only anon, earlier session): schema drift vs repo confirmed (extra sections, numeric service IDs 1–6+timestamp, webhook secret readable). Re-export required Stage 3 — treated as *staging-verification item*, not re-confirmed this session.
- Blog determination: intended "Blog & Insights", unfinished (no route/detail/CMS) → preserve + complete (Stage 9), per owner decision.

## Exact owner blockers (Stage 2 gate)
1. Create separate Supabase **staging** project; provide its URL + publishable key via local `.env` files (never chat).
2. Take/verify **production backup** (dashboard backup or dump); confirm restore procedure.
3. **Rotate** Coolify API token (in git history since initial commit) and **n8n webhook URL** (was publicly readable).
4. Verify Supabase **admin account + `user_roles` admin row** in dashboard (signup stays enabled until done).
5. Confirm **Resend** domain verification (SPF/DKIM) + approved sender.
6. Explicitly **authorize staging execution** when 1–5 are ready (staging approval ≠ production approval).

## Changelog
- Stage 1 (repo-side containment): deleted 7 token-bearing scratch scripts, untracked `.env`, hardened `.gitignore`. Build re-verified.
- Preparation pack: docs/database, docs/api, docs/admin, docs/security, docs/testing, docs/deployment; migration drafts 001–010 + reviews; Stage-5 Option B architecture + draft function + secret-consumer trace; Link Preview design (docs/link-preview/DESIGN.md).
- Master tracker created (this file) per Part 19.
- Staging instance (owner-created Coolify Supabase) verified read-only; main `.env` restored to original cloud production values from git HEAD (owner had overwritten it with staging URL). No migrations executed; production untouched (15 sections intact).
- Pre-staging checks (read-only): prod anon surface locked (GET 404 on user_roles/leads/profiles/webhook_logs/job_applications; site_content public incl. webhook secret — rotation pending, sequenced per BACKUP-RESTORE-PROCEDURE §5); token sweep clean in current tree (history remains — rotation owner-side); Resend DNS present (SPF Resend include, DKIM key, DMARC quarantine — dashboard status owner-confirm); staging gateway services alive (auth 200, functions 404-probe, storage 400-probe). Backup/restore procedure documented, execution pending owner evidence.
- G1 staging inventory DONE via SSH tunnel (read-only tx): PG 17.11 @10.0.11.4 verified, public schema empty (0 tables/policies/functions), extensions pg_net+supabase_vault present, pg_cron available-not-installed, auth users 0, buckets 0, no supabase_migrations history. Report: docs/database/STAGING-DATABASE-INVENTORY.md. No DDL/SQL writes performed.
- Stage 3 staging migrations COMPLETE: 21/21 applied+verified one-per-invocation via CLI 3.8.0 (B12 via approved repair). Reports: STAGING-MIGRATION-LEDGER.md, STAGING-EXECUTION-FINAL-REPORT.md.
- Stage 4 implemented+tested on staging (DB-backed roles, enforced guard, login-only UI); Stage 5 DB layer tested, frontend wired to Edge Function (deploy pending secrets+owner server action). Report: docs/testing/STAGE-4-5-IMPLEMENTATION-REPORT.md.
- New private GitHub repo pushed (clean history, HEAD a5af1ab+tracker sync) and NEW Coolify app `canvascartel` deployed in Project CC_UPdate/production (Dockerfile, port 80) serving temp URL http://bmeum76reqhpex3cyapdgaxm.189.72.191.222.sslip.io with CLOUD production build vars (staging values corrected via API; bundle sslip=0, console 0 errors). Domain canvascartel.in NOT yet pointed (DNS still 185.158.133.1) — cutover gated. Decision A: cloud DB remains production; promotion plan in docs/deployment/PRODUCTION-PROMOTION-PLAN.md.
