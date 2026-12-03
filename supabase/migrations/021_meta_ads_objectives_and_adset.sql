-- Expand Meta Ad Automation to support Engagement, Awareness, and Leads objectives
-- plus creating additional Ads directly inside an existing Meta AdSet.

alter table public.meta_ad_campaigns
  drop constraint if exists meta_ad_campaigns_objective_check;

alter table public.meta_ad_campaigns
  add constraint meta_ad_campaigns_objective_check
  check (objective in ('OUTCOME_ENGAGEMENT', 'OUTCOME_AWARENESS', 'OUTCOME_LEADS'));

alter table public.meta_ad_campaigns
  drop constraint if exists meta_ad_campaigns_conversation_platform_check;

alter table public.meta_ad_campaigns
  add constraint meta_ad_campaigns_conversation_platform_check
  check (conversation_platform in ('whatsapp', 'instagram', 'none', 'lead_form'));

alter table public.meta_ad_campaigns
  add column if not exists parent_campaign_row_id uuid references public.meta_ad_campaigns(id) on delete set null;

create index if not exists meta_ad_campaigns_parent_idx on public.meta_ad_campaigns (parent_campaign_row_id);
