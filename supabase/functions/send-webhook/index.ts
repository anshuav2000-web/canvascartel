import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0";
import { getIntegrationConfig } from "../_shared/integrationConfig.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface WebhookPayload {
  name?: string;
  email?: string;
  phone?: string | null;
  company?: string | null;
  service?: string | null;
  message?: string;
  page_url?: string;
  is_test?: boolean;
  [key: string]: unknown;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const body = await req.json().catch(() => ({}));
    const payload = (body?.payload ?? {}) as WebhookPayload;
    const requestedMethod = typeof body?.httpMethod === "string" ? body.httpMethod : "POST";

    // Security: never trust caller-supplied destination URL.
    const webhookUrl = (await getIntegrationConfig(supabase, "N8N_WEBHOOK_URL")).value;
    const webhookSecret = (await getIntegrationConfig(supabase, "N8N_WEBHOOK_SECRET")).value;

    if (!webhookUrl) {
      return new Response(JSON.stringify({ success: false, error: "Webhook URL not configured" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const fullPayload = { ...payload, timestamp: new Date().toISOString() };
    let responseStatus: number | null = null;
    let responseBody: string | null = null;
    let success = false;
    let errorMessage: string | null = null;

    try {
      const method = requestedMethod === "GET" ? "GET" : requestedMethod;
      const headers: Record<string, string> = { "Accept": "application/json", "User-Agent": "CanvasCartel-Webhook/1.0" };
      if (webhookSecret) headers["X-Webhook-Secret"] = webhookSecret;
      let response: Response;
      if (method === "GET") {
        const params = new URLSearchParams();
        Object.entries(fullPayload).forEach(([k, v]) => { if (v !== null && v !== undefined) params.append(k, String(v)); });
        response = await fetch(`${webhookUrl}?${params.toString()}`, { method: "GET", headers });
      } else {
        headers["Content-Type"] = "application/json";
        response = await fetch(webhookUrl, { method, headers, body: JSON.stringify(fullPayload) });
      }
      responseStatus = response.status;
      try { responseBody = await response.text(); } catch { responseBody = null; }
      success = response.ok;
      if (!success) errorMessage = `HTTP ${response.status}: ${response.statusText}`;
    } catch (error) {
      success = false;
      errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
    }

    try {
      await supabase.from("webhook_logs").insert({
        webhook_url: webhookUrl,
        http_method: requestedMethod,
        payload: fullPayload,
        response_status: responseStatus,
        response_body: responseBody?.slice(0, 1000) ?? null,
        success,
        error_message: errorMessage,
        page_url: (fullPayload.page_url as string) || null,
      });
    } catch { /* log failure must not break response */ }

    return new Response(JSON.stringify({ success, error: errorMessage }), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    return new Response(JSON.stringify({ success: false, error: error instanceof Error ? error.message : "Unknown error" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
