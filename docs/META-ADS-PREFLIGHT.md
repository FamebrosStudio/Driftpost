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

## Collaboration / partnership Reels

An Instagram Collab byline is not the same as ownership or advertising
authorization. If a Reel is absent from the brand's first owned-media page, the
resolver now checks the current Content Discovery API by exact permalink:
`/{business-id}/partnership-ads-advertisable-content`. The Page's associated
business is read independently of the ad account's business. The returned
partnership must match the selected brand identity and be `AD_READY`; blocking
eligibility errors, another brand's permissions, and missing permission are not
accepted.

The deprecated `branded_content_advertisable_medias` endpoint is not used; Meta
documents its removal on December 1, 2026. Partnership discovery defaults to
Graph v27.0 (`META_ADS_PARTNERSHIP_GRAPH_VERSION` can explicitly override it).

Eligible collaboration media is prepared with the creator's source media ID and
the brand's sponsor Page/Instagram IDs. Review shows both identities, and the
permission/source/creator are checked again before publishing. Ordinary owned
media and older owned posts remain supported without partnership permission.

The **Enable collaboration ads** button starts an explicit reconnect requesting
`instagram_branded_content_ads_brand` in addition to the normal Meta Ads scopes.
It cannot grant app-level permission approval, business access, or creator
authorization. If any of those are missing, the app reports the actual blocker
instead of silently substituting another Page or downloading/reuploading a Reel.

Official references:
- https://developers.facebook.com/documentation/ads-commerce/marketing-api/ad-creative/partnership-ads/content-discovery-api
- https://developers.facebook.com/documentation/ads-commerce/marketing-api/ad-creative/partnership-ads/ads-creation/boost-existing-post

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
