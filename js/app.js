// Docket — Avy's calendar and task hub. Part of The Hideaway.
import { store, sync, google, unlock, lockNow, drainInbox, toast, esc, switcherHTML, weather, WX, useDatabase, inbox, INBOX_NAME } from '../kit/hideaway.js';
import { ensureLaundrySchedule } from '../kit/closet-actions.js';
import { categories, apply as applyDocket, guessCategory } from '../kit/docket-actions.js';
import * as T from '../kit/time.js';
import { parseQuick } from './parse.js';
import { headsUp, freeSlots, loadMinutes, studyPlan } from './smart.js';
import * as CR from './classroom.js';
import { parseICS } from './ics.js';
import { ic } from './icons.js';
import { seedDemo } from './demo.js';
import * as Push from './push.js';
import { ask as askAssistant, toVerb, geminiKey, setGeminiKey } from './assistant.js';

const DEMO = new URLSearchParams(location.search).has('demo');
const $ = (s, r = document) => r.querySelector(s);
const COL = 'docket.items';
const KINDS = [['event', 'Event'], ['task', 'Task'], ['test', 'Test'], ['assignment', 'Assignment'], ['reminder', 'Reminder'], ['note', 'Note']];
const REMS = [[0, 'At time'], [10, '10 min'], [30, '30 min'], [60, '1 hr'], [180, '3 hr'], [1440, '1 day'], [4320, '3 days'], [10080, '1 week']];
const DRESS = [['', 'Let Fit Check decide'], ['casual', 'Casual'], ['athletic', 'Athletic'], ['smart', 'Smart casual'], ['business', 'Business'], ['formal', 'Formal'], ['uniform', 'Uniform']];

const S = {
  items: [], cats: [], courses: [], now: new Date(), wx: null, suggestions: [],
  hidden: new Set(JSON.parse(localStorage.getItem('docket.hidden') || '[]')),
  showDone: false, tfilter: 'all', q: '',
};

/* ---------------- data ---------------- */
async function load() {
  S.cats = await categories(store);
  S.items = (await store.all(COL)).filter((i) => !i.deleted);
  S.courses = await store.all('docket.courses');
  S.suggestions = (await store.all('docket.suggestions')).filter((s) => !s.dismissed && !s.added);
}
const catOf = (it) => S.cats.find((c) => c.id === it.category_id) || S.cats.find((c) => c.id === 'cat-personal') || { color: '#94a3b8', name: 'Personal' };
const colorOf = (it) => catOf(it).color;
const visible = () => S.items.filter((i) => !S.hidden.has(i.category_id || 'cat-personal'));
async function save(it, quiet) {
  const saved = await store.put(COL, it);
  if (!quiet) toast(it.id ? 'Saved' : 'Added');
  return saved;
}

/* ---------------- routing ---------------- */
function route() {
  const [, v = 'today', a, b] = (location.hash || '#/today').split('/');
  return { v, a, b };
}
const go = (h) => { if (location.hash !== h) location.hash = h; else render(); };
addEventListener('hashchange', () => render());

/* ---------------- shell ---------------- */
function shell() {
  document.body.innerHTML = `
  ${DEMO ? '<div class="demo-tag">Preview with sample data</div>' : ''}
  <div class="app">
    <aside class="side" id="side"></aside>
    <main class="main">
      <header class="top" id="top"></header>
      <div class="view" id="view"></div>
    </main>
    <nav class="tabs" id="tabs"></nav>
  </div>
  <div class="scrim" id="scrim" hidden></div>
  <div class="sheet" id="sheet" role="dialog" aria-modal="true" hidden></div>`;
  $('#scrim').onclick = closeSheet;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSheet();
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    if (!typing && !$('#sheet').classList.contains('show')) {
      if (e.key === 'n' || e.key === 'c') { e.preventDefault(); openQuick(); }
      if (e.key === '/') { e.preventDefault(); go('#/search'); }
      if (e.key === 't') go('#/today');
    }
  });
}

function syncChip() {
  const st = sync.state.status;
  const map = {
    off: ['', 'cloud', 'Backup off · this device only'], idle: ['ok', 'cloud', `Backed up ${sync.state.at ? T.fmtTime(new Date(sync.state.at)) : ''}`],
    syncing: ['busy', 'sync', 'Syncing…'], 'needs-auth': ['warn', 'cloud', 'Tap to reconnect Google'], offline: ['warn', 'cloud', 'Offline · saved here'], error: ['warn', 'cloud', 'Sync problem · tap'],
  };
  const [cls, icon, txt] = map[st] || map.off;
  return `<button class="syncrow ${cls}" data-act="sync"><span class="dotx"></span>${ic(icon)}<span>${esc(txt)}</span></button>`;
}

function renderSide(r) {
  const today = T.sod(S.now);
  const counts = {};
  for (const o of T.expand(S.items, today, T.addDays(today, 7))) if (!o.done) counts[o.it.category_id || 'cat-personal'] = (counts[o.it.category_id || 'cat-personal'] || 0) + 1;
  const open = S.items.filter((i) => ['task', 'assignment', 'test'].includes(i.kind) && !i.recur && !i.done).length;
  const nav = [['today', 'today', 'Today'], ['cal', 'cal', 'Calendar'], ['tasks', 'tasks', 'Tasks', open], ['search', 'search', 'Search'], ['settings', 'gear', 'Settings']];
  $('#side').innerHTML = `
    <a class="brand" href="#/today"><img src="icons/icon-192.png" alt=""><span><b>Docket<i>.</i></b><small>The Hideaway</small></span></a>
    <button class="btn primary fab" data-act="quick">${ic('plus')} New</button>
    <nav class="nav">${nav.map(([v, i, l, n]) => `<a href="#/${v}" class="${r.v === v ? 'on' : ''}">${ic(i)}${l}${n ? `<span class="count">${n}</span>` : ''}</a>`).join('')}</nav>
    ${miniMonth(r)}
    <div><h4 class="kicker">Categories</h4><div class="catlist">${S.cats.filter((c) => !c.archived).map((c) => `<button data-act="togglecat" data-id="${c.id}" class="${S.hidden.has(c.id) ? 'off' : ''}" title="Show or hide"><span class="sw" style="background:${c.color}"></span>${esc(c.name)}<span class="n">${counts[c.id] || ''}</span></button>`).join('')}</div></div>
    <div class="foot">${syncChip()}</div>`;
}

let miniCursor = null;
function miniMonth(r) {
  const sel = r.v === 'cal' && r.b ? T.fromYmd(r.b) : T.sod(S.now);
  const m = miniCursor || T.startOfMonth(sel);
  const start = T.startOfWeek(m);
  const has = new Set(T.expand(S.items, start, T.addDays(start, 42)).map((o) => T.ymd(o.day)));
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = T.addDays(start, i);
    cells += `<button data-act="day" data-d="${T.ymd(d)}" class="${d.getMonth() !== m.getMonth() ? 'out' : ''} ${T.sameDay(d, S.now) ? 'today' : ''} ${T.sameDay(d, sel) && r.v === 'cal' ? 'sel' : ''} ${has.has(T.ymd(d)) ? 'has' : ''}">${d.getDate()}</button>`;
  }
  return `<div class="mini"><div class="mini-h"><span>${T.MOL[m.getMonth()]} ${m.getFullYear()}</span><span><button data-act="mini" data-n="-1" aria-label="Previous month">${ic('left')}</button><button data-act="mini" data-n="1" aria-label="Next month">${ic('right')}</button></span></div>
    <div class="mini-g">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((x) => `<span>${x}</span>`).join('')}${cells}</div></div>`;
}

function renderTabs(r) {
  const t = (v, i, l) => `<a href="#/${v}" class="${r.v === v ? 'on' : ''}">${ic(i)}<span>${l}</span></a>`;
  $('#tabs').innerHTML = `${t('today', 'today', 'Today')}${t('cal', 'cal', 'Calendar')}<button class="add" data-act="quick" aria-label="Add">${ic('plus')}</button>${t('tasks', 'tasks', 'Tasks')}${t('search', 'search', 'Search')}`;
}

function renderTop(r) {
  const titles = { today: '', cal: 'Calendar', tasks: 'Tasks', search: 'Search', settings: 'Settings' };
  $('#top').innerHTML = `<div class="mobile-brand"><img src="icons/icon-192.png" alt=""><span class="ttl">Docket</span></div>
    <span class="sp"></span>
    <button class="icon-btn" data-act="chat" aria-label="Ask Docket" title="Ask Docket">${ic('chat')}</button>
    <button class="icon-btn" data-act="sync" aria-label="Sync" title="${esc(sync.state.status)}">${ic(sync.state.status === 'syncing' ? 'sync' : 'cloud')}</button>
    <a class="icon-btn" href="#/settings" aria-label="Settings">${ic('gear')}</a>`;
}

function render() {
  S.now = new Date();
  const r = route();
  renderSide(r); renderTabs(r); renderTop(r);
  const v = $('#view');
  if (r.v === 'cal') v.innerHTML = viewCal(r);
  else if (r.v === 'tasks') v.innerHTML = viewTasks();
  else if (r.v === 'search') { v.innerHTML = viewSearch(); const i = $('#q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  else if (r.v === 'settings') v.innerHTML = viewSettings();
  else v.innerHTML = viewToday();
  if (r.v === 'cal' && S.calMode !== 'month') {
    const b = $('.tg-body');
    if (b) {
      const hh = parseFloat(getComputedStyle($('.tg')).getPropertyValue('--hh'));
      const evs = [...document.querySelectorAll('.tg-col .ev')].map((x) => x.offsetTop / hh);
      const inView = document.querySelector('.tg-col.today');
      let h = evs.length ? Math.min(...evs) : 7;
      if (inView) h = Math.min(h, S.now.getHours() - 1);
      b.scrollTop = Math.max(0, Math.min(h, 18) - 0.5) * hh;
    }
  }
}

/* ---------------- shared pieces ---------------- */
const kindBadge = (it) => it.kind === 'event' || it.kind === 'note' ? (it.source === 'classroom' ? '<span class="badge cr">Classroom</span>' : '') : `<span class="badge ${it.kind}">${it.kind === 'assignment' ? 'Due' : it.kind}</span>`;
function metaBits(it, o) {
  const b = [];
  if (it.course) b.push(`${ic('grad')}${esc(it.course)}`);
  else b.push(esc(catOf(it).name));
  if (it.location) b.push(`${ic('pin')}${esc(it.location)}`);
  if (it.recur) b.push(ic('repeat'));
  if (it.carry && !it.done && it.start_at) { const n = T.dayDiff(new Date(it.start_at), o && o.day ? o.day : S.now); b.push(n > 0 ? `Day ${n + 1}, stays until done` : 'Stays until done'); }
  if (it.notes) b.push(ic('note'));
  if ((it.checklist || []).length) b.push(`${(it.checklist || []).filter((c) => c.d).length}/${it.checklist.length}`);
  return b.join(' · ');
}
function agendaRow(o, now) {
  const it = o.it;
  const past = !it.all_day && (o.end || o.start) < now && T.sameDay(o.day, now);
  const isNow = !it.all_day && o.start <= now && o.end && o.end > now;
  const tm = it.all_day ? 'All day' : (['task', 'assignment', 'test', 'reminder'].includes(it.kind) && !o.end ? `${T.fmtTime(o.start)}` : `${T.fmtTime(o.start)}${o.end ? `<small>${T.fmtTime(o.end)}</small>` : ''}`);
  return `<button class="row ${o.done ? 'done' : ''} ${past ? 'past' : ''} ${isNow ? 'now' : ''}" style="--c:${colorOf(it)}" data-act="open" data-id="${it.id}" data-d="${T.ymd(o.day)}">
    <span class="tm">${tm}</span><span class="rail"></span>
    <span class="tx"><b>${esc(it.title)}</b><span>${metaBits(it, o)}</span></span>${kindBadge(it)}</button>`;
}
function taskRow(o, now, showDay = true) {
  const it = o ? o.it : null;
  const late = o && !o.done && !(it && it.carry) && (it.all_day ? T.addDays(o.day, 1) : o.start) < now;
  const when = !o ? 'No date' : `${showDay ? T.fmtDay(o.day, now) : ''}${!it.all_day ? `${showDay ? ' · ' : ''}${T.fmtTime(o.start)}` : ''}`;
  const x = it || o;
  return `<div class="trow ${o && o.done ? 'done' : ''}" data-act="open" data-id="${x.id}" data-d="${o ? T.ymd(o.day) : ''}">
    <button class="cb ${x.kind === 'reminder' ? 'round' : ''} ${o && o.done ? 'on' : ''}" style="--c:${colorOf(x)}" data-act="check" data-id="${x.id}" data-d="${o ? T.ymd(o.day) : ''}" aria-label="Done">${ic('check')}</button>
    <div class="tx"><b>${x.priority ? `<span class="prio">${'!'.repeat(x.priority)}</span> ` : ''}${esc(x.title)}</b><span class="${late ? 'late' : ''}">${esc(when)}${x.course ? ' · ' + esc(x.course) : ''}</span></div>${kindBadge(x)}</div>`;
}
const undatedRow = (it) => `<div class="trow ${it.done ? 'done' : ''}" data-act="open" data-id="${it.id}">
  <button class="cb ${it.done ? 'on' : ''}" style="--c:${colorOf(it)}" data-act="check" data-id="${it.id}" aria-label="Done">${ic('check')}</button>
  <div class="tx"><b>${it.priority ? `<span class="prio">${'!'.repeat(it.priority)}</span> ` : ''}${esc(it.title)}</b><span>${esc(catOf(it).name)}${it.notes ? ' · has notes' : ''}</span></div>${kindBadge(it)}</div>`;

/* ---------------- TODAY ---------------- */
function viewToday() {
  const now = S.now, today = T.sod(now), items = visible();
  const occs = T.expand(items, today, T.addDays(today, 1));
  const timed = occs.filter((o) => o.it.kind !== 'task' || !o.it.all_day);
  const h = now.getHours();
  const greet = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  // summary
  const left = occs.filter((o) => !o.done && (o.it.all_day || (o.end || o.start) > now) && o.it.kind !== 'note');
  const tests = T.expand(items, today, T.addDays(today, 7)).filter((o) => o.it.kind === 'test' && !o.done);
  const lastEnd = occs.filter((o) => !o.it.all_day && o.it.kind === 'event').map((o) => o.end || o.start).sort((a, b) => b - a)[0];
  const bits = [];
  bits.push(left.length ? `<b>${left.length} ${left.length === 1 ? 'thing' : 'things'}</b> left today` : 'Nothing else on the calendar today');
  if (tests.length) bits.push(`<b>${tests.length} ${tests.length === 1 ? 'test' : 'tests'}</b> in the next week`);
  let sum = bits.join(' and ') + '.';
  if (lastEnd && lastEnd > now) sum += ` You're free after <b>${T.fmtTime(lastEnd)}</b>.`;
  const wx = S.wx && S.wx.current ? `<div class="wx"><span class="t">${Math.round(S.wx.current.temperature_2m)}°</span><span class="d">${WX(S.wx.current.weather_code)}<br>H ${Math.round(S.wx.daily.temperature_2m_max[0])}° · L ${Math.round(S.wx.daily.temperature_2m_min[0])}°${S.wx.daily.precipitation_probability_max[0] >= 30 ? ` · ${S.wx.daily.precipitation_probability_max[0]}% rain` : ''}</span></div>` : '';
  // heads up
  const hu = headsUp(items, now, { suggestions: S.suggestions });
  const card = (x) => {
    const k = { overdue: ['flag', 'Overdue'], test: ['grad', 'Test'], due: ['clock', 'Due soon'], clash: ['bolt', 'Double-booked'], early: ['bell', 'Heads up'], suggest: ['wand', 'Found in Classroom'] }[x.type];
    const big = x.type === 'test' ? `<span class="big">${x.n}<small>${x.n === 1 ? 'DAY' : 'DAYS'}</small></span>` : '';
    const acts = x.type === 'test' ? `<div class="acts">${x.planned ? '<span class="chip on">Study plan set</span>' : `<button class="btn sm" data-act="plan" data-id="${x.o.it.id}">${ic('wand')} Plan study time</button>`}</div>`
      : x.type === 'suggest' ? `<div class="acts"><button class="btn sm primary" data-act="sugg-add" data-id="${x.s.id}">Add it</button><button class="btn sm ghost" data-act="sugg-no" data-id="${x.s.id}">Not a test</button></div>`
      : (x.type === 'overdue' || x.type === 'due') ? `<div class="acts"><button class="btn sm" data-act="check" data-id="${x.o.it.id}" data-d="${T.ymd(x.o.day)}">${ic('check')} Done</button></div>` : '';
    return `<div class="hcard ${x.tone}" ${x.o ? `data-act="open" data-id="${x.o.it.id}" data-d="${T.ymd(x.o.day)}"` : ''}><span class="k">${ic(k[0])}${k[1]}</span>${big}<b>${esc(x.title)}</b><span class="l">${esc(x.line)}</span>${acts}</div>`;
  };
  const heads = hu.length ? hu.slice(0, 9).map(card).join('') : `<div class="hcard clear"><span class="k">${ic('check')}Clear runway</span><b>No tests, nothing overdue.</b><span class="l">Nothing due in the next two days.</span></div>`;
  // agenda with gaps + now line
  let ag = '';
  const allday = timed.filter((o) => o.it.all_day);
  const timedOnly = timed.filter((o) => !o.it.all_day);
  ag += allday.map((o) => agendaRow(o, now)).join('');
  let nowPlaced = false, cursor = null;
  for (const o of timedOnly) {
    if (!nowPlaced && o.start > now) { ag += `<div class="nowline"><span class="tm">${T.fmtTime(now)}</span><span class="ln"></span></div>`; nowPlaced = true; }
    if (cursor && o.it.kind === 'event' && o.start - cursor >= 45 * 6e4 && o.start > now) ag += `<div class="gap"><span class="tm">${T.fmtTime(cursor > now ? cursor : now)}</span><span class="ln">Free · ${T.fmtDur((o.start - (cursor > now ? cursor : now)) / 6e4)}</span></div>`;
    ag += agendaRow(o, now);
    if (o.it.kind === 'event') { const end = o.end || o.start; if (!cursor || end > cursor) cursor = end; }
  }
  if (!nowPlaced && timedOnly.length) ag += `<div class="nowline"><span class="tm">${T.fmtTime(now)}</span><span class="ln"></span></div>`;
  if (!timed.length) ag = `<div class="empty"><b>Open day.</b>Tap + to add something, or just tell Claude.</div>`;
  // tasks
  const due = T.expand(items, T.addDays(today, -21), T.addDays(today, 1)).filter((o) => ['task', 'assignment', 'reminder'].includes(o.it.kind) && (!o.done || T.sameDay(o.day, today)) && (T.sameDay(o.day, today) || (!o.it.recur && !o.done)));
  { const seen = new Set(); for (let i = due.length - 1; i >= 0; i--) { const o = due[i]; if (!o.it.carry) continue; if (seen.has(o.it.id)) due.splice(i, 1); else seen.add(o.it.id); } }
  const someday = items.filter((i) => ['task', 'assignment'].includes(i.kind) && !i.start_at && !i.done).slice(0, 6);
  const tasksHTML = due.map((o) => taskRow(o, now, !T.sameDay(o.day, today))).join('') + someday.map(undatedRow).join('');
  // week strip
  let wk = '';
  for (let i = 0; i < 7; i++) {
    const d = T.addDays(today, i); const os = T.expand(items, d, T.addDays(d, 1)).filter((o) => o.it.kind !== 'note');
    const load = Math.min(1, loadMinutes(items, d) / 480);
    const dots = [...new Set(os.map((o) => colorOf(o.it)))].slice(0, 4).map((c) => `<i style="background:${c}"></i>`).join('');
    wk += `<button class="${i === 0 ? 'today' : ''}" data-act="day" data-d="${T.ymd(d)}"><span class="wd">${T.WD[d.getDay()]}</span><span class="dn">${d.getDate()}</span><span class="dots">${dots}</span><span class="bar"><i style="width:${Math.round(load * 100)}%"></i></span></button>`;
  }
  const banner = !DEMO && sync.state.status === 'off' && !localStorage.getItem('docket.nobanner') ? `<div class="banner">${ic('cloud')}<span>Docket is saving on this device only. Turn on Google Drive backup so your phone, Mac and Fit Check stay in step, and Claude can add things for you.</span><span class="sp"></span><a class="btn sm" href="#/settings">Set up</a></div>` : '';
  return `${banner}
  <section class="hero"><div class="hero-row"><div><div class="kicker">${T.WDL[now.getDay()]} · ${T.MOL[now.getMonth()]} ${now.getDate()}</div>
    <h1>${greet}, <i>Avy</i>.</h1></div>${wx}</div><p class="sum">${sum}</p>
    <form class="askbar" data-askbar><span class="ab-ic">${ic('chat')}</span><input name="q" placeholder="Tell Docket, like “add build out Trenchwire and keep it on until I finish”" autocomplete="off" enterkeyhint="send"><button class="btn sm primary" type="submit">Ask</button></form></section>
  <div class="heads">${heads}</div>
  <div class="split">
    <section><div class="sec-h"><h2>Today</h2><a class="kicker" href="#/cal/day/${T.ymd(today)}">Hour by hour</a></div><div class="agenda">${ag}</div></section>
    <section>
      <div class="sec-h"><h2>To do</h2><a class="kicker" href="#/tasks">All tasks</a></div>
      <div class="tlist">${tasksHTML || '<div class="empty" style="padding:18px"><b>All clear.</b>Nothing due today.</div>'}</div>
      <div class="sec-h" style="margin-top:28px"><h2>Next 7 days</h2><a class="kicker" href="#/cal/week/${T.ymd(today)}">Week</a></div>
      <div class="week">${wk}</div>
    </section>
  </div>`;
}

/* ---------------- CALENDAR ---------------- */
function viewCal(r) {
  const mode = ['month', 'week', 'day'].includes(r.a) ? r.a : (innerWidth < 700 ? 'month' : 'week');
  const cur = r.b ? T.fromYmd(r.b) : T.sod(S.now);
  let title;
  if (mode === 'month') title = `${T.MOL[cur.getMonth()]} <i>${cur.getFullYear()}</i>`;
  else if (mode === 'week') { const s = T.startOfWeek(cur), e = T.addDays(s, 6); title = s.getMonth() === e.getMonth() ? `${T.MOL[s.getMonth()]} ${s.getDate()}–${e.getDate()}` : `${T.MO[s.getMonth()]} ${s.getDate()} – ${T.MO[e.getMonth()]} ${e.getDate()}`; }
  else title = `${T.WD[cur.getDay()]}, ${T.MO[cur.getMonth()]} ${cur.getDate()}`;
  const step = mode === 'month' ? 'm' : mode === 'week' ? 7 : 1;
  const seg = ['month', 'week', 'day'].map((m) => `<button class="${m === mode ? 'on' : ''}" data-act="calmode" data-m="${m}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('');
  const bar = `<div class="calbar"><h1>${title}</h1><div class="navbtns"><button class="icon-btn" data-act="calnav" data-n="-1" data-step="${step}" aria-label="Back">${ic('left')}</button><button class="btn sm" data-act="calnav" data-n="0">Today</button><button class="icon-btn" data-act="calnav" data-n="1" data-step="${step}" aria-label="Forward">${ic('right')}</button></div><div class="seg">${seg}</div></div>`;
  S.calMode = mode; S.calCur = cur;
  if (mode === 'month') return bar + `<div class="calwrap month-mode">${monthGrid(cur)}<aside class="dayside">${dayAgenda(cur)}</aside></div>`;
  if (mode === 'week') return bar + timeGrid(T.startOfWeek(cur), 7);
  return bar + `<div class="daywrap">${timeGrid(cur, 1)}<aside class="dayside">${dayTasks(cur)}</aside></div>`;
}
function monthGrid(cur) {
  const m = T.startOfMonth(cur), start = T.startOfWeek(m);
  const weeks = Math.ceil((T.dayDiff(start, new Date(m.getFullYear(), m.getMonth() + 1, 0)) + 1) / 7);
  const occs = T.expand(visible(), start, T.addDays(start, weeks * 7)).filter((o) => o.it.kind !== 'note');
  const byDay = {}; for (const o of occs) (byDay[T.ymd(o.day)] = byDay[T.ymd(o.day)] || []).push(o);
  let h = T.WD.map((d) => `<div class="wdh">${d}</div>`).join('');
  for (let i = 0; i < weeks * 7; i++) {
    const d = T.addDays(start, i), k = T.ymd(d), list = byDay[k] || [];
    const pills = list.slice(0, 3).map((o) => {
      const ev = o.it.all_day || o.it.kind === 'event';
      return `<span class="pill ${ev ? 'evp' : ''} ${o.done ? 'done' : ''} ${o.it.kind}" style="--c:${colorOf(o.it)}">${ev ? '' : '<span class="d"></span>'}${!o.it.all_day ? `<span class="t">${T.fmtTime(o.start, true)}</span>` : ''}<span class="n">${esc(o.it.title)}</span></span>`;
    }).join('');
    const dots = list.slice(0, 4).map((o) => `<i style="background:${colorOf(o.it)}"></i>`).join('');
    h += `<button class="cell ${d.getMonth() !== m.getMonth() ? 'out' : ''} ${T.sameDay(d, S.now) ? 'today' : ''} ${T.sameDay(d, cur) ? 'sel' : ''}" data-act="pickday" data-d="${k}"><span class="dn">${d.getDate()}</span>${pills}${list.length > 3 ? `<span class="more">+${list.length - 3} more</span>` : ''}<span class="mdots">${dots}</span></button>`;
  }
  return `<div class="month">${h}</div>`;
}
function dayAgenda(d) {
  const occs = T.expand(visible(), d, T.addDays(d, 1)).filter((o) => o.it.kind !== 'note');
  const n = T.dayDiff(S.now, d);
  return `<h3><small>${n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : T.WDL[d.getDay()]}</small>${T.MOL[d.getMonth()]} ${d.getDate()}</h3>
    <div class="agenda">${occs.length ? occs.map((o) => agendaRow(o, S.now)).join('') : '<div class="empty"><b>Nothing yet.</b>Tap + to add.</div>'}</div>
    <div style="margin-top:12px;display:flex;gap:8px"><button class="btn sm" data-act="newon" data-d="${T.ymd(d)}">${ic('plus')} Add on this day</button><a class="btn sm ghost" href="#/cal/day/${T.ymd(d)}">Hour view</a></div>`;
}
function dayTasks(d) {
  const occs = T.expand(visible(), d, T.addDays(d, 1));
  const tasks = occs.filter((o) => o.it.kind !== 'event' && o.it.kind !== 'note');
  const allday = occs.filter((o) => o.it.kind === 'event' && o.it.all_day);
  const free = freeSlots(visible(), d, '07:00', '22:00', 30, S.now);
  return `<h3><small>${T.WDL[d.getDay()]}</small>Due and to do</h3>
    <div class="tlist">${tasks.length ? tasks.map((o) => taskRow(o, S.now, false)).join('') : '<div class="empty" style="padding:16px">Nothing due.</div>'}</div>
    ${allday.length ? `<h3 style="margin-top:22px"><small>All day</small></h3><div class="agenda">${allday.map((o) => agendaRow(o, S.now)).join('')}</div>` : ''}
    <h3 style="margin-top:22px"><small>Free time</small></h3>
    <div class="tlist">${free.length ? free.map(([a, b]) => `<div class="trow" data-act="newat" data-d="${T.ymd(d)}" data-t="${T.hm(a)}"><span class="cb round" style="--c:var(--good)"></span><div class="tx"><b>${T.fmtTime(a)} – ${T.fmtTime(b)}</b><span>${T.fmtDur((b - a) / 6e4)} open</span></div></div>`).join('') : '<div class="empty" style="padding:16px">Booked solid.</div>'}</div>`;
}
function lanes(list) {
  // overlapping events share the column side by side
  const evs = list.slice().sort((a, b) => a.start - b.start || (b.end - a.end));
  let cluster = [], clusterEnd = 0; const out = [];
  const flush = () => { const cols = []; for (const e of cluster) { let i = cols.findIndex((c) => c <= e.start); if (i < 0) { i = cols.length; cols.push(0); } cols[i] = e.end; e.lane = i; } cluster.forEach((e) => { e.lanes = cols.length; out.push(e); }); cluster = []; };
  for (const o of evs) { const e = { o, start: +o.start, end: +(o.end || new Date(+o.start + 30 * 6e4)) }; if (cluster.length && e.start >= clusterEnd) flush(); cluster.push(e); clusterEnd = Math.max(clusterEnd, e.end); }
  if (cluster.length) flush();
  return out;
}
function timeGrid(start, cols) {
  const days = [...Array(cols)].map((_, i) => T.addDays(start, i));
  const occs = T.expand(visible(), start, T.addDays(start, cols)).filter((o) => o.it.kind !== 'note');
  const head = `<div></div>` + days.map((d) => `<div class="${T.sameDay(d, S.now) ? 'today' : ''}" data-act="day" data-d="${T.ymd(d)}"><div class="wd">${T.WD[d.getDay()]}</div><div class="dn">${d.getDate()}</div></div>`).join('');
  const all = `<div>All day</div>` + days.map((d) => {
    const l = occs.filter((o) => T.sameDay(o.day, d) && (o.it.all_day || (o.it.kind !== 'event' && o.it.kind !== 'test' && o.it.kind !== 'assignment' && false)));
    return `<div>${l.map((o) => `<span class="pill evp" style="--c:${colorOf(o.it)};cursor:pointer" data-act="open" data-id="${o.it.id}" data-d="${T.ymd(o.day)}"><span class="n">${esc(o.it.title)}</span></span>`).join('')}</div>`;
  }).join('');
  let hours = ''; for (let h = 1; h < 24; h++) hours += `<span style="top:calc(var(--hh) * ${h})">${h % 12 || 12}${h < 12 ? 'a' : 'p'}</span>`;
  const colsH = days.map((d) => {
    const l = occs.filter((o) => T.sameDay(o.day, d) && !o.it.all_day);
    const evs = lanes(l).map((e) => {
      const o = e.o, top = (o.start.getHours() * 60 + o.start.getMinutes()) / 60;
      const durMin = Math.max(o.end ? (o.end - o.start) / 6e4 : (o.it.kind === 'event' ? 60 : 30), 24);
      const short = durMin < 45;
      const w = 100 / e.lanes;
      return `<div class="ev ${short ? 'short' : ''} ${o.done ? 'done' : ''}" style="--c:${colorOf(o.it)};top:calc(var(--hh) * ${top});height:calc(var(--hh) * ${durMin / 60} - 2px);left:calc(${e.lane * w}% + 3px);right:auto;width:calc(${w}% - 6px)" data-act="open" data-id="${o.it.id}" data-d="${T.ymd(o.day)}">
        <b>${o.it.kind === 'test' ? 'Test · ' : o.it.kind === 'assignment' ? 'Due · ' : ''}${esc(o.it.title)}</b><small>${T.fmtTime(o.start)}${o.end ? ' – ' + T.fmtTime(o.end) : ''}</small>${cols === 1 && !short && o.it.location ? `<small>${esc(o.it.location)}</small>` : ''}${cols === 1 && durMin >= 90 && o.it.notes ? `<p>${esc(o.it.notes.slice(0, 140))}</p>` : ''}</div>`;
    }).join('');
    const nowl = T.sameDay(d, S.now) ? `<div class="tg-now" style="top:calc(var(--hh) * ${(S.now.getHours() * 60 + S.now.getMinutes()) / 60})"></div>` : '';
    return `<div class="tg-col ${T.sameDay(d, S.now) ? 'today' : ''}" data-act="slot" data-d="${T.ymd(d)}" style="height:calc(var(--hh) * 24)">${evs}${nowl}</div>`;
  }).join('');
  return `<div class="tg" style="--cols:${cols}"><div class="tg-head">${head}</div><div class="tg-all">${all}</div>
    <div class="tg-body"><div class="tg-grid"><div class="tg-hours" style="height:calc(var(--hh) * 24)">${hours}</div>${colsH}</div></div></div>`;
}

/* ---------------- TASKS ---------------- */
function viewTasks() {
  const now = S.now, today = T.sod(now);
  const f = S.tfilter;
  const pass = (it) => f === 'all' || (f === 'tests' ? it.kind === 'test' : f === 'due' ? it.kind === 'assignment' : f === 'classroom' ? it.source === 'classroom' : it.category_id === f);
  const items = visible().filter((i) => ['task', 'assignment', 'test', 'reminder'].includes(i.kind) && pass(i));
  const groups = { late: [], today: [], tomorrow: [], week: [], later: [], none: [], done: [] };
  // single items
  for (const it of items) {
    if (!it.start_at) { (it.done ? groups.done : groups.none).push({ it }); continue; }
    if (it.recur) continue;
    const o = T.occ(it, T.sod(new Date(it.start_at)));
    if (o.done) { if (T.dayDiff(o.day, today) <= 14) groups.done.push(o); continue; }
    const n = T.dayDiff(today, o.day);
    const late = (it.all_day ? T.addDays(o.day, 1) : o.start) < now;
    (late ? groups.late : n === 0 ? groups.today : n === 1 ? groups.tomorrow : n < 7 ? groups.week : groups.later).push(o);
  }
  // repeating: next 14 days of occurrences that aren't done
  for (const o of T.expand(items.filter((i) => i.recur), today, T.addDays(today, 14))) {
    const n = T.dayDiff(today, o.day);
    if (o.done) { if (n === 0) groups.done.push(o); continue; }
    (n === 0 ? groups.today : n === 1 ? groups.tomorrow : n < 7 ? groups.week : groups.later).push(o);
  }
  for (const k of Object.keys(groups)) groups[k].sort((a, b) => (a.start || 0) - (b.start || 0));
  const chips = [['all', 'All'], ['tests', 'Tests'], ['due', 'Assignments'], ...(S.courses.length ? [['classroom', 'Classroom']] : []), ...S.cats.filter((c) => !c.archived).map((c) => [c.id, c.name, c.color])]
    .map(([v, l, c]) => `<button class="chip ${f === v ? 'on' : ''}" data-act="tfilter" data-v="${v}">${c ? `<span class="sw" style="background:${c}"></span>` : ''}${esc(l)}</button>`).join('');
  const G = (k, label, cls = '') => groups[k].length ? `<div class="group ${cls}"><h3>${label} <span class="n">${groups[k].length}</span></h3><div class="tlist">${groups[k].map((o) => o.start ? taskRow(o, now, !['today'].includes(k)) : undatedRow(o.it)).join('')}</div></div>` : '';
  const any = Object.entries(groups).some(([k, v]) => k !== 'done' && v.length);
  return `<div class="calbar"><h1>Tasks</h1><button class="btn sm primary" data-act="quick" data-kind="task">${ic('plus')} Task</button></div>
    <div class="filters">${chips}</div>
    ${G('late', 'Overdue', 'late')}${G('today', 'Today')}${G('tomorrow', 'Tomorrow')}${G('week', 'This week')}${G('later', 'Later')}${G('none', 'No date')}
    ${any ? '' : '<div class="empty"><b>Nothing to do.</b>Enjoy it, or add the next thing.</div>'}
    ${groups.done.length ? `<div class="group"><h3><button class="btn sm ghost" data-act="showdone">${S.showDone ? 'Hide' : 'Show'} done (${groups.done.length})</button></h3>${S.showDone ? `<div class="tlist">${groups.done.map((o) => o.start ? taskRow(o, now) : undatedRow(o.it)).join('')}</div>` : ''}</div>` : ''}`;
}

/* ---------------- SEARCH ---------------- */
function viewSearch() {
  const q = S.q.trim().toLowerCase();
  let res = '';
  if (q) {
    const hl = (s) => esc(s).replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), (m) => `<mark>${m}</mark>`);
    const hits = S.items.filter((i) => [i.title, i.notes, i.course, i.location, catOf(i).name, ...(i.checklist || []).map((c) => c.t)].join(' ').toLowerCase().includes(q));
    const now = S.now;
    const up = [], past = [], none = [];
    for (const it of hits) {
      if (!it.start_at) { none.push(it); continue; }
      let d = T.sod(new Date(it.start_at));
      if (it.recur) { for (let i = 0; i < 400; i++) { const x = T.addDays(T.sod(now), i); if (T.occursOn(it, x)) { d = x; break; } } }
      const o = T.occ(it, d);
      (o.day >= T.sod(now) ? up : past).push(o);
    }
    up.sort((a, b) => a.start - b.start); past.sort((a, b) => b.start - a.start);
    const row = (o) => `<button class="row" style="--c:${colorOf(o.it)}" data-act="open" data-id="${o.it.id}" data-d="${T.ymd(o.day)}"><span class="tm">${T.MO[o.day.getMonth()]} ${o.day.getDate()}<small>${o.it.all_day ? '' : T.fmtTime(o.start)}</small></span><span class="rail"></span><span class="tx"><b>${hl(o.it.title)}</b><span>${o.it.notes && o.it.notes.toLowerCase().includes(q) ? hl(snip(o.it.notes, q)) : metaBits(o.it)}</span></span>${kindBadge(o.it)}</button>`;
    res = (up.length ? `<div class="group"><h3>Coming up <span class="n">${up.length}</span></h3><div class="agenda">${up.map(row).join('')}</div></div>` : '')
      + (none.length ? `<div class="group"><h3>No date <span class="n">${none.length}</span></h3><div class="tlist">${none.map(undatedRow).join('')}</div></div>` : '')
      + (past.length ? `<div class="group"><h3>Past <span class="n">${past.length}</span></h3><div class="agenda">${past.slice(0, 40).map(row).join('')}</div></div>` : '')
      || `<div class="empty"><b>No matches.</b>Try another word, a class name or a place.</div>`;
  } else {
    const notes = S.items.filter((i) => i.kind === 'note').sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
    res = `<div class="group"><h3>Notes <span class="n">${notes.length}</span></h3>${notes.length ? `<div class="tlist">${notes.map(undatedRow).join('')}</div>` : '<div class="empty" style="padding:18px">Notes you save, or tell Claude, show up here.</div>'}</div>`;
  }
  return `<div class="searchbox">${ic('search')}<input id="q" class="input" placeholder="Search titles, notes, classes, places" value="${esc(S.q)}" autocomplete="off" enterkeyhint="search"></div>${res}`;
}
function snip(t, q) { const i = t.toLowerCase().indexOf(q); const s = Math.max(0, i - 30); return (s ? '…' : '') + t.slice(s, i + q.length + 60).replace(/\s+/g, ' '); }

/* ---------------- SETTINGS ---------------- */
function inboxStatus() {
  const st = inbox.state;
  const pill = (cls, t) => `<span class="status-pill ${cls}"><i></i>${esc(t)}</span>`;
  if (!google.connected('drive')) return pill('', 'Updates from Claude start once Google Drive is connected');
  if (st.status === 'needs-scope') return pill('warn', 'Reconnect Google Drive once so Docket can read updates from Claude');
  if (st.status === 'nofile') return pill('', `Ready for updates from Claude (no ${INBOX_NAME} in your Drive yet)`);
  if (st.status === 'error') return pill('bad', st.error || 'Could not read updates from Claude');
  if (st.status === 'idle') return pill('ok', `Updates from Claude: checked ${st.at ? T.fmtTime(new Date(st.at)) : ''}`);
  return pill('', 'Updates from Claude: checking…');
}
function pushCard() {
  const pc = Push.cfg();
  const pill = (cls, t) => `<span class="status-pill ${cls}"><i></i>${esc(t)}</span>`;
  const ios = Push.isIOS(), inst = Push.installed();
  let status;
  if (pc && pc.on) status = pill(pc.lost ? 'warn' : 'ok', pc.lost ? 'This device stopped accepting notifications. Turn them on again.' : `On for this ${pc.name || 'device'}${pc.next ? ' · next one ' + T.fmtDay(new Date(pc.next), S.now).toLowerCase() + ' at ' + T.fmtTime(new Date(pc.next)) : ''}`);
  else if (ios && !inst) status = pill('warn', 'On iPhone, add Docket to your Home Screen first');
  else if (!Push.supported()) status = pill('warn', 'This browser cannot show notifications');
  else if ('Notification' in window && Notification.permission === 'denied') status = pill('bad', 'Notifications are blocked for Docket in your settings');
  else status = pill('', 'Off · alerts only while Docket is open');
  const saved = pc || {};
  return `<div class="card"><h3>${ic('bell')}Pop-up notifications</h3>
    <p>Real notifications, like any other app, even when Docket is closed. Tests remind you 3 days and 1 day before, assignments a day before and 3 hours before, events 30 minutes before. They come through your own free helper on Cloudflare, which only knows the times. The words are sealed on this device.</p>
    <div class="row2">${status}</div>
    ${pc && pc.on ? `<div class="row2" style="margin-top:12px"><button class="btn sm primary" data-act="pushtest">${ic('bell')} Send a test</button><button class="btn sm ghost" data-act="pushoff">Turn off on this device</button></div>`
      : (ios && !inst) ? `<ol><li>Open this page in <b>Safari</b> on your iPhone.</li><li>Tap <b>Share</b>, then <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open Docket from your Home Screen and come back here.</li></ol>`
      : `<div class="form" style="margin-top:12px"><label class="field"><span>Helper address</span><input class="input" id="pushurl" placeholder="https://hideaway-push.yourname.workers.dev" value="${esc(saved.url || localStorage.getItem('docket.push.url') || '')}" spellcheck="false" autocomplete="off" inputmode="url"></label>
        <label class="field"><span>Pair code (the one you made up in Cloudflare)</span><input class="input" id="pushcode" type="password" autocomplete="off" placeholder="Pair code"></label>
        <div class="row2"><button class="btn sm primary" data-act="pushon">${ic('bell')} Turn on pop-up notifications</button></div></div>`}
    <details class="more" style="margin-top:14px"><summary>${ic('more')} Set up the free helper (once, about 5 minutes)</summary>
      <ol>
        <li>Make a free account at <code>dash.cloudflare.com</code> (the Free plan, no card).</li>
        <li><b>Storage &amp; Databases → KV → Create</b>: name it <code>hideaway-push</code>.</li>
        <li><b>Workers &amp; Pages → Create → Start with Hello World</b>, name it <code>hideaway-push</code>, Deploy, then <b>Edit code</b>. Delete what's there, paste the helper code (button below), and Deploy.</li>
        <li>In the Worker: <b>Settings → Bindings → Add → KV namespace</b>. Variable name <code>PUSH</code>, namespace <code>hideaway-push</code>.</li>
        <li><b>Settings → Variables and Secrets → Add</b>: type <b>Secret</b>, name <code>PAIR_CODE</code>, value: a phrase you make up just for this (not a real password).</li>
        <li><b>Settings → Trigger events → Add → Cron Triggers</b>: every minute, <code>* * * * *</code>.</li>
        <li>Copy the Worker's address (it ends in <code>workers.dev</code>) and your pair code into the boxes above, then tap Turn on. Do it once on your iPhone and once on your Mac.</li>
      </ol>
      <div class="row2" style="margin-top:10px"><button class="btn sm" data-act="copyworker">${ic('note')} Copy helper code</button><a class="btn sm ghost" href="worker/hideaway-push.js" target="_blank" rel="noopener">View it</a></div>
    </details></div>`;
}

function viewSettings() {
  const st = sync.state.status, cid = google.clientId();
  const pill = (cls, t) => `<span class="status-pill ${cls}"><i></i>${esc(t)}</span>`;
  const driveStatus = !cid ? pill('', 'Needs the Google client ID (one-time setup below)') : !google.connected('drive') ? pill('', 'Not connected') : st === 'idle' ? pill('ok', `Backed up to ${google.email('drive') || 'Google Drive'}${sync.state.at ? ' at ' + T.fmtTime(new Date(sync.state.at)) : ''}`) : st === 'needs-auth' ? pill('warn', 'Google needs a quick reconnect') : st === 'error' ? pill('bad', sync.state.error || 'Sync problem') : pill('', st === 'syncing' ? 'Syncing…' : st);
  const crInfo = google.info('classroom');
  const lastCR = localStorage.getItem('docket.cr.last');
  const crStatus = !cid ? pill('', 'Needs the Google client ID first') : !crInfo ? pill('', 'Not connected') : pill(google.token('classroom') ? 'ok' : 'warn', `${crInfo.email || 'School account'}${lastCR ? ' · synced ' + T.fmtDay(new Date(+lastCR), S.now).toLowerCase() + ' ' + T.fmtTime(new Date(+lastCR)) : ''}`);
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  const deleted = (S.trash || []);
  return `<div class="calbar"><h1>Settings</h1></div><div class="set">
  <div class="card"><h3>${ic('cloud')}Backup and sync</h3>
    <p>Docket keeps everything on this device. Connect your personal Google account to back it up to a hidden Hideaway folder in your Google Drive, so your phone, your Mac and Fit Check all see the same calendar. The same sign-in lets Docket pick up things you tell Claude, like a test date or “I did laundry today”. One sign-in covers all your Hideaway apps: connect here, in Fit Check or in Stack, and the others on this browser are connected too.</p>
    <div class="row2">${driveStatus}</div>
    <div class="row2" style="margin-top:8px">${inboxStatus()}</div>
    <div class="row2" style="margin-top:12px">${cid ? (google.token('drive') ? `<button class="btn sm" data-act="sync">${ic('sync')} Sync now</button><button class="btn sm ghost" data-act="gdisc" data-p="drive">Disconnect</button>` : `<button class="btn sm primary" data-act="gconn" data-p="drive">${ic('cloud')} ${google.connected('drive') ? 'Reconnect' : 'Connect'} Google Drive</button>`) : ''}
      <button class="btn sm ghost" data-act="export">${ic('download')} Save a backup file</button>
      <label class="btn sm ghost" style="cursor:pointer">${ic('upload')} Restore from file<input type="file" accept=".json,application/json" data-act="import" hidden></label></div></div>

  <div class="card"><h3>${ic('grad')}Google Classroom</h3>
    <p>Pulls in every assignment and due date from your classes, marks things done when you turn them in, and warns you before they are due. It also reads class announcements for tests teachers mention, and asks before adding them. Sign in with your <b>school</b> Google account.</p>
    <div class="row2">${crStatus}</div>
    <div class="row2" style="margin-top:12px">${cid ? `${crInfo && google.token('classroom') ? `<button class="btn sm primary" data-act="crsync">${ic('sync')} Sync Classroom</button>` : `<button class="btn sm primary" data-act="gconn" data-p="classroom">${ic('grad')} ${crInfo ? 'Reconnect' : 'Connect'} Classroom</button>`}${crInfo ? '<button class="btn sm ghost" data-act="gdisc" data-p="classroom">Disconnect</button>' : ''}` : ''}</div>
    ${S.courses.length ? `<div class="courses">${S.courses.sort((a, b) => a.name.localeCompare(b.name)).map((c) => `<label><span class="sw-t"><input type="checkbox" data-act="course" data-id="${c.id}" ${c.enabled !== false ? 'checked' : ''}><span></span></span>${esc(c.name)}${c.section ? ` <span class="faint">· ${esc(c.section)}</span>` : ''}</label>`).join('')}</div>` : ''}
    <p style="margin:12px 0 0;font-size:12.5px" class="faint">If your school blocks outside apps on student accounts, Classroom will say so when you connect. Tests you hear about in class can always go in through Claude: “I have a chem test Friday.”</p></div>

  <div class="card"><h3>${ic('upload')}Calendar files</h3>
    <p>Bring in a school calendar, a karate or tabla schedule, or anything you can download as an .ics calendar file. Re-importing the same file updates it instead of doubling it.</p>
    <label class="btn sm" style="cursor:pointer">${ic('upload')} Import .ics file<input type="file" accept=".ics,text/calendar" data-act="ics" hidden></label></div>

  ${pushCard()}

  <div class="card"><h3>${ic('grid')}Categories</h3>
    <p>Colors and the words that sort things automatically (type “karate” and it lands in Karate). Separate words with commas.</p>
    <div class="catedit">${S.cats.filter((c) => !c.archived).map((c) => `<div class="ce"><input type="color" value="${c.color}" data-act="catcolor" data-id="${c.id}" aria-label="Color"><input class="input" value="${esc(c.name)}" data-act="catname" data-id="${c.id}" aria-label="Name"><button class="icon-btn" data-act="catmore" data-id="${c.id}" aria-label="Edit words">${ic('more')}</button></div>`).join('')}</div>
    <div class="row2" style="margin-top:12px"><button class="btn sm" data-act="catadd">${ic('plus')} Add category</button></div></div>

  <div class="card"><h3>${ic('lock')}Privacy</h3>
    <p>Docket opens with your Avenue passcode on each device. Nothing is stored on any server: only this device and, if you connect it, your own Google Drive.</p>
    <div class="row2"><button class="btn sm" data-act="lock">${ic('lock')} Lock now</button><button class="btn sm ghost" data-act="trash">${ic('trash')} Recently deleted</button></div></div>

  <div class="card"><h3>${ic('home')}The Hideaway</h3><p>Your personal apps. Docket shares its calendar with Fit Check.</p>${switcherHTML('docket')}</div>

  <div class="card"><h3>${ic('chat')}Assistant <span class="faint" style="font:500 12px var(--ui)">Ask Docket in plain words</span></h3>
    <p>Type things like “add build out Trenchwire and keep it on until I finish” or “move karate to 7”. Docket uses your own free Gemini key. It stays on this device only and is never synced or backed up.</p>
    ${geminiKey() ? `<div class="row2"><span class="status-pill ok"><i></i>Gemini key saved on this device</span></div><div class="row2" style="margin-top:10px"><button class="btn sm" data-act="chat">${ic('chat')} Ask Docket</button><button class="btn sm ghost" data-act="gemoff">Remove key</button></div>`
    : `${gemKeyForm()}`}</div>

  <div class="card"><h3>${ic('gear')}Google setup <span class="faint" style="font:500 12px var(--ui)">one time, for every Hideaway app</span></h3>
    ${cid ? `<p><span class="status-pill ok"><i></i>Done. Docket, Fit Check and Stack all use this one setup.</span></p><p class="faint">${google.connected('drive') ? `Signed in as ${esc(google.email('drive') || 'your Google account')}. On this browser that one sign-in connects every Hideaway app.` : 'Tap Connect Google Drive above once. On this browser it connects every Hideaway app.'} On iPhone, each Home Screen app keeps its own storage, so each one asks for a single Connect tap, nothing to type.</p><details><summary class="faint" style="cursor:pointer">Change client ID or see the steps</summary>` : ''}
    <p>Google needs a free “client ID” that you create in your own Google Cloud account. It is not a password; it only works on your Hideaway pages. You do this once, in any one Hideaway app, and every app uses it.</p>
    <div class="field"><span>Google client ID</span><input class="input" id="cid" placeholder="123456789-abc….apps.googleusercontent.com" value="${esc(cid)}" spellcheck="false" autocomplete="off"></div>
    <div class="row2" style="margin-top:10px"><button class="btn sm" data-act="savecid">Save client ID</button></div>
    <ol>
      <li>Go to <code>console.cloud.google.com</code> and sign in with your personal Google account. Make a project named <code>Hideaway</code>.</li>
      <li>APIs &amp; Services → Library: turn on <b>Google Drive API</b> and <b>Google Classroom API</b>.</li>
      <li>OAuth consent screen: User type <b>External</b>, app name <code>Hideaway</code>, your email for support and developer contact. Leave it in <b>Testing</b>. Under Test users add your personal Gmail and your school email.</li>
      <li>Credentials → Create credentials → OAuth client ID → <b>Web application</b>. Authorized JavaScript origin: <code>https://apsframes12.github.io</code>. Authorized redirect URIs: <code>https://apsframes12.github.io/docket/</code>, <code>https://apsframes12.github.io/fit-check/</code>, <code>https://apsframes12.github.io/stack/</code></li>
      <li>Copy the Client ID here, or send it to Claude, who builds it into every Hideaway app so no app (or iPhone) ever asks for it again. No client secret is needed.</li>
    </ol>${cid ? '</details>' : ''}</div>
  </div>`;
}

/* ---------------- sheet ---------------- */
function openSheet(html, cls = '') {
  const sh = $('#sheet'), sc = $('#scrim');
  sh.className = 'sheet ' + cls; sh.innerHTML = `<div class="grab"></div>${html}`;
  sh.hidden = false; sc.hidden = false;
  requestAnimationFrame(() => { sh.classList.add('show'); sc.classList.add('show'); });
  return sh;
}
function closeSheet() {
  const sh = $('#sheet'), sc = $('#scrim');
  if (!sh.classList.contains('show')) return;
  sh.classList.remove('show'); sc.classList.remove('show');
  setTimeout(() => { sh.hidden = true; sc.hidden = true; sh.innerHTML = ''; }, 300);
}

/* quick add */
function gemKeyForm() {
  return `<ol class="steps"><li>Go to <code>aistudio.google.com</code>, sign in, and open <b>Get API key</b>.</li><li>Make a new project just for Docket, so it has its own free limit, and create a key in it.</li><li>Paste it here.</li></ol>
    <div class="field"><span>Gemini API key</span><input class="input" id="gemkey" placeholder="Paste your key" autocomplete="off" spellcheck="false"></div>
    <div class="row2" style="margin-top:10px"><button class="btn sm primary" data-act="savegem">Save key</button></div>`;
}
const CHAT = 'docket.chat';
const chatLog = () => { try { return JSON.parse(sessionStorage.getItem(CHAT)) || []; } catch { return []; } };
const saveLog = (l) => sessionStorage.setItem(CHAT, JSON.stringify(l.slice(-30)));
function chatMsgHTML(m, i) {
  if (m.role === 'user') return `<div class="cm me">${esc(m.text)}</div>`;
  const done = (m.done || []).map((x) => `<div class="cact">${ic(x.ok ? 'check' : 'x')}<span>${esc(x.line)}</span></div>`).join('');
  const ask = (m.confirm || []).length && !m.confirmed ? `<div class="cbtns"><button class="btn sm danger" data-cdel="${i}">Delete ${m.confirm.length === 1 ? esc(m.confirm[0].payload.match) : m.confirm.length + ' items'}</button><button class="btn sm ghost" data-ckeep="${i}">Keep it</button></div>` : '';
  const undo = (m.added || []).length && !m.undone ? `<div class="cbtns"><button class="btn sm ghost" data-cundo="${i}">Undo</button></div>` : '';
  return `<div class="cm bot">${esc(m.text)}${done}${ask}${undo}</div>`;
}
function verbLine(v, res) {
  const p = v.payload;
  if (v.type === 'docket.add_item') {
    const when = p.date ? T.fmtDay(T.fromYmd(p.date), new Date()) + (p.time ? ' at ' + T.fmtTime(T.atTime(T.fromYmd(p.date), p.time)) : '') : 'no date';
    return `Added ${p.kind === 'task' ? 'task' : p.kind}: ${p.title} (${when}${p.carry ? ', stays on until you check it off' : ''})`;
  }
  if (v.type === 'docket.add_note') return res && res.title ? `Note added to ${res.title}` : 'Note added';
  if (v.type === 'docket.complete') return `Checked off: ${res.title}`;
  if (v.type === 'docket.move') return `Moved ${res.title} to ${T.fmtDay(new Date(res.start_at), new Date())}${res.start_at ? ' at ' + T.fmtTime(new Date(res.start_at)) : ''}`;
  if (v.type === 'docket.delete') return `Deleted ${res.title}`;
  return 'Done';
}
function openChat(prefill) {
  const sh = openSheet(`<div class="sh-top"><h2>Ask Docket</h2><button class="icon-btn" data-act="close" aria-label="Close">${ic('x')}</button></div>
    ${geminiKey() ? '' : `<div class="chat-setup"><p>Docket's assistant runs on your own free Gemini key. One time on this device:</p>${gemKeyForm()}</div>`}
    <div class="chat" id="chatlog"></div>
    <form class="chat-in" id="chatform"><input name="q" placeholder="Add, move, finish or ask about anything" autocomplete="off" enterkeyhint="send" ${geminiKey() ? '' : 'disabled'}><button class="btn primary" type="submit" ${geminiKey() ? '' : 'disabled'}>Send</button></form>`, 'chatsheet');
  sh._chat = true;
  const logEl = $('#chatlog', sh), form = $('#chatform', sh);
  const draw = () => {
    const l = chatLog();
    logEl.innerHTML = l.length ? l.map(chatMsgHTML).join('') : `<div class="chat-empty"><b>Try:</b>${['Add build out Trenchwire to my calendar and keep it on there until I finish', 'Chem test next Friday', 'Move karate tomorrow to 7pm', 'What do I have this week?'].map((x) => `<button type="button" data-try>${esc(x)}</button>`).join('')}</div>`;
    logEl.scrollTop = logEl.scrollHeight;
  };
  draw();
  const send = async (text) => {
    if (!text.trim() || !geminiKey()) return;
    const l = chatLog(); const hist = l.map((m) => ({ role: m.role, text: m.text }));
    l.push({ role: 'user', text }); saveLog(l); draw();
    logEl.insertAdjacentHTML('beforeend', '<div class="cm bot typing"><i></i><i></i><i></i></div>'); logEl.scrollTop = logEl.scrollHeight;
    form.q.disabled = true;
    let out;
    try { out = await askAssistant(text, hist, { items: S.items, cats: S.cats, now: new Date() }); }
    catch (e) { const l2 = chatLog(); l2.push({ role: 'model', text: e.message || 'Something went wrong. Try again.' }); saveLog(l2); form.q.disabled = false; draw(); form.q.focus(); return; }
    const verbs = out.actions.map((a) => toVerb(a)).filter(Boolean);
    const msg = { role: 'model', text: out.reply || (verbs.length ? 'Done.' : 'I couldn’t tell what to do with that.'), done: [], added: [], confirm: verbs.filter((v) => v.type === 'docket.delete') };
    for (const v of verbs.filter((x) => x.type !== 'docket.delete')) {
      try { const res = await applyDocket(store, { ...v, source: 'assistant' }); msg.done.push({ ok: true, line: verbLine(v, res) }); if (v.type === 'docket.add_item' && res.id && !res.existed) msg.added.push(res.id); }
      catch (e) { msg.done.push({ ok: false, line: `${e.message || 'Couldn’t do that'}${v.payload.match ? ': ' + v.payload.match : ''}` }); }
    }
    const l3 = chatLog(); l3.push(msg); saveLog(l3); form.q.disabled = false; draw(); form.q.focus();
  };
  form.addEventListener('submit', (ev) => { ev.preventDefault(); const t = form.q.value; form.q.value = ''; send(t); });
  logEl.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button'); if (!b) return; ev.stopPropagation();
    if (b.dataset.try != null) { form.q.value = b.textContent; form.q.focus(); return; }
    const l = chatLog();
    if (b.dataset.cundo != null) { const m = l[+b.dataset.cundo]; for (const idd of m.added || []) await store.del(COL, idd); m.undone = true; m.done.push({ ok: true, line: 'Undone' }); saveLog(l); return draw(); }
    if (b.dataset.ckeep != null) { const m = l[+b.dataset.ckeep]; m.confirmed = true; m.done.push({ ok: true, line: 'Kept it' }); saveLog(l); return draw(); }
    if (b.dataset.cdel != null) {
      const m = l[+b.dataset.cdel]; m.confirmed = true;
      for (const v of m.confirm) { try { const res = await applyDocket(store, v); m.done.push({ ok: true, line: verbLine(v, res) + ' (find it in Settings > Recently deleted)' }); } catch (e) { m.done.push({ ok: false, line: e.message }); } }
      saveLog(l); return draw();
    }
  });
  if (!prefill) prefill = sessionStorage.getItem('docket.chat.pending') || '';
  if (prefill && !geminiKey()) { sessionStorage.setItem('docket.chat.pending', prefill); setTimeout(() => $('#gemkey', sh)?.focus(), 80); }
  else if (prefill) { sessionStorage.removeItem('docket.chat.pending'); send(prefill); }
  else if (geminiKey()) setTimeout(() => form.q.focus(), 80);
}
function openQuick(pre = {}) {
  const hints = ['Chem test Friday', 'Karate every Tue and Thu 6-7pm', 'Call mom tomorrow at 5', 'English essay due Jan 8', 'Remind me to pack my gi tonight'];
  const sh = openSheet(`<div class="sh-top"><h2>Add to Docket</h2><button class="icon-btn" data-act="close" aria-label="Close">${ic('x')}</button></div>
    <div class="qa"><input class="qa-in" id="qa" placeholder="Type it like you'd say it…" autocomplete="off" enterkeyhint="done" value="${esc(pre.text || '')}">
    <div class="qa-prev" id="qaprev"></div>
    <div class="qa-hints">${hints.map((h) => `<button data-act="hint">${esc(h)}</button>`).join('')}</div>
    <div class="sh-foot" style="position:static;padding:0;background:none"><button class="btn ghost" data-act="qa-more">More details</button><span class="sp"></span><button class="btn primary" data-act="qa-add">Add</button></div></div>`);
  const inp = $('#qa', sh);
  const upd = () => {
    const p = parseQuick(inp.value, { cats: S.cats, courses: S.courses, now: new Date() });
    if (pre.kind && !/\b(test|quiz|exam|due|remind)\b/i.test(inp.value)) p.kind = pre.kind;
    if (pre.date && !p.date) p.date = T.fromYmd(pre.date);
    if (pre.time && !p.time) { const [hh, mm] = pre.time.split(':').map(Number); p.time = { h: hh, m: mm }; if (p.kind === 'task') p.kind = 'event'; }
    sh._p = p;
    const c = S.cats.find((x) => x.id === p.category_id) || catOf({});
    const chip = (i, t) => `<span class="chip">${ic(i)}${esc(t)}</span>`;
    const chips = [];
    chips.push(`<span class="badge ${p.kind}">${p.kind === 'assignment' ? 'Due' : p.kind}</span>`);
    if (p.date) chips.push(chip('cal', T.fmtDay(p.date, new Date())));
    if (p.time) { const s = new Date(); s.setHours(p.time.h, p.time.m); let t = T.fmtTime(s); if (p.end) { const e = new Date(); e.setHours(p.end.h, p.end.m); t += ' – ' + T.fmtTime(e); } chips.push(chip('clock', t)); }
    if (p.recur) chips.push(chip('repeat', T.recurLabel(p.recur, p.date || new Date())));
    if (p.location) chips.push(chip('pin', p.location));
    if (p.course) chips.push(chip('grad', p.course));
    chips.push(`<span class="chip"><span style="width:8px;height:8px;border-radius:50%;background:${c.color}"></span>${esc(c.name)}</span>`);
    $('#qaprev', sh).innerHTML = inp.value.trim() ? `<div class="tt" style="--c:${c.color}"><span class="sw"></span>${esc(p.title || '…')}</div><div class="chips">${chips.join('')}</div>`
      : `<div class="faint" style="font-size:14px">Dates, times, “every Tuesday”, “due”, “test” and places are understood. It sorts itself into the right category.</div>`;
  };
  inp.addEventListener('input', upd);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); quickAdd(sh); } });
  upd(); setTimeout(() => inp.focus(), 80);
}
function itemFromParse(p) {
  const it = { kind: p.kind, title: p.title || 'Untitled', notes: '', category_id: p.category_id || guessCategory(p.title, S.cats), priority: p.priority || (p.kind === 'test' ? 2 : 0), location: p.location || '', course: p.course || '', url: '', dress: null, recur: p.recur || null, recur_skip: [], recur_done: [], checklist: [], source: 'manual', done: false, all_day: false, start_at: null, end_at: null, created_at: Date.now() };
  if (p.date) {
    const s = new Date(p.date);
    if (p.time) s.setHours(p.time.h, p.time.m, 0, 0);
    else if (it.kind === 'test' || it.kind === 'assignment') s.setHours(it.kind === 'test' ? 8 : 23, it.kind === 'test' ? 0 : 59, 0, 0);
    else it.all_day = true;
    it.start_at = s.toISOString();
    if (p.end) { const e = new Date(p.date); e.setHours(p.end.h, p.end.m, 0, 0); it.end_at = e.toISOString(); }
    else if (p.time && it.kind === 'event') it.end_at = new Date(+s + 60 * 6e4).toISOString();
  }
  it.remind = { test: [4320, 1440], assignment: [1440, 180], event: p.time ? [30] : [], reminder: [0], task: p.time ? [0] : [], note: [] }[it.kind] || [];
  return it;
}
async function quickAdd(sh) {
  const p = sh._p; if (!p || !p.title) return;
  const it = await save(itemFromParse(p), true);
  closeSheet();
  toast(`Added${it.start_at ? ' for ' + T.fmtDay(new Date(it.start_at), new Date()).toLowerCase() : ''}`);
}

/* editor */
function openEditor(it, occDay) {
  const isNew = !it.id;
  const e = structuredClone(it);
  const s = e.start_at ? new Date(e.start_at) : null, en = e.end_at ? new Date(e.end_at) : null;
  const dateV = s ? T.ymd(s) : '', tV = s && !e.all_day ? T.hm(s) : '', eV = en && !e.all_day ? T.hm(en) : '';
  const r = e.recur || {};
  const occ = occDay ? T.occ(e, T.fromYmd(occDay)) : null;
  const cat = catOf(e);
  const sh = openSheet(`<div class="sh-top"><span class="kicker">${isNew ? 'New' : e.source === 'classroom' ? 'From Google Classroom' : e.source === 'jarvis' || e.source === 'claude' ? 'Added by Claude' : e.source === 'fitcheck' ? 'From Fit Check' : 'Edit'}</span><button class="icon-btn" data-act="close" aria-label="Close">${ic('x')}</button></div>
  <form class="form" id="ed" autocomplete="off">
    <textarea class="title-in" name="title" rows="1" placeholder="What is it?" required>${esc(e.title || '')}</textarea>
    <div class="kinds">${KINDS.map(([k, l]) => `<button type="button" data-k="${k}" class="${e.kind === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="cats">${S.cats.filter((c) => !c.archived).map((c) => `<button type="button" data-c="${c.id}" style="--c:${c.color}" class="${cat.id === c.id ? 'on' : ''}"><span class="sw"></span>${esc(c.name)}</button>`).join('')}</div>
    <div class="when" ${e.kind === 'note' ? 'hidden' : ''}>
      <div class="three"><label class="field"><span>Date</span><input class="input" type="date" name="date" value="${dateV}"></label>
      <label class="field"><span>${['task', 'assignment', 'test', 'reminder'].includes(e.kind) ? 'Time' : 'Starts'}</span><input class="input" type="time" name="t" value="${tV}" ${e.all_day ? 'disabled' : ''}></label>
      <label class="field"><span>Ends</span><input class="input" type="time" name="e" value="${eV}" ${e.all_day ? 'disabled' : ''}></label></div>
      <label class="toggle">All day<span class="sw-t"><input type="checkbox" name="allday" ${e.all_day ? 'checked' : ''}><span></span></span></label>
      <label class="toggle carry-t" ${T.CARRY_KINDS.includes(e.kind) ? '' : 'hidden'}>Keep on the calendar until done<span class="sw-t"><input type="checkbox" name="carry" ${e.carry ? 'checked' : ''}><span></span></span></label>
      <div class="two"><label class="field"><span>Repeats</span><select class="input" name="freq">
        ${[['', 'Never'], ['daily', 'Every day'], ['weekly', 'Every week'], ['weekly2', 'Every other week'], ['monthly', 'Every month'], ['yearly', 'Every year']].map(([v, l]) => `<option value="${v}" ${(r.freq === 'weekly' && r.interval === 2 ? 'weekly2' : r.freq || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field"><span>Until</span><input class="input" type="date" name="until" value="${r.until || ''}"></label></div>
      <div class="kinds days" ${r.freq === 'weekly' ? '' : 'hidden'}>${T.WD.map((d, i) => `<button type="button" data-day="${i}" class="${(r.days || (s ? [s.getDay()] : [])).includes(i) ? 'on' : ''}">${d}</button>`).join('')}</div>
      <div class="field"><span>Remind me</span><div class="rems">${REMS.map(([m, l]) => `<button type="button" class="chip ${(e.remind || []).includes(m) ? 'on' : ''}" data-rem="${m}">${l}${m ? ' before' : ''}</button>`).join('')}</div></div>
    </div>
    <label class="field"><span>Notes</span><textarea class="input" name="notes" rows="4" placeholder="Anything to remember: what to bring, chapters, links">${esc(e.notes || '')}</textarea></label>
    <div class="field"><span>Checklist</span><div class="checklist" id="cl">${(e.checklist || []).map((c, i) => `<div class="ci"><button type="button" class="cb ${c.d ? 'on' : ''}" data-ci="${i}">${ic('check')}</button><input value="${esc(c.t)}" data-cit="${i}"></div>`).join('')}<div class="ci"><span class="cb" style="opacity:.35"></span><input placeholder="Add a step" data-cinew></div></div></div>
    <details class="more" ${e.location || e.course || e.url || e.dress ? 'open' : ''}><summary>${ic('more')} Place, class, link, what to wear</summary>
      <div class="form"><div class="two"><label class="field"><span>Place</span><input class="input" name="location" value="${esc(e.location || '')}"></label><label class="field"><span>Class</span><input class="input" name="course" value="${esc(e.course || '')}" list="courselist"></label></div>
      <datalist id="courselist">${S.courses.map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist>
      <label class="field"><span>Link</span><input class="input" name="url" type="url" value="${esc(e.url || '')}" placeholder="https://"></label>
      <label class="field"><span>What to wear (for Fit Check)</span><select class="input" name="dress">${DRESS.map(([v, l]) => `<option value="${v}" ${(e.dress || '') === v ? 'selected' : ''}>${l}${!v && cat.dress ? ` (${cat.dress} for ${cat.name})` : ''}</option>`).join('')}</select></label>
      <label class="field"><span>Priority</span><select class="input" name="priority">${[[0, 'Normal'], [1, 'Important'], [2, 'High'], [3, 'Urgent']].map(([v, l]) => `<option value="${v}" ${(e.priority || 0) == v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    </details>
    ${!isNew && e.url && e.source === 'classroom' ? `<a class="btn sm" href="${esc(e.url)}" target="_blank" rel="noopener">${ic('link')} Open in Classroom</a>` : ''}
    <div class="sh-foot">${!isNew ? `<button type="button" class="icon-btn" data-act="del" aria-label="Delete">${ic('trash')}</button>` : ''}
      ${!isNew && e.recur && occ ? `<button type="button" class="btn sm ghost" data-act="skip">Skip ${T.MO[occ.day.getMonth()]} ${occ.day.getDate()}</button>` : ''}
      <span class="sp"></span>
      ${!isNew && e.kind !== 'note' && e.kind !== 'event' ? `<button type="button" class="btn sm" data-act="edone">${(occ ? occ.done : e.done) ? 'Not done' : ic('check') + ' Done'}</button>` : ''}
      <button class="btn primary" type="submit">${isNew ? 'Add' : 'Save'}</button></div>
  </form>`);
  const f = $('#ed', sh);
  const ta = f.title; const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }; ta.addEventListener('input', fit); setTimeout(fit, 0);
  if (isNew) setTimeout(() => ta.focus(), 80);
  sh._e = e; sh._occ = occ;
  f.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.k) { e.kind = b.dataset.k; f.querySelectorAll('[data-k]').forEach((x) => x.classList.toggle('on', x === b)); f.querySelector('.when').hidden = e.kind === 'note'; f.querySelector('.carry-t').hidden = !T.CARRY_KINDS.includes(e.kind); }
    if (b.dataset.c) { e.category_id = b.dataset.c; f.querySelectorAll('[data-c]').forEach((x) => x.classList.toggle('on', x === b)); }
    if (b.dataset.day != null) b.classList.toggle('on');
    if (b.dataset.rem != null) b.classList.toggle('on');
    if (b.dataset.ci != null) { b.classList.toggle('on'); }
  });
  f.freq.addEventListener('change', () => { f.querySelector('.days').hidden = !f.freq.value.startsWith('weekly'); });
  f.allday.addEventListener('change', () => { f.t.disabled = f.e.disabled = f.allday.checked; });
  f.date.addEventListener('change', () => { if (f.freq.value.startsWith('weekly') && f.date.value) { const d = T.fromYmd(f.date.value).getDay(); const on = f.querySelectorAll('[data-day].on'); if (on.length <= 1) f.querySelectorAll('[data-day]').forEach((x) => x.classList.toggle('on', +x.dataset.day === d)); } });
  f.querySelector('[data-cinew]').addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || !ev.target.value.trim()) return; ev.preventDefault();
    const i = f.querySelectorAll('[data-cit]').length;
    ev.target.closest('.ci').insertAdjacentHTML('beforebegin', `<div class="ci"><button type="button" class="cb" data-ci="${i}">${ic('check')}</button><input value="${esc(ev.target.value)}" data-cit="${i}"></div>`);
    ev.target.value = '';
  });
  f.addEventListener('submit', async (ev) => { ev.preventDefault(); await saveEditor(sh); });
}
function readEditor(sh) {
  const f = $('#ed', sh), e = sh._e;
  e.title = f.title.value.trim(); e.notes = f.notes.value; e.location = f.location.value.trim(); e.course = f.course.value.trim(); e.url = f.url.value.trim();
  e.dress = f.dress.value || null; e.priority = +f.priority.value;
  if (!e.category_id) e.category_id = guessCategory([e.title, e.course].join(' '), S.cats);
  e.all_day = f.allday.checked;
  if (f.carry && f.carry.checked && !f.date.value && T.CARRY_KINDS.includes(e.kind)) { f.date.value = T.ymd(new Date()); if (!f.t.value) { f.allday.checked = true; e.all_day = true; } }
  if (f.date.value && e.kind !== 'note') {
    const s = T.fromYmd(f.date.value);
    if (!e.all_day && f.t.value) { const [h, m] = f.t.value.split(':').map(Number); s.setHours(h, m); }
    else if (!e.all_day && (e.kind === 'test' || e.kind === 'assignment')) s.setHours(e.kind === 'test' ? 8 : 23, e.kind === 'test' ? 0 : 59);
    else if (!f.t.value) e.all_day = true;
    e.start_at = s.toISOString();
    if (!e.all_day && f.e.value) { const en = T.fromYmd(f.date.value); const [h, m] = f.e.value.split(':').map(Number); en.setHours(h, m); if (en <= s) en.setDate(en.getDate() + 1); e.end_at = en.toISOString(); } else e.end_at = null;
  } else if (e.kind !== 'note' || !f.date.value) { e.start_at = null; e.end_at = null; }
  const fq = f.freq.value;
  if (fq && e.start_at) {
    e.recur = { freq: fq === 'weekly2' ? 'weekly' : fq, interval: fq === 'weekly2' ? 2 : 1 };
    if (fq.startsWith('weekly')) { const days = [...f.querySelectorAll('[data-day].on')].map((x) => +x.dataset.day); e.recur.days = days.length ? days : [new Date(e.start_at).getDay()]; }
    if (f.until.value) e.recur.until = f.until.value;
  } else e.recur = null;
  e.carry = !!f.carry.checked && T.CARRY_KINDS.includes(e.kind) && !e.recur && !!e.start_at;
  e.remind = [...f.querySelectorAll('[data-rem].on')].map((x) => +x.dataset.rem);
  e.checklist = [...f.querySelectorAll('[data-cit]')].map((x) => ({ t: x.value.trim(), d: f.querySelector(`[data-ci="${x.dataset.cit}"]`).classList.contains('on') })).filter((c) => c.t);
  const nw = f.querySelector('[data-cinew]').value.trim(); if (nw) e.checklist.push({ t: nw, d: false });
  return e;
}
async function saveEditor(sh) {
  const e = readEditor(sh);
  if (!e.title) return toast('Give it a name first');
  if (!e.created_at) e.created_at = Date.now();
  await save(e);
  closeSheet();
}

/* study plan */
function openPlan(id) {
  const test = S.items.find((i) => i.id === id); if (!test) return;
  const plan = studyPlan(S.items, test, new Date());
  openSheet(`<div class="sh-top"><h2>Study plan</h2><button class="icon-btn" data-act="close" aria-label="Close">${ic('x')}</button></div>
    <p class="muted" style="margin:0 0 16px">For <b>${esc(test.title)}</b> on ${T.fmtDay(new Date(test.start_at), new Date())}. I picked open time in the evenings before it, around everything already on your calendar.</p>
    <div class="agenda">${plan.length ? plan.map((p) => `<div class="row" style="--c:${colorOf(test)};cursor:default"><span class="tm">${T.WD[p.start.getDay()]}<small>${T.MO[p.start.getMonth()]} ${p.start.getDate()}</small></span><span class="rail"></span><span class="tx"><b>${p.label}</b><span>${T.fmtTime(p.start)} – ${T.fmtTime(p.end)}</span></span></div>`).join('') : '<div class="empty"><b>No room left.</b>The test is too close or every evening is booked.</div>'}</div>
    <div class="sh-foot" style="position:static"><span class="sp"></span><button class="btn ghost" data-act="close">Not now</button>${plan.length ? `<button class="btn primary" data-act="plan-add" data-id="${id}">Add ${plan.length} study blocks</button>` : ''}</div>`)._plan = plan;
}

/* ---------------- actions (one listener) ---------------- */
document.addEventListener('submit', (ev) => {
  const f = ev.target.closest('[data-askbar]'); if (!f) return;
  ev.preventDefault(); const t = f.q.value.trim(); f.q.value = ''; openChat(t || undefined);
});
document.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, id = el.dataset.id, d = el.dataset.d;
  if (['import', 'ics', 'course', 'catcolor', 'catname'].includes(a)) return;   // handled by change
  if (a !== 'open' || !ev.target.closest('[data-act="check"]')) ev.stopPropagation();
  const r = route();
  switch (a) {
    case 'quick': return openQuick({ kind: el.dataset.kind });
    case 'chat': return openChat();
    case 'savegem': { const v = ($('#gemkey') || {}).value?.trim() || ''; if (v.length < 20) return toast('That key looks too short'); setGeminiKey(v); toast('Gemini key saved on this device'); return $('#chatlog') && $('#sheet').classList.contains('show') ? openChat() : render(); }
    case 'gemoff': { setGeminiKey(''); toast('Gemini key removed from this device'); return render(); }
    case 'close': return closeSheet();
    case 'hint': { const i = $('#qa'); i.value = el.textContent; i.dispatchEvent(new Event('input')); i.focus(); return; }
    case 'qa-add': return quickAdd($('#sheet'));
    case 'qa-more': { const p = $('#sheet')._p; const it = p && p.title ? itemFromParse(p) : { kind: 'event', title: '', remind: [30], checklist: [] }; closeSheet(); setTimeout(() => openEditor(it), 320); return; }
    case 'open': {
      if (ev.target.closest('[data-act="check"]') || ev.target.closest('[data-act="plan"]') || ev.target.closest('[data-act^="sugg"]')) return;
      const it = S.items.find((x) => x.id === id); if (it) openEditor(it, d || null); return;
    }
    case 'check': {
      const it = S.items.find((x) => x.id === id); if (!it) return;
      if (it.recur && d) { const set = new Set(it.recur_done || []); set.has(d) ? set.delete(d) : set.add(d); it.recur_done = [...set]; }
      else { it.done = !it.done; it.done_at = it.done ? Date.now() : null; }
      await save(it, true); if (it.done || (it.recur && (it.recur_done || []).includes(d))) toast(`Done: ${it.title}`);
      return;
    }
    case 'edone': { const sh = $('#sheet'); const e = readEditor(sh); const o = sh._occ; if (e.recur && o) { const set = new Set(e.recur_done || []); const k = T.ymd(o.day); set.has(k) ? set.delete(k) : set.add(k); e.recur_done = [...set]; } else { e.done = !e.done; e.done_at = e.done ? Date.now() : null; } await save(e, true); closeSheet(); toast(e.done || (o && (e.recur_done || []).includes(T.ymd(o.day))) ? 'Marked done' : 'Marked not done'); return; }
    case 'skip': { const sh = $('#sheet'); const e = readEditor(sh); e.recur_skip = [...new Set([...(e.recur_skip || []), T.ymd(sh._occ.day)])]; await save(e, true); closeSheet(); toast('Skipped that one'); return; }
    case 'del': { const e = $('#sheet')._e; await store.del(COL, e.id); closeSheet(); toast('Deleted · find it in Settings > Recently deleted'); return; }
    case 'plan': return openPlan(id);
    case 'plan-add': {
      const test = S.items.find((i) => i.id === id); const plan = $('#sheet')._plan || [];
      await store.putMany(COL, plan.map((p) => ({ kind: 'event', title: `Study: ${test.title.replace(/^study:\s*/i, '')}`, notes: p.label, category_id: test.category_id, start_at: p.start.toISOString(), end_at: p.end.toISOString(), all_day: false, remind: [10], parent_id: test.id, source: 'plan', course: test.course || '', checklist: [], recur: null, created_at: Date.now() })));
      closeSheet(); toast(`Added ${plan.length} study blocks`); return;
    }
    case 'sugg-add': {
      const s = S.suggestions.find((x) => x.id === id); if (!s) return;
      const it = await save({ kind: 'test', title: s.title, notes: s.quote ? `From a Classroom announcement: “${s.quote}”` : '', category_id: 'cat-school', start_at: s.start_at, end_at: null, all_day: false, course: s.course || '', remind: [4320, 1440], priority: 2, source: 'classroom', checklist: [], recur: null, created_at: Date.now() }, true);
      await store.put('docket.suggestions', { ...s, added: it.id }); toast('Test added'); return;
    }
    case 'sugg-no': { const s = S.suggestions.find((x) => x.id === id); if (s) await store.put('docket.suggestions', { ...s, dismissed: true }); return; }
    case 'day': return go(`#/cal/day/${d}`);
    case 'pickday': return go(`#/cal/month/${d}`);
    case 'newon': return openQuick({ date: d });
    case 'newat': return openQuick({ date: d, time: el.dataset.t });
    case 'slot': {
      const rect = el.getBoundingClientRect(); const hh = parseFloat(getComputedStyle($('.tg')).getPropertyValue('--hh'));
      const mins = Math.max(0, Math.min(23.5 * 60, Math.round(((ev.clientY - rect.top) / hh) * 2) * 30));
      const s = T.fromYmd(d); s.setHours(0, mins);
      return openEditor({ kind: 'event', title: '', start_at: s.toISOString(), end_at: new Date(+s + 36e5).toISOString(), all_day: false, remind: [30], checklist: [], category_id: null });
    }
    case 'calmode': return go(`#/cal/${el.dataset.m}/${T.ymd(S.calCur || new Date())}`);
    case 'calnav': {
      const n = +el.dataset.n; let c = S.calCur || T.sod(new Date());
      if (n === 0) c = T.sod(new Date()); else if (el.dataset.step === 'm') c = new Date(c.getFullYear(), c.getMonth() + n, 1); else c = T.addDays(c, n * +el.dataset.step);
      return go(`#/cal/${S.calMode}/${T.ymd(c)}`);
    }
    case 'mini': { const base = miniCursor || T.startOfMonth(r.b ? T.fromYmd(r.b) : new Date()); miniCursor = new Date(base.getFullYear(), base.getMonth() + +el.dataset.n, 1); return renderSide(r); }
    case 'togglecat': { S.hidden.has(id) ? S.hidden.delete(id) : S.hidden.add(id); localStorage.setItem('docket.hidden', JSON.stringify([...S.hidden])); return render(); }
    case 'tfilter': S.tfilter = el.dataset.v; return render();
    case 'showdone': S.showDone = !S.showDone; return render();
    case 'sync':
      if (!google.clientId() || !google.connected('drive')) return go('#/settings');
      if (!google.token('drive')) return google.connect('drive', { silent: false });
      await sync.now(); if (sync.state.status === 'error') toast(sync.state.error); return;
    case 'gconn': try { return google.connect(el.dataset.p, { account: el.dataset.p === 'classroom' }); } catch (e) { return toast(e.message); }
    case 'gdisc': google.disconnect(el.dataset.p); toast('Disconnected'); return render();
    case 'savecid': { const v = $('#cid').value.trim(); if (v && !/\.apps\.googleusercontent\.com$/.test(v)) return toast('That does not look like a Google client ID'); google.setClientId(v); toast(v ? 'Client ID saved' : 'Client ID cleared'); return render(); }
    case 'crsync': return runClassroom(true);
    case 'export': {
      const dump = await store.exportAll();
      const a2 = document.createElement('a'); a2.href = URL.createObjectURL(new Blob([JSON.stringify(dump)], { type: 'application/json' }));
      a2.download = `hideaway-backup-${T.ymd(new Date())}.json`; a2.click(); setTimeout(() => URL.revokeObjectURL(a2.href), 5000); return;
    }
    case 'pushon': {
      const url = $('#pushurl').value, code = $('#pushcode').value;
      localStorage.setItem('docket.push.url', url.trim());
      el.disabled = true; el.textContent = 'Turning on…';
      try { await Push.enable(url, code); await Push.schedule(S.items).catch(() => {}); toast('Pop-up notifications are on'); }
      catch (e) { toast(e.message || 'That did not work', 5000); }
      return render();
    }
    case 'pushoff': await Push.disable(); toast('Notifications off on this device'); return render();
    case 'pushtest': try { await Push.test(); toast('Test sent. It should pop up in a few seconds.'); } catch (e) { toast(e.message, 5000); } return;
    case 'copyworker': {
      try { const code = await fetch('worker/hideaway-push.js').then((r) => r.text()); await navigator.clipboard.writeText(code); toast('Helper code copied. Paste it into the Cloudflare editor.'); }
      catch { toast('Could not copy. Use View it and copy from there.', 4000); }
      return;
    }
    case 'notif': { const p = await Notification.requestPermission(); toast(p === 'granted' ? 'Alerts are on' : 'Alerts stay off'); return render(); }
    case 'testnotif': return notify('Docket alerts work', 'You will see reminders like this one.', 'test');
    case 'catadd': { const c = await store.put('docket.categories', { name: 'New category', color: '#9aa4b2', icon: 'dot', keywords: [], sort: 95 }); S.cats = await categories(store); render(); setTimeout(() => { const i = document.querySelector(`[data-act="catname"][data-id="${c.id}"]`); i && (i.focus(), i.select()); }, 50); return; }
    case 'catmore': return openCat(id);
    case 'catsave': { const c = S.cats.find((x) => x.id === id); const sh = $('#sheet'); c.keywords = $('#kw', sh).value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean); c.dress = $('#cdress', sh).value || null; await store.put('docket.categories', c); closeSheet(); toast('Saved'); return; }
    case 'catarch': { const c = S.cats.find((x) => x.id === id); c.archived = true; await store.put('docket.categories', c); closeSheet(); toast(`${c.name} hidden from lists`); return; }
    case 'lock': return lockNow();
    case 'trash': return openTrash();
    case 'restore': { const all = await store.all(COL, { withDeleted: true }); const it = all.find((x) => x.id === id); if (it) { delete it.deleted; await store.put(COL, it); toast('Restored'); closeSheet(); } return; }
  }
});
document.addEventListener('input', (ev) => {
  if (ev.target.id === 'q') { S.q = ev.target.value; clearTimeout(S._qt); S._qt = setTimeout(() => { const pos = ev.target.selectionStart; render(); const i = $('#q'); i.setSelectionRange(pos, pos); }, 120); }
});
document.addEventListener('change', async (ev) => {
  const el = ev.target, a = el.dataset.act; if (!a) return;
  if (a === 'catcolor' || a === 'catname') { const c = S.cats.find((x) => x.id === el.dataset.id); if (!c) return; if (a === 'catcolor') c.color = el.value; else c.name = el.value.trim() || c.name; await store.put('docket.categories', c); return; }
  if (a === 'course') { const c = S.courses.find((x) => x.id === el.dataset.id); c.enabled = el.checked; await store.put('docket.courses', c); return; }
  if (a === 'import') { const f = el.files[0]; if (!f) return; try { const n = await store.importAll(JSON.parse(await f.text())); toast(`Restored ${n ? 'your data' : 'nothing new'}`); } catch { toast('That file could not be read'); } el.value = ''; return; }
  if (a === 'ics') { const f = el.files[0]; if (!f) return; try { const n = await importICS(await f.text(), f.name); toast(`Imported ${n} events`); } catch (e) { toast('That calendar file could not be read'); } el.value = ''; }
});

function openCat(id) {
  const c = S.cats.find((x) => x.id === id);
  openSheet(`<div class="sh-top"><h2>${esc(c.name)}</h2><button class="icon-btn" data-act="close" aria-label="Close">${ic('x')}</button></div>
    <div class="form"><label class="field"><span>Words that sort things here (commas between)</span><textarea class="input" id="kw" rows="4">${esc((c.keywords || []).join(', '))}</textarea></label>
    <label class="field"><span>Usual outfit (Fit Check reads this)</span><select class="input" id="cdress">${DRESS.map(([v, l]) => `<option value="${v}" ${(c.dress || '') === v ? 'selected' : ''}>${v ? l : 'No usual outfit'}</option>`).join('')}</select></label></div>
    <div class="sh-foot" style="position:static">${c.id !== 'cat-personal' ? `<button class="btn sm ghost danger" data-act="catarch" data-id="${c.id}">Hide category</button>` : ''}<span class="sp"></span><button class="btn primary" data-act="catsave" data-id="${c.id}">Save</button></div>`);
}
async function openTrash() {
  const all = (await store.all(COL, { withDeleted: true })).filter((i) => i.deleted).sort((a, b) => b.updated_at - a.updated_at);
  openSheet(`<div class="sh-top"><h2>Recently deleted</h2><button class="icon-btn" data-act="close" aria-label="Close">${ic('x')}</button></div>
    <p class="muted" style="margin:0 0 14px">Kept for 60 days.</p>
    <div class="tlist">${all.length ? all.map((i) => `<div class="trow"><div class="tx"><b>${esc(i.title)}</b><span>Deleted ${T.fmtDay(new Date(i.updated_at), new Date()).toLowerCase()}</span></div><button class="btn sm" data-act="restore" data-id="${i.id}">Restore</button></div>`).join('') : '<div class="empty">Nothing here.</div>'}</div>`);
}

/* ---------------- .ics import ---------------- */
async function importICS(text, name) {
  const evs = parseICS(text);
  const existing = new Map(S.items.filter((i) => i.source === 'ics').map((i) => [i.source_ref, i]));
  const out = [];
  for (const e of evs) {
    const ref = `${e.uid}|${e.start.toISOString()}`;
    const cur = existing.get(ref) || {};
    out.push({ ...cur, kind: 'event', title: e.summary || 'Event', notes: cur.notes || e.description || '', location: e.location || '', start_at: e.start.toISOString(), end_at: e.end ? e.end.toISOString() : null, all_day: e.allDay, recur: e.recur || null, recur_skip: cur.recur_skip || [], recur_done: cur.recur_done || [], category_id: cur.category_id || guessCategory([e.summary, e.location, name].join(' '), S.cats), remind: cur.remind || (e.allDay ? [] : [30]), source: 'ics', source_ref: ref, checklist: cur.checklist || [], created_at: cur.created_at || Date.now() });
  }
  if (out.length) await store.putMany(COL, out);
  return out.length;
}

/* ---------------- Classroom ---------------- */
async function runClassroom(manual) {
  if (!google.token('classroom')) { if (manual) google.connect('classroom'); return; }
  if (manual) toast('Syncing Classroom…', 6000);
  try {
    const res = await CR.syncClassroom({ store, google, items: S.items, cats: S.cats });
    localStorage.setItem('docket.cr.last', Date.now());
    if (manual || res.added) toast(`Classroom: ${res.added} new, ${res.updated} updated${res.suggested ? `, ${res.suggested} possible tests` : ''}`);
  } catch (e) {
    toast(e.message || 'Classroom sync failed', 5000);
  }
}

/* ---------------- reminders (while open) ---------------- */
async function notify(title, body, tag) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) return reg.showNotification(title, { body, tag, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { url: location.href.split('#')[0] + '#/today' } });
      return new Notification(title, { body, tag, icon: 'icons/icon-192.png' });
    }
  } catch {}
  toast(`${title} · ${body}`, 6000);
}
function tickReminders() {
  const now = Date.now();
  const last = +(localStorage.getItem('docket.remind.last') || now - 6e4);
  const fired = JSON.parse(localStorage.getItem('docket.remind.fired') || '{}');
  const today = T.sod(new Date());
  for (const o of T.expand(S.items, T.addDays(today, -1), T.addDays(today, 9))) {
    if (o.done) continue;
    const base = o.it.all_day ? T.atTime(o.day, '08:00') : o.start;
    for (const m of o.it.remind || []) {
      const at = +base - m * 6e4, k = `${o.key}|${m}`;
      if (at > last && at <= now && !fired[k] && now - at < 15 * 6e4) {
        fired[k] = now;
        const when = m === 0 ? (o.it.all_day ? 'Today' : 'Now') : m >= 1440 ? `${T.fmtDay(o.day, new Date())}${o.it.all_day ? '' : ' at ' + T.fmtTime(o.start)}` : `At ${T.fmtTime(o.start)}`;
        notify(o.it.kind === 'test' ? `Test: ${o.it.title}` : o.it.kind === 'assignment' ? `Due: ${o.it.title}` : o.it.title, `${when}${o.it.location ? ' · ' + o.it.location : ''}`, k);
      }
    }
  }
  for (const k of Object.keys(fired)) if (now - fired[k] > 14 * 864e5) delete fired[k];
  localStorage.setItem('docket.remind.fired', JSON.stringify(fired));
  localStorage.setItem('docket.remind.last', String(now));
}

/* ---------------- boot ---------------- */
async function boot() {
  if (DEMO) useDatabase('hideaway-demo');
  const back = await google.handleRedirect();
  if (back && !back.ok && back.silent && back.purpose) { /* silent renew failed: user taps reconnect */ }
  if (!DEMO && google.renewIfNeeded('drive')) return;
  shell();
  if (!DEMO) await unlock({ title: 'Docket', icon: 'icons/icon-192.png', onReset: () => store.wipe() });
  if (DEMO) await seedDemo(store);
  await load();
  await drainInbox('docket', applyDocket);
  if (!DEMO) { try { await ensureLaundrySchedule(store); } catch {} await load(); }
  render();
  if (back && back.purpose === 'classroom' && back.ok) runClassroom(true);
  else if (back && !back.ok && back.error && back.error !== 'state') toast(back.error === 'access_denied' ? 'Google sign-in was cancelled or blocked' : 'Google needs you to sign in again');
  store.on(async (cols) => { await load(); if (cols.has('docket.items')) Push.scheduleSoon(() => S.items); if (!$('#sheet').classList.contains('show')) render(); else renderSide(route()); });
  if (!DEMO) { Push.scheduleSoon(() => S.items, 1500); setInterval(() => Push.schedule(S.items).catch(() => {}), 60 * 6e4); }
  sync.onState(() => { const r = route(); renderSide(r); renderTop(r); if (r.v === 'settings' && !$('#sheet').classList.contains('show')) render(); });
  if (!DEMO) {
    sync.auto(['docket', 'closet']);
    inbox.onState((st) => { if (st.last && st.last.length && st.status === 'idle') { toast(st.last.length === 1 ? `From Claude: ${st.last[0]}` : `From Claude: ${st.last.length} updates`, 4000); st.last = []; } if (route().v === 'settings' && !$('#sheet').classList.contains('show')) render(); });
    inbox.auto();
  }
  weather().then((w) => { S.wx = w; if (route().v === 'today') render(); }).catch(() => {});
  setInterval(() => { tickReminders(); const r = route(); if ((r.v === 'today' || r.v === 'cal') && !$('#sheet').classList.contains('show') && document.activeElement?.tagName !== 'INPUT') render(); }, 60e3);
  tickReminders();
  if (!DEMO && google.token('classroom')) { const last = +(localStorage.getItem('docket.cr.last') || 0); if (Date.now() - last > 3 * 36e5) runClassroom(false); }
  if ('serviceWorker' in navigator && !DEMO) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
