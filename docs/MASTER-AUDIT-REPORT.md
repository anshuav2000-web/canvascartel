# Canvas Cartel — Master Audit & Repair Report

Date: 2026-12-27 · Commit: `a02543b` · Live asset: `assets/index-DHxXHb40.js`
Working copy: clean clone of `anshuav2000-web/canvascartel` (original dirty tree untouched).
Production deploy source (Coolify): `anshuav2000-web/canvascartel` `main`, app `canvascartel` (`bmeum76reqhpex3cyapdgaxm`), Docker, port 80, Traefik + Let's Encrypt.

## 1. Executive summary
Production site was reachable over HTTPS (DNS/SSL fixed in the preceding task: valid LE certs for `canvascartel.in` + `www`, HTTP→HTTPS redirects), but the `/projects` route crashed to a blank page, admin Leads showed fake demo data on error, several dead/broken components failed type-checking, the page loader had rotating orbit-ring animations, and auth/content queries could hang indefinitely (perceived infinite loading). All are fixed and deployed. Portfolio of 16 original projects was created and verified **on staging** (self-hosted Coolify Supabase); showing them on the live site requires the backend switch (owner server-terminal step, §13).

## 2. Root cause analysis
- **Blank /projects (critical):** `src/pages/Projects.tsx` rendered `<Button asChild>` with two children (text node + icon). Radix `Slot` requires exactly one element child (`React.Children.only` throws). With no error boundary, React unmounted the whole tree → black page. Same error spammed the console on other routes that reused the pattern correctly elsewhere — all other `asChild` usages audited and are single-child correct.
- **Perceived infinite loading:** (a) `useAuth` awaited a Supabase query *inside* `onAuthStateChange` (known supabase-js auth-lock deadlock pattern) with no timeout — `loading` could stay `true` forever behind `ProtectedRoute`'s spinner; (b) global QueryClient `staleTime: 0` + `refetchOnWindowFocus: true` (also in `useSiteContent`) caused refetch storms on every mount/focus; (c) no query timeouts anywhere. Fixed with deferred resolution + 8s fail-closed race in auth, 10s content-fetch race returning built-in defaults, 30s staleTime, focus-refetch off.
- **Loader duration trap:** PageLoader used raw CMS `duration` (currently 650 ms in prod DB, so not the active cause, but an unbounded CMS value could trap the UI). Now sanitized to 250–2500 ms.
- **Admin sidebar scroll:** already repaired in commit `0c8c409` (verified in code; independent scroll area, sticky header/footer, contrast fixes).
- **Integration failure (contact form):** frontend posts only to Edge Function `submit-inquiry`. On Supabase Cloud the function exists but its RPCs (`submit_inquiry`, `record_submit_attempt`) and `leads.page_url` column do not (staging-only migrations) → 502 before persistence. On self-hosted Coolify Supabase the RPCs exist but the function itself is not deployed (404). Neither backend currently accepts submissions. See §13.

## 3. Frontend changes (commit a02543b)
- `Projects.tsx`: single-child `Slot` fix (span wrapper) — route crash fixed.
- `PageLoader.tsx`: removed both rotating orbit rings + glow pulse + logo pulse/float classes; static logo, loading bar and text only; duration hard-capped. `index.css`: orbit keyframes/classes deleted; `prefers-reduced-motion` disables loader animations.
- `ErrorBoundary.tsx` (new): route-level boundary with reload/home recovery UI, wired in `App.tsx`.
- `useAuth.tsx`: no awaits inside auth callback (deferred via timer), 8s fail-closed timeout on role check, loading always resolves.
- `useSiteContent.ts`: 10s fetch timeout → defaults; staleTime 30s; focus-refetch off.
- `App.tsx`: QueryClient defaults staleTime 30s, focus-refetch off.
- `admin/Leads.tsx` + `admin/LeadTable.tsx`: removed fabricated demo leads on error/empty; real-row mapping (legacy `in_progress` → `contacted`); error state with Retry, empty state.
- Framer-motion easing: GSAP-style `"power2.out"` → `"easeOut"` in framer transitions (LargeCTA, AnimatedCounters, FAQSection, IndustriesTabs, FeaturedWork, TestimonialsSlider framer call only; GSAP calls untouched).
- `Quiz.tsx`: nonexistent `Lighthouse` icon → `Lightbulb`; step icon now rendered as a component.
- `Navbar.tsx`/`Footer.tsx`: CSS-var cast, `HTMLElement` casts, missing `HeaderFooterContent` type defined.
- `main.tsx`: removed invalid Lenis options (`direction`, `gestureDirection`, `smooth`, `touch`, `click` not in installed lenis types).
- Deleted dead, never-imported components: `Preloader.tsx`, `CustomCursor.tsx`, `hero/ThreeDHero.tsx` (also missing `@react-three/drei`), `lib/scroll-animations.ts` (called non-existent `gsap.matchScrollTrigger`), `pages/Home.tsx`, `quote/QuoteCalculator.tsx`, `forms/LeadForm.tsx`, `seo/MetaTags.tsx` (last four also syntactically corrupted; all unrouted/unimported — recoverable from git history).
- Lint: all `no-explicit-any` errors fixed with proper types (ServicesBento typed, LinkPreview error handling typed, Leads row mapping typed); exhaustive-deps warning in LinkPreviewManager fixed.
- Gates: `tsc --noEmit` **0 errors** (previously 40+), `eslint` **0 errors** (10 pre-existing warnings remain), production build ✓.

## 4. Backend changes
- No Edge Function code changed in this release. Verified: `submit-inquiry` deployed on Cloud (returns function-format 502 due missing RPCs), absent on self-hosted (404). `send-webhook`, `generate-sitemap` etc. referenced by admin UI exist on Cloud (pre-existing).
- Auth: role check remains server-verified via `user_roles` + RLS (fail-closed), now bounded by timeout.

## 5. Database changes
- **Production (Cloud): none.** No migrations applied.
- **Staging (self-hosted):** portfolio content inserted (see §8). Schema verified: 11 public tables, RLS on, RPCs present + EXECUTE denied to anon (401), `leads.page_url` present, buckets `portfolio` (public), `site-assets` (public), `resumes` (private). Staging leads/applications/outbox/attempts all empty; 1 admin + 2 user roles.
- Repo: added `supabase/migrations/20261227000000_link_preview_configs.sql` (migration 010, draft — **not applied anywhere**; Link Preview Manager UI is inert until it is).

## 6. Environment configuration (names only)
Frontend uses only `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` ✓ (no service keys in bundle/source). `.env.example` additionally lists Edge-only names: `N8N_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`, `ATTEMPT_HASH_KEY`, `RESEND_API_KEY`, `RESEND_FROM`, `ADMIN_NOTIFICATION_EMAIL`, `ALLOWED_ORIGINS`, plus unused `VITE_SITE_URL`. Coolify app envs: the two VITE_ names (build+runtime). Staging edge file has `ATTEMPT_HASH_KEY` + `N8N_WEBHOOK_SECRET` + `N8N_WEBHOOK_URL` set; Resend trio unset there. Cloud edge secrets status unknown (no Supabase token on this PC) — owner `supabase login` or dashboard check required (§13).

## 7. Dependency audit
Removed unused `@react-three/fiber`, `drei` (wrong package name), `three` (only dead ThreeDHero used them; fiber demanded React 19 vs project's React 18). `npm audit`: 28 findings → **16** (1 critical `vite` — build tool only, not production runtime; 2 high `react-router`, `zod` — require breaking upgrades, deferred deliberately; 13 moderate mostly dev tooling). No blind `--force` upgrades. Lockfile updated; build + tsc re-verified after changes.

## 8. Portfolio creation (staging)
16 original projects, fictional clients, all marked conceptual in copy. Visuals: image generation was unavailable (empty OpenCode balance), so visuals are original **code-drawn SVG brand boards** (crisp typography, no AI artifacts/watermarks) uploaded to the existing public `portfolio` bucket (16/16 POST 200, public GET 200) and published as `site_content.section='portfolio'` (read-back = 16).
Projects: Aurelle Apparel Identity (Branding), Lumina Skincare Packaging (Packaging), Casa Noir Restaurant Identity (Branding), Ember & Oak Coffee Identity (Branding), Atelier Nova Retail Identity (Branding), Rouge Perfume Campaign (Advertising), Meridian Timepieces Print Series (Print), Folio Editorial Design (Print), The Arch Hotel Identity (Branding), Vertex Corporate Identity (Branding), Pulse Social Campaign Kit (Social), Verdant Tea Packaging System (Packaging), Signal Festival Identity (Advertising), Big A Letterform Campaign (Advertising), Stack Burger Brand Design (Branding), Kartel 360 Identity System (Digital). Each has title, fictional client, category, description, challenge, solution, results, year, featured image + gallery image.

## 9. Admin dashboard
Sidebar scroll/contrast/layout fixed in `0c8c409` (verified in code; browser-verified layout on staging preview shell). Leads/LeadTable now show real data only with error/empty states. API-level authorization test on staging: admin login ✓, admin PATCH portfolio ✓ 204 persisted + reverted; non-admin PATCH → RLS blocked (0 rows, data unchanged) ✓. Full browser admin click-through requires owner login (credentials must not pass through chat) — **not performed**.

## 10. Security report
Strong: HSTS (1y, includeSubDomains), X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy; CSP present in Report-Only mode (recommend enforcing after testing). RLS enabled on all staging public tables; RPC EXECUTE denied to anon/authenticated; service-role only server-side. Non-admin write blocked by RLS (tested). Remaining risks: (1) direct anon `leads` INSERT still enabled on both DBs by design until inquiry cutover (Quiz still inserts directly; Contact is Edge-only and currently broken on both backends); (2) `vite` critical (dev-only) + `react-router`/`zod` highs to upgrade in a planned release; (3) CSP Report-Only; (4) bundle ~2.08 MB JS (514 KB gzip) — code-splitting recommended.

## 11. Browser QA
Staging preview (self-hosted backend): Home renders; `/projects` 16 cards, category filter Packaging→2 ✓; project detail (challenge/solution/results) ✓; mobile 390px single-column ✓; route-change loader shows **0 orbit elements**, clears with 0 lingering spinners; console **0 errors** (Children.only gone). Live (Cloud backend, fresh browser): `/projects` renders 6 existing cloud projects, console 0 errors, HTTPS valid on apex+www. Admin browser click-through and form-submission E2E: blocked (see §13).

## 12. Deployment report
Git: `a02543b` pushed to `anshuav2000-web/canvascartel` `main` → Coolify webhook auto-deploy succeeded; live asset changed `index-CkP9vDzT.js` → `index-DHxXHb40.js`, app `running:healthy`. Production build ✓, tsc ✓, lint 0 errors. Live HTTPS ✓ (Let's Encrypt, expires 2027-03-26, auto-renew). DB/Supabase connectivity ✓ (Cloud, unchanged). Webhooks: n8n production workflow untouched/active; staging workflow inactive (unchanged). Production URL: https://canvascartel.in

## 13. Remaining blockers (exact owner actions)
1. **Contact form (both backends broken)** — pick one path:
   a. *Coolify backend (chosen earlier):* run the server-terminal inspection block (edge container mounts + `ls /home/deno/functions` + fresh Postgres container IP via `docker ps | grep postgres` + `docker inspect`) and paste output here. Then the function file is deployed to the volume, `ATTEMPT_HASH_KEY`/`ALLOWED_ORIGINS` are added via Coolify API (compose env pass-through), site env switched to self-hosted, one controlled test sent.
   b. *Cloud backend:* run `npx supabase@3.8.0 login` on this PC (browser approval), then migrations `page_url` + 004/008/009 and Edge secrets are applied script-side.
2. **Portfolio on live site:** appears only after 1(a) backend switch (records already published on staging).
3. **Admin browser QA:** owner logs into /admin in browser (handoff) — credentials never via chat.
4. **Image generation balance:** top up OpenCode balance or instruct a model switch if photorealistic images are wanted instead of vector boards.
5. Optional: re-add AAAA records in GoDaddy (server's real IPv6 verified serving the same app+cert); currently authoritative DNS has none (IPv4-only, fully functional).

## 14. Acceptance criteria
| Criterion | Status |
|---|---|
| Infinite loading root cause fixed + verified | PASS (auth deadlock pattern removed, timeouts, staleTime; staging+live QA no stuck spinners) |
| Rotating capsule loader removed | PASS (0 orbit elements live + staging) |
| Frontend routes work | PASS (all public routes 200; /projects crash fixed) |
| Backend endpoints | BLOCKED (contact Edge prerequisite — §13.1) |
| Database connectivity/integrity | PASS (staging audited; cloud unchanged) |
| Authentication login/logout/session | PASS at API level (staging admin/user login 200); browser admin session BLOCKED (§13.3) |
| Forms persist correctly | BLOCKED (contact §13.1; validation + Quiz/LeadForm direct-insert paths code-verified only) |
| Buttons/links verified | PASS for public navigation/filters/detail (browser); admin buttons BLOCKED (§13.3) |
| Admin sidebar scrolling | PASS (code + layout verified; full browser admin pass BLOCKED §13.3) |
| Admin modules tested | PARTIAL (Leads/LeadTable + portfolio API tested; rest BLOCKED §13.3) |
| Portfolio 15–20 projects | PASS on staging (16, vector visuals); live visibility BLOCKED (§13.2) |
| Image storage verified | PASS (16/16 uploaded, public GET 200) |
| Webhooks tested | PARTIAL (n8n staging inactive by design, prod unchanged; live webhook E2E BLOCKED §13.1) |
| Environment variables verified | PASS (names audited; no frontend secret exposure) |
| Dependencies checked | PASS with noted remaining highs (vite/react-router/zod) |
| Security: no critical/high unresolved | FAIL (accepted documented risks above; no critical runtime exposure introduced) |
| Responsive desktop/tablet/mobile | PASS desktop + mobile 390; tablet by code/responsive classes (no dedicated tablet run) |
| Performance | PARTIAL (bundle 514KB gzip noted; formal LCP/CLS not measured) |
| Deployment of verified code | PASS (a02543b live, asset verified) |
| Production QA live | PASS (routes, console, HTTPS, loader) |
