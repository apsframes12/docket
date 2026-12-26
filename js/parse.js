// Quick add: turns "chem test fri", "karate every tue and thu 6-7pm", "call mom tomorrow at 5"
// into a Docket item. Runs on the device; no AI service needed.
import { sod, addDays, WD } from '../kit/time.js';

const DAYS = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
const MONTHS = { jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11 };
const DAYRX = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
const MONRX = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const TIME = '(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm|a|p)?';

function toHM(h, m, ap, ctxAp) {
  h = +h; m = +(m || 0);
  ap = ap ? ap[0] : ctxAp;
  if (ap === 'p' && h < 12) h += 12;
  else if (ap === 'a' && h === 12) h = 0;
  else if (!ap && h >= 1 && h <= 7) h += 12;          // "at 5" means 5 PM
  if (h > 23 || m > 59) return null;
  return { h, m };
}

export function parseQuick(input, { cats = [], now = new Date(), courses = [] } = {}) {
  let s = ' ' + input.trim() + ' ';
  const low = () => s.toLowerCase();
  const out = { title: '', kind: null, date: null, time: null, end: null, allDay: false, recur: null, category_id: null, priority: 0, location: '', remindMe: false, chips: [] };
  const cut = (m) => { s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); };
  const take = (rx) => { const m = low().match(rx); if (m) cut(m); return m; };

  // priority marks
  let m = s.match(/\s(!{1,3})(?=\s)/); if (m) { out.priority = m[1].length; cut(m); }

  // reminder phrasing
  if ((m = take(/\s(remind me (to )?|reminder:?\s)/))) { out.kind = 'reminder'; out.remindMe = true; }

  // repeating
  if ((m = take(/\s(every ?day|daily)(?=\s)/))) out.recur = { freq: 'daily', interval: 1 };
  else if ((m = take(/\severy weekday(s)?(?=\s)/))) out.recur = { freq: 'weekly', interval: 1, days: [1, 2, 3, 4, 5] };
  else if ((m = take(new RegExp(`\\severy (other )?((?:${DAYRX}(?:s)?(?:\\s*(?:,|and|&|\\/)\\s*|\\s+))+)`)))) {
    const days = [...m[2].matchAll(new RegExp(DAYRX, 'g'))].map((x) => DAYS[x[1]]);
    out.recur = { freq: 'weekly', interval: m[1] ? 2 : 1, days: [...new Set(days)].sort() };
  }
  else if ((m = take(/\s(every week|weekly)(?=\s)/))) out.recur = { freq: 'weekly', interval: 1 };
  else if ((m = take(/\severy other week(?=\s)/))) out.recur = { freq: 'weekly', interval: 2 };
  else if ((m = take(/\s(every month|monthly)(?=\s)/))) out.recur = { freq: 'monthly', interval: 1 };
  else if ((m = take(/\s(every year|yearly|annually)(?=\s)/))) out.recur = { freq: 'yearly', interval: 1 };
  if ((m = take(/\suntil\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?=\s)/)) && out.recur) {
    let y = m[3] ? +m[3] : now.getFullYear(); if (y < 100) y += 2000;
    const u = new Date(y, +m[1] - 1, +m[2]); if (!m[3] && u < sod(now)) u.setFullYear(y + 1);
    out.recur.until = `${u.getFullYear()}-${String(u.getMonth() + 1).padStart(2, '0')}-${String(u.getDate()).padStart(2, '0')}`;
  }

  // time range / time
  let ctxAp = null;
  if ((m = take(new RegExp(`\\s(?:from\\s+)?${TIME}\\s*(?:-|–|to|until|till)\\s*${TIME}(?=\\s)`)))) {
    ctxAp = (m[6] || m[3] || '')[0] || null;
    const a = toHM(m[1], m[2], m[3] || (m[6] && +m[1] <= +m[4] ? m[6] : null), ctxAp), b = toHM(m[4], m[5], m[6], ctxAp);
    if (a && b) { out.time = a; out.end = b; if (b.h * 60 + b.m <= a.h * 60 + a.m && b.h < 12) out.end = { h: b.h + 12, m: b.m }; }
  } else if ((m = take(/\s(?:at\s+|@\s*)?(noon|midnight)(?=\s)/))) out.time = m[1] === 'noon' ? { h: 12, m: 0 } : { h: 0, m: 0 };
  else if ((m = take(new RegExp(`\\s(?:at|@)\\s*${TIME}(?=\\s)`))) || (m = take(/\s(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)(?=\s)/)) || (m = take(/\s(\d{1,2}):(\d{2})()(?=\s)/))) {
    out.time = toHM(m[1], m[2], m[3]);
  }
  if ((m = take(/\sfor\s+(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minutes)(?=\s)/))) {
    const mins = /^h/.test(m[2]) ? +m[1] * 60 : +m[1];
    if (out.time) { const t = out.time.h * 60 + out.time.m + mins; out.end = { h: Math.min(23, Math.floor(t / 60)), m: t >= 1440 ? 59 : t % 60 }; }
  }

  // date
  const today = sod(now);
  if ((m = take(/\s(today|tonight|tdy)(?=\s)/))) { out.date = today; if (m[1] === 'tonight' && !out.time) out.time = { h: 19, m: 0 }; }
  else if ((m = take(/\s(tomorrow|tmrw|tmr|tom)(?=\s)/))) out.date = addDays(today, 1);
  else if ((m = take(/\s(?:the )?day after tomorrow(?=\s)/))) out.date = addDays(today, 2);
  else if ((m = take(/\sin\s+(\d+|a|an|one|two|three)\s+(day|days|week|weeks)(?=\s)/))) {
    const n = { a: 1, an: 1, one: 1, two: 2, three: 3 }[m[1]] || +m[1];
    out.date = addDays(today, /week/.test(m[2]) ? n * 7 : n);
  }
  else if ((m = take(new RegExp(`\\s(?:on\\s+)?(next|this)?\\s*${DAYRX}(?=\\s)`)))) {
    const wd = DAYS[m[2]]; let n = (wd - today.getDay() + 7) % 7;
    if (m[1] === 'next' && n === 0) n = 7; else if (m[1] === 'next' && n < 7) n += (n === 0 ? 7 : 0);
    if (m[1] === 'next' && (wd - today.getDay() + 7) % 7 !== 0 && false) n += 7;
    out.date = addDays(today, n);
  }
  else if ((m = take(/\s(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?=\s)/))) {
    let y = m[3] ? +m[3] : today.getFullYear(); if (y < 100) y += 2000;
    let d = new Date(y, +m[1] - 1, +m[2]); if (!m[3] && d < addDays(today, -30)) d = new Date(y + 1, +m[1] - 1, +m[2]);
    out.date = d;
  }
  else if ((m = take(new RegExp(`\\s(?:on\\s+)?${MONRX}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?=\\s)`))) || (m = take(new RegExp(`\\s(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONRX}(?=\\s)`)))) {
    const mon = isNaN(+m[1]) ? MONTHS[m[1]] : MONTHS[m[2]]; const dd = isNaN(+m[1]) ? +m[2] : +m[1];
    let y = (isNaN(+m[1]) && m[3]) ? +m[3] : today.getFullYear();
    let d = new Date(y, mon, dd); if (!(isNaN(+m[1]) && m[3]) && d < addDays(today, -30)) d = new Date(y + 1, mon, dd);
    out.date = d;
  }
  if (!out.date && out.recur) {
    const days = out.recur.days || [today.getDay()];
    for (let i = 0; i < 7; i++) { const d = addDays(today, i); if (days.includes(d.getDay())) { out.date = d; break; } }
  }
  if (!out.date && out.time) {
    out.date = today;
    if (out.time.h * 60 + out.time.m < now.getHours() * 60 + now.getMinutes() - 30) out.date = addDays(today, 1);
  }

  // location: "at Starbucks", "@ the dojo" (only when what follows is a name, not a time)
  if ((m = s.match(/\s(?:at|@)\s+((?:the\s+)?[A-Z][\w'&.-]*(?:\s+[A-Z][\w'&.-]*){0,3})(?=\s|$)/))) { out.location = m[1].trim(); cut(m); }

  // kind
  const L = low();
  if (!out.kind) {
    if (/\b(test|quiz|exam|midterm|final exam|finals|unit test|assessment|sat|psat|act)\b/.test(L)) out.kind = 'test';
    else if (/\b(due|hw|homework|assignment|essay|worksheet|project|lab report|turn in|submit)\b/.test(L)) out.kind = 'assignment';
    else if (/^\s*(todo|to do|task)\b[:\s]/.test(L)) out.kind = 'task';
    else if (/^\s*note\b[:\s]/.test(L)) out.kind = 'note';
    else if (out.time) out.kind = 'event';
    else if (/\b(birthday|bday|anniversary|trip|break|holiday|vacation|tournament|competition|districts|game|concert|recital)\b/.test(L) && out.date) { out.kind = 'event'; out.allDay = true; }
    else out.kind = 'task';
  }
  if (out.kind === 'assignment') { const d = s.match(/\s(due|by)(?=\s)/i); if (d) cut(d); }
  if (out.kind === 'task') { const d = s.match(/^\s*(todo|to do|task)\b:?/i); if (d) cut(d); }
  if (out.kind === 'note') { const d = s.match(/^\s*note\b:?/i); if (d) cut(d); }

  // category: a class name from Classroom wins, then category words
  const L2 = ' ' + low() + ' ';
  const course = courses.find((c) => c.short && new RegExp(`[^a-z]${c.short.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z]`).test(L2));
  if (course) out.course = course.name;
  let at = Infinity;
  for (const c of cats) for (const k of c.keywords || []) {
    const i = L2.search(new RegExp(`[^a-z0-9]${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z0-9]`));
    if (i >= 0 && i < at) { at = i; out.category_id = c.id; }
  }
  if (!out.category_id && (out.kind === 'test' || out.kind === 'assignment' || course)) out.category_id = (cats.find((c) => c.id === 'cat-school') || {}).id || null;

  // title
  let t = s.replace(/\s+/g, ' ').trim().replace(/^(on|at|by|from|for|to)\s+/i, '').replace(/\s+(on|at|by|from|for|to|and|,)$/i, '').trim();
  out.title = t ? t[0].toUpperCase() + t.slice(1) : '';

  // chips that show what was understood
  if (out.date) out.chips.push({ k: 'date', v: out.date });
  if (out.time) out.chips.push({ k: 'time', v: out.time, end: out.end });
  if (out.recur) out.chips.push({ k: 'recur', v: out.recur });
  if (out.location) out.chips.push({ k: 'loc', v: out.location });
  return out;
}
export { WD };
