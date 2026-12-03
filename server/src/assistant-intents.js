const NAVIGATION_PAGES = [
  {
    page: 'meta-ads',
    match: /\b(meta ads?|facebook ads?|ads manager|ad campaign manager)\b/,
  },
  {
    page: 'automations',
    match: /\b(automations?|auto replies|automatic replies)\b/,
  },
  {
    page: 'calendar',
    match: /\b(calendar|content calendar|posting calendar)\b/,
  },
  {
    page: 'analytics',
    match: /\b(analytics|insights|performance dashboard)\b/,
  },
  {
    page: 'history',
    match: /\b(post history|published posts|history)\b/,
  },
  {
    page: 'accounts',
    match: /\b(accounts page|connected accounts|social accounts|connections page)\b/,
  },
  {
    page: 'settings',
    match: /\b(settings|preferences)\b/,
  },
  {
    page: 'team-video',
    match: /\b(team video|video workflow|advanced video workflow)\b/,
  },
  {
    page: 'feed-it',
    match: /\b(feed it|feed-it)\b/,
  },
  {
    page: 'create',
    match: /\b(create page|composer|new post|post composer)\b/,
  },
  {
    page: 'home',
    match: /\b(home page|dashboard|overview)\b/,
  },
];

const NAVIGATION_VERB = /\b(go|open|show|take me|navigate|switch|visit|bring me|head)\b/;
const NEGATION = /\b(don't|do not|not|never|stop|avoid)\b/;

export function detectWorkspaceNavigation(message) {
  const normalized = String(message || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!normalized || NEGATION.test(normalized)) return null;
  const contextualTab = normalized.match(/^on (meta ads?|facebook ads?|ads manager|automations?)$/);
  if (contextualTab) {
    return /\b(ads manager|facebook ads?|meta ads?)\b/.test(contextualTab[1])
      ? 'meta-ads'
      : 'automations';
  }
  if (!NAVIGATION_VERB.test(normalized)) return null;
  return NAVIGATION_PAGES.find(({ match }) => match.test(normalized))?.page || null;
}
