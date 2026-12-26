export type ConfigSource = "db" | "env" | "missing";

const memCache = new Map<string, { value: string | null; source: ConfigSource; at: number }>();
const TTL_MS = 30_000;

async function getKey(): Promise<CryptoKey | null> {
  const raw = Deno.env.get("INTEGRATION_SECRETS_KEY");
  if (!raw) return null;
  const bytes = new TextEncoder().encode(raw.padEnd(32, "0").slice(0, 32));
  return await crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, ["decrypt"]);
}

async function decrypt(enc: string): Promise<string | null> {
  try {
    const key = await getKey();
    if (!key) return null;
    const raw = Uint8Array.from(atob(enc), (c) => c.charCodeAt(0));
    const iv = raw.slice(0, 12);
    const ct = raw.slice(12);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
    return new TextDecoder().decode(pt);
  } catch {
    return null;
  }
}

export async function getIntegrationConfig(
  adminClient: any,
  key: string,
  opts?: { envFallback?: string | null; allowEnvFallback?: boolean }
): Promise<{ value: string | null; source: ConfigSource }> {
  const cacheKey = key;
  const cached = memCache.get(cacheKey);
  if (cached && Date.now() - cached.at < TTL_MS) return { value: cached.value, source: cached.source };

  // DB-managed first
  try {
    const { data } = await adminClient.from("integration_settings").select("value").eq("key", key).maybeSingle();
    const v = data?.value;
    if (v && typeof v === "object") {
      if (v.enabled === false) {
        const out = { value: null, source: "missing" as const };
        memCache.set(cacheKey, { ...out, at: Date.now() });
        return out;
      }
      if (typeof v._enc === "string") {
        const dec = await decrypt(v._enc);
        if (dec) {
          const out = { value: dec, source: "db" as const };
          memCache.set(cacheKey, { ...out, at: Date.now() });
          return out;
        }
      }
      if (typeof v.plain === "string" && v.plain.trim()) {
        const out = { value: v.plain, source: "db" as const };
        memCache.set(cacheKey, { ...out, at: Date.now() });
        return out;
      }
    } else if (typeof v === "string" && v.trim()) {
      const out = { value: v, source: "db" as const };
      memCache.set(cacheKey, { ...out, at: Date.now() });
      return out;
    }
  } catch {
    // fall through to env fallback
  }

  const allowEnv = opts?.allowEnvFallback !== false;
  const envVal = opts?.envFallback ?? (allowEnv ? Deno.env.get(key) ?? null : null);
  if (envVal && String(envVal).trim()) {
    const out = { value: String(envVal), source: "env" as const };
    memCache.set(cacheKey, { ...out, at: Date.now() });
    return out;
  }
  const out = { value: null, source: "missing" as const };
  memCache.set(cacheKey, { ...out, at: Date.now() });
  return out;
}
