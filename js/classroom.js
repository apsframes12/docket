// Google Classroom → Docket. Reads your classes, assignments, due dates, whether you turned
// work in, and announcements (to spot tests teachers mention). Read-only; runs on the device.
import { parseQuick } from './parse.js';
import { fmtDay, sod, atTime } from '../kit/time.js';

const API = 'https://classroom.googleapis.com/v1';
const TESTRX = /\b(test|quiz|exam|assessment|midterm|final exam|unit test|quest)\b/i;
export const shortName = (n) => String(n || '').split(/\s[-–|(]\s?|\(/)[0].trim() || n;

export async function syncClassroom({ store, google }) {
  const get = async (path) => {
    const r = await google.fetch('classroom', API + path);
    if (!r.ok) {
      const j = await r.json().catch(() => ({})); const msg = (j.error && j.error.message) || '';
      if (r.status === 403 && /has not been used|disabled/i.test(msg)) throw new Error('Turn on the Google Classroom API in your Google Cloud project, then sync again');
      if (r.status === 403) throw new Error('Your school account blocked Docket from reading Classroom');
      throw new Error('Classroom said: ' + (msg || r.status));
    }
    return r.json();
  };
  const all = async (path, key) => {
    let out = [], tok = '';
    do { const j = await get(path + (path.includes('?') ? '&' : '?') + 'pageSize=100' + (tok ? '&pageToken=' + encodeURIComponent(tok) : '')); out = out.concat(j[key] || []); tok = j.nextPageToken; } while (tok);
    return out;
  };

  const courses = await all('/courses?studentId=me&courseStates=ACTIVE', 'courses');
  const known = new Map((await store.all('docket.courses')).map((c) => [c.id, c]));
  const crs = courses.map((c) => ({ ...(known.get(c.id) || { enabled: true }), id: c.id, name: c.name, section: c.section || '', short: shortName(c.name), link: c.alternateLink || '' }));
  if (crs.length) await store.putMany('docket.courses', crs);

  const items = await store.all('docket.items', { withDeleted: true });
  const byRef = new Map(items.filter((i) => i.source === 'classroom' && i.source_ref).map((i) => [i.source_ref, i]));
  const oldSugg = new Map((await store.all('docket.suggestions')).map((s) => [s.id, s]));
  const cutoff = Date.now() - 21 * 864e5;
  const puts = [], sugg = [];
  let added = 0, updated = 0;

  for (const c of crs.filter((x) => x.enabled !== false)) {
    const [work, subs] = await Promise.all([
      all(`/courses/${c.id}/courseWork?orderBy=dueDate%20desc`, 'courseWork').catch(() => []),
      all(`/courses/${c.id}/courseWork/-/studentSubmissions?userId=me`, 'studentSubmissions').catch(() => []),
    ]);
    const state = new Map(subs.map((s) => [s.courseWorkId, s.state]));
    for (const w of work) {
      if (!w.dueDate) continue;
      const { year, month, day } = w.dueDate;
      const due = w.dueTime && (w.dueTime.hours != null || w.dueTime.minutes != null)
        ? new Date(Date.UTC(year, month - 1, day, w.dueTime.hours || 0, w.dueTime.minutes || 0))
        : atTime(new Date(year, month - 1, day), '23:59');
      if (+due < cutoff) continue;
      const turnedIn = ['TURNED_IN', 'RETURNED'].includes(state.get(w.id));
      const ref = 'cw:' + w.id;
      const cur = byRef.get(ref);
      const kind = TESTRX.test(w.title) ? 'test' : 'assignment';
      if (!cur) {
        puts.push({ kind, title: w.title, notes: (w.description || '').slice(0, 3000), category_id: 'cat-school', course: c.short, url: w.alternateLink || '', start_at: due.toISOString(), end_at: null, all_day: false,
          done: turnedIn, done_at: turnedIn ? Date.now() : null, remind: kind === 'test' ? [4320, 1440] : [1440, 180], priority: kind === 'test' ? 2 : 0, source: 'classroom', source_ref: ref, checklist: [], recur: null, location: '', created_at: Date.now() });
        added++;
      } else if (!cur.deleted) {
        const ch = cur.title !== w.title || cur.start_at !== due.toISOString() || (turnedIn && !cur.done) || cur.url !== (w.alternateLink || '');
        if (ch) { puts.push({ ...cur, title: w.title, start_at: due.toISOString(), url: w.alternateLink || cur.url, done: cur.done || turnedIn, done_at: cur.done_at || (turnedIn ? Date.now() : null) }); updated++; }
      }
    }
    // announcements: tests mentioned in posts
    const anns = await all(`/courses/${c.id}/announcements?orderBy=updateTime%20desc`, 'announcements').catch(() => []);
    for (const a of anns.slice(0, 30)) {
      const made = new Date(a.creationTime || a.updateTime || Date.now());
      if (Date.now() - made > 30 * 864e5) continue;
      const sentences = String(a.text || '').split(/(?<=[.!?\n])\s+/);
      sentences.forEach((s, i) => {
        if (!TESTRX.test(s) || !/(mon|tue|wed|thu|fri|sat|sun|tomorrow|\d{1,2}\/\d{1,2}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(s)) return;
        const p = parseQuick(s, { now: made });
        if (!p.date || sod(p.date) < sod(new Date())) return;
        const word = (s.match(TESTRX) || ['test'])[1].toLowerCase();
        const id = `an:${a.id}:${i}`;
        const start = new Date(p.date); start.setHours(8, 0, 0, 0);
        const dupe = items.some((x) => !x.deleted && x.kind === 'test' && x.start_at && sod(new Date(x.start_at)).getTime() === sod(start).getTime() && (x.course === c.short || x.title.toLowerCase().includes(c.short.toLowerCase())));
        if (dupe || oldSugg.has(id)) return;
        sugg.push({ id, title: `${c.short} ${word}`, course: c.short, start_at: start.toISOString(), quote: s.trim().slice(0, 240), line: `${fmtDay(start)} · mentioned in a ${c.short} announcement`, created_at: Date.now() });
      });
    }
  }
  if (puts.length) await store.putMany('docket.items', puts);
  if (sugg.length) await store.putMany('docket.suggestions', sugg);
  return { added, updated, suggested: sugg.length, courses: crs.length };
}
