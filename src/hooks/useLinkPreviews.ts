import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

export type TwitterCardType = "summary" | "summary_large_image" | "app" | "player";

export interface LinkPreviewConfig {
  id: string;
  page_path: string;
  is_enabled: boolean;
  is_default: boolean;
  seo_title: string;
  og_title: string;
  meta_description: string;
  og_description: string;
  og_image_url: string;
  twitter_image_url: string;
  image_alt: string;
  website_name: string;
  canonical_url: string;
  twitter_card_type: TwitterCardType;
  created_at: string;
  updated_at: string;
}

export type LinkPreviewInput = Omit<LinkPreviewConfig, "id" | "created_at" | "updated_at">;

export const defaultLinkPreviewInput: LinkPreviewInput = {
  page_path: "/",
  is_enabled: true,
  is_default: false,
  seo_title: "",
  og_title: "",
  meta_description: "",
  og_description: "",
  og_image_url: "",
  twitter_image_url: "",
  image_alt: "",
  website_name: "Canvas Cartel",
  canonical_url: "",
  twitter_card_type: "summary_large_image",
};

export const normalizePagePath = (value: string): string => {
  const raw = (value || "").trim();
  if (!raw || raw === "*") return "*";
  try {
    // Allow full URL input; store pathname.
    if (raw.startsWith("http://") || raw.startsWith("https://")) {
      const u = new URL(raw);
      const p = u.pathname || "/";
      return p === "/" ? "/" : p.replace(/\/+$/, "");
    }
  } catch {
    // fall through
  }
  const withSlash = raw.startsWith("/") ? raw : `/${raw}`;
  if (withSlash === "/") return "/";
  return withSlash.replace(/\/+$/, "");
};

// link_preview_configs is created by migration 010 (not yet applied to any
// database and absent from generated DB types), so access it through an
// untyped handle until types are regenerated after the migration lands.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fromTable = (supabase as any).from.bind(supabase) as (table: string) => any;

export function useLinkPreviews() {
  return useQuery({
    queryKey: ["link_preview_configs"],
    queryFn: async () => {
      const { data, error } = await fromTable("link_preview_configs")
        .select("*")
        .order("is_default", { ascending: false })
        .order("page_path", { ascending: true });
      if (error) throw error;
      return (data || []) as LinkPreviewConfig[];
    },
  });
}

export function useSaveLinkPreview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Partial<LinkPreviewConfig> & { page_path: string }) => {
      const payload = {
        ...input,
        page_path: normalizePagePath(input.page_path),
        updated_at: new Date().toISOString(),
      };
      if (input.id) {
        const { data, error } = await fromTable("link_preview_configs")
          .update(payload)
          .eq("id", input.id)
          .select()
          .single();
        if (error) throw error;
        return data as LinkPreviewConfig;
      }
      const { data, error } = await fromTable("link_preview_configs")
        .insert(payload)
        .select()
        .single();
      if (error) throw error;
      return data as LinkPreviewConfig;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["link_preview_configs"] });
      toast.success("Link preview saved");
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error ? err.message : "Failed to save link preview");
    },
  });
}

export function useDeleteLinkPreview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await fromTable("link_preview_configs").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["link_preview_configs"] });
      toast.success("Link preview deleted");
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error ? err.message : "Failed to delete link preview");
    },
  });
}
