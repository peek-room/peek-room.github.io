/**
 * PeekRoom — LiveKit SFU Token Service (Cloudflare Worker)
 * Sıfır bağımlılık (saf Web Crypto API). Doğrudan Cloudflare Workers paneline yapıştırıp Deploy edebilirsin.
 *
 * Cloudflare Worker -> Settings -> Variables and Secrets bölümüne şu 3 değişkeni ekle:
 *   1. LIVEKIT_URL        (Plaintext) -> örn: wss://peekroom-xxxx.livekit.cloud
 *   2. LIVEKIT_API_KEY    (Secret)    -> LiveKit Settings -> Keys -> API Key
 *   3. LIVEKIT_API_SECRET (Secret)    -> LiveKit Settings -> Keys -> API Secret
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json'
};

function base64UrlEncode(input) {
  let bytes;
  if (typeof input === 'string') {
    bytes = new TextEncoder().encode(input);
  } else {
    bytes = new Uint8Array(input);
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signLiveKitJwt(apiKey, apiSecret, payload) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const data = `${encodedHeader}.${encodedPayload}`;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(apiSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return `${data}.${base64UrlEncode(signature)}`;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ ok: true, service: 'PeekRoom LiveKit Token Worker' }), {
        status: 200,
        headers: CORS_HEADERS
      });
    }

    if (!env.LIVEKIT_URL || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET) {
      return new Response(JSON.stringify({ error: 'Worker ortam değişkenleri (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET) eksik.' }), {
        status: 500,
        headers: CORS_HEADERS
      });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: 'Geçersiz JSON isteği.' }), { status: 400, headers: CORS_HEADERS });
    }

    const roomCode = String(body.roomCode || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 16);
    const name = String(body.name || 'Misafir').trim().slice(0, 24);
    const identity = String(body.clientId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) ||
      `u-${Math.random().toString(36).slice(2, 10)}`;
    const isHost = Boolean(body.isHost);

    if (roomCode.length < 3) {
      return new Response(JSON.stringify({ error: 'Geçersiz oda kodu.' }), { status: 400, headers: CORS_HEADERS });
    }

    const now = Math.floor(Date.now() / 1000);
    const roomName = `peekroom-${roomCode.replace(/-/g, '').toLowerCase()}`;

    const claims = {
      iss: env.LIVEKIT_API_KEY,
      sub: identity,
      nbf: now - 10,
      exp: now + 6 * 3600, // 6 saat geçerli
      jti: `${identity}-${now}`,
      name,
      metadata: JSON.stringify({ isHost }),
      video: {
        roomJoin: true,
        room: roomName,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        roomAdmin: isHost
      }
    };

    const token = await signLiveKitJwt(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, claims);

    return new Response(JSON.stringify({
      token,
      url: env.LIVEKIT_URL,
      roomName,
      identity
    }), {
      status: 200,
      headers: CORS_HEADERS
    });
  }
};
