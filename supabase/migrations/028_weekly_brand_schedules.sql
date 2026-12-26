-- Per-brand posting plans. Per-platform daily targets remain unchanged.
create table if not exists public.brand_posting_schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  brand_key text not null,
  brand_name text not null,
  schedule_type text not null default 'daily'
    check (schedule_type in ('daily', 'weekly', 'footage-based')),
  weekly_target integer,
  posting_days smallint[] not null default '{}',
  start_date date,
  timezone text not null default 'Asia/Kolkata',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, brand_key),
  check (
    (schedule_type = 'weekly' and weekly_target is not null and weekly_target between 1 and 10
      and cardinality(posting_days) = least(weekly_target, 7)
      and posting_days <@ array[1,2,3,4,5,6,7]::smallint[]
      and cardinality(array_remove(posting_days, 1)) >= cardinality(posting_days) - 1
      and cardinality(array_remove(posting_days, 2)) >= cardinality(posting_days) - 1
      and cardinality(array_remove(posting_days, 3)) >= cardinality(posting_days) - 1
      and cardinality(array_remove(posting_days, 4)) >= cardinality(posting_days) - 1
      and cardinality(array_remove(posting_days, 5)) >= cardinality(posting_days) - 1
      and cardinality(array_remove(posting_days, 6)) >= cardinality(posting_days) - 1
      and cardinality(array_remove(posting_days, 7)) >= cardinality(posting_days) - 1)
    or (schedule_type <> 'weekly' and weekly_target is null and cardinality(posting_days) = 0)
  )
);

alter table public.brand_posting_schedules enable row level security;
revoke all on public.brand_posting_schedules from anon, authenticated;
grant all on public.brand_posting_schedules to service_role;

drop trigger if exists update_brand_posting_schedules_updated_at on public.brand_posting_schedules;
create trigger update_brand_posting_schedules_updated_at before update
  on public.brand_posting_schedules for each row execute function public.update_updated_at();

-- Existing targets retain their daily behavior, including platform-specific targets.
insert into public.brand_posting_schedules (user_id, brand_key, brand_name, schedule_type)
select distinct on (user_id, brand_key) user_id, brand_key, brand_name, 'daily'
from public.brand_daily_targets
order by user_id, brand_key, updated_at desc, id
on conflict (user_id, brand_key) do nothing;
