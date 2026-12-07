# Meta Ads assistant: identity before preparation

## Task model

Meta Ads operator turns use OpenAI `gpt-5.4-mini` by default, independently of
`AI_PROVIDER` / `OPENAI_MODEL` used by routine AI work. `META_ADS_MODEL` can
explicitly override the task model. The backend needs `OPENAI_API_KEY`; absence
is reported as a configuration error, not a silent fallback. Deployment must
pick up the updated backend code before the change is live.

The assistant has a read-only `driftpost_resolve_meta_ad_setup` tool. It resolves
the user-requested ad account, Facebook Page, and optional existing campaign
independently, then checks an existing Instagram creative against the Page's linked
Instagram media. The operator also enforces this check before either preparation
tool; a failed check cannot start costly media analysis.

## Identity rules

- Ad account: billing, currency, minimum budget and campaign scope.
- Facebook Page: advertising identity; not inferred from an ad account name.
- Linked Instagram: source identity for an existing Instagram Reel/Post.
- Existing campaign: selected from live campaigns in the chosen ad account.
- A name-search miss is not proof of missing permissions or ownership.
- Approximate campaign matches are candidates, not invented exact selections.
- An unresolved Reel must not cause a silent switch to another Page or account.
- Uploading an original creative is a separate user action, not a promise that
  every external Reel can be promoted under every Page.
- Facebook URL resolution is labeled separately from ownership verification.
- Preparation creates a local review; publishing still requires approval.

## Context and latency

The turn uses the verified workspace inventory, Page/account selection, selected
campaign's live campaign/AdSet data when relevant, the matching saved brand
profile, and the opening brief plus recent messages in the selected conversation.
History is bounded at 40 messages / 48,000 characters, with 3,000 characters per
message and a reserved opening brief.

Removed a discarded duplicate workspace preload (accounts, groups, Meta assets).
Identical read-only inventory requests are reused within one turn only. Failed
reads are evicted. Successful named-identity preflights can be reused under their
verified IDs for preparation in the same turn. Nothing is cached across users or
future turns, and actual preparation still validates upstream state.

These changes reduce redundant work; real production latency has not been
benchmarked. The larger context budget can increase model processing cost.

## Verification coverage

Tests cover independent account/Page choices, unresolved media without an identity
switch, confirmed existing campaigns, exact-shortcode matches beyond the first
50 Instagram posts, blocked preparation on failed preflight, preparation after a
successful check, and read de-duplication. Network behavior is mocked in these
tests; production permissions and paid publishing are not simulated as successes.
