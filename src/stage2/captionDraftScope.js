const keyFor = (key, userId) => `${key}:${userId}`;

function read(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

export function readStageSelection(userId) {
  const teamWorkflow = read(keyFor('driftpost-team-workflow', userId), false);
  const teamSelection = read(keyFor('driftpost-team-selection', userId), null);
  const selection = {
    type: read('driftpost-stage1-type', ''),
    brandKey: read('driftpost-stage1-brand', ''),
    platforms: read('driftpost-stage1-platforms', []),
    groups: read('driftpost-groups', []),
    groupId: read('driftpost-stage1-group', ''),
    teamWorkflow,
    crosspost: read(keyFor('driftpost-stage2-crosspost', userId), false),
    pinnedAccounts: read('driftpost-stage1-brand-accounts', {}),
  };
  if (teamWorkflow && teamSelection?.group?.id) {
    return {
      ...selection,
      type: 'existing_groups',
      brandKey: teamSelection.brandKey || '',
      teamBrandLabel: teamSelection.brandLabel || '',
      groups: [teamSelection.group],
      groupId: teamSelection.group.id,
      platforms: [],
      pinnedAccounts: {},
    };
  }
  return selection;
}

export function selectedGroupBrand(selection, connectedBrands = []) {
  if (selection?.type === 'platform_selection') {
    const platforms = [...new Set((selection.platforms || []).filter(Boolean))];
    if (!platforms.length) return null;
    if (selection.brandKey) {
      const explicit = findSelectedBrand(connectedBrands, selection.brandKey);
      return explicit && platforms.every((platform) => explicit.map?.[platform]) ? explicit : null;
    }
    const matches = connectedBrands.filter((brand) => platforms.every((platform) => brand.map?.[platform]));
    return matches.length === 1 ? matches[0] : null;
  }
  if (!['create_groups', 'existing_groups'].includes(selection?.type)) return null;
  const groups = selection.type === 'existing_groups'
    ? (selection.groups || []).filter((group) => group.id === selection.groupId)
    : (selection.groups || []);
  const accountIds = [...new Set(groups.flatMap((group) => group.accountIds || []))];
  if (!accountIds.length) return null;

  const matches = connectedBrands.filter((brand) => {
    const brandAccounts = new Set(Object.values(brand.map || {}));
    return accountIds.every((id) => brandAccounts.has(id));
  });
  if (matches.length === 1) return matches[0];

  // A group name is user-authored context and is often the only brand label
  // available when unrelated platform accounts were deliberately grouped.
  if (groups.length === 1 && String(groups[0].name || '').trim()) {
    return { key: '', label: String(groups[0].name).trim(), map: {} };
  }
  return null;
}

export function findSelectedBrand(brands, key) {
  if (!key) return null;
  return brands.find((brand) => brand.key === key || brand.keys?.includes(key)) || null;
}

export function platformDestinationAccounts(selection, brand, connections, platform) {
  const scoped = selection.type === 'common_brand'
    || selection.type === 'platform_selection' && (!!selection.brandKey || !!brand);
  return connections.filter((account) => account.platform === platform
    && (!scoped || account.id === brand?.map?.[platform]));
}

export function preferredDestinationAccount(accounts, override, pinned) {
  const allowed = new Set(accounts.map((account) => account.id));
  return [override, pinned].find((id) => id && allowed.has(id)) || accounts[0]?.id || '';
}

// Only explicit manual entry clears team state; Stage 2/3 navigation must not.
export function enterManualWorkflow(userId) {
  try {
    for (const key of ['workflow', 'selection', 'warning']) {
      localStorage.removeItem(keyFor(`driftpost-team-${key}`, userId));
    }
    for (const key of ['auto-publish', 'transcript']) {
      sessionStorage.removeItem(keyFor(`driftpost-team-${key}`, userId));
    }
  } catch {}
}

export function captionBrandContext(selection, connectedBrand = null) {
  const teamWorkflow = Boolean(selection?.teamWorkflow);
  const groupWorkflow = ['create_groups', 'existing_groups', 'platform_selection'].includes(selection?.type);
  return {
    brand: teamWorkflow
      ? (selection.teamBrandLabel || connectedBrand?.label || '')
      : selection?.type === 'common_brand' || groupWorkflow ? (connectedBrand?.label || '') : '',
    // Team video review stores the exact brand-memory ID. Other account
    // selections use display names and are resolved by the server.
    brandId: teamWorkflow ? String(selection?.brandKey || '') : '',
  };
}

function selectionFingerprint(selection) {
  return JSON.stringify({
    version: 2,
    type: selection.type || '',
    brandKey: selection.brandKey || '',
    teamBrandLabel: selection.teamBrandLabel || '',
    platforms: [...(selection.platforms || [])].sort(),
    groups: (selection.groups || []).map((group) => ({
      id: group.id || '',
      name: group.name || '',
      accountIds: [...(group.accountIds || [])].sort(),
      platforms: [...(group.platforms || [])].sort(),
    })).sort((a, b) => a.id.localeCompare(b.id)),
    groupId: selection.groupId || '',
    teamWorkflow: !!selection.teamWorkflow,
    crosspost: !!selection.crosspost,
    pinnedAccounts: selection.pinnedAccounts || {},
  });
}

export function loadCaptionDraft(userId, selection) {
  const fingerprint = selectionFingerprint(selection);
  const savedFingerprint = read(keyFor('driftpost-stage2-output-context', userId), '');
  if (savedFingerprint !== fingerprint) return {};
  return read(keyFor('driftpost-stage2-outputs', userId), {});
}

export function saveCaptionDraft(userId, selection, outputs) {
  try {
    localStorage.setItem(keyFor('driftpost-stage2-output-context', userId), JSON.stringify(selectionFingerprint(selection)));
    localStorage.setItem(keyFor('driftpost-stage2-outputs', userId), JSON.stringify(outputs || {}));
  } catch {}
}
