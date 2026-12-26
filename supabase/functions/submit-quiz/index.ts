import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { success: false, error: "Method not allowed" });
  try {
    const body = await req.json();
    const businessType = String(body.businessType ?? "").trim().slice(0, 100);
    const goal = String(body.goal ?? "").trim().slice(0, 100);
    const budget = String(body.budget ?? "").trim().slice(0, 100);
    const timeline = String(body.timeline ?? "").trim().slice(0, 100);
    const pageUrl = String(body.page_url ?? "").trim().slice(0, 500) || null;
    if (!businessType || !goal || !budget || !timeline) return json(400, { success: false, error: "Missing required quiz fields" });

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const ip = (req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim().slice(0, 128);
    // lightweight abuse limit
    try {
      const { data: limited } = await supabase.rpc("record_submit_attempt", { p_identifier: `quiz:${ip}`, p_kind: "ip", p_window_seconds: 3600, p_limit: 30 });
      if (limited === false) return json(429, { success: false, error: "Too many submissions. Please try again later." });
    } catch { /* fail open only if limiter missing; validation still applied */ }

    const message = `Quiz results - Business: ${businessType}, Goal: ${goal}, Budget: ${budget}, Timeline: ${timeline}`;
    const { data, error } = await supabase.from("leads").insert({
      name: `Quiz submission (${businessType})`,
      email: null,
      phone: null,
      company: null,
      service: goal,
      message,
      source: "quiz",
      page_url: pageUrl,
      business_type: businessType,
      service_needed: goal,
      budget: 0,
      status: "new",
    }).select("id").single();
    if (error) return json(500, { success: false, error: "Failed to save quiz submission" });
    return json(200, { success: true, id: data?.id ?? null });
  } catch {
    return json(500, { success: false, error: "Internal error" });
  }
});
