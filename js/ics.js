// Minimal .ics (iCalendar) reader for school calendars and activity schedules.
const BYDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
function dt(v, params) {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (!h) return { date: new Date(+y, +mo - 1, +d), allDay: true };
  if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0))), allDay: false };
  return { date: new Date(+y, +mo - 1, +d, +h, +mi, +(s || 0)), allDay: false };   // TZID or floating: treat as local time
}
const unesc = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
export function parseICS(text) {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out = []; let cur = null;
  for (const raw of lines) {
    if (raw === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (raw === 'END:VEVENT') { if (cur && cur.start) out.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = raw.indexOf(':'); if (i < 0) continue;
    const [name, ...ps] = raw.slice(0, i).split(';'); const val = raw.slice(i + 1);
    const params = Object.fromEntries(ps.map((p) => p.split('=')));
    if (name === 'SUMMARY') cur.summary = unesc(val);
    else if (name === 'DESCRIPTION') cur.description = unesc(val).slice(0, 2000);
    else if (name === 'LOCATION') cur.location = unesc(val);
    else if (name === 'UID') cur.uid = val;
    else if (name === 'DTSTART') { const r = dt(val, params); if (r) { cur.start = r.date; cur.allDay = r.allDay; } }
    else if (name === 'DTEND') { const r = dt(val, params); if (r) cur.end = r.date; }
    else if (name === 'RRULE') {
      const r = Object.fromEntries(val.split(';').map((p) => p.split('=')));
      const freq = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' }[r.FREQ];
      if (freq) {
        cur.recur = { freq, interval: +(r.INTERVAL || 1) };
        if (r.BYDAY && freq === 'weekly') cur.recur.days = r.BYDAY.split(',').map((d) => BYDAY[d.slice(-2)]).filter((d) => d != null);
        if (r.UNTIL) { const u = dt(r.UNTIL.slice(0, 8)); if (u) cur.recur.until = `${u.date.getFullYear()}-${String(u.date.getMonth() + 1).padStart(2, '0')}-${String(u.date.getDate()).padStart(2, '0')}`; }
      }
    }
  }
  for (const e of out) {
    if (!e.uid) e.uid = (e.summary || '') + '@' + +e.start;
    if (e.allDay && e.end) { const x = new Date(e.end); x.setDate(x.getDate() - 1); e.end = x > e.start ? new Date(x.getFullYear(), x.getMonth(), x.getDate(), 23, 59) : null; }
  }
  return out;
}
