// L’inscription web reçoit les paramètres de campagne sur la même origine.
// Le gestionnaire de consentement décide ensuite lesquels peuvent être utilisés.
export function signupFallback(request: Request) {
  const { origin, searchParams } = new URL(request.url);
  const target = new URL('/app/', origin);
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_content', 'utm_term', 'fbclid', 'gclid']) {
    const value = searchParams.get(key);
    if (value) target.searchParams.set(key, value);
  }
  target.searchParams.set('inscription', '1');
  target.hash = 'annonces';
  return new Response(null, { status: 302, headers: { Location: target.href, 'Cache-Control': 'private, no-store' } });
}
