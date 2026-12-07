import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMetaAdSetupPlan } from '../src/meta-ad-setup.js';

const inventory = {
  account: { selected: { id: 'act_1', name: 'Sultan Sayed' } },
  campaign: { selected: { id: 'campaign_1', name: 'Famebros Engagement campaign', status: 'ACTIVE' } },
  page: { selected: { id: 'page_1', name: 'Famebros production', instagram_username: '@famebrosproduction' } },
  media: { status: 'unverified' },
};
test('resolved setup plan retains verified choices and does not restart matching', () => {
  const plan = buildMetaAdSetupPlan({
    confirmed_page_name: 'Famebros Studio', destination: 'WhatsApp', location: 'Mumbai, Maharashtra, India',
    existing_media_url: 'https://www.instagram.com/reel/abc/',
  }, inventory);
  assert.equal(plan.resolved.ad_account.id, 'act_1');
  assert.equal(plan.resolved.campaign.id, 'campaign_1');
  assert.equal(plan.resolved.page.id, 'page_1');
  assert.equal(plan.resolved.page.previously_confirmed, false);
  assert.equal(plan.creative_choice.eligible_for_selected_page, false);
  assert.match(plan.next_action, /Keep this resolved setup/);
  assert.match(plan.next_action, /never restart Page/);
});
test('eligible setup plan calls for review preparation without repeated questions', () => {
  const plan = buildMetaAdSetupPlan({ confirmed_page_name: 'Famebros production' }, {
    ...inventory, media: { status: 'verified' },
  });
  assert.equal(plan.unresolved, false);
  assert.match(plan.next_action, /Prepare the new AdSet review/);
});
