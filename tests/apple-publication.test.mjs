import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { APPLE_CALLBACK, APPLE_PENDING, APPLE_REPLY, appleAuthorizationUrl, takeAppleReply } from '../src/scripts/apple-publication.ts';

const origin = 'https://goodlease.fr';
const config = { clientId: 'fr.example.service', redirectURI: origin + APPLE_CALLBACK, nonce: 'public-nonce', challenge: 'private-challenge' };
const { outputFiles } = await build({ entryPoints: ['functions/api/auth/apple/callback.ts'], bundle: true, write: false, format: 'esm' });
const { onRequestPost } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));

function tab() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}
function callback(fields) {
  const request = new Request(config.redirectURI, { method: 'POST', body: new URLSearchParams(fields) });
  return onRequestPost({ request });
}
async function follow(response, sessionStorage) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  const html = await response.text();
  const script = html.match(/<script nonce="([^"]+)">([\s\S]*?)<\/script>/);
  assert.ok(script);
  assert.ok(response.headers.get('content-security-policy').includes(`script-src 'nonce-${script[1]}'`));
  let destination;
  runInNewContext(script[2], { sessionStorage, location: { replace(url) { destination = url; } } });
  assert.equal(destination, '/app/?publier=1');
}

test('Apple conserve le challenge privé dans l’onglet et renvoie le code une seule fois', async () => {
  const storage = tab();
  assert.throws(() => appleAuthorizationUrl({ ...config, redirectURI: 'https://autre.example/retour' }, origin, storage));
  const url = new URL(appleAuthorizationUrl(config, origin, storage));
  assert.equal(url.origin + url.pathname, 'https://appleid.apple.com/auth/authorize');
  assert.equal(url.searchParams.get('response_mode'), 'form_post');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('redirect_uri'), config.redirectURI);
  assert.equal(url.searchParams.get('nonce'), config.nonce);
  assert.ok(!url.href.includes(config.challenge));
  // Même les caractères spéciaux d’un résultat ne s’interprètent jamais comme du HTML.
  const code = 'example</script>é';
  await follow(await callback({ state: url.searchParams.get('state'), code }), storage);
  assert.deepEqual(takeAppleReply(storage), { challenge: config.challenge, authorizationCode: code });
  assert.equal(takeAppleReply(storage), undefined);
  assert.equal(storage.getItem(APPLE_PENDING), null);
});

test('un autre onglet, une expiration et une annulation Apple ne créent pas de session', async () => {
  const storage = tab();
  const state = new URL(appleAuthorizationUrl(config, origin, storage)).searchParams.get('state');
  const other = tab();
  await follow(await callback({ state, code: 'example' }), other);
  assert.throws(() => takeAppleReply(other));
  await follow(await callback({ state, error: 'user_cancelled_authorize' }), storage);
  assert.deepEqual(takeAppleReply(storage), { cancelled: true });
  storage.setItem(APPLE_PENDING, JSON.stringify({ state, challenge: 'expired', expiresAt: Date.now() - 1000 }));
  storage.setItem(APPLE_REPLY, JSON.stringify({ state, code: 'example' }));
  assert.throws(() => takeAppleReply(storage));
  assert.equal((await callback({ state: '', code: 'example' })).status, 400);
  assert.equal((await callback({ state, code: 'x'.repeat(20_000) })).status, 413);
});
