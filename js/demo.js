// Sample data for the ?demo preview only (its own database; never real data).
import { sod, addDays } from '../kit/time.js';
export async function seedDemo(store) {
  if ((await store.all('docket.items')).length) return;
  const t = sod(new Date());
  const at = (d, h, m = 0) => { const x = addDays(t, d); x.setHours(h, m, 0, 0); return x.toISOString(); };
  const base = { notes: '', recur: null, recur_skip: [], recur_done: [], checklist: [], location: '', course: '', url: '', remind: [], done: false, all_day: false, source: 'manual', created_at: Date.now() };
  const dow = t.getDay();
  const next = (wd) => (wd - dow + 7) % 7;
  await store.putMany('docket.items', [
    { ...base, kind: 'event', title: 'Karate', category_id: 'cat-karate', start_at: at(-14 + next(2), 18), end_at: at(-14 + next(2), 19, 15), recur: { freq: 'weekly', interval: 1, days: [2, 4] }, location: 'Dojo', remind: [60] },
    { ...base, kind: 'event', title: 'Tabla lesson', category_id: 'cat-tabla', start_at: at(-7 + next(6), 11), end_at: at(-7 + next(6), 12), recur: { freq: 'weekly', interval: 1, days: [6] }, notes: 'Practice teentaal kaida before class', remind: [30] },
    { ...base, kind: 'event', title: 'DECA chapter meeting', category_id: 'cat-deca', start_at: at(2, 15, 45), end_at: at(2, 16, 45), location: 'Room 214' },
    { ...base, kind: 'test', title: 'AP Chemistry unit test', category_id: 'cat-school', course: 'AP Chemistry', start_at: at(3, 8), remind: [4320, 1440], priority: 2, notes: 'Stoichiometry, limiting reagents, percent yield', source: 'jarvis' },
    { ...base, kind: 'assignment', title: 'English essay draft', category_id: 'cat-school', course: 'English 2 Honors', start_at: at(1, 23, 59), remind: [1440, 180], source: 'classroom' },
    { ...base, kind: 'assignment', title: 'Pre-calc problem set 6.2', category_id: 'cat-school', course: 'Pre-Calculus', start_at: at(0, 23, 59), remind: [180], source: 'classroom' },
    { ...base, kind: 'event', title: 'Portal call prep', category_id: 'cat-work', start_at: at(0, 16, 30), end_at: at(0, 17, 15) },
    { ...base, kind: 'event', title: 'Family dinner', category_id: 'cat-family', start_at: at(0, 19), end_at: at(0, 20, 15) },
    { ...base, kind: 'task', title: 'Pick up poster board', category_id: 'cat-personal', start_at: null },
    { ...base, kind: 'task', title: 'Email photography club officers', category_id: 'cat-clubs', start_at: at(1, 17), remind: [0] },
    { ...base, kind: 'event', title: 'DECA districts', category_id: 'cat-deca', start_at: at(9, 0), all_day: true, dress: 'business' },
    { ...base, kind: 'event', title: 'Gym', category_id: 'cat-fitness', start_at: at(1, 7), end_at: at(1, 8) },
    { ...base, kind: 'note', title: 'SEOR research ideas', category_id: 'cat-deca', start_at: null, notes: 'Survey questions on game-day experience' },
  ]);
}
