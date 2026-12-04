create table if not exists public.growth_sources (
  id uuid primary key default gen_random_uuid(),
  platform text not null default 'telegram' check (platform = 'telegram'),
  source_type text not null check (source_type in ('channel','group','supergroup','unknown')),
  title text not null,
  public_url text not null unique,
  username text,
  language text not null default 'uz',
  topic text,
  description text,
  member_count integer check (member_count is null or member_count >= 0),
  activity_score numeric(5,2) not null default 0 check (activity_score between 0 and 100),
  audience_fit_score numeric(5,2) not null default 0 check (audience_fit_score between 0 and 100),
  collaboration_score numeric(5,2) not null default 0 check (collaboration_score between 0 and 100),
  discovery_method text not null default 'manual_or_search',
  source_status text not null default 'discovered' check (source_status in ('discovered','review_needed','authorized','blocked','not_relevant')),
  posting_permission text not null default 'unknown' check (posting_permission in ('unknown','not_allowed','admin_required','authorized')),
  rules_summary text,
  last_checked_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.growth_drafts (
  id uuid primary key default gen_random_uuid(),
  source_id uuid references public.growth_sources(id) on delete set null,
  content_type text not null check (content_type in ('promo','quiz_challenge','partnership','announcement')),
  language text not null default 'uz',
  message_text text not null,
  image_prompt text,
  image_url text,
  rationale text,
  status text not null default 'pending_approval' check (status in ('pending_approval','approved','rejected','published','failed')),
  approved_at timestamptz,
  approved_by text,
  published_at timestamptz,
  telegram_message_id bigint,
  publication_result jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.growth_publications (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.growth_sources(id) on delete restrict,
  draft_id uuid references public.growth_drafts(id) on delete set null,
  target_url text not null,
  telegram_message_id bigint,
  status text not null check (status in ('sent','failed','deleted','unknown')),
  sent_at timestamptz,
  error_text text,
  metrics jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table if not exists public.growth_attributions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid references public.growth_sources(id) on delete set null,
  invite_link text unique,
  invite_name text,
  joins_count integer not null default 0 check (joins_count >= 0),
  first_seen_at timestamptz,
  last_seen_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table if not exists public.growth_runs (
  id uuid primary key default gen_random_uuid(),
  run_type text not null check (run_type in ('discovery','scoring','drafting','publishing','analytics')),
  status text not null default 'running' check (status in ('running','completed','partial','failed')),
  query_summary text,
  found_count integer not null default 0,
  accepted_count integer not null default 0,
  rejected_count integer not null default 0,
  report jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create table if not exists public.growth_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists growth_sources_rank_idx on public.growth_sources(source_status,collaboration_score desc,audience_fit_score desc);
create index if not exists growth_sources_topic_idx on public.growth_sources(topic,language,created_at desc);
create index if not exists growth_drafts_status_idx on public.growth_drafts(status,created_at desc);
create index if not exists growth_publications_source_idx on public.growth_publications(source_id,sent_at desc);
create index if not exists growth_runs_recent_idx on public.growth_runs(started_at desc);
alter table public.growth_sources enable row level security;
alter table public.growth_drafts enable row level security;
alter table public.growth_publications enable row level security;
alter table public.growth_attributions enable row level security;
alter table public.growth_runs enable row level security;
alter table public.growth_settings enable row level security;
revoke all on public.growth_sources,public.growth_drafts,public.growth_publications,public.growth_attributions,public.growth_runs,public.growth_settings from anon,authenticated;
grant all on public.growth_sources,public.growth_drafts,public.growth_publications,public.growth_attributions,public.growth_runs,public.growth_settings to service_role;

create table if not exists public.growth_referrals (
  id uuid primary key default gen_random_uuid(),
  attribution_id uuid not null references public.growth_attributions(id) on delete cascade,
  user_hash text not null check (length(user_hash)=64),
  event_type text not null check (event_type in ('channel_join','bot_start')),
  created_at timestamptz not null default now(),
  unique(attribution_id,user_hash,event_type)
);
create index if not exists growth_referrals_attribution_idx on public.growth_referrals(attribution_id,created_at desc);
alter table public.growth_referrals enable row level security;
revoke all on public.growth_referrals from anon,authenticated;
grant all on public.growth_referrals to service_role;
create or replace function public.increment_growth_attribution(p_attribution_id uuid)
returns void language sql security definer set search_path=public
as $$ update public.growth_attributions set joins_count=joins_count+1,first_seen_at=coalesce(first_seen_at,now()),last_seen_at=now() where id=p_attribution_id; $$;
revoke all on function public.increment_growth_attribution(uuid) from public,anon,authenticated;
grant execute on function public.increment_growth_attribution(uuid) to service_role;
