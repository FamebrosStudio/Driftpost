import crypto from 'node:crypto';
import { canonicalBrandKey, resolveBrand } from './brand-memory/index.js';
import { buildChatBody, resolveProvider } from './ai-provider.js';

const STRIP_SUFFIXES = /\b(official|india|mumbai|mulund|chembur|kurla|ghatla|kanpur|sangli|rajkot|studio|page|channel|tv|media|real|the)\b/gi;

function looseBrandKey(name) {
  const cleaned = String(name || '')
    .replace(/^@+/, '')
    .replace(/[._-]+/g, ' ')
    .replace(STRIP_SUFFIXES, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = canonicalBrandKey(cleaned) || canonicalBrandKey(name);
  return base.replace(/\s+/g, '').replace(/^the(?=[a-z]{4,})/, '');
}

function cleanDisplayName(name) {
  const raw = String(name || '').trim();
  if (!raw) return 'Brand';
  if (raw.startsWith('@')) {
    return raw.replace(/^@+/, '').replace(/[._]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()).trim();
  }
  return raw;
}

export function groupAccountsLocally(connections = []) {
  const buckets = new Map();
  const ungrouped = [];

  for (const conn of connections) {
    if (!conn?.id || !conn?.platform) continue;
    const rawName = String(conn.account_name || '').trim();
    const rag = resolveBrand(rawName, 400)?.brand;
    const key = looseBrandKey(rag ? rag.name : rawName);
    const displayName = rag?.name || cleanDisplayName(rawName);
    if (!key || key.length < 3) {
      ungrouped.push(conn);
      continue;
    }
    if (!buckets.has(key)) {
      buckets.set(key, { name: displayName, accounts: [], platforms: new Set(), source: rag ? 'rag' : 'normalized' });
    }
    const bucket = buckets.get(key);
    // Prefer a non-@ display name when available
    if (!rawName.startsWith('@') && bucket.name.startsWith('@')) bucket.name = displayName;
    if (rag?.name) bucket.name = rag.name;
    bucket.accounts.push(conn);
    bucket.platforms.add(conn.platform);
  }

  const matchedGroups = [];
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.accounts.length >= 2) {
      matchedGroups.push({
        id: `auto-${crypto.createHash('sha1').update(key).digest('hex').slice(0, 12)}`,
        name: bucket.name,
        accountIds: bucket.accounts.map((a) => a.id),
        platforms: [...bucket.platforms],
        source: bucket.source,
      });
    } else {
      ungrouped.push(bucket.accounts[0]);
    }
  }

  return { matchedGroups, ungrouped };
}

export async function suggestBrandGroups({
  connections = [],
  existingGroups = [],
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const validById = new Map((connections || []).map((c) => [String(c.id), c]));
  const { matchedGroups, ungrouped } = groupAccountsLocally(connections);

  let aiUsed = false;
  const aiGroups = [];

  // Only spend tokens if there are at least 2 ungrouped accounts across different platforms
  const ungroupedPlatforms = new Set(ungrouped.map((c) => c.platform));
  const provider = resolveProvider(env);
  if (ungrouped.length >= 2 && ungroupedPlatforms.size >= 2 && provider.hasKey && typeof fetchImpl === 'function') {
    const compactAccounts = ungrouped.slice(0, 80).map((c) => ({
      id: c.id,
      platform: c.platform,
      name: String(c.account_name || '').slice(0, 80),
    }));
    const existingNames = matchedGroups.map((g) => g.name).slice(0, 40);
    const systemText = [
      'You group social media accounts that belong to the SAME brand across different platforms (Instagram, Facebook, YouTube, X) even when their names/handles differ slightly (e.g. "@_thecreamylayer_" and "The Creamy Layer Mulund").',
      'Return ONLY valid JSON: {"groups":[{"name":"Official Brand Name","account_ids":["id1","id2"]}]}',
      'Rules:',
      '- Only group accounts when you are confident they are the same brand.',
      '- Never invent IDs; use ONLY the exact IDs provided.',
      '- Only return groups with 2 or more accounts.',
      '- Do not merge unrelated brands.',
    ].join('\n');
    const userMsg = JSON.stringify({
      existing_brand_names: existingNames,
      ungrouped_accounts: compactAccounts,
    });
    try {
      const res = await fetchImpl(provider.config.chatUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
        body: JSON.stringify(buildChatBody({
          provider,
          model: provider.model,
          systemText,
          userMsg,
          maxTokens: 900,
          temperature: 0.1,
        })),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) {
        const payload = await res.json().catch(() => ({}));
        const content = payload?.choices?.[0]?.message?.content || '';
        const parsed = JSON.parse(String(content));
        if (Array.isArray(parsed?.groups)) {
          aiUsed = true;
          const usedIds = new Set(matchedGroups.flatMap((g) => g.accountIds));
          for (const g of parsed.groups) {
            const ids = [...new Set((Array.isArray(g?.account_ids) ? g.account_ids : []).map(String))]
              .filter((id) => validById.has(id) && !usedIds.has(id));
            if (ids.length < 2) continue;
            ids.forEach((id) => usedIds.add(id));
            const name = cleanDisplayName(g?.name || validById.get(ids[0])?.account_name || 'Brand');
            const platforms = [...new Set(ids.map((id) => validById.get(id)?.platform).filter(Boolean))];
            aiGroups.push({
              id: `auto-ai-${crypto.createHash('sha1').update(`${name}:${ids.join(',')}`).digest('hex').slice(0, 12)}`,
              name,
              accountIds: ids,
              platforms,
              source: 'ai',
            });
          }
        }
      }
    } catch {
      // Fall back gracefully to local grouping
    }
  }

  // Preserve any user-created custom groups whose name doesn't collide
  const combined = [...matchedGroups, ...aiGroups];
  const combinedKeys = new Set(combined.map((g) => canonicalBrandKey(g.name)));
  for (const existing of existingGroups || []) {
    const key = canonicalBrandKey(existing.name);
    if (!combinedKeys.has(key) && Array.isArray(existing.accountIds) && existing.accountIds.length) {
      combined.push(existing);
    }
  }

  combined.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  return {
    groups: combined,
    matched_count: matchedGroups.length + aiGroups.length,
    ai_grouped_count: aiGroups.length,
    ai_used: aiUsed,
  };
}
