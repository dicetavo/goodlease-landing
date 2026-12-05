import { APPLE_PENDING, APPLE_REPLY } from '../../../../src/scripts/apple-publication';

// Apple envoie un POST intersite. La page intermédiaire ne charge aucun SDK et ne met
// ni code d’autorisation ni identifiant dans une URL, même en cas d’annulation.
export const onRequestPost: PagesFunction = async ({ request }) => {
  const headers = new Headers({
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex',
  });
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') {
    return new Response('Format de retour Apple invalide.', { status: 415, headers });
  }
  const reader = request.body?.getReader();
  if (!reader) return new Response(null, { status: 400, headers });
  const decoder = new TextDecoder();
  let form = '', size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16_384) { await reader.cancel(); return new Response(null, { status: 413, headers }); }
    form += decoder.decode(value, { stream: true });
  }
  const params = new URLSearchParams(form + decoder.decode());
  const state = params.get('state') || '';
  const code = params.get('code') || '';
  const error = params.get('error');
  if (!/^[\da-f-]{36}$/i.test(state) || code.length > 4096) {
    return new Response('Retour Apple invalide. Revenez à GoodLease et réessayez.', { status: 400, headers });
  }
  const reply = error ? { state, cancelled: error === 'user_cancelled_authorize' || error === 'access_denied' } : { state, code };
  const data = JSON.stringify(reply).replace(/</g, '\\u003c');
  const nonce = crypto.randomUUID();
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
  return new Response(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Retour à GoodLease</title><p>Retour à GoodLease… <a href="/app/?publier=1">Continuer</a></p>
<script nonce="${nonce}">try {
  const reply = ${data};
  const pending = JSON.parse(sessionStorage.getItem('${APPLE_PENDING}') || 'null');
  sessionStorage.setItem('${APPLE_REPLY}', JSON.stringify(pending && pending.state === reply.state ? reply : { state: '' }));
} finally { location.replace('/app/?publier=1'); }</script></html>`, { headers });
};
