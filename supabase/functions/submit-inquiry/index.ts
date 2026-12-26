// Stage 5 Option B inquiry endpoint — sole public inquiry submission entry.
// Deploy target: STAGING self-hosted Supabase only (via Studio/volume copy;
// CLI functions deploy has no self-hosted URL target). Never deploy to prod
// without the separate production approval + promotion sequence.
// Sole public inquiry entry point: verifies Cloudflare Turnstile server-side,
// then calls public.submit_inquiry RPC with the service-role client.
// Secrets (Edge env only): TURNSTILE_SECRET_KEY, SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY (auto), RESEND_API_KEY, ADMIN_NOTIFICATION_EMAIL,
// ATTEMPT_HASH_KEY (HMAC key for rate-limit identifiers; required, fail-closed).

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0";

const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "https://canvascartel.in")
  .split(",").map((s) => s.trim()).filter(Boolean);

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : (ALLOWED_ORIGINS[0] ?? "*");
  return {
    "Access-Control-Allow-Origin": allowed,
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });
}

function fail(req: Request, status: number, code: string, message: string): Response {
  return json(req, status, { success: false, error: { code, message } });
}

// HMAC-SHA256 (NOT plain SHA-256): IPs/emails are low-entropy and dictionary-
// reversible; identifiers are only stored as keyed hashes.
async function hmacHex(key: string, value: string): Promise<string> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, enc.encode(value));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

interface TurnstileResult { success: boolean; "error-codes"?: string[] }

async function verifyTurnstile(token: string, remoteIp: string | null): Promise<TurnstileResult> {
  const secret = Deno.env.get("TURNSTILE_SECRET_KEY");
  if (!secret) throw new Error("TURNSTILE_SECRET_KEY not configured");
  const body = new FormData();
  body.set("secret", secret);
  body.set("response", token);
  if (remoteIp) body.set("remoteip", remoteIp);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`siteverify HTTP ${res.status}`);
  return await res.json() as TurnstileResult;
}

const SOURCES = new Set(["website", "contact", "quiz", "custom_package", "quote_calculator", "newsletter"]);

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== "POST") return fail(req, 405, "method_not_allowed", "Method not allowed.");
  // Hard body-size cap (CORS is NOT authentication — nothing here trusts Origin;
  // every field is re-validated below and the token is verified server-side).
  const contentLength = Number(req.headers.get("content-length") ?? 0);
  if (contentLength > 32_768) return fail(req, 413, "payload_too_large", "Request is too large.");

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  let payload: Record<string, unknown>;
  try {
    // Stream read with hard byte cap (Content-Length header alone can lie).
    const reader = req.body?.getReader();
    if (!reader) throw new Error("no body");
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 32_768) return fail(req, 413, "payload_too_large", "Request is too large.");
      chunks.push(value);
    }
    const buf = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
    payload = JSON.parse(new TextDecoder().decode(buf)) as Record<string, unknown>;
  } catch {
    return fail(req, 400, "invalid_json", "Request body must be valid JSON.");
  }

  // 0) Edge-level attempt rate limit (acceptance check 2): ONE atomic RPC
  //    (advisory-locked record+count — an insert-then-count split races under
  //    concurrency) BEFORE spending a Siteverify call. Fails closed (502)
  //    if the limiter or its HMAC key is unavailable.
  //
  //    Client-IP trust: prefer cf-connecting-ip (set by Cloudflare's edge,
  //    which fronts Supabase) — a client cannot forge it through Cloudflare.
  //    Fallback: the LAST x-forwarded-for entry (rightmost hop is appended by
  //    the nearest trusted proxy; the first entry is client-controlled and
  //    spoofable — never trust it). Staging must verify observed values match
  //    the test client (TEST-PLAN §1.9); residual risk documented in
  //    FINAL-REVIEW-008-009.md.
  const hashKey = Deno.env.get("ATTEMPT_HASH_KEY");
  if (!hashKey) { console.error("ATTEMPT_HASH_KEY not configured"); return fail(req, 502, "internal_error", "Please try again shortly."); }
  const cfIp = (req.headers.get("cf-connecting-ip") ?? "").trim();
  const xffParts = (req.headers.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const ipCandidate = cfIp || xffParts[xffParts.length - 1] || null;
  const remoteIp = ipCandidate && /^[0-9a-fA-F:.]+$/.test(ipCandidate) ? ipCandidate : null;
  const ipHash = remoteIp ? await hmacHex(hashKey, remoteIp) : null;
  const emailRaw = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const emailHash = emailRaw ? await hmacHex(hashKey, emailRaw) : null;
  {
    const { data: allowed, error } = await supabase.rpc("record_submit_attempt", {
      p_ip_hash: ipHash,
      p_email_hash: emailHash,
    });
    if (error) { console.error("record_submit_attempt failed:", error.message); return fail(req, 502, "internal_error", "Please try again shortly."); }
    if (allowed !== true) return fail(req, 429, "rate_limited", "Too many attempts. Please try again shortly.");
  }

  // 1) Turnstile token must be present and verify server-side (single-use;
  //    invalid / expired / replayed tokens fail Siteverify).
  const token = typeof payload.token === "string" ? payload.token : "";
  if (!token) return fail(req, 400, "turnstile_missing", "Verification token is missing.");
  if (token.length < 10 || token.length > 4096) return fail(req, 403, "turnstile_failed", "Verification failed. Please try again.");
  try {
    const result = await verifyTurnstile(token, remoteIp);
    if (!result.success) {
      console.error("Turnstile rejected:", result["error-codes"]);
      return fail(req, 403, "turnstile_failed", "Verification failed. Please try again.");
    }
  } catch (e) {
    console.error("Turnstile unavailable:", e);
    return fail(req, 502, "turnstile_unavailable", "Verification is unavailable. Please try again shortly.");
  }

  // 2) Honeypot: silent drop, no row.
  if (typeof payload.honeypot === "string" && payload.honeypot !== "") {
    return json(req, 200, { success: true, id: null });
  }

  // 3) Basic shape validation (DB RPC re-validates authoritatively).
  const str = (k: string, max: number) => {
    const v = payload[k];
    return typeof v === "string" && v.length <= max ? v : null;
  };
  const name = str("name", 200), email = str("email", 255), message = str("message", 5000);
  const source = typeof payload.source === "string" && SOURCES.has(payload.source) ? payload.source : "website";
  if (!name || !email || !message) {
    return fail(req, 400, "invalid_request", "Please complete all required fields correctly.");
  }
  // Full server-side field validation (acceptance check 1): types are enforced
  // by str() (non-strings → null), patterns/lengths enforced here, IDs/URLs
  // parsed, unknown fields ignored (allowlist extraction only). The RPC
  // re-validates authoritatively — this layer fails fast and cheap.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return fail(req, 400, "invalid_request", "Please enter a valid email address.");
  }
  const phone = str("phone", 20);
  if (payload.phone != null && (phone === null || !/^\+?[0-9\s\-()]{7,20}$/.test(phone))) {
    return fail(req, 400, "invalid_request", "Please enter a valid phone number.");
  }
  const pageUrl = str("page_url", 2048);
  if (payload.page_url != null) {
    if (pageUrl === null) return fail(req, 400, "invalid_request", "Invalid page URL.");
    try {
      const u = new URL(pageUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("protocol");
    } catch {
      return fail(req, 400, "invalid_request", "Invalid page URL.");
    }
  }

  // 4) Persist FIRST via RPC (service-role). Notifications happen after.
  const { data: id, error: rpcError } = await supabase.rpc("submit_inquiry", {
    p_name: name,
    p_email: email,
    p_phone: phone,
    p_company: str("company", 200),
    p_service: str("service", 255),
    p_budget: str("budget", 100),
    p_message: message,
    p_source: source,
    p_page_url: pageUrl,
    p_honeypot: null,
  });

  if (rpcError) {
    const msg = rpcError.message ?? "";
    console.error("submit_inquiry RPC error:", msg);
    if (msg.includes("rate_limited")) return fail(req, 429, "rate_limited", "Too many recent submissions. Please try again shortly.");
    if (msg.includes("invalid_")) return fail(req, 400, "invalid_request", "Please check your details and try again.");
    return fail(req, 500, "internal_error", "We could not save your inquiry. Please try again.");
  }

  // 5) Best-effort notifications (never undo the persisted inquiry).
  let webhookOk = false, emailOk = false;
  let webhookConfigured = false, emailConfigured = false;

  // Duplicate submissions return the existing lead id from the RPC — never
  // re-notify channels that the outbox already recorded as sent.
  const { data: outboxRows } = await supabase
    .from("inquiry_notifications").select("channel,status").eq("lead_id", id);
  const alreadySent = new Set(
    (outboxRows ?? []).filter((r) => r.status === "sent").map((r) => r.channel),
  );
  if (alreadySent.has("webhook")) { webhookConfigured = true; webhookOk = true; }
  if (alreadySent.has("email")) { emailConfigured = true; emailOk = true; }

  try {
    const { data: settings } = await supabase
      .from("integration_settings").select("value").eq("key", "webhook_settings").maybeSingle();
    const webhookUrl = (settings?.value as { webhookUrl?: string } | undefined)?.webhookUrl;
    if (webhookUrl?.startsWith("https://") && !alreadySent.has("webhook")) {
      webhookConfigured = true;
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": `${id}:webhook` },
        body: JSON.stringify({ id, source, page_url: str("page_url", 2048), timestamp: new Date().toISOString() }),
        signal: AbortSignal.timeout(10_000),
      });
      webhookOk = res.ok;
      await supabase.from("webhook_logs").insert({
        webhook_url: webhookUrl,
        http_method: "POST",
        payload: { id, source }, // minimised: no email/phone/message PII in logs
        response_status: res.status,
        success: res.ok,
        error_message: res.ok ? null : `HTTP ${res.status}`,
        page_url: str("page_url", 2048),
      });
    }
  } catch (e) {
    console.error("Webhook notification failed:", e);
  }
  // Outbox bookkeeping (acceptance check 3): the DB trigger created the pending
  // rows atomically with the lead. Record this immediate attempt only; the
  // retry processor (Stage 6) owns later attempts and NEVER re-inserts leads.
  await supabase.from("inquiry_notifications").update(
    webhookConfigured
      ? (webhookOk
          ? { status: "sent", attempts: 1, last_error: null }
          : { status: "pending", attempts: 1, next_retry_at: new Date(Date.now() + 60_000).toISOString(), last_error: "webhook delivery failed" })
      : { status: "skipped", attempts: 0, last_error: null },
  ).eq("lead_id", id).eq("channel", "webhook").eq("attempts", 0); // no-op if processor already claimed it

  try {
    const resendKey = Deno.env.get("RESEND_API_KEY");
    const adminEmail = Deno.env.get("ADMIN_NOTIFICATION_EMAIL");
    const resendFrom = Deno.env.get("RESEND_FROM");
    if (resendKey && adminEmail && resendFrom && !alreadySent.has("email")) {
      emailConfigured = true;
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json", "Idempotency-Key": `${id}:email` },
        body: JSON.stringify({
          from: resendFrom,
          to: [adminEmail],
          subject: `New inquiry (${source}) — ${name}`,
          html: `<p><strong>Name:</strong> ${escapeHtml(name)}</p>
                 <p><strong>Email:</strong> ${escapeHtml(email)}</p>
                 <p><strong>Source:</strong> ${escapeHtml(source)}</p>
                 <p><strong>Message:</strong></p><p>${escapeHtml(message)}</p>`,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      emailOk = res.ok;
      if (!res.ok) console.error("Resend failed: HTTP", res.status);
    }
  } catch (e) {
    console.error("Email notification failed:", e);
  }
  await supabase.from("inquiry_notifications").update(
    emailConfigured
      ? (emailOk
          ? { status: "sent", attempts: 1, last_error: null }
          : { status: "pending", attempts: 1, next_retry_at: new Date(Date.now() + 60_000).toISOString(), last_error: "email delivery failed" })
      : { status: "skipped", attempts: 0, last_error: null },
  ).eq("lead_id", id).eq("channel", "email").eq("attempts", 0); // no-op if processor already claimed it

  return json(req, 200, { success: true, id, notified: { webhook: webhookOk, email: emailOk } });
});
