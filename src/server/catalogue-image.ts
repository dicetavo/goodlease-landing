const IMAGE_ORIGIN = 'https://goodlease.s3.us-east-1.amazonaws.com';
const IMAGE_PATH = /^\/uploads\/[a-zA-Z0-9._-]+\.(?:jpe?g|png|webp|gif|avif)$/i;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
const GENERIC_BINARY_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

const asciiAt = (bytes: Uint8Array, offset: number, expected: string) => {
  if (bytes.length < offset + expected.length) return false;
  for (let i = 0; i < expected.length; i += 1) {
    if (bytes[offset + i] !== expected.charCodeAt(i)) return false;
  }
  return true;
};

/** Detect supported raster image formats from magic bytes when S3 serves application/octet-stream. */
export function sniffImageContentType(bytes: Uint8Array): string | undefined {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (asciiAt(bytes, 0, 'GIF87a') || asciiAt(bytes, 0, 'GIF89a')) return 'image/gif';
  if (asciiAt(bytes, 0, 'RIFF') && asciiAt(bytes, 8, 'WEBP')) return 'image/webp';
  if (bytes.length >= 12 && asciiAt(bytes, 4, 'ftyp')) {
    if (asciiAt(bytes, 8, 'avif') || asciiAt(bytes, 8, 'avis')) return 'image/avif';
    const boxSize = Math.min(bytes.length, ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0);
    for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
      if (asciiAt(bytes, offset, 'avif') || asciiAt(bytes, offset, 'avis')) return 'image/avif';
    }
  }
  return undefined;
}

/** A single known public bucket: never an arbitrary URL proxy. */
export function catalogueImageUrl(url: URL) {
  return url.origin === IMAGE_ORIGIN && IMAGE_PATH.test(url.pathname) && !url.search && !url.username && !url.password
    ? `/images/catalogue${url.pathname}` : url.href;
}

export async function renderCatalogueImage(request: Request) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  const url = new URL(request.url);
  const path = url.pathname.slice('/images/catalogue'.length);
  if (!url.pathname.startsWith('/images/catalogue/') || !IMAGE_PATH.test(path)) return new Response('Image introuvable.', { status: 404 });
  const cacheUrl = new URL(url); cacheUrl.search = '';
  const key = new Request(cacheUrl, { method: 'GET' });
  const cache = (caches as CacheStorage & { default: Cache }).default;
  const cached = await cache.match(key);
  if (cached) return request.method === 'HEAD' ? new Response(null, { headers: cached.headers }) : cached;
  try {
    const upstream = await fetch(`${IMAGE_ORIGIN}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    if (!upstream.ok) return new Response('Image indisponible.', { status: upstream.status === 404 ? 404 : 503, headers: { 'Cache-Control': 'no-store' } });
    const upstreamContentType = upstream.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || '';
    if ((!ALLOWED_IMAGE_TYPES.has(upstreamContentType) && !GENERIC_BINARY_TYPES.has(upstreamContentType)) || !upstream.body) {
      await upstream.body?.cancel();
      return new Response('Format d’image indisponible.', { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }
    if (Number(upstream.headers.get('content-length') || 0) > MAX_IMAGE_BYTES) {
      await upstream.body.cancel();
      return new Response('Image trop volumineuse.', { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }
    const reader = upstream.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
    while (true) {
      const chunk = await reader.read(); if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_IMAGE_BYTES) { await reader.cancel(); return new Response('Image trop volumineuse.', { status: 502 }); }
      chunks.push(chunk.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const contentType = ALLOWED_IMAGE_TYPES.has(upstreamContentType)
      ? upstreamContentType
      : sniffImageContentType(bytes);
    if (!contentType) {
      return new Response('Format d’image indisponible.', { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }
    const response = new Response(bytes, { headers: {
      'Content-Type': contentType, 'Content-Length': String(size), 'Cache-Control': 'public, max-age=86400, s-maxage=604800',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'", 'Referrer-Policy': 'no-referrer',
    } });
    try { await cache.put(key, response.clone()); } catch { /* The image remains available if the edge cache is full. */ }
    return request.method === 'HEAD' ? new Response(null, { headers: response.headers }) : response;
  } catch { return new Response('Image temporairement indisponible.', { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } }); }
}
