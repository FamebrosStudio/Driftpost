-- Per-brand daily Instagram targets + direct-Instagram sync source.
create table if not exists public.brand_daily_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  brand_key text not null,
  brand_name text not null,
  daily_target integer not null default 1 check (daily_target between 1 and 10),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, brand_key)
);
alter table public.brand_daily_targets enable row level security;
revoke all on public.brand_daily_targets from anon, authenticated;
grant all on public.brand_daily_targets to service_role;
drop trigger if exists update_brand_daily_targets_updated_at on public.brand_daily_targets;
create trigger update_brand_daily_targets_updated_at before update on public.brand_daily_targets
  for each row execute function public.update_updated_at();

-- Allow 'direct' (published on Instagram itself, detected via Graph API).
alter table public.daily_brand_posts drop constraint if exists daily_brand_posts_source_check;
alter table public.daily_brand_posts add constraint daily_brand_posts_source_check
  check (source in ('auto', 'manual', 'direct'));
