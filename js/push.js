// Pop-up notifications that arrive with Docket closed, through Avy's own free helper
// (worker/hideaway-push.js on Cloudflare). The helper only gets reminder TIMES plus sealed
// notes; the words are locked with a key that stays on this device (the service worker opens them).
import { store } from '../kit/hideaway.js';
import * as T from '../kit/time.js';

const K = 'docket.push';
export const cfg = () => { try { return JSON.parse(localStorage.getItem(K)); } catch { return null; } };
const put = (c) => c ? localStorage.setItem(K, JSON.stringify(c)) : localStorage.removeItem(K);
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

export const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const deviceName = () => isIOS() ? 'iPhone' : /Mac/.test(navigator.userAgent) ? 'Mac' : /Android/.test(navigator.userAgent) ? 'Android' : 'Computer';

async function sealKey() {
  let k = await store.meta('docket.pushkey');
  if (!k) { k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await store.meta('docket.pushkey', k); }
  return k;
}
async function seal(obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(), new TextEncoder().encode(JSON.stringify(obj)));
  return { iv: b64(iv), c: b64(c) };
}
async function api(path, method, body = {}) {
  const c = cfg(); if (!c) throw new Error('Notifications are not set up');
  let r;
  try { r = await fetch(c.url + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, code: c.code, device: c.device }) }); }
  catch { throw new Error('Could not reach your notification helper'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error === 'wrong pair code' ? 'The pair code does not match the one in Cloudflare' : (j.error || 'Helper said ' + r.status));
  return j;
}

// Call straight from a button tap (the browser only asks for permission on a tap).
export async function enable(url, code) {
  if (!supported()) throw new Error(isIOS() ? 'Add Docket to your Home Screen first, then open it from there' : 'This browser cannot show notifications');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications were not allowed');
  url = String(url || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[^/]+$/.test(url)) throw new Error('The helper address looks like https://hideaway-push.yourname.workers.dev');
  if (!code) throw new Error('Type your pair code');
  let info;
  try { info = await fetch(url + '/vapid').then((r) => r.json()); } catch { throw new Error('Could not reach the helper. Check the address'); }
  if (!info || !info.publicKey) throw new Error(info && info.error ? info.error : 'The helper is not finished setting up');
  const reg = await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && (cfg() || {}).vapid !== info.publicKey) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(info.publicKey) });
  const prev = cfg() || {};
  put({ url, code, device: prev.device || 'd-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)), vapid: info.publicKey, name: deviceName(), on: false });
  try { await api('/device', 'POST', { subscription: sub.toJSON(), name: deviceName() }); }
  catch (e) { put(prev.on ? prev : null); throw e; }
  put({ ...cfg(), on: true, hash: '' });
  await sealKey();
}
export async function disable() {
  try { await api('/device', 'DELETE'); } catch {}
  try { const reg = await navigator.serviceWorker.getRegistration(); const s = reg && await reg.pushManager.getSubscription(); if (s) await s.unsubscribe(); } catch {}
  put(null);
}
export async function test() {
  const s = await seal({ title: 'Docket', body: 'Pop-up notifications are working. You will get reminders like this even with Docket closed.' });
  const r = await api('/test', 'POST', s);
  if (!r.ok) throw new Error('The push service answered ' + r.status);
}

// Reminder times for the next 14 days, same wording as the in-app alerts.
export function upcoming(items, now = new Date()) {
  const out = []; const today = T.sod(now);
  for (const o of T.expand(items, T.addDays(today, -1), T.addDays(today, 15))) {
    if (o.done) continue;
    const base = o.it.all_day ? T.atTime(o.day, '08:00') : o.start;
    for (const m of o.it.remind || []) {
      const at = +base - m * 6e4; if (at <= +now) continue;
      const when = m === 0 ? (o.it.all_day ? 'Today' : 'Now') : m >= 1440 ? `${T.fmtDay(o.day, new Date(at))}${o.it.all_day ? '' : ' at ' + T.fmtTime(o.start)}` : `At ${T.fmtTime(o.start)}`;
      const title = o.it.kind === 'test' ? `Test: ${o.it.title}` : o.it.kind === 'assignment' ? `Due: ${o.it.title}` : o.it.title;
      out.push({ at, tag: `${o.key}|${m}`, title, body: `${when}${o.it.location ? ' · ' + o.it.location : ''}` });
    }
  }
  return out.sort((a, b) => a.at - b.at).slice(0, 400);
}
let timer = null;
export function scheduleSoon(getItems, ms = 4000) { clearTimeout(timer); timer = setTimeout(() => schedule(getItems()).catch(() => {}), ms); }
export async function schedule(items) {
  const c = cfg(); if (!c || !c.on || !navigator.onLine) return;
  const list = upcoming(items);
  const hash = JSON.stringify(list.map((r) => [r.at, r.tag, r.title, r.body])).length + ':' + list.map((r) => r.at).join(',').slice(0, 2000) + ':' + list.map((r) => r.title + r.body).join('|').length;
  if (hash === c.hash && Date.now() - (c.sentAt || 0) < 6 * 36e5) return;
  const reminders = [];
  for (const r of list) reminders.push({ at: r.at, tag: r.tag, ...(await seal({ title: r.title, body: r.body })) });
  const res = await api('/schedule', 'PUT', { reminders });
  put({ ...cfg(), hash, sentAt: Date.now(), next: res.next || null, count: res.count || 0, lost: res.sub === false });
}
