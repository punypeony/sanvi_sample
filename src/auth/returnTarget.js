export function safeReturnTarget(value, fallback, origin = window.location.origin) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.includes('\\')) return fallback;
  let decoded = value;
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    }
  } catch {
    return fallback;
  }
  if (decoded.startsWith('//') || decoded.startsWith('/\\') || decoded.includes('\\')) return fallback;
  try {
    const parsed = new URL(value, origin);
    if (parsed.origin !== origin) return fallback;
    parsed.searchParams.delete('auth');
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
