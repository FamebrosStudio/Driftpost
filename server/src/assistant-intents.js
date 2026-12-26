const NAVIGATION_PAGES = [
  { page: 'schedules', aliases: ['posting schedule', 'brand schedule', 'posting plan'],
    match: /\b(posting schedules?|brand schedules?|posting plans?)\b/ },
  {
    page: 'automations',
    aliases: ['automation', 'automations', 'auto replies', 'automatic replies'],
    match: /\b(automations?|auto replies|automatic replies)\b/,
  },
  {
    page: 'daily-posting',
    aliases: ['daily posting', 'daily checklist', 'daily tracker', 'posting tracker'],
    match: /\b(daily posting|daily checklist|daily tracker|posting tracker)\b/,
  },
  {
    page: 'calendar',
    aliases: ['calendar', 'content calendar', 'posting calendar'],
    match: /\b(calendar|content calendar|posting calendar)\b/,
  },
  {
    page: 'analytics',
    aliases: ['analytics', 'insights', 'performance dashboard'],
    match: /\b(analytics|insights|performance dashboard)\b/,
  },
  {
    page: 'history',
    aliases: ['post history', 'published posts', 'history'],
    match: /\b(post history|published posts|history)\b/,
  },
  {
    page: 'accounts',
    aliases: ['accounts page', 'connected accounts', 'social accounts', 'connections page'],
    match: /\b(accounts page|connected accounts|social accounts|connections page)\b/,
  },
  {
    page: 'settings',
    aliases: ['settings', 'preferences'],
    match: /\b(settings|preferences)\b/,
  },
  {
    page: 'team-video',
    aliases: ['team video', 'video workflow', 'advanced video workflow'],
    match: /\b(team video|video workflow|advanced video workflow)\b/,
  },
  {
    page: 'feed-it',
    aliases: ['feed it'],
    match: /\b(feed it|feed-it)\b/,
  },
  {
    page: 'create',
    aliases: ['create page', 'composer', 'new post', 'post composer'],
    match: /\b(create page|composer|new post|post composer)\b/,
  },
  {
    page: 'home',
    aliases: ['home page', 'dashboard', 'overview', 'overview page'],
    match: /\b(home page|dashboard|overview)\b/,
  },
];

const NAVIGATION_VERB = /\b(go|open|show|take me|navigate|switch|visit|bring me|head)\b/;
const NEGATION = /\b(don't|do not|not|never|stop|avoid)\b/;
const FOLLOW_ON_TASK = /\b(create|make|build|prepare|launch|publish|schedule|edit|update|pause|resume|delete|reply|generate|write|draft|check|analyze|compare|research|summarize|explain|tell me|show me|list|get|find|review)\b/;

function editDistance(left, right) {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (left[i - 1] === right[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return previous[right.length];
}

export function detectWorkspaceNavigation(message) {
  const normalized = String(message || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!normalized || NEGATION.test(normalized)) return null;
  const contextualTab = normalized.match(/^on (automations?)$/);
  if (contextualTab) {
    return 'automations';
  }
  if (!NAVIGATION_VERB.test(normalized)) return null;
  const exact = NAVIGATION_PAGES.find(({ match }) => match.test(normalized));
  if (exact) return exact.page;

  // Recover common misspellings in page names instead of letting the model
  // guess a neighboring destination (e.g. overview -> Analytics).
  const words = normalized.split(/\s+/);
  for (const { page, aliases } of NAVIGATION_PAGES) {
    for (const alias of aliases) {
      for (const aliasWord of alias.split(/\s+/)) {
        if (aliasWord.length < 7) continue;
        if (words.some((word) => word.length >= 6 && editDistance(word, aliasWord) <= 2)) {
          return page;
        }
      }
    }
  }
  return null;
}

export function isNavigationOnlyRequest(message) {
  const normalized = String(message || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return !!detectWorkspaceNavigation(message) && !FOLLOW_ON_TASK.test(normalized);
}
