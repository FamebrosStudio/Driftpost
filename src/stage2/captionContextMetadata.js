// Snapshot the server's actual RAG outcome on each card, never the current
// selection label. Older/manual drafts have no proven generation context.
export function withCaptionContext(values, context) {
  const valid = ['loaded', 'unbranded', 'new'].includes(context?.status);
  return {
    ...values,
    _brandContext: valid ? {
      status: context.status,
      id: String(context.id || ''),
      name: String(context.name || ''),
      source: context.source === 'selection' || context.source === 'brief' ? context.source : '',
      profile: ['deep', 'full', 'compact'].includes(context.profile) ? context.profile : '',
    } : null,
  };
}

export function captionContextLabel(values) {
  const context = values?._brandContext;
  if (!context) return 'Caption context: unknown (legacy or manual draft)';
  if (context.status === 'unbranded') return 'Caption context: unbranded — no brand memory used';
  const name = context.name || context.id || 'Unnamed brand';
  const origin = context.source ? ` · from ${context.source}` : '';
  if (context.status === 'new') return `Caption context: ${name} — new brand, no brand memory loaded${origin}`;
  return `Caption context: ${name} — brand memory loaded${context.profile ? ` (${context.profile})` : ''}${origin}`;
}

export function captionContextBrandLabel(values, fallback = '') {
  const context = values?._brandContext;
  if (!context) return fallback;
  return context.status === 'unbranded' ? '' : context.name || fallback;
}
