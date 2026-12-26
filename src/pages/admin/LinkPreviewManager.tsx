import { useEffect, useMemo, useState } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Copy, Globe, Image as ImageIcon, Link2, Loader2, Plus, Save, Search, Trash2, Upload } from "lucide-react";
import {
  LinkPreviewConfig,
  LinkPreviewInput,
  defaultLinkPreviewInput,
  normalizePagePath,
  useDeleteLinkPreview,
  useLinkPreviews,
  useSaveLinkPreview,
} from "@/hooks/useLinkPreviews";

const KNOWN_PAGES = ["/", "/about", "/services", "/services/n8n-automation", "/projects", "/contact", "/career", "/privacy", "/terms"];

const emptyForm = (): LinkPreviewInput => ({ ...defaultLinkPreviewInput });

function toInput(cfg: LinkPreviewConfig): LinkPreviewInput {
  const { id, created_at, updated_at, ...rest } = cfg;
  return rest;
}

function absoluteUrl(url: string, origin: string) {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("/")) return `${origin}${url}`;
  return url;
}

function isValidHttpUrl(value: string) {
  if (!value) return true;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch { return false; }
}

const PreviewCard = ({ platform, title, description, image, url, siteName }:{platform:string; title:string; description:string; image:string; url:string; siteName:string;}) => (
  <div className="border rounded-lg overflow-hidden bg-background">
    <div className="px-3 py-2 border-b text-xs font-medium text-muted-foreground flex items-center gap-2"><Globe className="h-3 w-3" />{platform}</div>
    {image ? (
      <img src={image} alt="Preview" className="w-full h-40 object-cover bg-muted" onError={(e)=>{(e.currentTarget as HTMLImageElement).style.display='none';}} />
    ) : (
      <div className="w-full h-40 bg-muted flex items-center justify-center text-muted-foreground text-xs"><ImageIcon className="h-5 w-5 mr-2" />No image</div>
    )}
    <div className="p-3 space-y-1">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground truncate">{siteName || "canvascartel.in"}</p>
      <p className="text-sm font-semibold line-clamp-2">{title || "Preview title"}</p>
      <p className="text-xs text-muted-foreground line-clamp-2">{description || "Preview description will appear here."}</p>
      <p className="text-[11px] text-muted-foreground truncate">{url || "https://canvascartel.in/"}</p>
    </div>
  </div>
);

export default function LinkPreviewManager() {
  const { data: configs = [], isLoading } = useLinkPreviews();
  const save = useSaveLinkPreview();
  const del = useDeleteLinkPreview();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all"|"enabled"|"disabled"|"default">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<LinkPreviewInput>(emptyForm());
  const [uploading, setUploading] = useState<"og"|"twitter"|null>(null);
  const origin = typeof window !== "undefined" ? window.location.origin : "https://canvascartel.in";

  const selected = useMemo(() => configs.find(c => c.id === selectedId) || null, [configs, selectedId]);

  useEffect(() => {
    if (selected) setForm(toInput(selected));
  }, [selected]);

  useEffect(() => {
    if (!selectedId && configs.length > 0) {
      // no auto-select to avoid surprise edits
    }
  }, [configs, selectedId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return configs.filter(c => {
      if (filter === "enabled" && !c.is_enabled) return false;
      if (filter === "disabled" && c.is_enabled) return false;
      if (filter === "default" && !c.is_default) return false;
      if (!q) return true;
      return [c.page_path, c.seo_title, c.og_title, c.meta_description].join(" ").toLowerCase().includes(q);
    });
  }, [configs, search, filter]);

  const startNew = (path = "/") => { setSelectedId(null); setForm({ ...emptyForm(), page_path: path }); };
  const startDuplicate = () => {
    if (!selected) return;
    const copy = { ...toInput(selected), page_path: `${normalizePagePath(selected.page_path)}-copy`, is_default: false };
    setSelectedId(null);
    setForm(copy);
    toast.info("Duplicated into editor. Change the URL/slug and save.");
  };

  const validate = (): string | null => {
    const path = normalizePagePath(form.page_path);
    if (!path) return "Page URL/slug is required.";
    if (!path.startsWith("/") && path !== "*") return "Page path must start with '/' or be '*'.";
    if (form.is_default && path !== "*") return "Global default config must use path '*'.";
    for (const f of ["og_image_url","twitter_image_url","canonical_url"] as const) {
      const v = form[f];
      if (v && !isValidHttpUrl(v)) return `${f.split('_').join(' ')} must be a valid http/https URL.`;
    }
    if (form.og_image_url && !form.og_image_url.startsWith("https://")) return "OG image must use a public HTTPS URL.";
    if (form.twitter_image_url && !form.twitter_image_url.startsWith("https://")) return "Twitter image must use a public HTTPS URL.";
    return null;
  };

  const handleSave = async () => {
    const err = validate();
    if (err) { toast.error(err); return; }
    const normalized = normalizePagePath(form.page_path);
    const payload: Partial<LinkPreviewConfig> & { page_path: string } = { ...form, page_path: normalized, ...(selectedId ? { id: selectedId } : {}) };
    if (payload.is_default) payload.page_path = "*";
    const saved = await save.mutateAsync(payload);
    setSelectedId(saved.id);
  };

  const handleDelete = async () => {
    if (!selected) return;
    if (!confirm(`Delete link preview config for "${selected.page_path}"?`)) return;
    await del.mutateAsync(selected.id);
    setSelectedId(null);
    setForm(emptyForm());
  };

  const handleUpload = async (file: File, target: "og"|"twitter") => {
    if (!file.type.startsWith("image/")) { toast.error("Please upload an image file."); return; }
    const allowed = ["image/png","image/jpeg","image/webp","image/gif"];
    if (!allowed.includes(file.type)) { toast.error("Use PNG, JPG, WEBP or GIF."); return; }
    if (file.size > 5 * 1024 * 1024) { toast.error("Image must be under 5MB."); return; }
    setUploading(target);
    try {
      const ext = (file.name.split(".").pop() || "png").toLowerCase();
      const pathSafe = normalizePagePath(form.page_path).replace(/[^a-z0-9]/gi,'-').replace(/-+/g,'-').replace(/^-|-$/g,'') || 'home';
      const filePath = `link-previews/${pathSafe}-${target}-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from("site-assets").upload(filePath, file, { upsert: false });
      if (upErr) throw upErr;
      const { data: { publicUrl } } = supabase.storage.from("site-assets").getPublicUrl(filePath);
      setForm(f => ({ ...f, ...(target === "og" ? { og_image_url: publicUrl } : { twitter_image_url: publicUrl }) }));
      toast.success("Image uploaded. Save to publish this config.");
    } catch (e: unknown) {
      console.error(e);
      toast.error(e instanceof Error ? e.message : "Image upload failed");
    } finally { setUploading(null); }
  };

  const previewTitle = form.og_title || form.seo_title || "Canvas Cartel";
  const previewDesc = form.og_description || form.meta_description || "Creative design and marketing studio.";
  const previewImage = form.og_image_url;
  const previewUrl = form.canonical_url || absoluteUrl(normalizePagePath(form.page_path || "/"), origin === "http://localhost:3000" ? "https://canvascartel.in" : origin);
  const previewSite = form.website_name || "Canvas Cartel";

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-3xl font-display font-bold">Link Preview Manager</h1>
            <p className="text-muted-foreground mt-1">Control how your URLs look when shared on WhatsApp, Facebook, LinkedIn, X and Telegram.</p>
          </div>
          <Button onClick={() => startNew("/")}><Plus className="h-4 w-4 mr-2" />New Preview</Button>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Pages & Configs</CardTitle>
              <CardDescription>Search, filter, and select a URL config.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="relative">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input className="pl-9" placeholder="Search path or title..." value={search} onChange={e=>setSearch(e.target.value)} />
              </div>
              <Select value={filter} onValueChange={(v: string) => setFilter(v as typeof filter)}>
                <SelectTrigger><SelectValue placeholder="Filter" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="enabled">Enabled</SelectItem>
                  <SelectItem value="disabled">Disabled</SelectItem>
                  <SelectItem value="default">Global default</SelectItem>
                </SelectContent>
              </Select>
              <div className="border rounded-md max-h-[420px] overflow-auto divide-y">
                {isLoading && <div className="p-4 text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading...</div>}
                {!isLoading && filtered.length === 0 && <div className="p-4 text-sm text-muted-foreground">No configs found. Create one.</div>}
                {filtered.map(c => (
                  <button key={c.id} onClick={()=>setSelectedId(c.id)} className={`w-full text-left p-3 hover:bg-muted/50 ${selectedId===c.id ? 'bg-muted' : ''}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-sm truncate">{c.page_path === '*' ? 'Global Default (*)' : c.page_path}</span>
                      <div className="flex gap-1">
                        {c.is_default && <Badge variant="secondary">Default</Badge>}
                        <Badge variant={c.is_enabled ? "default" : "outline"}>{c.is_enabled ? 'On' : 'Off'}</Badge>
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground truncate mt-1">{c.og_title || c.seo_title || 'No title set'}</p>
                  </button>
                ))}
              </div>
              <div className="pt-2">
                <p className="text-xs text-muted-foreground mb-2">Quick add known page:</p>
                <div className="flex flex-wrap gap-2">
                  {KNOWN_PAGES.map(p => (
                    <Button key={p} variant="outline" size="sm" onClick={()=>startNew(p)}>{p}</Button>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="space-y-6">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <CardTitle className="text-lg">{selected ? `Edit: ${selected.page_path}` : 'Create / Edit Preview'}</CardTitle>
                    <CardDescription>Custom configs override default SEO/OG metadata for the matching URL.</CardDescription>
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    {selected && <Button variant="outline" onClick={startDuplicate}><Copy className="h-4 w-4 mr-2" />Duplicate</Button>}
                    {selected && <Button variant="destructive" onClick={handleDelete} disabled={del.isPending}><Trash2 className="h-4 w-4 mr-2" />Delete</Button>}
                    <Button onClick={handleSave} disabled={save.isPending}>{save.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}Save / Publish</Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Page URL / slug</Label>
                    <Input value={form.page_path} onChange={e=>setForm({...form, page_path: e.target.value})} placeholder="/about or https://canvascartel.in/about or *" />
                    <p className="text-xs text-muted-foreground">Use <code>*</code> for global default. Paths are normalized.</p>
                  </div>
                  <div className="space-y-2">
                    <Label>Website name (og:site_name)</Label>
                    <Input value={form.website_name} onChange={e=>setForm({...form, website_name: e.target.value})} placeholder="Canvas Cartel" />
                  </div>
                </div>

                <div className="flex flex-wrap gap-6">
                  <label className="flex items-center gap-2 text-sm"><Switch checked={form.is_enabled} onCheckedChange={v=>setForm({...form, is_enabled:v})} /> Enabled</label>
                  <label className="flex items-center gap-2 text-sm"><Switch checked={form.is_default} onCheckedChange={v=>setForm({...form, is_default:v, page_path: v ? '*' : (form.page_path==='*'?'/':form.page_path)})} /> Global default</label>
                </div>

                <div className="grid md:grid-cols-2 gap-4">
                  <div className="space-y-2"><Label>SEO title</Label><Input value={form.seo_title} onChange={e=>setForm({...form, seo_title:e.target.value})} placeholder="Page title" /></div>
                  <div className="space-y-2"><Label>Open Graph title (og:title)</Label><Input value={form.og_title} onChange={e=>setForm({...form, og_title:e.target.value})} placeholder="Social share title" /></div>
                </div>
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="space-y-2"><Label>Meta description</Label><Textarea value={form.meta_description} onChange={e=>setForm({...form, meta_description:e.target.value})} placeholder="Meta description" /></div>
                  <div className="space-y-2"><Label>Open Graph description (og:description)</Label><Textarea value={form.og_description} onChange={e=>setForm({...form, og_description:e.target.value})} placeholder="Social share description" /></div>
                </div>
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Open Graph image (HTTPS URL)</Label>
                    <Input value={form.og_image_url} onChange={e=>setForm({...form, og_image_url:e.target.value})} placeholder="https://..." />
                    <div className="flex items-center gap-2">
                      <Input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={e=>{const f=e.target.files?.[0]; if(f) handleUpload(f,'og'); e.currentTarget.value='';}} disabled={uploading==='og'} />
                      {uploading==='og' && <Loader2 className="h-4 w-4 animate-spin" />}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Twitter/X image (HTTPS URL)</Label>
                    <Input value={form.twitter_image_url} onChange={e=>setForm({...form, twitter_image_url:e.target.value})} placeholder="https://... (falls back to OG image)" />
                    <div className="flex items-center gap-2">
                      <Input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={e=>{const f=e.target.files?.[0]; if(f) handleUpload(f,'twitter'); e.currentTarget.value='';}} disabled={uploading==='twitter'} />
                      {uploading==='twitter' && <Loader2 className="h-4 w-4 animate-spin" />}
                    </div>
                  </div>
                </div>
                <div className="grid md:grid-cols-3 gap-4">
                  <div className="space-y-2"><Label>Canonical URL</Label><Input value={form.canonical_url} onChange={e=>setForm({...form, canonical_url:e.target.value})} placeholder="https://canvascartel.in/about" /></div>
                  <div className="space-y-2"><Label>Image alt text</Label><Input value={form.image_alt} onChange={e=>setForm({...form, image_alt:e.target.value})} placeholder="Describe the preview image" /></div>
                  <div className="space-y-2">
                    <Label>Twitter card type</Label>
                    <Select value={form.twitter_card_type} onValueChange={(v: string) => setForm({ ...form, twitter_card_type: v as LinkPreviewInput["twitter_card_type"] })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="summary_large_image">summary_large_image</SelectItem>
                        <SelectItem value="summary">summary</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">Note: WhatsApp/Facebook/LinkedIn/X/Twitter crawlers do not execute SPA JavaScript reliably. This manager saves configs and updates client meta; for true crawler-visible previews, serve these tags server-side (see edge function <code>link-preview</code> / prerender proxy).</p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Live Preview</CardTitle>
                <CardDescription>Instant approximation of how the share card will look.</CardDescription>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue="whatsapp">
                  <TabsList className="flex flex-wrap h-auto">
                    <TabsTrigger value="whatsapp">WhatsApp</TabsTrigger>
                    <TabsTrigger value="facebook">Facebook</TabsTrigger>
                    <TabsTrigger value="linkedin">LinkedIn</TabsTrigger>
                    <TabsTrigger value="x">X</TabsTrigger>
                    <TabsTrigger value="telegram">Telegram</TabsTrigger>
                  </TabsList>
                  {(["whatsapp","facebook","linkedin","x","telegram"] as const).map(p => (
                    <TabsContent key={p} value={p} className="mt-4">
                      <div className="max-w-xl">
                        <PreviewCard platform={p.toUpperCase()} title={previewTitle} description={previewDesc} image={p==='x' && form.twitter_image_url ? form.twitter_image_url : previewImage} url={previewUrl} siteName={previewSite} />
                      </div>
                    </TabsContent>
                  ))}
                </Tabs>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
