/**
 * PeekRoom — LiveKit SFU Token Service (Cloudflare Worker)
 * Sıfır bağımlılık (saf Web Crypto API). wrangler.toml ile birlikte dağıtın.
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
  'Content-Type': 'application/json', 'Cache-Control': 'no-store'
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

const reply = (data, status = 200) => Response.json(data, { status, headers: CORS_HEADERS });
const deny = (error, status = 403) => reply({ error }, status);

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
    if (request.method === 'GET') return reply({ ok: true, protocol: 2 });
    if (request.method !== 'POST') return deny('Geçersiz yöntem.', 405);
    if (!env.LIVEKIT_URL || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET || !env.ROOMS)
      return deny('Sunucu yapılandırması eksik.', 503);
    const body = await request.json().catch(() => null);
    const code = String(body?.roomCode || '').toUpperCase().replaceAll('-', '');
    if (!/^[A-Z0-9]{3,12}$/.test(code) || typeof body.password !== 'string' || body.password.length > 32)
      return deny('Geçersiz istek. Sayfayı yenileyin.', 400);
    const id = env.ROOMS.idFromName(code);
    return env.ROOMS.get(id).fetch('https://internal/', {
      method: 'POST', body: JSON.stringify(body)
    });
  }
};

// One serialized admission gate per normalized code. Each new room has a fresh media namespace.
export class RoomGate {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const body = await request.json();
    return this.ctx.blockConcurrencyWhile(() => this.handle(body));
  }

  async alarm() {
    const room = await this.ctx.storage.get('room');
    if (room && room.until <= Date.now()) await this.ctx.storage.deleteAll();
    else if (room) await this.ctx.storage.setAlarm(room.until);
  }

  async handle({ action, password, name, session, settings, clientId }) {
    const store = this.ctx.storage;
    const now = Date.now();
    let room = await store.get('room');
    if (room && room.until <= now) room = null;
    const secret = this.env.LIVEKIT_API_SECRET;
    const mac = async (...parts) => (await signLiveKitJwt('internal', secret, parts)).split('.')[2];
    const owner = room && session === room.owner;
    const save = async () => {
      room.until = now + 300000;
      await store.setAlarm(room.until);
      await store.put('room', room);
    };

    if (action === 'create') {
      if (room) return deny('Oda kodu kullanımda.', 409);
      const id = crypto.randomUUID();
      room = { id, owner: crypto.randomUUID(), hostId: crypto.randomUUID(),
        password: password ? await mac('password', id, password) : '',
        settings: { locked: false, hostOnlyShare: false, allowGuestDraw: true } };
      await save();
    } else if (!room) return deny('Oda bulunamadı.', 404);
    else if (action === 'close' && owner) {
      await store.deleteAll();
      return reply({ ok: true });
    } else if (owner && (action === 'heartbeat' || action === 'settings')) {
      if (action === 'settings') room.settings = {
        locked: !!settings?.locked, hostOnlyShare: !!settings?.hostOnlyShare,
        allowGuestDraw: !!settings?.allowGuestDraw
      };
      await save();
      return reply({ ok: true });
    } else if (action !== 'join' && action !== 'resume') return deny('Yetki yok.');

    const isHost = action === 'create' || (action === 'resume' && owner);
    const identity = isHost ? room.hostId : await mac('guest', room.id, String(clientId).slice(0, 100));
    const ticket = isHost ? room.owner : await mac('resume', room.id, identity);
    if (!isHost) {
      if (room.settings.locked) return deny('Oda kilitli.');
      if (action === 'resume') {
        if (session !== ticket) return deny('Oturum sona erdi.');
      } else if (room.password) {
        if (room.retryAt > now) return deny('Lütfen birkaç saniye bekleyin.', 429);
        if (room.password !== await mac('password', room.id, password)) {
          room.retryAt = now + 1500;
          await store.put('room', room);
          return deny('Oda şifresi hatalı!');
        }
      }
    }
    const time = Math.floor(now / 1000);
    const token = await signLiveKitJwt(this.env.LIVEKIT_API_KEY, secret, {
      iss: this.env.LIVEKIT_API_KEY, sub: identity, nbf: time - 10, exp: time + 120,
      jti: crypto.randomUUID(), name: String(name || 'Misafir').slice(0, 24),
      metadata: JSON.stringify({ isHost }),
      video: { roomJoin: true, room: 'peekroom-' + room.id, canPublish: true,
        canPublishSources: ['screen_share', 'screen_share_audio'],
        canSubscribe: true, canPublishData: true, roomAdmin: false }
    });
    return reply({ token, url: this.env.LIVEKIT_URL, identity, hostId: room.hostId,
      session: ticket, isHost, hasPassword: !!room.password, settings: room.settings });
  }
}

