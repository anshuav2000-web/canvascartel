import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, Save, Shield, Trash2, XCircle } from "lucide-react";

type Field = { key: string; label: string; secret: boolean; required: boolean; runtimeManaged: boolean; configured: boolean; masked: string | null; source: string; enabled: boolean; lastTestStatus: string | null; lastTestedAt: string | null; lastTestMessage: string | null; };
type Integration = { id: string; name: string; category: string; description: string; status: "green"|"yellow"|"red"|"grey"; fields: Field[] };

const statusBadge = (status: string) => {
  if (status === "green") return <Badge className="bg-green-600">Connected</Badge>;
  if (status === "red") return <Badge variant="destructive">Failed</Badge>;
  if (status === "yellow") return <Badge className="bg-amber-500">Needs attention</Badge>;
  return <Badge variant="secondary">Not configured</Badge>;
};

function HistoryPanel({ title, action, columns }: { title: string; action: "audit_log" | "test_history"; columns: string[] }) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [action],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("admin-integrations", { body: { action, limit: 50 } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data as { items: any[]; warning?: string };
    },
  });
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div><CardTitle>{title}</CardTitle><CardDescription>Latest 50 records (server-side, admin-only). Secrets are never shown.</CardDescription></div>
        <Button variant="outline" size="sm" onClick={() => refetch()}><RefreshCw className="h-4 w-4 mr-2" />Refresh</Button>
      </CardHeader>
      <CardContent>
        {isLoading && <div className="text-sm text-muted-foreground">Loading...</div>}
        {error && <div className="text-sm text-destructive">{(error as Error).message}</div>}
        {data?.warning && <div className="text-sm text-muted-foreground mb-2">{data.warning}</div>}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-border">{columns.map(c => <th key={c} className="text-left py-2 pr-3 font-medium">{c}</th>)}</tr></thead>
            <tbody>
              {(data?.items ?? []).length === 0 && !isLoading && <tr><td className="py-3 text-muted-foreground" colSpan={columns.length}>No records yet.</td></tr>}
              {(data?.items ?? []).map((row: any) => (
                <tr key={row.id} className="border-b border-border/50 align-top">
                  {columns.map(c => <td key={c} className="py-2 pr-3 text-muted-foreground break-all">{typeof row[c] === "boolean" ? String(row[c]) : (row[c] ?? "-")}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

export default function EnvironmentIntegrations() {
  const qc = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["admin-integrations"],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("admin-integrations", { body: { action: "list" } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data as { integrations: Integration[]; edgeFunctions: any[]; generatedAt: string };
    },
  });

  const saveMutation = useMutation({
    mutationFn: async ({ key, value }: { key: string; value: string }) => {
      const { data, error } = await supabase.functions.invoke("admin-integrations", { body: { action: "save", key, value, enabled: true } });
      if (error) throw error; if (data?.error) throw new Error(data.error); return data;
    },
    onSuccess: (_d, vars) => { toast.success(`Saved ${vars.key}`); setDrafts(p => ({ ...p, [vars.key]: "" })); qc.invalidateQueries({ queryKey: ["admin-integrations"] }); },
    onError: (e: any) => toast.error(e.message || "Save failed"),
  });

  const deleteMutation = useMutation({
    mutationFn: async (key: string) => {
      const { data, error } = await supabase.functions.invoke("admin-integrations", { body: { action: "delete", key } });
      if (error) throw error; if (data?.error) throw new Error(data.error); return data;
    },
    onSuccess: () => { toast.success("Configuration removed"); qc.invalidateQueries({ queryKey: ["admin-integrations"] }); },
    onError: (e: any) => toast.error(e.message || "Delete failed"),
  });

  const testMutation = useMutation({
    mutationFn: async (integration: string) => {
      const { data, error } = await supabase.functions.invoke("admin-integrations", { body: { action: "test", integration } });
      if (error) throw error; if (data?.error) throw new Error(data.error); return data;
    },
    onSuccess: (data) => { toast.success(data?.ok ? "Connection test passed" : "Connection test completed with issues"); qc.invalidateQueries({ queryKey: ["admin-integrations"] }); },
    onError: (e: any) => toast.error(e.message || "Test failed"),
  });

  const summary = useMemo(() => {
    const list = data?.integrations ?? [];
    return {
      total: list.length,
      connected: list.filter(i => i.status === "green").length,
      missing: list.filter(i => i.status === "grey").length,
      failed: list.filter(i => i.status === "red").length,
      pending: list.filter(i => i.status === "yellow").length,
    };
  }, [data]);

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-3xl font-display font-bold text-gradient">Environment & Integrations</h1>
            <p className="text-muted-foreground mt-1">Manage backend integrations, verify connections, and review configuration status. Secrets are never shown in plaintext.</p>
          </div>
          <Button variant="outline" onClick={() => refetch()} disabled={isLoading}><RefreshCw className={`h-4 w-4 mr-2 ${isLoading ? "animate-spin" : ""}`} />Refresh</Button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {[ ["Total", summary.total], ["Connected", summary.connected], ["Missing", summary.missing], ["Failed", summary.failed], ["Pending", summary.pending] ].map(([label, value]) => (
            <Card key={String(label)}><CardContent className="pt-6"><div className="text-2xl font-bold">{value as number}</div><p className="text-sm text-muted-foreground">{label as string}</p></CardContent></Card>
          ))}
        </div>

        {error && <Card className="border-destructive/40"><CardContent className="pt-6 text-sm text-destructive">Failed to load integration status: {(error as Error).message}. The server-side `admin-integrations` function must be deployed and you must be logged in as an admin.</CardContent></Card>}

        {isLoading ? <div className="flex items-center justify-center h-40"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div> : (
          <div className="space-y-6">
            {(data?.integrations ?? []).map((integration) => (
              <Card key={integration.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
                  <div>
                    <CardTitle className="flex items-center gap-2">{integration.name} {statusBadge(integration.status)}</CardTitle>
                    <CardDescription className="mt-1">{integration.description}</CardDescription>
                  </div>
                  <Button variant="outline" onClick={() => testMutation.mutate(integration.id)} disabled={testMutation.isPending}>
                    {testMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Shield className="h-4 w-4 mr-2" />}Test connection
                  </Button>
                </CardHeader>
                <CardContent className="space-y-4">
                  {integration.fields.map((field) => (
                    <div key={field.key} className="rounded-lg border border-border p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div>
                          <div className="font-medium flex items-center gap-2">{field.label} {field.required && <Badge variant="outline">Required</Badge>} {field.runtimeManaged && <Badge variant="secondary">Runtime managed</Badge>}</div>
                          <div className="text-xs text-muted-foreground mt-1">{field.key} • source: {field.source} • {field.configured ? "configured" : "missing"}</div>
                        </div>
                        <div className="text-xs text-muted-foreground text-right">
                          {field.lastTestStatus === "passed" && <span className="inline-flex items-center gap-1 text-green-600"><CheckCircle2 className="h-3.5 w-3.5" />Passed</span>}
                          {field.lastTestStatus === "failed" && <span className="inline-flex items-center gap-1 text-destructive"><XCircle className="h-3.5 w-3.5" />Failed</span>}
                          {!field.lastTestStatus && <span className="inline-flex items-center gap-1"><AlertCircle className="h-3.5 w-3.5" />Not tested</span>}
                          {field.lastTestedAt && <div>Last tested: {new Date(field.lastTestedAt).toLocaleString()}</div>}
                        </div>
                      </div>
                      {field.lastTestMessage && <div className="text-xs text-muted-foreground bg-muted/40 rounded p-2">{field.lastTestMessage}</div>}
                      <div className="flex gap-2 flex-col sm:flex-row">
                        <Input
                          type={field.secret ? "password" : "text"}
                          placeholder={field.runtimeManaged ? "Managed in deployment runtime (read-only here)" : (field.configured ? `Configured (${field.masked ?? "hidden"}) — enter new value to replace` : "Enter value")}
                          value={drafts[field.key] ?? ""}
                          onChange={(e) => setDrafts(p => ({ ...p, [field.key]: e.target.value }))}
                          disabled={field.runtimeManaged}
                        />
                        <Button onClick={() => saveMutation.mutate({ key: field.key, value: drafts[field.key] ?? "" })} disabled={field.runtimeManaged || saveMutation.isPending || !(drafts[field.key] ?? "").trim()}>
                          <Save className="h-4 w-4 mr-2" />Save
                        </Button>
                        <Button variant="outline" onClick={() => deleteMutation.mutate(field.key)} disabled={field.runtimeManaged || deleteMutation.isPending || !field.configured}>
                          <Trash2 className="h-4 w-4 mr-2" />Remove
                        </Button>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ))}

            <Card>
              <CardHeader>
                <CardTitle>Edge Functions</CardTitle>
                <CardDescription>Repository-detected functions. Deployment/health checks require the server-side test endpoint and deployed functions.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {(data?.edgeFunctions ?? []).map((fn: any) => (
                  <div key={fn.name} className="rounded-lg border border-border p-3 text-sm flex items-center justify-between gap-2">
                    <span className="font-medium">{fn.name}</span>
                    <Badge variant="secondary">Repo present</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>

            <HistoryPanel title="Audit History" action="audit_log" columns={["created_at","integration_key","action","success","actor_user_id"]} />
            <HistoryPanel title="Connection Test History" action="test_history" columns={["tested_at","integration_id","status","message","tested_by"]} />
            <p className="text-xs text-muted-foreground">Note: runtime-managed values (Supabase URL/keys/ATTEMPT_HASH_KEY/ALLOWED_ORIGINS) are read from deployment runtime and cannot be changed here. n8n/Resend/GSC values can be stored server-side in encrypted integration settings when `INTEGRATION_SECRETS_KEY` is configured. Production migration/deploy is required before this page is fully operational.</p>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
