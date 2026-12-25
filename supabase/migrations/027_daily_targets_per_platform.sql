-- Per-platform daily targets: one row per brand x platform.
alter table public.brand_daily_targets add column if not exists platform text not null default 'instagram'
  check (platform in ('instagram', 'youtube', 'facebook', 'x'));
alter table public.brand_daily_targets drop constraint if exists brand_daily_targets_user_id_brand_key_key;
alter table public.brand_daily_targets drop constraint if exists brand_daily_targets_user_id_brand_key_platform_key;
alter table public.brand_daily_targets add constraint brand_daily_targets_user_id_brand_key_platform_key
  unique (user_id, brand_key, platform);
