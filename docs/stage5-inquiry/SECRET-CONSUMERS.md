# Webhook / Integration Secret Consumers — Complete Trace

Acceptance check 4. Every current consumer of webhook URLs, notification
addresses, or integration secrets, where the value flows, and the target
server-side path. **Gate rule:** legacy public configuration (the
`site_content` key-strip commented in draft 003) may only be removed after
staging verification shows every row below is server-side (TEST-PLAN §1.11).

| # | Consumer (file) | Secret / value read | Flow today | Exposure | Target |
|---|---|---|---|---|---|
| 1 | `src/hooks/useWebhook.ts:25-58` | `VITE_N8N_WEBHOOK_URL` env, else `site_content/webhook_settings.webhookUrl` | **Browser** direct `fetch(webhookUrl)` with lead PII | URL world-readable (public SELECT, live-verified); anyone can POST fake leads | Deleted. `submit-inquiry` Edge Function reads `integration_settings` server-side |
| 2 | `src/pages/Contact.tsx:150,157-169` | webhook via #1; `adminNotificationEmail` from public `contact` section | Browser fetch + browser-chosen email recipient via public edge fn | Recipient/message fully caller-controlled | Browser sends only form fields (+Turnstile token) to `submit-inquiry`; recipient from server env/settings |
| 3 | `src/components/quiz/Quiz.tsx:172-187` | `VITE_N8N_WEBHOOK_URL` | Browser direct fetch (inactive live: env unset) | Same class as #1 if env set | Shared inquiry form via `submit-inquiry` (`source='quiz'`) |
| 4 | `src/components/forms/LeadForm.tsx:97,148-166` | via #1 | Browser direct fetch (component dead/unmounted) | Same | Component deleted (Stage 8); no consumer |
| 5 | `src/hooks/useCareerWebhook.ts:31-54` | `career_settings.webhookUrl` (public section) | Passes URL **from browser** into `send-webhook` edge fn | Caller-supplied URL reaches server fetcher (SSRF pattern) | Career submission server-side reads `integration_settings/career_settings`; browser sends payload only |
| 6 | `src/pages/Career.tsx:221-243` | `career_settings.adminEmail` → `send-application-notification` | Browser picks recipient; fn is public | Email relay | Server-side recipient (env/integration_settings); internal-secret fn or inline send |
| 7 | `src/pages/admin/WebhookSettings.tsx:145,150` (+ section read/write) | `webhook_settings.webhookUrl` | Admin browser reads secret from public section; **test = browser direct fetch** | Secret readable by anon; test bypasses server logging | Admin SELECT via `integration_settings` policy; test via admin-authenticated edge fn that fetches server-side and logs |
| 8 | `src/pages/admin/CareerSettings.tsx:91,96` | `career_settings.webhookUrl/adminEmail` | Same pattern as #7 | Same | Same as #7 |
| 9 | `src/pages/admin/Contact.tsx:303` | edits `contact.adminNotificationEmail` inside **public** section | Stored in world-readable row | Anyone can read/change-via-UI-value (change needs admin, read is public) | Move to `integration_settings` key `contact_notifications` (copy added to draft 003); settings UI writes via server path (Stage 6/7) |
| 10 | `supabase/functions/send-webhook/index.ts` | `webhookUrl` from caller JSON; service-role key for logging | Server fetches caller URL (SSRF) | Unauthenticated SSRF | URL only from `integration_settings`; caller supplies payload; auth/internal-secret gated |
| 11 | `supabase/functions/send-lead-notification/index.ts`, `send-application-notification/index.ts` | `adminEmail`, `email`, content from caller | Public email relay, raw HTML | Spam/phishing from company domain | Internal-secret only; recipients server-side; escaped templates; Resend error checked |
| 12 | `src/hooks/useSiteContent.ts:339` | hardcoded ngrok webhook URL as code default | Phantom endpoint when DB row unreadable | Dead endpoint could receive PII if tunnel revived by anyone | Default becomes empty string (Stage 5/7); no real URLs in code defaults |
| 13 | `CustomPackageBuilder.tsx`, `QuoteCalculator.tsx` | — none | No webhook/email consumers (verified) | — | Route through `submit-inquiry` (`source=custom_package` / `quote_calculator`) |

## Addendum — Architecture v2 (Turnstile removed, n8n server-side)
- Browser webhook paths **deleted**: `useWebhook.ts` removed (LeadForm no longer calls any webhook), Quiz env-fetch removed, ngrok code default emptied. Remaining browser-reachable consumer: `useCareerWebhook` still passes a settings URL into `send-webhook` (SSRF pattern) — hardened at Stage 6 (server-side settings read); flagged, not silently kept.
- `submit-inquiry` now reads `N8N_WEBHOOK_URL`/`N8N_WEBHOOK_SECRET` from Edge env only (never DB-public/browser), sends `X-Webhook-Secret` + idempotency key after persistence.
- Legacy production `site_content.webhook_settings` still holds the old URL (anon-readable, verified by host only) until the Stage-7 strip at promotion — frontend no longer reads it anywhere.

**Non-secrets (explicitly fine to stay public):** GA measurement ID and GSC
verification token in the `seo` section (public identifiers by design);
all other `site_content` display content.

**Verification before legacy removal (staging):** rows 1–12 re-grepped in the
staging codebase; anon PostgREST read of `integration_settings` denied;
anon read of stripped `site_content` sections shows no secret keys; browser
network capture during contact/quiz/career submits shows calls only to
Supabase (edge fn/RPC path), never to n8n directly; frontend bundle grep
contains no n8n host/ngrok URL.
