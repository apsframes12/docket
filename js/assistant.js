// Docket's assistant: plain words -> Docket items, using Avy's own free Gemini key (Google AI Studio).
// The key is typed in on the device and kept only in that device's storage (never synced, never in a repo).
// Groq stays reserved for Legacy Studio; this is Docket's own Gemini key. No server, no Supabase.
import * as T from '../kit/time.js';

const KEY = 'docket.geminiKey';
const MODELS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-flash-lite-latest'];
export const geminiKey = () => localStorage.getItem(KEY) || '';
export const setGeminiKey = (v) => (v ? localStorage.setItem(KEY, v.trim()) : localStorage.removeItem(KEY));

const S_ = (type, extra = {}) => ({ type, ...extra });
const SCHEMA = S_('OBJECT', {
  properties: {
    reply: S_('STRING'),
    actions: S_('ARRAY', { items: S_('OBJECT', {
      properties: {
        op: S_('STRING', { enum: ['add', 'complete', 'move', 'delete', 'note'] }),
        title: S_('STRING'),
        kind: S_('STRING', { enum: ['event', 'task', 'test', 'assignment', 'reminder', 'note'] }),
        date: S_('STRING'), time: S_('STRING'), end_time: S_('STRING'),
        all_day: S_('BOOLEAN'), carry: S_('BOOLEAN'),
        category: S_('STRING'), notes: S_('STRING'), location: S_('STRING'), course: S_('STRING'),
        match: S_('STRING'),
        remind: S_('ARRAY', { items: S_('INTEGER') }),
        repeat: S_('STRING', { enum: ['none', 'daily', 'weekly', 'monthly', 'yearly'] }),
        repeat_days: S_('ARRAY', { items: S_('INTEGER') }),
        repeat_until: S_('STRING'),
      },
      required: ['op'],
    }) }),
  },
  required: ['reply', 'actions'],
});

function contextLines(items, cats, now) {
  const today = T.sod(now);
  const catName = (id) => (cats.find((c) => c.id === id) || {}).name || 'Personal';
  const occ = T.expand(items, T.addDays(today, -1), T.addDays(today, 21)).filter((o) => o.it.kind !== 'note');
  const seen = new Set(); const lines = [];
  for (const o of occ) {
    const k = o.it.carry ? o.it.id : o.key; if (seen.has(k)) continue; seen.add(k);
    lines.push(`- ${T.ymd(o.day)} ${o.it.all_day ? 'all day' : T.hm(o.start)} | ${o.it.kind} | ${o.it.title} | ${catName(o.it.category_id)}${o.it.carry ? ' | stays until done' : ''}${o.done ? ' | done' : ''}`);
    if (lines.length >= 90) break;
  }
  for (const it of items.filter((i) => !i.start_at && !i.done && ['task', 'assignment'].includes(i.kind)).slice(0, 15)) lines.push(`- no date | ${it.kind} | ${it.title}`);
  return lines.join('\n') || '(nothing yet)';
}

function systemPrompt(items, cats, now) {
  return `You are the assistant inside Docket, Avy's personal calendar and task app. You only manage Docket: add, finish, move, delete and note items, and answer questions about his schedule. Reply in one or two short, friendly sentences. Never use emoji.
Today is ${T.WDL[now.getDay()]} ${T.ymd(now)}, ${T.fmtTime(now)} in Avy's time zone (America/Chicago). Work out dates like "tomorrow", "Friday" or "next week" from that. Dates are YYYY-MM-DD, times HH:MM in 24-hour time.
Categories: ${cats.filter((c) => !c.archived).map((c) => c.name).join(', ')}. Pick the one that fits, or leave it empty.
Kinds: event (has a time, like a meeting or practice), task (something to do), test, assignment (homework that is due), reminder, note.
Rules:
- "Add X to my calendar" for something to do (like "build out Trenchwire") is a task, not an event.
- If he says to keep it on until he finishes it, until it's done, or that it's ongoing, set carry true. A carried task needs a date: use today unless he gives one. It then shows on every day until he checks it off.
- A task or reminder with no time is all day. A test with no time is 08:00.
- To finish, move, delete or add a note to an existing item, use op complete, move, delete or note, and set match to a few words from its title as listed below.
- Don't make up items or details he didn't give. If something important is missing (for example which day), ask in reply and return no actions.
- For a question about his schedule, answer in reply from the list below and return no actions.
What is on Docket (next three weeks, plus tasks with no date):
${contextLines(items, cats, now)}`;
}

// history: [{ role:'user'|'model', text }]. Returns { reply, actions }.
export async function ask(text, history, { items, cats, now = new Date() }) {
  const key = geminiKey();
  if (!key) throw Object.assign(new Error('Add your Gemini key first.'), { code: 'nokey' });
  const contents = [...history.slice(-10).map((m) => ({ role: m.role, parts: [{ text: m.text }] })), { role: 'user', parts: [{ text }] }];
  const body = {
    systemInstruction: { parts: [{ text: systemPrompt(items, cats, now) }] },
    contents,
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json', responseSchema: SCHEMA },
  };
  let last;
  for (const m of MODELS) {
    let r;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) });
    } catch { throw Object.assign(new Error('No connection. Check your internet and try again.'), { code: 'net' }); }
    if (r.status === 404) { last = new Error('model'); continue; }
    if (r.status === 400 || r.status === 401 || r.status === 403) {
      const j = await r.json().catch(() => ({}));
      const msg = String(j?.error?.message || '');
      if (/api key|API_KEY|permission/i.test(msg) || r.status !== 400) throw Object.assign(new Error('Google didn’t accept that Gemini key. Check it in Settings.'), { code: 'badkey' });
      last = new Error(msg || 'bad request'); continue;
    }
    if (r.status === 429) { last = Object.assign(new Error('Gemini’s free limit is used up for the moment. Try again in a minute.'), { code: 'limit' }); continue; }
    if (!r.ok) { last = new Error('Gemini had a problem (' + r.status + ').'); continue; }
    const j = await r.json();
    const t = j?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    try { const out = JSON.parse(t); return { reply: String(out.reply || ''), actions: Array.isArray(out.actions) ? out.actions : [] }; }
    catch { last = new Error('Gemini sent back something Docket couldn’t read.'); continue; }
  }
  throw last && last.code ? last : new Error(last && last.message && last.message !== 'model' ? last.message : 'Gemini couldn’t answer right now. Try again.');
}

const okDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const okTime = (s) => typeof s === 'string' && /^\d{1,2}:\d{2}$/.test(s);

// One model action -> one Docket verb { type, payload }, or null if it can't be used.
export function toVerb(a, now = new Date()) {
  const op = a && a.op;
  if (op === 'add') {
    if (!a.title) return null;
    const kind = ['event', 'task', 'test', 'assignment', 'reminder', 'note'].includes(a.kind) ? a.kind : 'task';
    if (kind === 'note') return { type: 'docket.add_note', payload: { title: a.title, note: a.notes || a.title } };
    const carry = !!a.carry && T.CARRY_KINDS.includes(kind) && (!a.repeat || a.repeat === 'none');
    const date = okDate(a.date) ? a.date : (carry ? T.ymd(now) : null);
    const p = { title: String(a.title).slice(0, 300), kind, carry, source: 'assistant' };
    if (date) p.date = date;
    if (okTime(a.time)) p.time = a.time.padStart(5, '0');
    if (okTime(a.end_time)) p.end_time = a.end_time.padStart(5, '0');
    if (date && !p.time && kind !== 'test' && kind !== 'assignment') p.all_day = true;
    if (typeof a.all_day === 'boolean' && date) p.all_day = a.all_day && !p.time ? true : (p.time ? false : a.all_day);
    for (const k of ['category', 'notes', 'location', 'course']) if (a[k]) p[k] = String(a[k]).slice(0, 2000);
    if (Array.isArray(a.remind) && a.remind.length) p.remind = a.remind.filter((n) => Number.isInteger(n) && n >= 0 && n <= 43200).slice(0, 4);
    if (a.repeat && a.repeat !== 'none' && date) p.recur = { freq: a.repeat, interval: 1, ...(Array.isArray(a.repeat_days) && a.repeat_days.length ? { days: a.repeat_days.filter((d) => d >= 0 && d <= 6) } : {}), ...(okDate(a.repeat_until) ? { until: a.repeat_until } : {}) };
    return { type: 'docket.add_item', payload: p };
  }
  if (!a.match) return null;
  if (op === 'complete') return { type: 'docket.complete', payload: { match: a.match, ...(okDate(a.date) ? { date: a.date } : {}) } };
  if (op === 'move') { if (!okDate(a.date)) return null; return { type: 'docket.move', payload: { match: a.match, date: a.date, ...(okTime(a.time) ? { time: a.time.padStart(5, '0') } : {}) } }; }
  if (op === 'delete') return { type: 'docket.delete', payload: { match: a.match } };
  if (op === 'note') return { type: 'docket.add_note', payload: { match: a.match, note: a.notes || a.title || '' } };
  return null;
}
