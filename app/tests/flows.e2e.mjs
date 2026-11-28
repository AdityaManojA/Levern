// End-to-end check of the things people actually do, in a real headless browser against the real app:
// first visit, adding a quest by typing a sentence, subtasks, finishing a quest and earning EXP, the data
// surviving a reload, importing a list from another app, and every screen opening without an error.
// Run: npm run test:flows   (set BROWSER_PATH to use another browser; exits 2 when there is none)
import { launch, reporter, sleep } from './e2e-harness.mjs';

const { check, done } = reporter();
let b;
try { b = await launch(); }
catch (e) { console.error(e.message); process.exit(e.code === 'no-browser' ? 2 : 1); }
const pad = n => String(n).padStart(2, '0');
const dayPlus = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const store = (p, code) => p.run(`const s = window.TaskFlow.store; ${code}`);

try {
  const p = await b.open('/');
  await sleep(600);

  // ---- first visit
  check('The app starts with no errors', b.errors.length === 0, b.errors.join(' | '));
  check('A new person sees the welcome screen', await p.run(`return document.querySelector('#onboard').classList.contains('open');`));
  check('A new person starts with no quests', (await store(p, `return s.getState().quests.length;`)) === 0);

  // ---- add a quest by typing a sentence
  await p.go('#/quests');
  await p.click('[data-act="add"]');
  await p.until(`document.querySelector('#sheet').classList.contains('open')`, { what: 'the add sheet to open' });
  await p.run(`const i = document.querySelector('#sheet input[name=title]'); i.focus(); i.value = 'Call mum tomorrow at 6pm'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1;`);
  await p.until(`/tomorrow/i.test(document.querySelector('#sheet [data-chips]').innerText)`, { what: 'the date to be picked up from the words' });
  check('The date and time are picked up from the words as you type', /6\s?pm/i.test(await p.text('#sheet [data-chips]')));
  await p.run(`document.querySelector('#sheet form').requestSubmit(); return 1;`);
  await p.until(`window.TaskFlow.store.getState().quests.length === 1`, { what: 'the quest to be saved' });
  const q = await store(p, `const q = s.getState().quests[0]; return { id: q.id, title: q.title, due: q.due, time: q.time, done: q.done };`);
  check('The quest is saved with a clean title, tomorrow, 18:00', q.title === 'Call mum' && q.due === dayPlus(1) && q.time === '18:00', JSON.stringify(q));
  check('The add sheet closes after saving', !(await p.run(`return document.querySelector('#sheet').classList.contains('open');`)));
  await p.click('[data-act="filter"]', 'All');
  await p.until(`!!document.querySelector('#qlist .q')`, { what: 'the quest to appear in the list' });
  check('The quest shows in the list with its date', /Call mum/.test(await p.text('#qlist')) && /Tomorrow/.test(await p.text('#qlist')));

  // ---- subtasks (ticking one used to throw before the sound and message: a function was never imported)
  await store(p, `s.addSubtask(${JSON.stringify(q.id)}, 'Find her number'); return 1;`);
  await p.click(`[data-act="expand"][data-id="${q.id}"]`);
  await p.until(`!!document.querySelector('[data-act="sub-toggle"]')`, { what: 'the subtask to show' });
  const before = b.errors.length;
  await p.click('[data-act="sub-toggle"]');
  await sleep(400);
  check('Ticking a subtask marks it done', await store(p, `return s.getState().quests[0].subtasks[0].done;`));
  check('Ticking a subtask raises no error and says so', b.errors.length === before && /Subtask complete/.test(await p.text('#toast')), b.errors.slice(before).join(' | '));

  // ---- open the quest, then finish it
  await p.go('#/quest/' + q.id);
  check('The quest opens on its own screen', /Call mum|Edit quest/.test(await p.text()) && /Tomorrow/.test(await p.text()));
  await p.go('#/quests');
  await p.click('[data-act="filter"]', 'All');
  await p.until(`!!document.querySelector('#qlist [data-act="toggle"]')`);
  await p.click(`#qlist [data-act="toggle"][data-id="${q.id}"]`);
  await p.until(`window.TaskFlow.store.getState().history.length === 1`, { what: 'the quest to be finished' });
  const after = await store(p, `const st = s.getState(); return { done: st.quests.find(x => x.id === ${JSON.stringify(q.id)})?.done ?? true, history: st.history.length };`);
  check('Finishing a quest records it', after.history === 1 && after.done === true, JSON.stringify(after));
  await sleep(1800);   // the celebration clears
  await p.go('#/stats');
  const stats = await p.text();
  check('Stats show one quest done and some EXP', /Quests done 1\b/.test(stats) && !/EXP 0 \+0 today/.test(stats), stats.slice(0, 120));

  // ---- it is still there after a reload
  await p.reload();
  const kept = await store(p, `const st = s.getState(); return { quests: st.quests.length, history: st.history.length };`);
  check('Everything survives a reload', kept.history === 1 && kept.quests >= 1, JSON.stringify(kept));

  // ---- import from another app (a Todoist export), through the real file picker and its confirmation
  await p.go('#/settings');
  await p.until(`!!document.querySelector('input[data-change="import-quests"]')`, { what: 'the import option in Settings' });
  const csv = 'TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE\\ntask,Paint the fence,Two coats,1,1,,,,en,\\ntask,Buy paint,,4,2,,,,en,\\ntask,Renew passport,,2,1,,,next week,en,\\n';
  await p.run(`const i = document.querySelector('input[data-change="import-quests"]'); const dt = new DataTransfer(); dt.items.add(new File(["${csv}"], 'todoist.csv', { type: 'text/csv' })); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
  await p.until(`document.querySelector('#dialog').open`, { what: 'the import confirmation' });
  check('Import asks before adding, and says how many', /Add 2 quests from this Todoist/.test(await p.text('#dialog')), await p.text('#dialog'));
  await p.click('#dialog button[value="yes"]');
  await p.until(`window.TaskFlow.store.getState().quests.some(q => q.title === 'Paint the fence')`, { what: 'the imported quests' });
  const imp = await store(p, `const q = s.getState().quests.find(x => x.title === 'Paint the fence'); return { tier: q.tier, notes: q.notes, subs: q.subtasks.map(x => x.title), other: !!s.getState().quests.find(x => x.title === 'Renew passport' && x.due) };`);
  check('Imported quests keep priority, notes, subtasks and dates', imp.tier === 0 && imp.notes === 'Two coats' && imp.subs.join() === 'Buy paint' && imp.other, JSON.stringify(imp));
  await p.run(`const i = document.querySelector('input[data-change="import-quests"]'); const dt = new DataTransfer(); dt.items.add(new File(["${csv}"], 'todoist.csv', { type: 'text/csv' })); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
  await p.until(`/already in Levern/.test(document.querySelector('#toast').innerText)`, { what: 'the "already here" message' });
  check('Importing the same file again adds nothing', (await store(p, `return s.getState().quests.filter(q => q.title === 'Paint the fence').length;`)) === 1);

  // ---- every screen opens
  const screens = { '#/home': /Up next|quests/i, '#/quests': /Quests/, '#/calendar': /Calendar/, '#/focus': /Focus/, '#/stats': /Stats/, '#/settings': /Settings/, '#/leaderboard': /Leaderboard/, '#/whatsnew': /./,
    '#/friends': /Friends & guilds/, '#/plus': /Plus/, '#/admin': /Admin/, '#/profile/me': /./ };
  const errBefore = b.errors.length, bad = [];
  for (const [hash, expect] of Object.entries(screens)) { await p.go(hash); if (!expect.test(await p.text())) bad.push(hash); }
  check('Every screen opens and shows its content', bad.length === 0, bad.join(', '));
  check('No screen raises an error', b.errors.length === errBefore, b.errors.slice(errBefore).join(' | '));
  await p.go('#/friends');
  check('Friends, Plus and Admin say plainly when the server for them is not on', /Not available yet/.test(await p.text()) && (await p.go('#/admin'), /Not available/.test(await p.text())));
  await p.go('#/nonsense');
  check('An unknown address falls back to Home', /Up next|quests/i.test(await p.text()));
} catch (e) {
  check('The run finished', false, e.message);
} finally {
  b.close();
}
process.exit(done());
