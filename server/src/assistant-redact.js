export function redactAssistantSecrets(value, depth = 0) {
  if (depth > 12) return '[nested data omitted]';
  if (typeof value === 'string') return value
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+/gi, 'Bearer [redacted]')
    .replace(/([?&](?:access_token|refresh_token|api_key|client_secret|app_secret|secret)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/\b(access_token|refresh_token|api_key|client_secret|app_secret|secret|accessToken|clientSecret)\s*[:=]\s*["']?[A-Za-z0-9._~+/-]{8,}/gi, '$1=[redacted]')
    .replace(/\bEAAG[A-Za-z0-9_-]{10,}/g, '[redacted]')
    .replace(/\bEAAB[A-Za-z0-9_-]{10,}/g, '[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[redacted]');
  if (Array.isArray(value)) return value.map((item) => redactAssistantSecrets(item, depth + 1));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/(?:^|_)(?:tokens?|encrypted_tokens?|access_token|refresh_token|client_secret|app_secret|api_key|secret|password|authorization|cookies?|headers)(?:_|$)/i.test(key))
    .map(([key, item]) => [key, redactAssistantSecrets(item, depth + 1)]));
}
