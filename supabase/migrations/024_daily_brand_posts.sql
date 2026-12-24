-- Daily Brand Posting Tracker (auto-resets daily at 12:00 AM IST via post_date keying)

create table if not exists public.daily_brand_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  post_date date not null,
  brand_key text not null,
  brand_name text not null,
  source text not null default 'auto' check (source in ('auto', 'manual')),
  platforms text[] not null default '{}',
  content_types text[] not null default '{}',
  entries jsonb not null default '[]'::jsonb,
  posted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, post_date, brand_key)
);

create index if not exists daily_brand_posts_user_date_idx
  on public.daily_brand_posts (user_id, post_date desc);

alter table public.daily_brand_posts enable row level security;

revoke all on public.daily_brand_posts from anon, authenticated;
grant all on public.daily_brand_posts to service_role;

drop trigger if exists update_daily_brand_posts_updated_at on public.daily_brand_posts;
create trigger update_daily_brand_posts_updated_at
  before update on public.daily_brand_posts
  for each row
  execute function public.update_updated_at();
