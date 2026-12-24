-- Clean up Meta Ads automation tables if previously applied.

drop table if exists public.meta_ad_campaigns cascade;
drop table if exists public.meta_ad_connections cascade;
