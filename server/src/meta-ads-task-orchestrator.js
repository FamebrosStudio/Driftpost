// Complex task orchestration: breaks down real-life multi-step requests into
// tool sequences. Handles batch operations, conditional logic, variant generation,
// and cross-tool workflows.

export const TASK_PATTERNS = {
  duplicate_with_changes: {
    match: /\b(?:duplicate|copy|clone)\b.*\b(?:with|but|change|increase|decrease|higher|lower|bigger|smaller|different)\b/i,
    steps: ['read_source', 'apply_changes', 'confirm_duplicate'],
  },
  existing_campaign_reference: {
    match: /\b(?:existing|already|current|there(?:'s| is)|have|has)\b.{0,80}\b(?:campaign|adset|ad)s?\b|\b(?:campaign|adset|ad)s?\b.{0,80}\b(?:already exists?|already running|already created)\b/i,
    steps: ['inspect_live_assets', 'resolve_named_object', 'continue_requested_task'],
  },
  batch_operation: {
    match: /\b(?:all|every|each)\s+(?:campaigns?|adsets?|ads?)\b|\b(?:pause|stop|resume|activate|delete|duplicate|increase|decrease|update|change)\s+(?:all|every|each)\b/i,
    steps: ['list_targets', 'confirm_batch', 'execute_batch'],
  },
  compare_campaigns: {
    match: /\b(?:compare|versus|vs|better|best|performing|difference|which one)\b.*\b(?:campaigns?|adsets?|ads?)\b/i,
    steps: ['fetch_both', 'analyze', 'report'],
  },
  create_variants: {
    match: /\b(?:create|make|generate|write)\s+\d+\s+(?:\w+\s+)?(?:variants?|versions?|options?|copies|alternatives?)\b/i,
    steps: ['get_template', 'generate_variants', 'confirm_all'],
  },
  campaign_from_scratch: {
    match: /\b(?:create|make|build|launch|start|set up|setup)\s+(?:a\s+)?(?:new\s+)?campaign\b/i,
    steps: ['gather_requirements', 'market_research', 'prepare_draft', 'confirm_launch'],
  },
  optimize_existing: {
    match: /\b(?:optimize|improve|boost|enhance|fix|repair|tune)\b.*\b(?:campaign|adset|ad|performance|results?)\b/i,
    steps: ['analyze_current', 'identify_issues', 'suggest_fixes', 'apply_changes'],
  },
  retargeting: {
    match: /\b(?:retarget|remarket|follow up|follow-up|re-engage|reengage)\b/i,
    steps: ['identify_audience', 'create_retargeting', 'confirm_launch'],
  },
  scheduled_campaign: {
    match: /\b(?:schedule|set up|launch|start|run)\b.*\b(?:on|at|from|starting|beginning|to start|next|this|tomorrow|today)\b.*\b(?:date|day|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|next week|next month|week|month)\b/i,
    steps: ['gather_requirements', 'set_schedule', 'prepare_draft', 'confirm_launch'],
  },
};

export function detectTaskPattern(message) {
  const text = String(message || '');
  for (const [name, pattern] of Object.entries(TASK_PATTERNS)) {
    if (pattern.match.test(text)) return { name, steps: pattern.steps };
  }
  return null;
}

export function isExistingCampaignRequest(message) {
  return TASK_PATTERNS.existing_campaign_reference.match.test(String(message || ''));
}

export const COMPLEX_TASK_RULES = [
  'COMPLEX TASK HANDLING: When a request involves multiple steps or targets, break it into a clear sequence. Use tools in the right order: read before write, verify before mutate, confirm before spend.',
  'For batch operations ("all campaigns", "every adset"), first list the targets, show the user what will be affected, then ask for one confirmation before executing. Never batch-mutate without showing the scope.',
  'For comparisons ("which campaign is better", "compare X and Y"), fetch both, analyze the available metrics, and present a clear side-by-side. If performance data is unavailable, say so and compare on structure/settings instead.',
  'For variant generation ("create 3 versions"), use the market_optimization tool first, then generate distinct variants with different hooks/angles. Present all variants for review before any launch.',
  'For "duplicate with changes", read the source, apply only the requested changes, and show a diff-style summary of what changed before confirming.',
  'EXISTING CAMPAIGN PRIORITY: If the user says a campaign/AdSet/ad already exists, is running, is in the account, or names one, do not treat the request as new-campaign creation and do not ask for creation-only fields. Inspect the connected account’s live campaigns/AdSets and local draft list first. Match by exact ID or name; if there is one clear match, continue on it. If there are multiple plausible matches, show their names and IDs and ask which one. Never claim there is no campaign based only on an empty local-draft list.',
  'For requests like “go to this campaign, in this AdSet, and duplicate this ad”, resolve each named object in its parent scope: campaign → AdSet → ad. Confirm the source/target hierarchy in the review card before creating any copy.',
  'For multi-step workflows ("create a campaign for X targeting Y with budget Z"), gather all requirements first, validate them, then execute step by step. Report progress at each stage.',
  'SUGGESTION-FIRST: When the user asks to create/set up/launch anything, do NOT ask them to fill in blanks. Instead, infer everything you can from the brand profile, market data, and user context. Present a complete ready-to-go draft with editable fields. Say "customize anything below" and let them approve or modify.',
  'If the user says "make it" or "create it" without specifics, use the brand\'s category, location, audience, and market norms to fill in ALL fields. Show the complete result for review, not a checklist of missing information.',
  'When a request is ambiguous ("make it better", "fix my ads"), analyze the current state first, identify specific issues, and propose concrete changes. Never guess what "better" means.',
  'Always show what you\'re about to do before doing it. Use the confirmation gate for anything that spends money, changes live campaigns, or affects multiple objects.',
  'If a task requires data you don\'t have (performance metrics, competitor data, website analytics), say exactly what\'s missing and offer the closest available alternative.',
  'For time-sensitive tasks ("launch tomorrow", "run for 3 days"), validate dates and timezone, then confirm the schedule explicitly.',
].join('\n');

export function decomposeTask(message) {
  const pattern = detectTaskPattern(message);
  if (!pattern) return null;
  return {
    pattern: pattern.name,
    suggested_steps: pattern.steps,
    guidance: taskGuidance(pattern.name),
  };
}

function taskGuidance(name) {
  switch (name) {
    case 'duplicate_with_changes':
      return 'Read the source object first, apply only the requested changes, show a summary of differences, then confirm before creating the copy.';
    case 'batch_operation':
      return 'List all affected objects first. Show count and names. Ask one confirmation. Execute sequentially and report each result.';
    case 'compare_campaigns':
      return 'Fetch both objects with full details. Compare on: objective, budget, targeting, schedule, status, and any available metrics. Present a clear table or list.';
    case 'create_variants':
      return 'Use market_optimization for genre guidance. Generate distinct variants with different hooks, CTAs, or angles. Each variant should be clearly different. Present all for review.';
    case 'campaign_from_scratch':
      return 'Gather: objective, audience, budget, schedule, creative, destination. Use market_optimization for best practices. Use brand profile for copy. Prepare a draft and confirm before launch.';
    case 'optimize_existing':
      return 'Analyze current settings first. Identify specific issues (budget too low, wrong objective, poor targeting, weak copy). Propose concrete fixes with reasoning. Apply after confirmation.';
    case 'retargeting':
      return 'Identify the audience source (website visitors, video viewers, engagers). Create a new campaign/AdSet with retargeting targeting. Confirm before launch.';
    case 'scheduled_campaign':
      return 'Validate dates and timezone. Set up the campaign with the correct schedule. Confirm the exact dates before launch.';
    default:
      return 'Break the task into clear steps. Execute each step. Report progress.';
  }
}
