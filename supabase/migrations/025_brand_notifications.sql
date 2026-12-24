-- Brand Tag & Collaboration Request Pop-up Notifications (manual review only)

create table if not exists public.brand_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid references public.platform_connections(id) on delete set null,
  platform text not null check (platform in ('instagram', 'facebook')),
  brand_name text not null,
  event_type text not null check (event_type in ('story_tag', 'post_tag', 'reel_tag', 'collab_request')),
  actor_name text not null default '',
  actor_id text,
  external_event_id text not null,
  content_url text,
  preview_text text not null default '',
  dismissed boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, external_event_id)
);

create index if not exists brand_notifications_user_active_idx
  on public.brand_notifications (user_id, dismissed, created_at desc);

alter table public.brand_notifications enable row level security;

revoke all on public.brand_notifications from anon, authenticated;
grant all on public.brand_notifications to service_role;
