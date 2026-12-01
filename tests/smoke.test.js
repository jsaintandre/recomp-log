// Smoke tests for the Recomp training log. They load the real index.html in
// Chromium and check the things that would cost data if an update broke them:
// the app loads, a logged set survives a reload, a backup restores cleanly,
// the app opens offline, and the comeback ramp and body check-ins work.
//
// Run with: npm test   (needs Chromium: npx playwright install chromium)

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
let server, base, browser;

before(async () => {
  server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://localhost:' + server.address().port + '/';
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((r) => server.close(r));
});

// A fresh phone-sized context with its own storage. Web fonts are stubbed so the
// tests never depend on the network.
async function open(opts = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true, timezoneId: 'America/Denver', locale: 'en-US' });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (opts.time) await page.clock.install({ time: opts.time });
  await page.goto(base);
  await page.locator('.wordmark').waitFor();
  return { context, page, errors };
}

async function sheetButton(page, label) {
  await page.locator('#sheetActions .btn', { hasText: label }).click();
}

// Finish the workout. A fresh context has never been backed up, so the app asks
// for a backup right after; check that it does, then say not now.
async function finishWorkout(page) {
  await page.locator('#btnFinish').click();
  await sheetButton(page, 'Save to log and reset');
  await page.locator('#sheetTitle', { hasText: 'Back up your log' }).waitFor();
  await sheetButton(page, 'Not now');
  await page.locator('#sheet').waitFor({ state: 'hidden' }).catch(() => {});
}

async function logOneSet(page) {
  await page.locator('[data-act="tab"][data-tab="A"]').click();
  const set = page.locator('[data-act="set-toggle"][data-ex="a1"][data-i="0"]');
  await set.click();
  assert.equal(await set.getAttribute('aria-pressed'), 'true');
  await finishWorkout(page);
}

test('loads, logs a set, and keeps it after a reload', async () => {
  const { context, page, errors } = await open();
  await logOneSet(page);
  await page.reload();
  await page.locator('#navLog').click();
  const sessions = page.locator('.sess');
  assert.equal(await sessions.count(), 1);
  assert.match(await sessions.first().innerText(), /Day A/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a backup restores the log and check-ins after erasing everything', async () => {
  const { context, page, errors } = await open();
  await logOneSet(page);

  await page.locator('#navLog').click();
  await page.locator('.sec-head [data-act="body-add"]').click();
  await page.fill('#ck-bw', '185.4');
  await page.fill('#ck-waist', '36');
  await sheetButton(page, 'Save check-in');
  assert.match(await page.locator('.body-sec[aria-label="Body"]').innerText(), /185\.4/);

  await page.locator('#navSet').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.data-acts [data-act="backup"]').click()]);
  const file = await download.path();
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(data.app, 'recomp-log');
  assert.equal(data.sessions.length, 1);
  assert.equal(data.measures.length, 1);
  assert.equal(data.measures[0].bw, 185.4);

  await page.locator('[data-act="erase"]').click();
  await sheetButton(page, 'Erase everything');
  await page.locator('#navLog').click();
  assert.equal(await page.locator('.sess').count(), 0);
  assert.equal(await page.locator('.ck-row').count(), 0);

  await page.locator('#restoreInput').setInputFiles(file);
  // The file is read asynchronously, so wait for the restore sheet itself.
  await page.locator('#sheetTitle', { hasText: 'Restore backup' }).waitFor();
  assert.match(await page.locator('#sheetBody').innerText(), /1 logged workout and 1 check-in/);
  await sheetButton(page, 'Restore');
  assert.equal(await page.locator('.sess').count(), 1);
  assert.match(await page.locator('.ck-list').innerText(), /185\.4 lb · 36 in waist/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('opens with no connection after the first visit', async () => {
  const { context, page, errors } = await open();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await page.locator('.wordmark').waitFor();
  assert.ok(await page.locator('[data-act="set-toggle"]').count() > 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the comeback ramp starts light and steps back up each week', async () => {
  const start = new Date('2026-11-23T09:00:00-07:00');
  const { context, page, errors } = await open({ time: start });
  const squat = page.locator('#wt-a1');
  assert.equal(await squat.inputValue(), '205');

  await page.locator('.banner [data-act="ramp-open"]').click();
  assert.match(await page.locator('#rampPrev').innerText(), /205 → 145 lb/);
  await sheetButton(page, 'Start the ramp today');
  assert.equal(await squat.inputValue(), '145');
  assert.match(await page.locator('.phase').innerText(), /Comeback week 1 of 3: 70%/);
  await page.locator('[data-act="tab"][data-tab="B"]').click();
  assert.equal(await page.locator('#wt-b1').inputValue(), '170');
  await page.locator('[data-act="tab"][data-tab="A"]').click();

  const atDay = async (n) => { await page.clock.setSystemTime(new Date(start.getTime() + n * 864e5)); await page.reload(); await page.locator('.wordmark').waitFor(); };

  await atDay(7);
  const bump = page.locator('#cue-a1 [data-act="apply-ramp"]');
  assert.equal(await bump.innerText(), 'Go to 165 lb');
  await bump.click();
  assert.equal(await squat.inputValue(), '165');

  await atDay(21);
  assert.equal(await bump.innerText(), 'Go to 205 lb');
  assert.match(await page.locator('#cue-a1').innerText(), /ramp done/);

  await atDay(28);
  assert.equal(await page.locator('#cue-a1 [data-act="apply-ramp"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('switches between programs and shares weights for the same lift', async () => {
  const { context, page, errors } = await open();
  await page.locator('[data-act="tab"][data-tab="A"]').click();
  await page.fill('#wt-a1', '225');
  await page.locator('#wt-a1').press('Enter');

  await page.locator('#navSet').click();
  await page.locator('[data-act="program"][data-id="lifetime"]').click();
  await page.locator('[data-act="view"][data-view="workout"]').first().click();
  assert.equal((await page.locator('#tabs .tab-big').allInnerTexts()).join(' '), 'Mon Tue Thu Fri Easy');
  assert.match(await page.locator('.day-head h2').innerText(), /Mon\s+Upper strength/i);
  assert.match(await page.locator('#ex-lt_bench h3').innerText(), /Barbell bench press/);

  await page.locator('[data-act="tab"][data-tab="L1"]').click();
  assert.equal(await page.locator('#wt-a1').inputValue(), '225');

  await page.reload();
  assert.equal((await page.locator('#tabs .tab-big').allInnerTexts()).length, 5);

  await page.locator('#navSet').click();
  await page.locator('[data-act="program"][data-id="recomp"]').click();
  await page.locator('[data-act="view"][data-view="workout"]').first().click();
  assert.equal((await page.locator('#tabs .tab-big').allInnerTexts()).join(' '), 'A B C 12-3-30');
  await page.locator('[data-act="tab"][data-tab="A"]').click();
  assert.match(await page.locator('#ex-a1 h3').innerText(), /Back squat/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('an easy day logs the activity and mobility work', async () => {
  const { context, page, errors } = await open();
  await page.locator('#navSet').click();
  await page.locator('[data-act="program"][data-id="lifetime"]').click();
  await page.locator('[data-act="view"][data-view="workout"]').first().click();
  await page.locator('[data-act="tab"][data-tab="cardio"]').click();
  await page.locator('[data-act="easy-act"][data-k="swim"]').click();
  await page.locator('[data-act="mob-toggle"][data-k="m1"]').click();
  await page.locator('[data-act="mob-toggle"][data-k="m2"]').click();
  assert.equal(await page.locator('#progN').innerText(), '2/8');
  await finishWorkout(page);
  await page.locator('#navLog').click();
  const sess = page.locator('.sess').first();
  assert.match(await sess.innerText(), /Easy day · swim/);
  assert.match(await sess.innerText(), /2 stretches/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a log saved before programs existed still opens on Recomp', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await context.addInitScript(() => {
    if (localStorage.getItem('recomp-training-log.v1')) return;
    localStorage.setItem('recomp-training-log.v1', JSON.stringify({
      S: { v: 1, program: { A: [{ id: 'a1', name: 'Back squat', kind: 'barbell', sets: 3, min: 5, max: 8, rest: 180, inc: 10 }], B: [], C: [] }, weights: { a1: 185 }, days: {}, settings: { introSeen: true } },
      sessions: [{ id: 's1', type: 'lift', day: 'A', date: '2026-11-20', startedAt: 1, endedAt: 2, ex: [{ id: 'a1', name: 'Back squat', kind: 'barbell', w: 185, sets: [{ r: 5, d: true }] }] }]
    }));
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  assert.equal((await page.locator('#tabs .tab-big').allInnerTexts()).join(' '), 'A B C 12-3-30');
  await page.locator('#navSet').click();
  await page.locator('[data-act="program"][data-id="lifetime"]').click();
  await page.locator('[data-act="view"][data-view="workout"]').first().click();
  await page.locator('[data-act="tab"][data-tab="L1"]').click();
  assert.equal(await page.locator('#wt-a1').inputValue(), '185');
  assert.match(await page.locator('#ex-a1 .last').innerText(), /185 × 5/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a new version of the page shows on the next launch', async () => {
  const { context, page, errors } = await open();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  // Serve a changed page, as if a new version had just been deployed.
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace('<span class="wordmark">Recomp</span>', '<span class="wordmark">Recomp v-next</span>');
  await context.route(base, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
  await page.reload();
  assert.equal(await page.locator('.wordmark').innerText(), 'RECOMP V-NEXT');
  await context.unroute(base);
  await context.setOffline(true);
  await page.reload();
  assert.match(await page.locator('.wordmark').innerText(), /RECOMP/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a lift tile opens its progress chart', async () => {
  const { context, page, errors } = await open();
  await logOneSet(page);
  await page.locator('#navLog').click();
  await page.locator('[data-act="chart"][data-key="lift:a1"]').click();
  await page.locator('#sheetTitle', { hasText: 'Progress' }).waitFor();
  assert.equal(await page.locator('#sheetBody svg').count(), 1);
  assert.match(await page.locator('#sheetBody .ch-stats').innerText(), /start/i);
  await page.locator('#chartPick').selectOption('body:waist');
  assert.match(await page.locator('#sheetBody').innerText(), /Nothing logged for Waist/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('an exercise swap lasts for the day, logs, and can be kept', async () => {
  const { context, page, errors } = await open();
  await page.locator('[data-act="tab"][data-tab="A"]').click();
  await page.locator('[data-act="swap-open"][data-ex="a1"]').click();
  await page.locator('[data-sheet="alt:alt_hack"]').click();
  await page.locator('#ex-alt_hack').waitFor();
  assert.equal(await page.locator('#ex-a1').count(), 0);
  assert.equal(await page.locator('#wt-alt_hack').inputValue(), '140');
  assert.match(await page.locator('#ex-alt_hack').innerText(), /instead of Back squat/);
  await page.locator('[data-act="set-toggle"][data-ex="alt_hack"][data-i="0"]').click();
  await finishWorkout(page);
  // The swap was for today only: the next Day A is back to the squat.
  await page.locator('[data-act="tab"][data-tab="A"]').click();
  await page.locator('#ex-a1').waitFor();
  const logged = await page.evaluate(() => JSON.parse(localStorage.getItem('recomp-training-log.v1')).sessions[0].ex[0]);
  assert.equal(logged.id, 'alt_hack');
  assert.equal(logged.swapOf, 'a1');

  await page.locator('[data-act="swap-open"][data-ex="a1"]').click();
  await page.locator('[data-sheet="alt:alt_hack"]').click();
  await page.locator('[data-act="swap-open"][data-ex="alt_hack"]').click();
  await sheetButton(page, 'Keep Hack squat in the program');
  await page.reload();
  await page.locator('[data-act="tab"][data-tab="A"]').click();
  await page.locator('#ex-alt_hack').waitFor();
  assert.equal(await page.locator('#ex-alt_hack').innerText().then((t) => /instead of/.test(t)), false);
  assert.deepEqual(errors, []);
  await context.close();
});

// A 2x2 red PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');

test('a check-in keeps extra measurements and a photo, and backs them up', async () => {
  const { context, page, errors } = await open();
  await page.locator('#navLog').click();
  await page.locator('.sec-head [data-act="body-add"]').click();
  await page.fill('#ck-bw', '186');
  await page.locator('details.more summary').click();
  await page.fill('#ck-bf', '21.5');
  await page.locator('#ckPh-front').setInputFiles({ name: 'front.png', mimeType: 'image/png', buffer: PNG });
  await page.locator('#ckPv-front img').waitFor();
  await sheetButton(page, 'Save check-in');
  await page.locator('.body-sec[aria-label="Progress photos"] img').waitFor();
  assert.match(await page.locator('.body-sec[aria-label="Body"]').innerText(), /21\.5/);

  await page.locator('#navSet').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.data-acts [data-act="backup"]').click()]);
  const data = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.equal(data.measures[0].bf, 21.5);
  assert.equal(data.photos.length, 1);
  assert.match(data.photos[0].data, /^data:image\/jpeg;base64,/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('an automatic snapshot brings back a log after erasing everything', async () => {
  const { context, page, errors } = await open();
  await logOneSet(page);
  await page.locator('#navSet').click();
  await page.locator('[data-act="erase"]').click();
  await sheetButton(page, 'Erase everything');
  // The snapshot is written to IndexedDB in the background.
  await page.waitForFunction(() => new Promise((ok) => {
    const r = indexedDB.open('recomp-log');
    r.onsuccess = () => { const g = r.result.transaction('snaps').objectStore('snaps').getAll(); g.onsuccess = () => ok(g.result.some((x) => x.reason === 'before erasing everything')); };
  }));
  await page.locator('#navSet').click();
  await page.locator('[data-act="snaps"]').click();
  const key = await page.locator('#sheetBody .swap-row', { hasText: 'before erasing everything' }).getAttribute('data-sheet');
  const row = page.locator('#sheetBody [data-sheet="' + key + '"]');
  await row.click();
  assert.match(await row.innerText(), /Tap again/);
  await row.click();
  await page.locator('#navLog').click();
  assert.equal(await page.locator('.sess').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a saved Life Time program gets the plank on both upper days, once', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await context.addInitScript(() => {
    if (localStorage.getItem('recomp-training-log.v1')) return;
    const curl = { id: 'b5', name: 'Incline dumbbell curl', kind: 'dumbbell', sets: 2, min: 10, max: 15, rest: 60, inc: 5 };
    localStorage.setItem('recomp-training-log.v1', JSON.stringify({
      S: { v: 1, active: 'lifetime', program: { U1: [curl], U2: [curl] }, weights: {}, days: {}, settings: { introSeen: true } }
    }));
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await page.locator('[data-act="tab"][data-tab="U1"]').click();
  assert.match(await page.locator('#ex-a6 h3').innerText(), /Plank/);
  await page.locator('[data-act="tab"][data-tab="U2"]').click();
  assert.match(await page.locator('#ex-a6 h3').innerText(), /Plank/);
  assert.equal(await page.locator('[id="ex-a6"]').count(), 1);

  // Remove it from Mon in the editor; a reload must not bring it back.
  await page.locator('[data-act="tab"][data-tab="U1"]').click();
  await page.locator('[data-act="ex-edit"][data-ex="a6"]').click();
  await page.locator('[data-sheet="remove"]').click();
  await page.locator('[data-sheet="remove"]', { hasText: 'Tap again' }).click();
  await page.locator('#ex-a6').waitFor({ state: 'detached' });
  await page.reload();
  await page.locator('[data-act="tab"][data-tab="U1"]').click();
  assert.equal(await page.locator('#ex-a6').count(), 0);
  await page.locator('[data-act="tab"][data-tab="U2"]').click();
  assert.equal(await page.locator('#ex-a6').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('adds, customizes, replaces and deletes exercises', async () => {
  const { context, page, errors } = await open();
  const prog = () => page.locator('section.ex').evaluateAll((els) => els.map((e) => e.id));
  const before = await prog();

  // Cancelling an add leaves the day as it was.
  await page.locator('[data-act="ex-add"]').click();
  await sheetButton(page, 'Cancel');
  assert.deepEqual(await prog(), before);

  // A name is required for your own exercise.
  await page.locator('[data-act="ex-add"]').click();
  await sheetButton(page, 'Add to Day A');
  assert.ok(await page.locator('#sheet').isVisible());
  assert.match(await page.locator('#edPickHelp').textContent(), /name/);

  // Your own timed exercise: seconds instead of reps, no weight.
  await page.fill('#edName', 'Side plank');
  await page.selectOption('#edKind', 'time');
  assert.equal(await page.locator('#edMinLab').textContent(), 'Seconds, low');
  assert.ok(await page.locator('#edWtWrap').isHidden());
  await page.fill('#edSets', '2');
  await page.fill('#edMin', '20');
  await page.fill('#edMax', '40');
  await sheetButton(page, 'Add to Day A');
  const card = page.locator('section.ex', { hasText: 'Side plank' });
  await card.waitFor();
  assert.match(await card.locator('.ex-spec').textContent(), /2 × 20–40 sec/);

  // Pick one from the list, with a starting weight.
  await page.locator('[data-act="ex-add"]').click();
  await page.selectOption('#edPick', 'alt_cablelat');
  assert.equal(await page.inputValue('#edName'), 'Cable lateral raise');
  await page.fill('#edWt', '15');
  await sheetButton(page, 'Add to Day A');
  await page.locator('#ex-alt_cablelat').waitFor();
  assert.equal(await page.inputValue('#wt-alt_cablelat'), '15');

  // Replace the squat with the hack squat, then undo.
  await page.locator('[data-act="ex-edit"][data-ex="a1"]').click();
  await page.selectOption('#edPick', 'alt_hack');
  await sheetButton(page, 'Save changes');
  await page.locator('#ex-alt_hack').waitFor();
  assert.equal(await page.locator('#ex-a1').count(), 0);
  await page.locator('#toastUndo').click();
  await page.locator('#ex-a1').waitFor();

  // Renaming keeps the same lift.
  await page.locator('[data-act="ex-edit"][data-ex="a2"]').click();
  await page.fill('#edName', 'DB bench');
  await sheetButton(page, 'Save changes');
  await page.locator('#ex-a2 h3', { hasText: 'DB bench' }).waitFor();

  // Delete, and it stays deleted after a reload.
  await card.locator('[data-act="ex-edit"]').click();
  await page.locator('[data-sheet="remove"]').click();
  await page.locator('[data-sheet="remove"]', { hasText: 'Tap again' }).click();
  await card.waitFor({ state: 'detached' });
  await page.reload();
  await page.locator('.wordmark').waitFor();
  assert.equal(await page.locator('section.ex', { hasText: 'Side plank' }).count(), 0);
  assert.equal(await page.locator('#ex-alt_cablelat').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('supersets, copying to other days, easy-day exercises and daily suggestions', async () => {
  const { context, page, errors } = await open();

  // Superset the deadlift with the lateral raise: no rest between them.
  await page.locator('[data-act="ex-edit"][data-ex="a4"]').click();
  await page.check('#edSs');
  await sheetButton(page, 'Save changes');
  await page.locator('#ex-a4 .ss-tag').waitFor();
  await page.locator('#ex-a4 .set-check').first().click();
  assert.ok(await page.locator('#rest').isHidden());
  await page.locator('#ex-a5 .set-check').first().click();
  assert.ok(await page.locator('#rest').isVisible());

  // Cardio and suggestions sit at the end of the day and are logged.
  await page.locator('[data-act="extra-toggle"][data-day="A"][data-k="cardio"]').click();
  assert.equal(await page.locator('[data-act="extra-toggle"][data-k="cardio"]').getAttribute('aria-pressed'), 'true');

  // Add one exercise to Day A, Day B and the cardio day in one go.
  await page.locator('[data-act="ex-add"]').click();
  await page.selectOption('#edPick', 'alt_deadbug');
  await page.check('[data-copy="B"]');
  await page.check('[data-copy="cardio"]');
  await sheetButton(page, 'Add to Day A');
  await page.locator('#ex-alt_deadbug').waitFor();

  await page.locator('[data-act="tab"][data-tab="cardio"]').click();
  await page.locator('#ex-alt_deadbug .set-check').first().click();
  await page.locator('[data-act="extra-toggle"][data-day="cardio"][data-k="steps"]').click();
  await finishWorkout(page);
  const last = await page.evaluate(() => JSON.parse(localStorage.getItem('recomp-training-log.v1')).sessions.slice(-1)[0]);
  assert.equal(last.type, 'cardio');
  assert.equal(last.ex[0].id, 'alt_deadbug');
  assert.deepEqual(last.extra, ['steps']);

  await page.reload();
  await page.locator('.wordmark').waitFor();
  await page.locator('[data-act="tab"][data-tab="B"]').click();
  assert.equal(await page.locator('#ex-alt_deadbug').count(), 1);
  await page.locator('[data-act="tab"][data-tab="C"]').click();
  assert.equal(await page.locator('#ex-alt_deadbug').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a lift the person already added under the same name is not added twice', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await context.addInitScript(() => {
    if (localStorage.getItem('recomp-training-log.v1')) return;
    const own = { id: 'u1own', name: 'Planks', kind: 'bodyweight', sets: 2, min: 1, max: 40, rest: 90, inc: 5 };
    const curl = { id: 'b5', name: 'Incline dumbbell curl', kind: 'dumbbell', sets: 2, min: 10, max: 15, rest: 60, inc: 5 };
    localStorage.setItem('recomp-training-log.v1', JSON.stringify({
      S: { v: 1, active: 'lifetime', program: { U1: [curl, own], U2: [curl] }, weights: {}, days: {}, settings: { introSeen: true } }
    }));
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await page.locator('[data-act="tab"][data-tab="U1"]').click();
  assert.equal(await page.locator('#ex-u1own').count(), 1);
  assert.equal(await page.locator('#ex-a6').count(), 0);
  await page.locator('[data-act="tab"][data-tab="U2"]').click();
  assert.equal(await page.locator('#ex-a6').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the CSV export includes the day\'s checklist', async () => {
  const { context, page, errors } = await open();
  await page.locator('[data-act="tab"][data-tab="A"]').click();
  await page.locator('[data-act="set-toggle"][data-ex="a1"][data-i="0"]').click();
  await page.locator('[data-act="extra-toggle"][data-day="A"][data-k="cardio"]').click();
  await page.locator('[data-act="extra-toggle"][data-day="A"][data-k="protein"]').click();
  await finishWorkout(page);
  await page.locator('[data-act="view"][data-view="settings"]').first().click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.data-acts [data-act="csv"]').click()]);
  const rows = fs.readFileSync(await download.path(), 'utf8').split('\n');
  const check = rows.filter((r) => /Checklist: /.test(r));
  assert.equal(check.length, 5);
  assert.ok(check.some((r) => /Checklist: Cardio,,,,yes/.test(r)));
  assert.ok(check.some((r) => /Checklist: Protein,,,,yes/.test(r)));
  assert.ok(check.some((r) => /Checklist: Sleep,,,,no/.test(r)));
  assert.deepEqual(errors, []);
  await context.close();
});
