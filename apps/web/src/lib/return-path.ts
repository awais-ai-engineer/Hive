/** Only allow same-site absolute paths, never auth loops or external redirects. */
export function safeReturnPath(value: string | null, fallback = '/home') {
  if (!value || !value.startsWith('/') || /^\/[\/\\]/.test(value) || /[\\\u0000-\u001f\u007f]/.test(value)) return fallback;
  try {
    const origin = 'https://hive.invalid';
    const url = new URL(value, origin);
    if (url.origin !== origin || ['/', '/login', '/signup'].includes(url.pathname)) return fallback;
    return url.pathname + url.search + url.hash;
  } catch { return fallback; }
}
