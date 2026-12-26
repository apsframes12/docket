// Hideaway Push — a tiny free Cloudflare Worker that sends Docket's reminders as real
// notifications, even when Docket is closed (iPhone home screen app, Mac dock app).
//
// What it stores: for each of Avy's devices, its push address and a list of reminder TIMES.
// The words of each reminder are locked with a key that never leaves that device, so this
// helper can't read them. It only knows "send device X its sealed note at 6:00 PM".
//
// Setup (free plan): KV namespace bound as PUSH, a secret variable PAIR_CODE, Cron trigger "* * * * *".
// No other keys needed: it makes its own push keys the first time it runs.

const ORIGINS = ['https://apsframes12.github.io'];
const CONTACT = 'https://apsframes12.github.io/docket/';
const MAX_REMINDERS = 400;

const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const cat = (...a) => { const n = a.reduce((x, y) => x + y.length, 0); const o = new Uint8Array(n); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hmac(key, data) { const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return new Uint8Array(await crypto.subtle.sign('HMAC', k, data)); }

// ---- push keys (VAPID), made once and kept in KV ----
async function vapid(env) {
  let v = await env.PUSH.get('vapid', 'json');
  if (!v) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    v = { pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)), priv: await crypto.subtle.exportKey('jwk', kp.privateKey) };
    await env.PUSH.put('vapid', JSON.stringify(v));
  }
  return v;
}
async function vapidHeader(v, endpoint) {
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: CONTACT })));
  const key = await crypto.subtle.importKey('jwk', v.priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${v.pub}`;
}

// ---- Web Push message encryption (RFC 8291, aes128gcm) ----
export async function encryptPush(sub, plaintext) {
  const uaPub = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const prkKey = await hmac(auth, ecdh);
  const ikm = await hmac(prkKey, cat(enc.encode('WebPush: info\0'), uaPub, asPub, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(plaintext), new Uint8Array([2]))));
  const header = cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([65]), asPub);
  return cat(header, ct);
}

async function sendPush(env, sub, payload) {
  const v = await vapid(env);
  const body = await encryptPush(sub, JSON.stringify(payload));
  const r = await fetch(sub.endpoint, {
    method: 'POST', body,
    headers: { Authorization: await vapidHeader(v, sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '3600', Urgency: 'high' },
  });
  return r.status;
}

// ---- storage: index of devices + one key per device ----
const devKey = (id) => `dev:${id}`;
async function devices(env) { return (await env.PUSH.get('devices', 'json')) || []; }

async function tick(env) {
  const now = Date.now();
  for (const id of await devices(env)) {
    const d = await env.PUSH.get(devKey(id), 'json');
    if (!d || !d.sub) continue;
    const due = (d.rem || []).filter((r) => r.at <= now + 20e3);
    if (!due.length) continue;
    let gone = false;
    for (const r of due) {
      if (now - r.at > 30 * 6e4) continue;             // too late to be useful: drop quietly
      let st = 0;
      try { st = await sendPush(env, d.sub, { t: r.tag, iv: r.iv, c: r.c }); } catch { st = 0; }
      if (st === 404 || st === 410) { gone = true; break; }
    }
    d.rem = (d.rem || []).filter((r) => r.at > now + 20e3);
    if (gone) d.sub = null;
    await env.PUSH.put(devKey(id), JSON.stringify(d));
  }
}

function cors(req) {
  const o = req.headers.get('Origin') || '';
  const ok = ORIGINS.includes(o) || /^http:\/\/localhost(:\d+)?$/.test(o);
  return { 'Access-Control-Allow-Origin': ok ? o : ORIGINS[0], 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' };
}
function sameCode(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !b) return false;
  const x = enc.encode(a), y = enc.encode(b); let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

export default {
  async fetch(req, env) {
    const h = cors(req);
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...h, 'Content-Type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: h });
    const url = new URL(req.url);
    if (!env.PUSH) return json({ error: 'KV namespace PUSH is not connected yet' }, 500);
    if (url.pathname === '/' || url.pathname === '/vapid') {
      if (!env.PAIR_CODE) return json({ error: 'Add the PAIR_CODE variable first' }, 500);
      return json({ ok: true, app: 'hideaway-push', publicKey: (await vapid(env)).pub });
    }
    let b = {};
    try { b = await req.json(); } catch { return json({ error: 'bad request' }, 400); }
    if (!sameCode(b.code, env.PAIR_CODE)) return json({ error: 'wrong pair code' }, 403);
    const id = String(b.device || '').replace(/[^a-z0-9-]/gi, '').slice(0, 64);
    if (!id) return json({ error: 'no device' }, 400);
    if (url.pathname === '/device' && req.method === 'POST') {
      if (!b.subscription || !b.subscription.endpoint || !/^https:\/\//.test(b.subscription.endpoint)) return json({ error: 'no subscription' }, 400);
      const cur = (await env.PUSH.get(devKey(id), 'json')) || { rem: [] };
      cur.sub = { endpoint: b.subscription.endpoint, keys: b.subscription.keys }; cur.name = String(b.name || '').slice(0, 40); cur.at = Date.now();
      await env.PUSH.put(devKey(id), JSON.stringify(cur));
      const list = await devices(env); if (!list.includes(id)) { list.push(id); await env.PUSH.put('devices', JSON.stringify(list.slice(-12))); }
      return json({ ok: true });
    }
    if (url.pathname === '/schedule' && req.method === 'PUT') {
      const cur = await env.PUSH.get(devKey(id), 'json');
      if (!cur) return json({ error: 'device not set up' }, 404);
      const now = Date.now();
      cur.rem = (Array.isArray(b.reminders) ? b.reminders : []).filter((r) => r && r.at > now - 6e4 && typeof r.c === 'string' && r.c.length < 1500)
        .sort((x, y) => x.at - y.at).slice(0, MAX_REMINDERS).map((r) => ({ at: +r.at, tag: String(r.tag || '').slice(0, 80), iv: String(r.iv || '').slice(0, 40), c: r.c }));
      await env.PUSH.put(devKey(id), JSON.stringify(cur));
      return json({ ok: true, count: cur.rem.length, next: cur.rem[0] ? cur.rem[0].at : null, sub: !!cur.sub });
    }
    if (url.pathname === '/test' && req.method === 'POST') {
      const cur = await env.PUSH.get(devKey(id), 'json');
      if (!cur || !cur.sub) return json({ error: 'device not set up' }, 404);
      try {
        const st = await sendPush(env, cur.sub, { t: 'test', iv: b.iv, c: b.c });
        if (st === 404 || st === 410) { cur.sub = null; await env.PUSH.put(devKey(id), JSON.stringify(cur)); }
        return json({ ok: st >= 200 && st < 300, status: st });
      } catch (e) { return json({ error: 'could not send: ' + (e && e.message) }, 502); }
    }
    if (url.pathname === '/device' && req.method === 'DELETE') {
      await env.PUSH.delete(devKey(id));
      await env.PUSH.put('devices', JSON.stringify((await devices(env)).filter((x) => x !== id)));
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  },
  async scheduled(_ev, env, ctx) { ctx.waitUntil(tick(env)); },
};
