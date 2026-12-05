// Market-aware ad optimization: uses Ad Library research, brand profile genre,
// and best-practice frameworks to generate optimized ad copy and targeting.
// No new Meta endpoints — uses existing searchMetaAdLibrary + brand RAG.

const GENRE_FRAMEWORKS = {
  clinic: {
    hooks: ['Before you choose, know this', 'Your skin deserves the right assessment', 'What your consultation should cover'],
    ctas: ['Book a consultation', 'DM us to understand your options', 'Call to discuss your concern'],
    targetingTips: ['Use interest stacks around skincare, beauty, self-care', 'Age 21-55 for aesthetic services', 'Geo-target within 10-25km of the clinic'],
    compliance: ['Never guarantee results', 'Never diagnose from a photo', 'Always mention consultation-led approach', 'Avoid before/after without consent proof'],
  },
  salon: {
    hooks: ['Your next look starts here', 'See the transformation', 'Book your slot before the weekend'],
    ctas: ['Book now', 'DM for slots', 'Walk in today'],
    targetingTips: ['Interest: beauty, hair care, fashion', 'Age 18-45', 'Local radius 5-15km'],
    compliance: ['Show real results only', 'Never promise exact color match from photos'],
  },
  jewellery: {
    hooks: ['The piece that tells your story', 'Crafted for your special moment', 'Timeless design, made for you'],
    ctas: ['Visit the store', 'DM for details', 'Call for pricing'],
    targetingTips: ['Interest: jewellery, weddings, fashion, luxury', 'Age 22-55', 'Festive seasons boost engagement'],
    compliance: ['Never invent purity claims', 'Never quote prices not in the brief', 'Mention making charges if applicable'],
  },
  restaurant: {
    hooks: ['Taste what everyone is talking about', 'Your table is waiting', 'Fresh, flavorful, unforgettable'],
    ctas: ['Order now', 'Book a table', 'See the menu'],
    targetingTips: ['Interest: food, dining, delivery apps', 'Age 18-50', 'Hyperlocal 3-10km'],
    compliance: ['Never claim health benefits', 'Only list items actually on the menu'],
  },
  fashion: {
    hooks: ['Style that speaks before you do', 'New drops just landed', 'Your wardrobe called'],
    ctas: ['Shop the collection', 'DM to order', 'Visit the store'],
    targetingTips: ['Interest: fashion, online shopping, style influencers', 'Age 18-40', 'Retarget website visitors'],
    compliance: ['Never fabricate fabric composition', 'Show accurate colors'],
  },
  education: {
    hooks: ['Your future starts with the right training', 'Learn from industry experts', 'Admissions open now'],
    ctas: ['Apply now', 'Download the brochure', 'Call for counseling'],
    targetingTips: ['Interest: education, career, skill development', 'Age 16-35', 'Target exam seasons'],
    compliance: ['Never promise job placement', 'Only claim accreditation if verified'],
  },
  fitness: {
    hooks: ['Your strongest self starts today', 'Train with purpose', 'Results come from consistency'],
    ctas: ['Start your free trial', 'Book a session', 'Join today'],
    targetingTips: ['Interest: fitness, gym, health, yoga', 'Age 18-45', 'New Year and summer peaks'],
    compliance: ['Never promise specific body transformations', 'Mention that results vary'],
  },
  real_estate: {
    hooks: ['Your dream home is closer than you think', 'Prime location, premium living', 'Limited units available'],
    ctas: ['Schedule a site visit', 'Download the floor plan', 'Call for pricing'],
    targetingTips: ['Interest: real estate, home buying, interior design', 'Age 28-55', 'Geo-target metro areas'],
    compliance: ['Never fabricate RERA numbers', 'Only quote verified prices', 'Mention possession timeline only if confirmed'],
  },
  default: {
    hooks: ['See what makes us different', 'Quality you can trust', 'Your next step starts here'],
    ctas: ['Learn more', 'Get in touch', 'Visit us'],
    targetingTips: ['Interest stack around the brand category', 'Age 21-55', 'Local radius 10-25km'],
    compliance: ['Only use verified facts from the brand profile', 'Never invent offers or prices'],
  },
};

export function detectGenre(brandProfile) {
  const text = `${brandProfile?.category || ''} ${brandProfile?.context || ''} ${brandProfile?.name || ''}`.toLowerCase();
  if (/clinic|skin|hair|dermat|cosmet|aesthetic|laser|botox|filler|hydrafacial/.test(text)) return 'clinic';
  if (/salon|beauty|parlor|stylist|haircut|nail|spa/.test(text)) return 'salon';
  if (/jewel|gold|silver|diamond|ring|necklace|bracelet|ornament/.test(text)) return 'jewellery';
  if (/restaurant|food|cafe|bakery|dining|kitchen|menu|cuisine/.test(text)) return 'restaurant';
  if (/fashion|clothing|apparel|boutique|wear|style|designer/.test(text)) return 'fashion';
  if (/education|school|college|academy|training|course|institute/.test(text)) return 'education';
  if (/fitness|gym|yoga|workout|personal train|crossfit/.test(text)) return 'fitness';
  if (/real estate|property|housing|apartment|villa|flat|builder/.test(text)) return 'real_estate';
  return 'default';
}

export function marketOptimization({ brandProfile, objective, platform, brief }) {
  const genre = detectGenre(brandProfile);
  const framework = GENRE_FRAMEWORKS[genre] || GENRE_FRAMEWORKS.default;
  return {
    genre,
    hooks: framework.hooks,
    ctas: framework.ctas,
    targeting_tips: framework.targetingTips,
    compliance_rules: framework.compliance,
    objective_guidance: objectiveGuidance(objective),
    platform_guidance: platformGuidance(platform),
    brief_context: String(brief || '').slice(0, 500),
  };
}

function objectiveGuidance(objective) {
  switch (objective) {
    case 'OUTCOME_ENGAGEMENT': return 'Optimize for conversations and interactions. Use a clear CTA that invites a reply or DM. Keep copy short and question-driven.';
    case 'OUTCOME_AWARENESS': return 'Optimize for reach and brand recall. Lead with a memorable hook. Avoid heavy CTAs; focus on brand impression.';
    case 'OUTCOME_LEADS': return 'Optimize for lead capture. Use a strong value proposition and clear next step. Highlight what the user gets by acting now.';
    default: return 'Choose an objective that matches the business goal. Engagement for conversations, Awareness for reach, Leads for capture.';
  }
}

function platformGuidance(platform) {
  switch (platform) {
    case 'instagram': return 'Visual-first: use Reels or carousel. Keep caption scannable with line breaks. Hashtags 3-5 relevant, not spammy.';
    case 'facebook': return 'Longer copy works. Use storytelling. Include a link or CTA button. Community engagement in comments boosts reach.';
    case 'whatsapp': return 'Short, direct, personal. One clear question or offer. Avoid walls of text.';
    default: return 'Match the platform tone: Instagram visual, Facebook conversational, WhatsApp direct.';
  }
}

export const MARKET_OPTIMIZATION_TOOL = {
  type: 'function',
  function: {
    name: 'driftpost_market_optimization',
    description: 'Get market-aware optimization guidance for ad copy and targeting based on the brand genre, objective, and platform. Returns hooks, CTAs, targeting tips, and compliance rules. Use this BEFORE writing ad copy or setting targeting.',
    parameters: {
      type: 'object',
      properties: {
        objective: { type: 'string', enum: ['OUTCOME_ENGAGEMENT', 'OUTCOME_AWARENESS', 'OUTCOME_LEADS'] },
        platform: { type: 'string', enum: ['instagram', 'facebook', 'whatsapp'] },
        brief: { type: 'string', maxLength: 500 },
      },
      required: ['objective'],
      additionalProperties: false,
    },
  },
};

// Smart suggestion generator: fills in ALL campaign fields from brand profile,
// market norms, and user context. The agent uses this to pre-fill the form
// instead of asking the user for every detail.
export function generateCampaignSuggestions({ brandProfile, objective, platform, brief, locations, budget, startDate, endDate }) {
  const genre = detectGenre(brandProfile);
  const framework = GENRE_FRAMEWORKS[genre] || GENRE_FRAMEWORKS.default;
  const now = new Date();
  const defaultStart = startDate || new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const defaultEnd = endDate || new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
  return {
    objective: objective || 'OUTCOME_ENGAGEMENT',
    conversation_platform: platform === 'whatsapp' ? 'whatsapp' : 'instagram',
    budget_amount: budget || genreBudget(genre),
    start_time: defaultStart,
    end_time: defaultEnd,
    locations: locations || genreLocations(genre, brandProfile),
    age_min: genreAgeRange(genre)[0],
    age_max: genreAgeRange(genre)[1],
    genders: 'all',
    placements: platform === 'instagram' ? ['instagram', 'reels'] : ['facebook', 'instagram', 'reels'],
    primary_text: `${framework.hooks[0]}. ${brandProfile?.name || 'Our business'} offers ${brandProfile?.category || 'quality services'}${brandProfile?.location ? ` in ${brandProfile.location}` : ''}. ${framework.ctas[0]}.`,
    headline: framework.hooks[0],
    launch_status: 'PAUSED',
    genre,
    targeting_tips: framework.targetingTips,
    compliance_rules: framework.compliance,
    note: 'These are smart defaults. Customize anything below before confirming.',
  };
}

function genreBudget(genre) {
  const budgets = { clinic: 500, salon: 300, jewellery: 800, restaurant: 400, fashion: 500, education: 600, fitness: 400, real_estate: 1000 };
  return budgets[genre] || 500;
}

function genreLocations(genre, brandProfile) {
  const location = brandProfile?.location;
  if (location && typeof location === 'string') return [{ label: location, lat: 0, lng: 0, radius_km: 15, country_code: 'IN' }];
  return [{ label: 'Mumbai', lat: 19.076, lng: 72.8777, radius_km: 25, country_code: 'IN' }];
}

function genreAgeRange(genre) {
  const ranges = { clinic: [21, 55], salon: [18, 45], jewellery: [22, 55], restaurant: [18, 50], fashion: [18, 40], education: [16, 35], fitness: [18, 45], real_estate: [28, 55] };
  return ranges[genre] || [21, 55];
}
