export const APPLE_CALLBACK = '/api/auth/apple/callback';
export const APPLE_PENDING = 'goodlease:publication:apple:pending';
export const APPLE_REPLY = 'goodlease:publication:apple:reply';

type Challenge = { clientId: string; redirectURI: string; nonce: string; challenge: string };
type Pending = { state: string; challenge: string; expiresAt: number };
type Reply = { state: string; code?: string; cancelled?: boolean };

export function appleAuthorizationUrl(data: Challenge, origin: string, storage: Storage) {
  if (!data || !data.clientId || !data.challenge || !data.nonce || data.redirectURI !== origin + APPLE_CALLBACK) {
    throw new Error('La connexion Apple sur ce site est indisponible. Vous pouvez continuer dans l’app ou avec votre e-mail.');
  }
  const state = crypto.randomUUID();
  storage.removeItem(APPLE_REPLY);
  storage.setItem(APPLE_PENDING, JSON.stringify({ state, challenge: data.challenge, expiresAt: Date.now() + 600_000 }));
  const url = new URL('https://appleid.apple.com/auth/authorize');
  url.search = new URLSearchParams({
    client_id: data.clientId, redirect_uri: data.redirectURI, response_type: 'code',
    scope: 'email', response_mode: 'form_post', state, nonce: data.nonce,
  }).toString();
  return url.href;
}

/** Un retour Apple appartient uniquement à l'onglet qui a initié cette connexion. */
export function takeAppleReply(storage: Storage): { challenge: string; authorizationCode: string } | { cancelled: true } | undefined {
  const rawReply = storage.getItem(APPLE_REPLY);
  if (!rawReply) return;
  storage.removeItem(APPLE_REPLY);
  const reply: Reply = JSON.parse(rawReply);
  const pending: Pending | null = JSON.parse(storage.getItem(APPLE_PENDING) || 'null');
  if (!pending || !reply || !pending.state || reply.state !== pending.state || !(pending.expiresAt > Date.now())) {
    throw new Error('Cette connexion Apple a expiré. Réessayez.');
  }
  storage.removeItem(APPLE_PENDING);
  if (reply.cancelled) return { cancelled: true };
  if (!reply.code || !pending.challenge) throw new Error('Apple n’a pas confirmé la connexion. Réessayez.');
  return { challenge: pending.challenge, authorizationCode: reply.code };
}
