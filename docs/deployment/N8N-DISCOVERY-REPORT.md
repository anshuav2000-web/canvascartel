# n8n Discovery Report (read-only — nothing created or modified)

Date basis: live probes this session. Production untouched; no workflow touched.

## Verified facts
1. **Coolify (189.72.191.222) inventory:** 2 Supabase services (both `running:healthy`),
   10 applications (incl. our new `canvascartel`, `running:healthy`) — **no n8n
   application or service exists in Coolify** on this server.
2. **Direct port probe:** `http://189.72.191.222:5678` → **unreachable** (HTTP 000).
   No n8n listener on the default port on this server.
3. **Existing n8n is elsewhere:** `n8n.canvascartel.in` A → **72.62.240.208** (a
   different server — the same host the old deleted Coolify scripts pointed at).
   `https://n8n.canvascartel.in/` → **HTTP 200**, page title “n8n.io - Workflow
   Automation” — a live n8n instance. (Full webhook URLs/paths never probed or printed.)
4. **Staging Edge reachability (network level):** the staging Edge Runtime reaches the
   internet via its public HTTPS URL; `https://n8n.canvascartel.in` answers TLS/HTTPS 200
   from this PC — the same path the Edge Function will use (public URL, not docker-internal).
5. **Contract compatibility (from code):** Edge sends `POST https` with
   `X-Webhook-Secret`, `Idempotency-Key: <lead_id>:webhook`, payload
   `{id,name,email,phone,company,service,budget,message,source,page_url,submitted_at}`,
   10s timeout, at-least-once with outbox retry. n8n webhook node supports Header Auth
   and immediate response — compatible **if** the workflow is configured as in §6.

## Assumptions (NOT verified — need owner eyes on the n8n instance)
- Workflows/topology/auth of the existing instance at 72.62.240.208 (no access attempted,
  no login tried). Whether a lead-intake workflow exists there, its auth (likely none —
  URL-as-secret from the old browser era), payload expectations, and dedup behaviour are **unknown**.
- Whether an unmanaged n8n container also runs on the 189 server (not in Coolify inventory,
  port 5678 unreachable — an internal-only container cannot be ruled out from here;
  owner `docker ps` check in §7 settles it in 10 seconds).
- TLS validity beyond the probe (200 with verification on — curl verified chain ✔).

## Answers (per task §5)
1. **Existing n8n Coolify app/service:** none on this server (verified via API inventory).
2. **Container health:** n/a here; the instance at `n8n.canvascartel.in` (other server) responds 200 ✔.
3. **Staging Edge → n8n reachability:** via public HTTPS ✔ (same path verified from this PC; final proof at E2E).
4. **Suitable staging webhook workflow already exists?** Unknown — no evidence of one; existing workflow(s) serve production traffic and must not be repurposed.
5. **Authentication compatibility:** existing workflow likely unauthenticated (legacy pattern) → **mismatch** with required `X-Webhook-Secret` header auth; new staging workflow must use Header Auth.
6. **New dedicated staging workflow needed?** **Yes** — create a separate workflow in the existing instance (no new container).
7. **Owner actions for URL+secret (no chat-glass values):** in n8n create the staging workflow (steps §6), copy its **production-mode** webhook URL into local `.env.staging.edge.local` (`N8N_WEBHOOK_URL`) and the same secret value into n8n Header Auth credential + Coolify staging edge env at deploy time. The generated `N8N_WEBHOOK_SECRET` already sits in the local edge file — paste that identical value into the n8n credential on your machine.
8. **Network/DNS/TLS blockers:** none found for HTTPS path. n8n must respond within 10s → configure webhook node “Respond: Immediately” and dedup downstream on payload `id` (static-data/DB lookup node) so retries are no-ops.

## 6. Owner n8n staging workflow checklist (existing instance, new workflow only)
1. n8n UI (https://n8n.canvascartel.in) → Workflows → **Create new** “CanvasCartel Staging Leads”.
2. Webhook node: Method POST · **Authentication: Header Auth** (create credential: header `X-Webhook-Secret`, value = local edge-file secret) · Respond: **Immediately**.
   ⚠️ Use the **production URL** shown after activating the workflow — the `/webhook-test/` URL only listens while the editor executes.
3. Dedup step: check payload `id` against previously processed ids (e.g. n8n Static Data or a DB/table lookup) → stop if seen.
4. Downstream: map `name/email/phone/company/service/budget/message/source/page_url/submitted_at` to actions (CRM/mail/etc. as today’s prod workflow does — mirror logic, don’t edit the prod workflow).
5. **Activate** the workflow. Report back only: workflow name + active Y/N + auth type set (never URLs with paths in chat beyond host).

## 7. Optional server confirmation (owner, 10s, on 189 Coolify server shell)
```bash
docker ps --format '{{.Names}} | {{.Ports}}' | grep -i n8n || echo "no n8n container on this server"
```
Expect “no n8n container” — confirming the instance lives only on 72.62.240.208.

**Stopped. No container/workflow created or modified, no env changed, Edge Function not deployed.**

## API inspection addendum (owner-provided n8n API key, read-only)
Key stored only in local gitignored `.env.n8n.local` (never printed). Public API `GET /workflows` (first 100) + detail reads for the two Canvas Cartel lead workflows. Webhook paths/values never retrieved for reporting (presence booleans only).

Verified:
- **“Canvas Cartel Lead to WhatsApp AI Automation” — ACTIVE** (21 nodes): three entry webhooks — `Clients leads Webhook`, `WhatsApp Webhook`, `Career Webhook` — all POST, **authentication = none**, response mode unset (n8n default: respond after last node). Downstream: LangChain AI agents (Gemini/Ollama), Redis chat memory, Evolution API WhatsApp sends, Google Sheets append. **Compatibility verdict: DO NOT point staging Edge at this workflow** — (a) no header auth, (b) AI processing before response will breach our 10s timeout (timeouts would be logged as failures + outbox retries would duplicate downstream AI/WhatsApp sends), (c) it is the production intake.
- **“Canvas Cartel - Lead Intake (Starter)” — INACTIVE** (3 nodes): `Lead Intake Webhook` (POST, no auth, responseMode=lastNode) → HTTP Request “Import to Local Lead Workbook” → Respond to Webhook. A skeleton only — no dedup node visible, no auth. Could be adapted by owner into the staging workflow, but as-is it matches neither our auth nor timeout contract.
- No workflow named for staging was found in the first 100 (list may paginate further — count beyond 100 unverified).

**Conclusion unchanged, now evidence-based:** create a NEW dedicated staging workflow in this instance (Header Auth `X-Webhook-Secret`, responseMode=immediately, dedup on payload `id` before any external sends), activate it, and put its production-mode URL into local `.env.staging.edge.local` (`N8N_WEBHOOK_URL`) + Coolify edge env at deploy time. Existing production workflow untouched.

## Staging workflow creation (owner-approved, executed via API)
- Credential created: `CanvasCartel Staging Webhook Secret` (type httpHeaderAuth, id `i9BhNYJ9f9ObUVoZ`) using the exact `N8N_WEBHOOK_SECRET` value from local `.env.staging.edge.local` (value never printed).
- Workflow created: **“CanvasCartel Staging Leads”** (id `mzYK6659pvE8ByBQ`), **active=false**.
  Nodes verified by re-read: Webhook Staging Intake (POST, `authentication=headerAuth`, credential id matches, `responseMode=responseNode`, dedicated path) → Respond Immediately (200 JSON `{ok:true}`) → Dedup By Lead ID (Code node; persistent `$workflow.staticData` processed-id set, returns empty output for duplicates so downstream never fires) → Log Staging Lead (staging-only summary, no external sends).
- Production workflow re-read after creation: same `updatedAt` (2026-07-20T20:00:22.455Z), still active — **unchanged** ✔.
- Probes pre-activation: wrong-secret and no-header POSTs to the staging webhook URL both → **404** (expected while inactive; true auth-rejection/dedup E2E deferred to activation phase with approval).
- Production-mode staging webhook URL written script-side to local `.env.staging.edge.local` (`N8N_WEBHOOK_URL`, set ✔, value never printed). Production edge file untouched.

**Stopped. Workflow remains INACTIVE. No activation, no Edge deploy, no env changes in Coolify, production untouched.**

## Correction (owner screenshot: editor “Could not find workflow / object is not iterable”)
Root cause: the creation script's PowerShell nested arrays were flattened by enumeration, so connections were stored as `main:[{…}]` instead of `main:[[{…}]]`. n8n **v2.4.7** (owner-confirmed via About dialog) frontend expects the nested form and crashed rendering. Fixed by PUT-ing corrected nested connections (verified via re-read: `firstIsArray=True` for all 3 links, chain Webhook → Respond Immediately → Dedup → Log intact). Production workflow re-read unchanged (same updatedAt). Staging workflow remains inactive. Owner to hard-refresh (Ctrl+F5) and open “CanvasCartel Staging Leads” from the Workflows list to visually confirm.
