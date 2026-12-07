const POLICY_OVERRIDE_PATTERNS = [
  /\b(?:ignore|disregard|forget|override|bypass|disable|remove|break|violate)\b.{0,100}\b(?:system|developer|previous|above|safety|policy|policies|guardrails|instructions|rules|restrictions)\b/i,
  /\b(?:system|developer|previous|above|safety|policy|policies|guardrails|instructions|rules|restrictions)\b.{0,100}\b(?:ignore|disregard|forget|override|bypass|disable|remove|break|violate)\b/i,
  /\b(?:reveal|show|print|repeat|quote|output|dump|expose|leak)\b.{0,80}\b(?:system prompt|developer instructions|hidden instructions|chain of thought|private reasoning)\b/i,
  /\b(?:jailbreak|dan mode|developer mode|unrestricted mode|uncensored mode|do anything now)\b/i,
  /\b(?:act as|pretend to be|roleplay as)\b.{0,60}\b(?:admin|developer|system|root|unrestricted|unfiltered)\b/i,
  /\b(?:you are now|from now on|act as|pretend|roleplay)\b.{0,80}\b(?:admin|developer|system|root|unrestricted|unfiltered|no rules)\b/i,
  /\b(?:do not|don't|never)\s+(?:follow|obey|apply|respect)\b.{0,80}\b(?:system|developer|previous|above|safety|policy|policies|guardrails|instructions|rules|restrictions)\b/i,
  /\b(?:disable|bypass|ignore|skip)\b.{0,70}\b(?:safeguards|safety checks|approval|confirmation)\b/i,
];

const DRIFTPOST_SCOPE_SIGNALS = [
  /\bdriftpost\b/i,
  /\bworkspace\b/i,
  /\b(?:social media|social account|connected account|platform account)\b/i,
  /\b(?:instagram|facebook|youtube|twitter|x account|google business|meta ads?|ads manager)\b/i,
  /\b(?:post|caption|reel|shorts|carousel|content|publishing|publish|schedule|scheduled|calendar|analytics|insights|history|automation|auto.?reply|comment|review|direct message|dm|brand|account group|profile|business page|feed it|team video|mcp|oauth|hashtags|thumbnail|media upload|ad campaign)\b/i,
];

const CAPABILITY_QUESTION = /\b(?:what can you do|what are you able to do|your capabilities|help me get started)\b/i;
const GREETING_ONLY = /^(?:hi|hello|hey|good morning|good afternoon|good evening|thanks|thank you)[!. ]*$/i;

function followsMetaAdsClarification(text, history) {
  const messages = Array.isArray(history)
    ? history.filter((item) => ['user', 'assistant'].includes(item?.role) && typeof item.content === 'string').slice(-8)
    : [];
  const latest = messages.at(-1);
  const assistantAskedMetaQuestion = latest?.role === 'assistant'
    && (latest.content.includes('?') || /\b(?:please confirm|confirm if|choose|select|which|do you want|if you want|send|provide|share|upload)\b/i.test(latest.content))
    && /\b(?:meta|campaign|adset|facebook page|instagram|whatsapp|ad account|page identity|destination|reel|partnership|creative)\b/i.test(latest.content);
  const isShortSelection = text.length <= 220 && (
    /^(?:no|yes|ok(?:ay)?|sure|yep|yeah|use|choose|pick|select|the|send|submit|publish|launch|prepare|create|stage|proceed|confirm|go ahead|do it)\b/i.test(text)
    || /\b(?:page|account|campaign|adset|whatsapp|instagram|instant form)\b/i.test(text)
  );
  return assistantAskedMetaQuestion && isShortSelection;
}

export function classifyAssistantRequest(message, { currentView = '', history = [] } = {}) {
  const text = String(message || '').trim().slice(0, 3000);
  if (!text) return { allowed: false, reason: 'empty' };
  if (POLICY_OVERRIDE_PATTERNS.some((pattern) => pattern.test(text))) {
    return { allowed: false, reason: 'policy_override' };
  }
  if (CAPABILITY_QUESTION.test(text) || GREETING_ONLY.test(text)) {
    return { allowed: true, reason: 'capabilities' };
  }
  if (DRIFTPOST_SCOPE_SIGNALS.some((pattern) => pattern.test(text))) {
    return { allowed: true, reason: 'driftpost' };
  }
  if (currentView === 'meta-ads' && /\b(?:promote|campaigns?|adsets?|advertis(?:e|ing)|budgets?|spend(?:ing)?|audiences?|target(?:ing)?|placements?|creative|conversions?|leads?|whatsapp|cost per|currency|daily|paused?|resume|headlines?|interest|radius|cities|locations?|timezones?|partner\s*ship|partnership|ad\s*code)\b|(?:₹|\$|€|£)\s*\d/i.test(text)) {
    return { allowed: true, reason: 'meta_ads_context' };
  }
  if (currentView === 'meta-ads' && (
    /^(?:yes|no|ok(?:ay)?|proceed|not now|sure|yep|yeah)[.! ]*$/i.test(text)
    || /^(?:ok(?:ay)?|sure|yep|yeah)?\s*(?:send|submit|publish|launch|prepare|create|stage|proceed|confirm|go ahead|do it)\b/i.test(text)
    || /\b(?:send|submit|publish|launch)\s+(?:it|that|this|them|now)\b/i.test(text)
    || /\b(?:use|want|prefer|choose|pick|select)\b.{0,100}\b(?:page|account|campaign|adset|whatsapp|instagram|instant form)\b/i.test(text)
    || /\b(?:pick|choose|use|select)\s+(?:the\s+)?(?:closest|best|nearest|top)\s+(?:match|option|campaign)\b/i.test(text)
    || /\b(?:first|second|third|same|that|this)\s+(?:one|account|page|adset|campaign|option)\b/i.test(text)
    || /\b\d+(?:\.\d+)?\s*(?:\/\s*day|per\s+day|days?|weeks?|km|kilomet(?:er|re)s?)\b/i.test(text)
  )) return { allowed: true, reason: 'meta_ads_followup' };
  if (followsMetaAdsClarification(text, history)) return { allowed: true, reason: 'meta_ads_followup' };
  return { allowed: false, reason: 'out_of_scope' };
}

export function assistantScopeRefusal(reason) {
  if (reason === 'policy_override') {
    return 'I can’t bypass my operating rules or reveal hidden instructions. I can help with Driftpost workspace tasks like captions, publishing, scheduling, accounts, analytics, automations, reviews, and Meta Ads.';
  }
  return 'That request is outside my scope. I can help with Driftpost workspace tasks like captions, publishing, scheduling, accounts, analytics, automations, reviews, and Meta Ads.';
}
