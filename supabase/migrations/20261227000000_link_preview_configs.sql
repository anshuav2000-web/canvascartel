-- Stage 6 candidate / Link Preview Manager (DRAFT - do not apply without explicit approval)
-- Creates public.link_preview_configs for per-URL social preview overrides.

create extension if not exists pgcrypto;

create table if not exists public.link_preview_configs (
  id uuid primary key default gen_random_uuid(),
  page_path text not null,
  is_enabled boolean not null default true,
  is_default boolean not null default false,
  seo_title text not null default '',
  og_title text not null default '',
  meta_description text not null default '',
  og_description text not null default '',
  og_image_url text not null default '',
  twitter_image_url text not null default '',
  image_alt text not null default '',
  website_name text not null default '',
  canonical_url text not null default '',
  twitter_card_type text not null default 'summary_large_image',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint link_preview_configs_page_path_unique unique (page_path),
  constraint link_preview_configs_twitter_card_type_check
    check (twitter_card_type in ('summary', 'summary_large_image', 'app', 'player'))
);

create index if not exists link_preview_configs_enabled_idx on public.link_preview_configs (is_enabled);
create index if not exists link_preview_configs_default_idx on public.link_preview_configs (is_default);

create or replace function public.set_link_preview_configs_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_link_preview_configs_updated_at on public.link_preview_configs;
create trigger trg_link_preview_configs_updated_at
before update on public.link_preview_configs
for each row execute function public.set_link_preview_configs_updated_at();

alter table public.link_preview_configs enable row level security;

-- Public read: crawlers/client need to resolve preview config by URL.
drop policy if exists "Public can read enabled link preview configs" on public.link_preview_configs;
create policy "Public can read enabled link preview configs"
on public.link_preview_configs
for select
to anon, authenticated
using (true);

-- Admin manage
drop policy if exists "Admins can manage link preview configs" on public.link_preview_configs;
create policy "Admins can manage link preview configs"
on public.link_preview_configs
for all
to authenticated
using (public.has_role(auth.uid(), 'admin'))
with check (public.has_role(auth.uid(), 'admin'));

comment on table public.link_preview_configs is 'Per-page/global Open Graph and social link preview overrides managed from admin.';
