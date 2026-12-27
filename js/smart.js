// The "smart" part of Docket: heads-up warnings, free time, day load and study plans.
import { sod, addDays, expand, dayDiff, fmtTime, fmtDay, fmtIn, atTime, sameDay } from '../kit/time.js';

const open = (o) => !o.done;
export const isDue = (it) => it.kind === 'task' || it.kind === 'assignment' || it.kind === 'test' || it.kind === 'reminder';

// Warnings for the Today screen, most urgent first.
export function headsUp(items, now = new Date(), opts = {}) {
  const out = [];
  const today = sod(now);
  const occ = expand(items, addDays(today, -14), addDays(today, 15));
  // overdue (not repeating)
  for (const o of occ) {
    if (o.it.recur || o.it.carry || !isDue(o.it) || o.done || o.it.kind === 'reminder') continue;
    const due = o.it.all_day ? addDays(o.day, 1) : o.start;
    if (due < now && sameDay(o.day, o.it.start_at ? new Date(o.it.start_at) : o.day)) out.push({ type: 'overdue', tone: 'bad', o, title: o.it.title, line: `Was due ${fmtDay(o.day, now).toLowerCase()}${o.it.all_day ? '' : ' at ' + fmtTime(o.start)}`, rank: 0 });
  }
  // tests coming up (10 days)
  for (const o of occ) {
    if (o.it.kind !== 'test' || o.done || o.day < today) continue;
    const n = dayDiff(today, o.day);
    if (n > 10) continue;
    const planned = items.some((i) => i.parent_id === o.it.id && !i.deleted);
    out.push({ type: 'test', tone: n <= 2 ? 'bad' : 'warn', o, title: o.it.title, n, planned,
      line: `${n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : fmtDay(o.day, now)}${o.it.course ? ' · ' + o.it.course : ''}`, rank: 1 + n / 20 });
  }
  // assignments due within 48h
  for (const o of occ) {
    if (o.it.kind !== 'assignment' || o.done) continue;
    const due = o.it.all_day ? addDays(o.day, 1) : o.start;
    const h = (due - now) / 36e5;
    if (h < 0 || h > 48) continue;
    out.push({ type: 'due', tone: h < 12 ? 'bad' : 'warn', o, title: o.it.title, line: `Due ${fmtDay(o.day, now).toLowerCase()}${o.it.all_day ? '' : ' at ' + fmtTime(o.start)}${o.it.course ? ' · ' + o.it.course : ''}`, rank: 2 + h / 100 });
  }
  // double-booked (today + tomorrow)
  for (const d of [today, addDays(today, 1)]) {
    const day = occ.filter((o) => sameDay(o.day, d) && !o.it.all_day && o.it.kind === 'event' && o.end && open(o)).sort((a, b) => a.start - b.start);
    for (let i = 1; i < day.length; i++) {
      if (day[i].start < day[i - 1].end) out.push({ type: 'clash', tone: 'warn', o: day[i], title: `${day[i - 1].it.title} overlaps ${day[i].it.title}`, line: `${fmtDay(d, now)} · ${fmtTime(day[i].start)}`, rank: 3 });
    }
  }
  // early start tomorrow
  const tmr = occ.filter((o) => sameDay(o.day, addDays(today, 1)) && !o.it.all_day && o.it.kind === 'event').sort((a, b) => a.start - b.start)[0];
  if (tmr && tmr.start.getHours() < 8 && now.getHours() >= 15) out.push({ type: 'early', tone: 'info', o: tmr, title: `Early start: ${tmr.it.title}`, line: `Tomorrow at ${fmtTime(tmr.start)}`, rank: 4 });
  for (const s of opts.suggestions || []) out.push({ type: 'suggest', tone: 'info', s, title: s.title, line: s.line, rank: 5 });
  return out.sort((a, b) => a.rank - b.rank);
}

// Timed blocks on a day (for free time and load).
function busy(items, day) {
  return expand(items, day, addDays(day, 1)).filter((o) => !o.it.all_day && o.it.kind === 'event' && !o.done)
    .map((o) => [o.start, o.end || new Date(+o.start + 36e5)]).sort((a, b) => a[0] - b[0]);
}
export function freeSlots(items, day, from = '07:00', to = '22:00', minMin = 30, now = null) {
  let s = atTime(day, from); const e = atTime(day, to);
  if (now && sameDay(now, day) && now > s) s = new Date(Math.ceil(+now / 9e5) * 9e5);
  const out = [];
  for (const [a, b] of busy(items, day)) {
    if (a > s && (a - s) / 6e4 >= minMin) out.push([s, a < e ? a : e]);
    if (b > s) s = b;
    if (s >= e) break;
  }
  if (e > s && (e - s) / 6e4 >= minMin) out.push([s, e]);
  return out;
}
export function loadMinutes(items, day) {
  return busy(items, day).reduce((m, [a, b]) => m + Math.max(0, (Math.min(+b, +atTime(day, '23:59')) - Math.max(+a, +sod(day))) / 6e4), 0);
}

// Study blocks for a test: up to 4 evenings before it, 45 min each, in free time after school.
export function studyPlan(items, test, now = new Date()) {
  const d = sod(new Date(test.start_at));
  const days = Math.min(4, dayDiff(sod(now), d));
  const out = [];
  for (let i = days; i >= 1; i--) {
    const day = addDays(d, -i);
    const free = freeSlots(items, day, day.getDay() === 0 || day.getDay() === 6 ? '10:00' : '16:00', '21:30', 45, now);
    if (!free.length) continue;
    const pick = free.find(([a]) => a.getHours() >= 17) || free[0];
    const len = i === 1 ? 60 : 45;
    const end = new Date(Math.min(+pick[0] + len * 6e4, +pick[1]));
    out.push({ start: pick[0], end, label: i === 1 ? 'Final review' : i === days ? 'First pass' : 'Practice problems' });
  }
  return out;
}
export { fmtIn };
