-- Meta Ad Automation (Engagement / Messaging campaigns with mandatory approval gate)

create table if not exists public.meta_ad_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  meta_user_id text not null,
  account_name text not null default '',
  encrypted_tokens text not null,
  token_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, meta_user_id)
);

create table if not exists public.meta_ad_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid references public.meta_ad_connections(id) on delete set null,
  ad_account_id text not null,
  ad_account_name text not null default '',
  currency text not null default 'INR',
  page_id text not null,
  page_name text not null default '',
  instagram_actor_id text,
  whatsapp_number text,
  objective text not null default 'OUTCOME_ENGAGEMENT'
    check (objective in ('OUTCOME_ENGAGEMENT')),
  conversation_platform text not null
    check (conversation_platform in ('whatsapp', 'instagram')),
  status text not null default 'pending_approval'
    check (status in ('draft', 'pending_approval', 'publishing', 'published', 'paused', 'rejected', 'failed')),
  media_type text not null check (media_type in ('image', 'video')),
  media_storage_path text not null,
  media_filename text not null default '',
  media_mime text not null default '',
  location_query text not null,
  location_resolved jsonb not null default '{}'::jsonb,
  budget_type text not null default 'daily' check (budget_type in ('daily', 'lifetime')),
  budget_amount numeric(12, 2) not null check (budget_amount > 0),
  start_time timestamptz not null,
  end_time timestamptz not null,
  media_analysis jsonb not null default '{}'::jsonb,
  ad_library_insights jsonb not null default '{}'::jsonb,
  targeting jsonb not null default '{}'::jsonb,
  primary_text text not null default '',
  headline text not null default '',
  prefilled_message text not null default '',
  ice_breakers jsonb not null default '[]'::jsonb,
  meta_campaign_id text,
  meta_adset_id text,
  meta_creative_id text,
  meta_ad_id text,
  meta_media_ref text,
  launch_status text not null default 'ACTIVE' check (launch_status in ('ACTIVE', 'PAUSED')),
  error_message text,
  approved_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists meta_ad_connections_user_idx on public.meta_ad_connections (user_id);
create index if not exists meta_ad_campaigns_user_created_idx on public.meta_ad_campaigns (user_id, created_at desc);
create index if not exists meta_ad_campaigns_status_idx on public.meta_ad_campaigns (user_id, status);

alter table public.meta_ad_connections enable row level security;
alter table public.meta_ad_campaigns enable row level security;

revoke all on public.meta_ad_connections, public.meta_ad_campaigns from anon, authenticated;
grant all on public.meta_ad_connections, public.meta_ad_campaigns to service_role;

drop trigger if exists update_meta_ad_connections_updated_at on public.meta_ad_connections;
create trigger update_meta_ad_connections_updated_at
  before update on public.meta_ad_connections
  for each row
  execute function public.update_updated_at();

drop trigger if exists update_meta_ad_campaigns_updated_at on public.meta_ad_campaigns;
create trigger update_meta_ad_campaigns_updated_at
  before update on public.meta_ad_campaigns
  for each row
  execute function public.update_updated_at();
