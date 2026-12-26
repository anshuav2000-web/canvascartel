# Canvas Cartel — Implementation Preparation Pack

Status: **preparation only.** Nothing in `docs/migrations-staging/` has been applied.
No production data has been modified, signup has not been disabled, authentication
behavior is unchanged, and nothing has been deployed.

## Gate status (external prerequisites — owner-handled)

| Prerequisite | Status |
|---|---|
| Coolify hosting (Docker) | ✅ Decided by owner |
| Database (Supabase) | ✅ Decided by owner |
| Staging Supabase project | ⏳ Owner setting up — migrations must pass there first |
| Production DB backup | ⏳ Owner handling |
| Coolify token rotation | ⏳ Owner handling (repo-side containment done: scripts deleted, `.env` untracked) |
| n8n webhook URL rotation | ⏳ Owner handling (URL was publicly readable via `site_content`) |
| Admin user + `user_roles` verification | ⏳ Owner handling — **do not disable signup until verified** |
| Resend verified company-domain sender | ⏳ Owner to confirm SPF/DKIM + sender address |

## Owner decisions (recorded)

- Preserve existing design/branding; fix functionality, architecture, security, reliability.
- Quiz: keep and repair. PackageBuilder: keep and repair. QuoteCalculator: keep, audit then repair.
- Blog: preserve (determined intended — see `admin/ROUTE-FEATURE-MAPPING.md` §Blog). Do not delete.
- Lead statuses: `new, pending, contacted, qualified, converted, closed`; handle legacy `in_progress` safely.
- Theme toggle: keep, dark mode default.
- Resend: verified company-domain sender; do not assume verification is complete.

## Contents

- `database/SCHEMA-AND-RELATIONSHIPS.md` — tables, columns, constraints, indexes, RLS, storage, ER diagram, live-DB drift.
- `database/FEATURE-DATA-MAPPING.md` — every frontend feature → table/RPC/bucket → policy → role.
- `api/API-INVENTORY.md` — every PostgREST/RPC/Storage/Edge-Function endpoint: purpose, auth, validation, DB ops, responses, errors (current vs target).
- `api/AUTHORIZATION-MATRIX.md` — anon vs authenticated vs admin vs service_role, current vs target.
- `admin/ROUTE-FEATURE-MAPPING.md` — all 20 admin routes mapped to features, backends, and known defects.
- `security/REMEDIATION-CHECKLIST.md` — OWASP-mapped security checklist with status.
- `testing/TEST-PLAN.md` — automated regression plan (staging-only execution).
- `deployment/COOLIFY-PROPOSAL.md` — Dockerfile/nginx/env proposals (not applied) + backup/rollback runbook.
- `migrations-staging/` — draft SQL for staging review. **Do not apply to production until staging passes and owner approves.**
- `stage5-inquiry/` — Option B inquiry architecture (Turnstile Edge Function draft, secret-consumer trace, acceptance checks). Static preparation only — not deployed.

## Staged implementation order (after prerequisites verify)

1. Credential containment & environment security (repo side done; rotations owner-side)
2. Database backup & staging preparation
3. Authentication & authorization
4. Database architecture & migrations (staging → tests → production approval)
5. Inquiry & lead management
6. Edge Functions & API security
7. Admin panel repairs
8. Frontend functionality & routes
9. SEO & performance
10. Production deployment & regression testing

After each stage: changes made, files modified, tests executed, results, remaining
issues, approval required for next stage.
