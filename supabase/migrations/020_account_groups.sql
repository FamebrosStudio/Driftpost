-- Synced user account groups for Stage 1 + Google Drive & Team Video filename routing

create table if not exists public.account_groups (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  name text not null,
  account_ids text[] not null default '{}',
  platforms text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists account_groups_user_idx on public.account_groups (user_id);

alter table public.account_groups enable row level security;

revoke all on public.account_groups from anon, authenticated;
grant all on public.account_groups to service_role;

drop trigger if exists update_account_groups_updated_at on public.account_groups;
create trigger update_account_groups_updated_at
  before update on public.account_groups
  for each row
  execute function public.update_updated_at();
