import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0";

type Action = "list" | "save" | "delete" | "test" | "toggle";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

function mask(value: string | undefined | null): string | null {
  if (!value) return null;
  const v = String(value);
  if (v.length <= 8) return "••••••••";
  return `${v.slice(0, 4)}••••${v.slice(-4)}`;
}

function nowIso() { return new Date().toISOString(); }

async function getEncKey(): Promise<CryptoKey | null> {
  const raw = Deno.env.get("INTEGRATION_SECRETS_KEY");
  if (!raw) return null;
  const bytes = new TextEncoder().encode(raw.padEnd(32, "0").slice(0, 32));
  return await crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptValue(plain: string): Promise<string> {
  const key = await getEncKey();
  if (!key) throw new Error("INTEGRATION_SECRETS_KEY is not configured on the server");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain));
  const packed = new Uint8Array(iv.length + new Uint8Array(ct).length);
  packed.set(iv, 0); packed.set(new Uint8Array(ct), iv.length);
  return btoa(String.fromCharCode(...packed));
}

async function decryptValue(enc: string): Promise<string> {
  const key = await getEncKey();
  if (!key) throw new Error("INTEGRATION_SECRETS_KEY is not configured on the server");
  const raw = Uint8Array.from(atob(enc), c => c.charCodeAt(0));
  const iv = raw.slice(0, 12); const ct = raw.slice(12);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return new TextDecoder().decode(pt);
}

type FieldDef = { key: string; label: string; secret: boolean; required?: boolean; runtime?: boolean; placeholder?: string };
type IntegrationDef = { id: string; name: string; category: string; description: string; fields: FieldDef[] };

const INTEGRATIONS: IntegrationDef[] = [
  { id: "supabase", name: "Supabase (Self-hosted)", category: "Core", description: "Frontend/runtime Supabase connection and server-side keys.", fields: [
    { key: "VITE_SUPABASE_URL", label: "Supabase URL", secret: false, runtime: true, required: true },
    { key: "VITE_SUPABASE_PUBLISHABLE_KEY", label: "Supabase Publishable/Anon Key", secret: false, runtime: true, required: true },
    { key: "SUPABASE_SERVICE_ROLE_KEY", label: "Service Role Key", secret: true, runtime: true, required: true },
    { key: "ATTEMPT_HASH_KEY", label: "Attempt Hash Key", secret: true, runtime: true, required: true },
    { key: "ALLOWED_ORIGINS", label: "Allowed Origins", secret: false, runtime: true, required: true },
  ]},
  { id: "n8n", name: "n8n Webhook", category: "Notifications", description: "Server-side lead forwarding to n8n.", fields: [
    { key: "N8N_WEBHOOK_URL", label: "Webhook URL (production)", secret: true, required: false },
    { key: "N8N_WEBHOOK_SECRET", label: "Webhook Secret", secret: true, required: false },
    { key: "N8N_SAFE_TEST_WEBHOOK_URL", label: "Safe Test Webhook URL (non-customer workflow)", secret: true, required: false },
  ]},
  { id: "resend", name: "Resend Email", category: "Notifications", description: "Transactional email notifications.", fields: [
    { key: "RESEND_API_KEY", label: "Resend API Key", secret: true, required: false },
    { key: "RESEND_FROM", label: "From Address", secret: false, required: false, placeholder: "Canvas Cartel <hello@canvascartel.in>" },
    { key: "ADMIN_NOTIFICATION_EMAIL", label: "Admin Notification Email", secret: false, required: false },
  ]},
  { id: "gsc", name: "Google Search Console", category: "SEO", description: "Google service account for indexing/status checks.", fields: [
    { key: "GOOGLE_SERVICE_ACCOUNT_JSON", label: "Service Account JSON", secret: true, required: false },
    { key: "GSC_PROPERTY_URL", label: "GSC Property URL", secret: false, required: false },
  ]},
];

async function requireAdmin(req: Request) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return { ok: false as const, response: json(401, { error: "Missing authorization" }) };
  const admin = createClient(supabaseUrl, serviceKey);
  const anon = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") ?? serviceKey);
  const { data: userData, error: userErr } = await anon.auth.getUser(token);
  if (userErr || !userData?.user) return { ok: false as const, response: json(401, { error: "Invalid session" }) };
  const user = userData.user;
  const { data: roles } = await admin.from("user_roles").select("role").eq("user_id", user.id).in("role", ["admin", "super_admin"]);
  const roleList = (roles ?? []).map((r: any) => r.role);
  const isSuperAdmin = roleList.includes("super_admin");
  const isAdmin = isSuperAdmin || roleList.includes("admin");
  if (!isAdmin) return { ok: false as const, response: json(403, { error: "Admin access required" }) };
  (user as any).appRole = isSuperAdmin ? "super_admin" : "admin";
  return { ok: true as const, admin, user };
}

async function readSettings(admin: any) {
  const { data } = await admin.from("integration_settings").select("key,value,updated_at,updated_by");
  const map = new Map<string, any>();
  for (const row of data ?? []) map.set(row.key, row);
  return map;
}

function runtimeValue(field: FieldDef): string | null {
  const v = Deno.env.get(field.key);
  return v && v.trim() ? v : null;
}

async function resolveValue(admin: any, settings: Map<string, any>, field: FieldDef): Promise<{ value: string | null; source: "runtime"|"db"|"missing" }> {
  const rv = runtimeValue(field);
  if (rv) return { value: rv, source: "runtime" };
  const row = settings.get(field.key);
  if (!row) return { value: null, source: "missing" };
  const v = row.value;
  if (v && typeof v === "object" && typeof v._enc === "string") {
    try { return { value: await decryptValue(v._enc), source: "db" }; } catch { return { value: "__ENCRYPTED__", source: "db" }; }
  }
  if (v && typeof v === "object" && typeof v.plain === "string") return { value: v.plain, source: "db" };
  if (typeof v === "string") return { value: v, source: "db" };
  return { value: null, source: "missing" };
}

async function listPayload(admin: any) {
  const settings = await readSettings(admin);
  const integrations = [];
  for (const def of INTEGRATIONS) {
    const fields = [];
    for (const field of def.fields) {
      const resolved = await resolveValue(admin, settings, field);
      const row = settings.get(field.key);
      const meta = row?.value && typeof row.value === "object" ? row.value : {};
      const configured = !!resolved.value && resolved.value !== "__ENCRYPTED__";
      const display = resolved.value === "__ENCRYPTED__" ? "Configured (encrypted)" : (field.secret ? mask(resolved.value) : (resolved.value ? String(resolved.value) : null));
      fields.push({
        key: field.key,
        label: field.label,
        secret: field.secret,
        required: !!field.required,
        runtimeManaged: !!field.runtime,
        configured: configured || resolved.value === "__ENCRYPTED__",
        masked: display,
        source: resolved.source,
        enabled: meta.enabled !== false,
        lastTestStatus: meta.lastTestStatus ?? null,
        lastTestedAt: meta.lastTestedAt ?? null,
        lastTestMessage: meta.lastTestMessage ?? null,
      });
    }
    const configuredCount = fields.filter(f => f.configured).length;
    const anyFailed = fields.some(f => f.lastTestStatus === "failed");
    const anyUntested = fields.some(f => f.configured && !f.lastTestStatus);
    const allOk = fields.filter(f => f.required || f.configured).every(f => f.lastTestStatus === "passed");
    let status: "green"|"yellow"|"red"|"grey" = "grey";
    if (configuredCount === 0) status = "grey";
    else if (anyFailed) status = "red";
    else if (allOk && configuredCount > 0) status = "green";
    else status = "yellow";
    integrations.push({ id: def.id, name: def.name, category: def.category, description: def.description, status, fields });
  }

  // Edge function health (repo-known list; deployment verified by HTTP check during test)
  const edgeFunctions = [
    "submit-inquiry","generate-sitemap","generate-robots","ping-search-engines","analyze-seo","gsc-indexing-status","send-webhook","send-application-notification","send-lead-notification"
  ].map(name => ({ name, existsInRepo: true, health: "unknown", lastTestedAt: null, lastError: null }));

  return { integrations, edgeFunctions, generatedAt: nowIso() };
}

async function writeAudit(admin: any, actorUserId: string, integrationKey: string, action: string, success: boolean, details: Record<string, unknown> = {}) {
  await admin.from("integration_audit_log").insert({ actor_user_id: actorUserId, integration_key: integrationKey, action, success, details }).catch(() => null);
}

async function saveField(admin: any, userId: string, fieldKey: string, value: string, enabled: boolean) {
  const def = INTEGRATIONS.flatMap(i => i.fields).find(f => f.key === fieldKey);
  if (!def) throw new Error("Unknown field");
  if (def.runtime) throw new Error("This field is runtime-managed in deployment and cannot be stored from the dashboard");
  const enc = def.secret ? { _enc: await encryptValue(value), enabled } : { plain: value, enabled };
  const { error } = await admin.from("integration_settings").upsert({ key: fieldKey, value: enc, updated_at: nowIso(), updated_by: userId }, { onConflict: "key" });
  if (error) { await writeAudit(admin, userId, fieldKey, "save", false, { reason: error.message }); throw error; }
  await writeAudit(admin, userId, fieldKey, "save", true, { secret: def.secret });
}

async function deleteField(admin: any, userId: string, fieldKey: string) {
  const def = INTEGRATIONS.flatMap(i => i.fields).find(f => f.key === fieldKey);
  if (!def) throw new Error("Unknown field");
  if (def.runtime) throw new Error("Runtime-managed field cannot be deleted from dashboard");
  const { error } = await admin.from("integration_settings").delete().eq("key", fieldKey);
  if (error) { await writeAudit(admin, userId, fieldKey, "delete", false, { reason: error.message }); throw error; }
  await writeAudit(admin, userId, fieldKey, "delete", true, {});
}

async function testIntegration(admin: any, integrationId: string) {
  const settings = await readSettings(admin);
  const results: any[] = [];
  const mark = async (fieldKey: string, passed: boolean, message: string) => {
    const row = settings.get(fieldKey);
    const base = row?.value && typeof row.value === "object" ? row.value : {};
    await admin.from("integration_settings").upsert({ key: fieldKey, value: { ...base, lastTestStatus: passed ? "passed" : "failed", lastTestedAt: nowIso(), lastTestMessage: message }, updated_at: nowIso() }, { onConflict: "key" });
    results.push({ field: fieldKey, passed, message });
  };

  if (integrationId === "supabase") {
    const url = Deno.env.get("SUPABASE_URL") ?? Deno.env.get("VITE_SUPABASE_URL");
    const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("VITE_SUPABASE_PUBLISHABLE_KEY");
    try {
      const r = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: anon ?? "" } });
      results.push({ field: "SUPABASE_URL", passed: r.ok, message: r.ok ? "Auth settings reachable" : `Auth settings returned ${r.status}` });
    } catch (e) { results.push({ field: "SUPABASE_URL", passed: false, message: `Connection failed: ${(e as Error).message}` }); }
    try {
      const { error } = await admin.from("site_content").select("section").limit(1);
      results.push({ field: "SUPABASE_SERVICE_ROLE_KEY", passed: !error, message: error ? error.message : "Service-role DB query succeeded" });
    } catch (e) { results.push({ field: "SUPABASE_SERVICE_ROLE_KEY", passed: false, message: (e as Error).message }); }
    try {
      const { error } = await admin.rpc("record_submit_attempt", { p_identifier: "healthcheck", p_kind: "ip", p_window_seconds: 60, p_limit: 1000 });
      results.push({ field: "ATTEMPT_HASH_KEY", passed: !error, message: error ? `RPC check failed: ${error.message}` : "Rate-limit RPC reachable" });
    } catch (e) { results.push({ field: "ATTEMPT_HASH_KEY", passed: false, message: (e as Error).message }); }
    const origins = Deno.env.get("ALLOWED_ORIGINS");
    results.push({ field: "ALLOWED_ORIGINS", passed: !!origins, message: origins ? "Allowed origins configured" : "ALLOWED_ORIGINS not set" });
    return { ok: true, results };
  }

  if (integrationId === "n8n") {
    const url = (await resolveValue(admin, settings, { key:"N8N_WEBHOOK_URL", label:"", secret:true } as any)).value;
    const secret = (await resolveValue(admin, settings, { key:"N8N_WEBHOOK_SECRET", label:"", secret:true } as any)).value;
    if (!url) return { ok: false, results: [{ field: "N8N_WEBHOOK_URL", passed: false, message: "Webhook URL not configured" }] };
    // Safety: do not POST to a potentially production/customer-facing workflow.
    // A dedicated safe test webhook URL must be configured/approved before live tests.
    const safeTestUrl = (await resolveValue(admin, settings, { key:"N8N_SAFE_TEST_WEBHOOK_URL", label:"", secret:true } as any)).value;
    if (!safeTestUrl) {
      await mark("N8N_WEBHOOK_URL", false, "SAFE TEST ENDPOINT NOT CONFIGURED");
      return { ok: false, results: [{ field: "N8N_WEBHOOK_URL", passed: false, message: "SAFE TEST ENDPOINT NOT CONFIGURED ? configure N8N_SAFE_TEST_WEBHOOK_URL (a non-customer workflow endpoint) before running n8n tests." }] };
    }
    try {
      const r = await fetch(safeTestUrl, { method:"POST", headers: { "Content-Type":"application/json", ...(secret ? {"X-Webhook-Secret": secret} : {}) }, body: JSON.stringify({ test: true, source: "admin_connection_test", timestamp: nowIso() }) });
      const passed = r.status < 500;
      await mark("N8N_WEBHOOK_URL", passed, `Safe test webhook responded ${r.status}`);
      return { ok: passed, results: [{ field: "N8N_WEBHOOK_URL", passed, message: `Safe test webhook responded ${r.status}` }] };
    } catch (e) { await mark("N8N_WEBHOOK_URL", false, (e as Error).message); return { ok:false, results:[{field:"N8N_WEBHOOK_URL", passed:false, message:(e as Error).message}]}; }
  }

  if (integrationId === "resend") {
    const apiKey = (await resolveValue(admin, settings, { key:"RESEND_API_KEY", label:"", secret:true } as any)).value;
    if (!apiKey) return { ok:false, results:[{field:"RESEND_API_KEY", passed:false, message:"Resend API key not configured"}] };
    try {
      const r = await fetch("https://api.resend.com/domains", { headers: { Authorization: `Bearer ${apiKey}` } });
      const passed = r.ok;
      const msg = passed ? "Resend API authentication succeeded" : `Resend API returned ${r.status}`;
      await mark("RESEND_API_KEY", passed, msg);
      return { ok: passed, results: [{ field:"RESEND_API_KEY", passed, message: msg }] };
    } catch (e) { await mark("RESEND_API_KEY", false, (e as Error).message); return { ok:false, results:[{field:"RESEND_API_KEY", passed:false, message:(e as Error).message}]}; }
  }

  if (integrationId === "gsc") {
    const raw = (await resolveValue(admin, settings, { key:"GOOGLE_SERVICE_ACCOUNT_JSON", label:"", secret:true } as any)).value;
    if (!raw) return { ok:false, results:[{field:"GOOGLE_SERVICE_ACCOUNT_JSON", passed:false, message:"Service account JSON not configured"}] };
    try { const parsed = JSON.parse(raw); const ok = !!parsed.client_email && !!parsed.private_key; await mark("GOOGLE_SERVICE_ACCOUNT_JSON", ok, ok ? "JSON structure valid (client_email/private_key present)" : "Missing client_email/private_key"); return { ok, results:[{field:"GOOGLE_SERVICE_ACCOUNT_JSON", passed:ok, message: ok?"JSON structure valid (client_email/private_key present). Full Google auth/property test requires deployment/runtime." : "Missing client_email/private_key"}] }; }
    catch { await mark("GOOGLE_SERVICE_ACCOUNT_JSON", false, "Invalid JSON"); return { ok:false, results:[{field:"GOOGLE_SERVICE_ACCOUNT_JSON", passed:false, message:"Invalid JSON"}] }; }
  }

  return { ok:false, results:[{field: integrationId, passed:false, message:"Unknown integration"}] };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    const body = await req.json();
    const action = body.action as Action;
    if (action === "list") return json(200, await listPayload(auth.admin));
    if (action === "save") { await saveField(auth.admin, auth.user.id, body.key, body.value, body.enabled !== false); return json(200, { ok: true }); }
    if (action === "delete") { await deleteField(auth.admin, auth.user.id, body.key); return json(200, { ok: true }); }
    if (action === "test") { const started = Date.now(); const r = await testIntegration(auth.admin, body.integration); const durationMs = Date.now()-started; await auth.admin.from("integration_connection_tests").insert({ integration_id: body.integration, status: r.ok ? "passed" : "failed", message: (r.results?.[0]?.message || "").slice(0,500), tested_by: auth.user.id, details: { durationMs, results: (r.results||[]).map((x:any)=>({field:x.field, passed:x.passed, message:String(x.message||"").slice(0,200)})) } }).catch(()=>null); await writeAudit(auth.admin, auth.user.id, body.integration, "test", !!r.ok, { durationMs }); return json(200, { ...r, durationMs }); }
    if (action === "audit_log") { const { data, error } = await auth.admin.from("integration_audit_log").select("id,actor_user_id,integration_key,action,success,details,created_at").order("created_at", { ascending: false }).limit(Math.min(Number(body.limit)||50, 100)); if (error) return json(200, { items: [], warning: error.message }); return json(200, { items: data ?? [] }); }
    if (action === "test_history") { const { data, error } = await auth.admin.from("integration_connection_tests").select("id,integration_id,field_key,status,message,tested_by,tested_at,details").order("tested_at", { ascending: false }).limit(Math.min(Number(body.limit)||50, 100)); if (error) return json(200, { items: [], warning: error.message }); return json(200, { items: data ?? [] }); }
    return json(400, { error: "Unknown action" });
  } catch (e) {
    return json(500, { error: (e as Error).message || "Internal error" });
  }
});
