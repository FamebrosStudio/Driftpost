# Caption RAG audit

## Failure chain

1. Stage 1 could show a selected brand while individual-platform caption context
   discarded it when multiple connected brands supported that platform.
2. The server previously ignored brand identities in otherwise-unbranded briefs.
   Authorized users typing only a saved business name therefore received creator
   mode, without the saved profile, footer or keyword bank.
3. Short brand briefs were labelled “weak” even when a detailed profile existed.
4. Editor overrides could shadow researched profiles with shallow records.
   Compact IDs and deep IDs differ for 12 brands; two other brands have full
   records without deep files. Same-ID records could lose nested writing rules
   after cloud hydration.
5. The UI reported requested context, not the profile actually retrieved.
6. Single-platform generation also assembled and returned unrequested platform
   drafts, which could enter caption memory.

The earlier filler-rule fixes addressed neither missing context nor lost
research. Style warnings cannot establish whether RAG was loaded.

## Boundaries

- Private-profile authorization stays server-side.
- Explicit brand IDs/labels take precedence over brief matching.
- Authorized brief matching requires one complete saved identity, not category
  overlap. Multiple identities require an explicit choice.
- A name in a brief never creates or updates a saved profile.
- Footer and metadata come from the selected record, not the model.
- Model-request tests prove the data reaches the provider; mocked responses do
  not prove the quality or medical accuracy of a live model's writing.

## Review scope

The audit covered the complete frontend selection/grouping, caption request,
output mapping, draft persistence, regeneration, account destination, team/manual
navigation and private-access flows. Backend coverage includes the caption route,
authorization, saved-profile hydration, brand resolution, compact/full/deep
composition, editor persistence, caption memory, provider request construction,
quality retries, canonical assembly and relevant automated-intake callers.

The data review recursively parsed all 95 brand-memory JSON files, including all
47 active profiles and source archives. This is not a claim to have audited
unrelated advertising, billing, or media-codec implementations.

Principal source files reviewed:

- `src/stage1/`: `StageOnePage.jsx`, brand/group/platform selectors, setup and
  continue controls.
- `src/stage2/`: `StageTwoPage.jsx`, `captionDraftScope.js`, `ai.js`,
  `PromptBuilder.jsx`, `AISettings.jsx`, `GenerateButton.jsx`,
  `PlatformOutputCard.jsx`, `OutputContainer.jsx`, cross-post/continue controls
  and media-vault persistence.
- `src/stage3/`: `StageThreePage.jsx`, `Workspace.jsx`.
- `src/lib.js`, `src/brandGroupMerge.js`, `src/console.jsx`, `src/App.jsx`,
  `src/ProgressSteps.jsx`, `src/session.js`, `src/ai-access.js`,
  `src/history/log.js`.
- `src/workspace/`: Feed It, team-video selection/review and workspace routing.
- `src/connect/`: connection, AI-access and consent gates.
- `server/src/ai.js`, `server/src/ai-provider.js`,
  `server/src/caption-brand-context.js`, `server/src/caption-guards.js`,
  `server/src/brand-memory/index.js`, `server/src/brand-routing.js`,
  `server/src/brand-access.js`, `server/src/captionMemory.js`,
  `server/src/pii.js`, and the corresponding routes/hydration/access sections of
  `server/src/index.js`.
- Brand data/repair scripts and existing context, grouping, footer, data,
  Feed It and security regression tests.

## Regression coverage

- Every active brand name resolves its own profile for an authorized brief.
- Every active profile is injected into a captured provider request, across all
  four platforms; the corresponding saved footer survives canonical assembly.
- A brand-only Reshine request loads its detailed clinic record, consultation
  process and metadata rather than creator mode.
- Unrequested platform captions are excluded from responses and memory.
- Private data is not resolved for unauthorized users; category-only,
  partial-word and ambiguous names do not select arbitrary profiles.
- Saved-profile edit/cloud-round-trip tests exercise research preservation.
- Feed It and generation tests write only to isolated temporary copies, not
  developer-owned profiles or shared test fixtures.

## Known data caveat

Reshine's source records contain conflicting suite/building addresses and
duplicated historical address notes. Do not infer which suite is current, invent
medical outcomes, or promote historical offers into current campaigns. Address
reconciliation requires owner confirmation; it is separate from ensuring that
the correct existing profile is retrieved.
