// Grooveby tests. Run:  node tests/run.js        (all)
//                       node tests/run.js import  (only tests with "import" in the name)
// Uses pretend records, a pretend Discogs and a pretend Firebase. Nothing real is read or changed.
const fs = require('fs'), path = require('path'), assert = require('assert'), crypto = require('crypto');
let pw; try { pw = require('playwright'); } catch (e) { pw = require(path.join(require('child_process').execSync('npm root -g').toString().trim(), 'playwright')); }
const ROOT = path.join(__dirname, '..'), URL0 = 'https://grooveby.test/', DAY = 864e5;
const FAKE = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
const HTML = fs.readFileSync(process.env.APP || path.join(ROOT, 'index.html'), 'utf8');
const tests = [], test = (name, opts, fn) => tests.push(typeof opts == 'function' ? { name, opts: {}, fn: opts } : { name, opts, fn });
const { equal, deepEqual, ok, match } = assert.strict;

// ---------- pretend data ----------
const rec = (i, x) => ({ id: String(i), artist: 'Artist ' + i, title: 'Album ' + i, label: 'Test Label', format: 'Vinyl', year: 1970 + i % 40, country: 'Ireland', added: '2020-01-01T00:00:00.000Z', genres: ['Rock'], styles: [], cover: 'none', tracks: [], credits: [{ n: 'Pat Example', id: 9, ro: ['Guitar'] }], cx: 1, media: '', sleeve: '', notes: '', plays: [], about: { t: Date.now(), wiki: { x: 'Text.', u: 'https://en.wikipedia.org/wiki/X', l: 'en' } }, ...x });
const many = (n, x) => Array.from({ length: n }, (_, i) => rec(i + 1, x));
const csv = ids => 'Catalog#,Artist,Title,Label,Format,Rating,Released,release_id,CollectionFolder,Date Added,Collection Media Condition,Collection Sleeve Condition,Collection Notes\n' +
  ids.map(i => `C${i},"Artist, ${i}","Album ""${i}""",Label,LP,,1980,${i},All,2021-05-05 10:00:00,Very Good Plus (VG+),Very Good (VG),`).join('\n') + '\n';
const release = id => ({ id, title: 'Album ' + id, artists: [{ name: 'Artist ' + id, id: 5 }], labels: [{ name: 'Test Label' }], year: 1985, country: 'Ireland', genres: ['Rock'], styles: [], images: [], tracklist: [{ position: 'A1', title: 'Song One', duration: '3:00' }], extraartists: [{ id: 9, name: 'Pat Example', role: 'Guitar' }] });
const ME = { uid: 'me', email: 'tester@example.com', displayName: 'Test Person' };
const online = (P = {}, more = {}) => ({ 'users/me': { name: 'Test Person', username: 'tester', vis: 'friends', ...P }, ...more });
const cloud = (list, who = 'me', col = 'recs') => Object.fromEntries(list.map(r => [`users/${who}/${col}/${r.id}`, { id: r.id, d: JSON.stringify(r), upd: 1 }]));

// ---------- helpers ----------
async function open(browser, o) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true, viewport: o.phone ? { width: 390, height: 844 } : { width: 1200, height: 850 }, hasTouch: !!o.phone, isMobile: !!o.phone });
  const errors = [], unexpected = [];
  await ctx.route('**/*', r => {
    const u = new URL(r.request().url()), json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(x) });
    if (u.origin + '/' == URL0) { if (u.pathname == '/') return r.fulfill({ contentType: 'text/html; charset=utf-8', body: HTML }); const f = path.join(ROOT, path.normalize(u.pathname)); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); }
    if (u.pathname.includes('/firebasejs/')) return r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: /firebase-app\.js/.test(u.pathname) ? FAKE : `export * from '${u.origin}${u.pathname.replace(/firebase-\w+\.js/, 'firebase-app.js')}';` });
    if (u.host == 'api.discogs.com') {
      if (o.discogsDown) return json({}, 500);
      if (o.discogs) return json(o.discogs(u.pathname));
      let m; if (m = u.pathname.match(/^\/releases\/(\d+)$/)) return json(release(+m[1]));
      if (u.pathname == '/database/search') return json({ results: [{ id: 501, title: 'Artist 501 - Album 501', year: '1985', country: 'Ireland', thumb: '', format: ['Vinyl', 'LP'], label: ['Test Label'], catno: 'T1' }], pagination: { items: 1, pages: 1 } });
      if (u.pathname == '/artists/9') return json({ id: 9, name: 'Pat Example', profile: 'Pat Example is a pretend guitarist.', urls: [], images: [] });
      return json({}, 404);
    }
    if (/wikipedia|wikidata|musicbrainz|itunes|mymemory|generativelanguage|coverartarchive|jsdelivr|gstatic|googleapis|googleusercontent/.test(u.host)) return json({}, 404);
    unexpected.push(u.href); return json({}, 404);
  });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', e => errors.push(String(e && e.stack || e).slice(0, 300)));
  p.on('dialog', d => d.accept());
  const ls = { welcomed: '1', siN: '1', ...(o.fresh ? {} : { gsDone: '1' }), ...(o.recs ? { vinyl: JSON.stringify(o.recs) } : {}), ...(o.wants ? { wants: JSON.stringify(o.wants) } : {}), ...(o.docs ? { fbUid: 'me' } : {}), ...o.ls };
  if (o.fresh === 'welcome') delete ls.welcomed;
  await p.addInitScript(({ ls, docs, user }) => {
    if (!sessionStorage.seeded) { sessionStorage.seeded = 1; for (const k in ls) localStorage[k] = ls[k]; }
    window.__fake = { docs: docs || {}, user, nextUser: user, authCbs: [], snaps: [], fail: false, writes: 0 };
  }, { ls, docs: o.docs, user: o.docs ? { ...ME, ...o.user } : null });
  await p.goto(URL0);
  await p.waitForFunction(() => typeof visAuto == 'function');
  if (o.docs) await p.waitForFunction(() => fbReady && fbProf && fbProf.username !== undefined || (fbReady && fbProf && fbProf.name));
  return { p, ctx, errors, unexpected };
}
const until = (p, f, a, ms = 12000) => p.waitForFunction(f, a, { timeout: ms, polling: 100 });
const upload = (p, sel, name, text) => p.setInputFiles(sel, { name, mimeType: 'text/plain', buffer: Buffer.from(text) });
const count = p => p.evaluate(() => recs.length);
const saved = p => p.evaluate(() => JSON.parse(localStorage.vinyl || '[]').length);
const add = (p, id, want = 0) => p.evaluate(([i, w]) => addRelease(i, w), [id, want]);

// ---------- 1. basics ----------
test('app opens and shows its version', { recs: many(5) }, async ({ p }) => {
  match(await p.textContent('#appV'), /^Grooveby · version \d+$/);
  match(await p.textContent('header h1'), /GROOVEBY/); ok(await p.locator('#view').isVisible());
});
test('new user sees the welcome and can skip it', { fresh: 'welcome' }, async ({ p }) => {
  await p.click('#welc .wvSkip'); await p.waitForSelector('#welc', { state: 'detached' });
  match(await p.textContent('#view'), /Start your collection/); equal(await p.evaluate(() => localStorage.welcomed), '1');
});
test('all five views draw the records, crate says GROOVEBY', { recs: many(8) }, async ({ p }) => {
  for (const m of ['grid', 'crate', 'flow', 'shelf', 'list']) { await p.evaluate(m => { $('mode').value = m; $('mode').onchange(); }, m); ok(await p.evaluate(() => $('view').children.length > 0 && !/Nothing/.test($('view').textContent)), m);
    if (m == 'crate') match(await p.textContent('#view .stage.crate .box span'), /GROOVEBY/); }
});
test('crate and cover flow do not restart when the app refreshes itself', { recs: many(8) }, async ({ p }) => {
  for (const m of ['crate', 'flow']) equal(await p.evaluate(m => { $('mode').value = m; $('mode').onchange(); const a = $('view').querySelector('.stage'); a.dataset.mark = 1; render(); render(); return $('view').querySelector('.stage') === a && a.isConnected; }, m), true, m);
});
test('works at phone size without sideways scrolling', { recs: many(8), phone: true }, async ({ p }) => {
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
});

// ---------- 2. records ----------
test('search Discogs, add a record, and it is still there after a reload', async ({ p }) => {
  await p.evaluate(() => { toggleAdd(); $('aq').value = 'Artist 501'; return searchDiscogs(); });
  match(await p.textContent('#results'), /Album 501/); await add(p, 501);
  equal(await count(p), 1); await p.reload(); await p.waitForFunction(() => typeof visAuto == 'function');
  deepEqual(await p.evaluate(() => [recs.length, recs[0].title]), [1, 'Album 501']);
});
test('the same record is not added twice', { recs: [rec(501)] }, async ({ p }) => { await add(p, 501); equal(await count(p), 1); });
test('a Discogs failure adds nothing and loses nothing', { recs: many(3), discogsDown: true }, async ({ p }) => {
  await p.evaluate(() => addRelease(501, 0).catch(() => {})); equal(await count(p), 3); equal(await saved(p), 3);
});
test('grades and notes are saved', { recs: many(3) }, async ({ p }) => {
  await p.evaluate(() => openModal('2')); await p.evaluate(() => { $('mMedia').value = 'Near Mint (NM or M-)'; $('mNotes').value = 'Lovely'; saveModal(); });
  deepEqual(await p.evaluate(() => { const r = JSON.parse(localStorage.vinyl).find(x => x.id == '2'); return [r.media, r.notes]; }), ['Near Mint (NM or M-)', 'Lovely']);
});
test('delete removes only that record', { recs: many(3) }, async ({ p }) => {
  await p.evaluate(() => delRec('2')); deepEqual(await p.evaluate(() => JSON.parse(localStorage.vinyl).map(r => r.id)), ['1', '3']);
});
test('wantlist: add, then move to the collection', async ({ p }) => {
  await add(p, 501, 1); deepEqual(await p.evaluate(() => [recs.length, wants.length]), [0, 1]);
  await p.evaluate(() => gotIt('501')); deepEqual(await p.evaluate(() => [recs.length, wants.length, recs[0].got]), [1, 0, 'new']);
});
test('tap a name under WHO PLAYED ON IT shows the person card', { recs: many(3) }, async ({ p }) => {
  await p.evaluate(() => openModal('1')); await p.evaluate(() => { $('crd').open = true; document.querySelector('#credits .cr>b.pn').click(); });
  await until(p, () => /pretend guitarist/.test((document.querySelector('.pnC') || {}).textContent || ''));
});

// ---------- 3. import, backup, restore ----------
test('Discogs import adds new records and updates old ones', { recs: [rec(1)] }, async ({ p }) => {
  await upload(p, '#csv', 'c.csv', csv([1, 2, 3])); await until(p, () => recs.length == 3);
  deepEqual(await p.evaluate(() => [recs[1].artist, recs[1].title, recs[1].media, recs[1].got, recs[0].media]), ['Artist, 2', 'Album "2"', 'Very Good Plus (VG+)', 'old', 'Very Good Plus (VG+)']);
});
test('backup then restore brings everything back', { recs: many(4, { notes: 'keep me' }), wants: [rec(99)] }, async ({ p }) => {
  const [d] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => backup())]); const text = fs.readFileSync(await d.path(), 'utf8');
  match(d.suggestedFilename(), /^grooveby-backup-.*\.json$/); await p.evaluate(() => { recs = []; wants = []; save(); });
  await upload(p, '#rf', 'b.json', text); await until(p, () => recs.length == 4);
  deepEqual(await p.evaluate(() => [wants.length, recs[3].notes]), [1, 'keep me']);
});
test('a wrong backup file changes nothing', { recs: many(3) }, async ({ p }) => { await upload(p, '#rf', 'x.json', '{"hello":1}'); await p.waitForTimeout(400); equal(await count(p), 3); });

// ---------- 4. the 50 free limit ----------
const LIM = { gbLimTest: '1' };
test('limit is switched OFF: record 51 can be added', { recs: many(50) }, async ({ p }) => { await add(p, 501); equal(await count(p), 51); });
test('limit on: item 50 is allowed, item 51 shows the unlock screen', { recs: many(49), ls: LIM }, async ({ p }) => {
  await add(p, 501); equal(await count(p), 50); await add(p, 502); equal(await count(p), 50); match(await p.textContent('#limBox'), /Unlock/);
});
test('limit on: records, CDs and cassettes count together, wantlist does not', { recs: [...many(20), ...many(50).slice(20, 40).map(r => ({ ...r, format: 'CD' })), ...many(50).slice(40).map(r => ({ ...r, format: 'Cassette' }))], ls: LIM }, async ({ p }) => {
  await add(p, 501); equal(await count(p), 50); await add(p, 502, 1); equal(await p.evaluate(() => wants.length), 1);
  await p.evaluate(() => gotIt('502')); deepEqual(await p.evaluate(() => [recs.length, wants.length]), [50, 1]);
});
test('limit on: a big import stops at 50', { recs: many(10), ls: LIM }, async ({ p }) => { await upload(p, '#csv', 'c.csv', csv(Array.from({ length: 80 }, (_, i) => 1000 + i))); await until(p, () => recs.length > 10); await p.waitForTimeout(300); equal(await count(p), 50); equal(await saved(p), 50); });
test('limit on: a big backup restores only 50', { ls: LIM }, async ({ p }) => { await upload(p, '#rf', 'b.json', JSON.stringify({ recs: many(80), wants: [] })); await until(p, () => recs.length > 0); equal(await saved(p), 50); });
test('limit on: someone already over 50 keeps every record', { recs: many(70), ls: LIM }, async ({ p }) => { await p.evaluate(() => save()); equal(await saved(p), 70); });
test('menu sign: Free, X of 50, and Full version', { recs: many(12) }, async ({ p }) => {
  const sign = async re => until(p, s => new RegExp(s).test(($('limV') || {}).textContent || ''), re);
  await sign('Free version · 12 items'); await p.evaluate(() => localStorage.gbLimTest = '1'); await sign('12 of 50 used'); await p.evaluate(() => { limOwnE = ''; limOwnOK = true; }); await sign('Full version');
});
// Uses a pretend owner email, so no real address is written in this public file.
test('owner account is unlocked when signed in, other accounts are not', { recs: many(50), ls: LIM, docs: online({}, cloud(many(50))) }, async ({ p }) => {
  await p.waitForTimeout(2000); equal(await p.evaluate(() => limUnl()), false);
  await p.evaluate(h => { LIM_OWN.push(h); limOwnE = null; }, crypto.createHash('sha256').update(ME.email).digest('hex'));
  await until(p, () => limUnl()); await add(p, 501); equal(await count(p), 51);
  await p.evaluate(() => __fake.signIn(null)); await until(p, () => !limUnl());
});

// ---------- 5. getting started ----------
test('new user: added records are marked quiet for friends', { fresh: true }, async ({ p }) => {
  await until(p, () => $('gsBan').style.display == 'block'); await add(p, 501); equal(await p.evaluate(() => recs[0].got), 'old');
  await p.evaluate(() => { closeModal(); gsDone(); }); await add(p, 502); equal(await p.evaluate(() => recs[1].got), 'new');
});
test('getting started ends by itself after 2 weeks', { fresh: true, ls: { gsStart: String(Date.now() - 15 * DAY) } }, async ({ p }) => { equal(await p.evaluate(() => gsOn()), false); await add(p, 501); equal(await p.evaluate(() => recs[0].got), 'new'); });
const NOW = new Date(), RY = NOW.getMonth() == 0 ? NOW.getFullYear() - 1 : NOW.getFullYear();
const rewind = p => p.evaluate(() => { document.querySelectorAll('#wrap.on .x').forEach(x => x.click()); openWrap(); const m = (WS[0] || '').match(/class="num">(\d+)/); const n = m ? +m[1] : 0; $('wrap').classList.remove('on'); clearTimeout(WT); return n; });
test('no question at the top; year at the bottom is saved and moves the record out of this year', { recs: many(3, { added: RY + '-06-01T10:00:00Z', got: 'old' }) }, async ({ p }) => {
  equal(await rewind(p), 3); await p.evaluate(() => openModal('1')); ok(!/WHEN DID YOU GET IT/i.test(await p.innerText('#modal'))); match(await p.locator('#mGy option').first().textContent(), new RegExp('\\(' + RY + '\\)'));
  await p.selectOption('#mGy', '1998'); await p.evaluate(() => saveModal()); equal(await p.evaluate(() => JSON.parse(localStorage.vinyl)[0].gy), '1998'); equal(await rewind(p), 2);
  await p.evaluate(() => openModal('1')); equal(await p.inputValue('#mGy'), '1998'); await p.selectOption('#mGy', ''); await p.evaluate(() => saveModal()); equal(await rewind(p), 3);
});
test('exact date sets the year, and a different year clears the date', { recs: many(3) }, async ({ p }) => {
  await p.evaluate(() => openModal('1')); await p.fill('#mWhen', '2005-03-04'); await p.locator('#mWhen').dispatchEvent('change'); equal(await p.inputValue('#mGy'), '2005'); await p.selectOption('#mGy', '2001'); equal(await p.inputValue('#mWhen'), '');
});
test('Discogs file: every record counts for its own Date Added year', async ({ p }) => {
  const f = csv([1, 2, 3, 4]).split('\n'); f[1] = f[1].replace('2021-05-05', RY + '-02-02'); f[2] = f[2].replace('2021-05-05 10:00:00', '25/12/' + RY + ' 10:00');
  await upload(p, '#csv', 'c.csv', f.join('\n')); await until(p, () => recs.length == 4); equal(await rewind(p), 2); deepEqual(await p.evaluate(() => recs.map(gotY)), [String(RY), String(RY), '2021', '2021']);
});

// ---------- 6. online sync ----------
test('sign in with Google sends records online', { recs: many(3) }, async ({ p }) => {
  await p.evaluate(u => { __fake.nextUser = u; return acGoogle(); }, ME); await until(p, () => __fake.list && __fake.list('users/me/recs').length == 3);
});
test('a second device gets the online records', { docs: online({}, cloud(many(6))) }, async ({ p }) => { await until(p, () => recs.length == 6); equal(await saved(p), 6); });
test('a change on another device arrives here', { recs: many(2), docs: online({}, cloud(many(2))) }, async ({ p }) => {
  await until(p, () => fbState == 'ok'); await p.evaluate(r => __fake.put('users/me/recs/7', { id: '7', d: JSON.stringify(r), upd: Date.now() }), rec(7)); await until(p, () => recs.some(r => r.id == '7'));
});
test('a deleted record is deleted online too', { docs: online({}, cloud(many(3))) }, async ({ p }) => { await until(p, () => recs.length == 3); await p.evaluate(() => delRec('2')); await until(p, () => __fake.docs['users/me/recs/2'].del === true); equal(await count(p), 2); });
test('when online saving fails, records stay safe on the device', { recs: many(2), docs: online({}, cloud(many(2))) }, async ({ p }) => {
  await until(p, () => fbState == 'ok'); await p.evaluate(() => { __fake.fail = true; }); await add(p, 501); await until(p, () => fbState == 'err'); equal(await saved(p), 3);
  await p.evaluate(() => { __fake.fail = false; fbQueue(); }); await until(p, () => !!__fake.docs['users/me/recs/501']);
});
test('signing out keeps the records on the device', { docs: online({}, cloud(many(3))) }, async ({ p }) => { await until(p, () => recs.length == 3); await p.evaluate(() => acOut()); equal(await saved(p), 3); });

// ---------- 7. friends and privacy ----------
const PRIV = many(2, { notes: 'SECRET NOTE', story: 'SECRET STORY', lent: 'SECRET FRIEND', lentOn: '2026-01-01', where: 'SECRET SHOP' });
test('friends never get notes, stories, shops or lending names', { recs: PRIV, docs: online({}, cloud(PRIV)) }, async ({ p }) => {
  await until(p, () => __fake.list('users/me/shelf').length == 2); ok(!/SECRET/.test(await p.evaluate(() => JSON.stringify(__fake.list('users/me/shelf').concat(__fake.list('users/me/events'))))));
});
test('private: nothing is shared, and switching to private removes what was', { recs: many(2), docs: online({}, cloud(many(2))) }, async ({ p }) => {
  await until(p, () => __fake.list('users/me/shelf').length == 2); await p.evaluate(() => pfVis('private')); await until(p, () => __fake.list('users/me/shelf').length == 0);
});
test('new accounts with a username start as Friends', { docs: { 'users/me': { name: 'Test Person' } } }, async ({ p }) => {
  await p.evaluate(() => visAuto()); await p.evaluate(() => pfSet({ username: 'tester' })); await p.evaluate(() => visAuto()); await until(p, () => __fake.docs['users/me'].vis == 'friends');
});
const FOL = { 'users/me/followers/ann': { at: Date.now() - 1000, name: 'Ann', username: 'ann' } };
for (const [label, sel, vis] of [['Yes, friends only', 'visAns(1)', 'friends'], ['Keep private', 'visAns(0)', 'private']])
  test(`private user is asked once at first follower: ${label}`, { docs: online({ vis: 'private' }, FOL) }, async ({ p }) => {
    await p.click(`#vaBox button[onclick="${sel}"]`); await p.waitForTimeout(300); equal(await p.evaluate(() => __fake.docs['users/me'].vis), vis);
    await p.evaluate(() => { vaChecked = ''; return visAuto(); }); equal(await p.locator('#vaBox').count(), 0);
  });
const ANN = [rec(1, { genres: ['Jazz'], year: 1965, country: 'UK', media: 'Mint (M)' }), rec(2, { year: 1975 }), rec(3, { year: 1985 })];
const FRIEND = { 'users/ann': { name: 'Ann', username: 'ann', vis: 'public' }, 'users/me/following/ann': { at: 1, name: 'Ann', username: 'ann' }, ...cloud(ANN, 'ann', 'shelf') };
test('friend\'s collection: filters and sorting', { recs: [rec(2)], docs: online({}, { ...cloud([rec(2)]), ...FRIEND }) }, async ({ p }) => {
  await p.evaluate(() => frView('ann')); const shows = () => p.textContent('#frFlI span'); match(await shows(), /3 of 3/);
  for (const [k, v, n] of [['gen', 'Jazz', 1], ['dec', '1970s', 1], ['ctry', 'UK', 1], ['gr', 'M', 1], ['own', 'no', 2], ['own', 'yes', 1]]) { await p.evaluate(([k, v]) => { FRV.fl = { [k]: v }; frGrid(); }, [k, v]); match(await shows(), new RegExp(`Showing ${n} of 3`), k + '=' + v); }
  await p.evaluate(() => { FRV.fl = { sort: 'new' }; frGrid(); }); match(await p.locator('#frG .fc').first().textContent(), /Album 3/);
});
test('a private friend\'s collection stays hidden', { docs: online({}, { 'users/ann': { name: 'Ann', username: 'ann', vis: 'private' } }) }, async ({ p }) => { await p.evaluate(() => frView('ann')); match(await p.textContent('#frOv'), /collection is private/); });

// ---------- 8. notifications ----------
test('bell shows only when something is new, and hides after you check it', { docs: online({}, { ...FOL, ...FRIEND, 'users/ann/events/1': { t: 'add', id: '3', artist: 'Artist 3', title: 'Album 3', at: Date.now() - 5000 } }) }, async ({ p }) => {
  await until(p, () => $('ntBtn').style.display == 'inline-block'); equal(await p.textContent('#ntBtn b'), '2');
  await p.evaluate(() => ntOpen()); match(await p.textContent('#ntBox'), /started following you/); match(await p.textContent('#ntBox'), /added Artist 3 – Album 3/);
  await p.evaluate(() => ntOpen()); await p.evaluate(() => ntCheck()); equal(await p.locator('#ntBtn').isVisible(), false);
});
test('no news: no bell', { docs: online() }, async ({ p }) => { await p.evaluate(() => ntCheck()); equal(await p.locator('#ntBtn').isVisible(), false); });
const ev = p => p.evaluate(() => __fake.list('users/me/events').map(e => e.t));
test('a newly bought record tells friends once', { docs: online() }, async ({ p }) => { await add(p, 501); await until(p, () => __fake.list('users/me/events').length > 0); await p.waitForTimeout(3500); deepEqual(await ev(p), ['add']); });
test('getting started: added records do not tell friends', { fresh: true, ls: { gsStart: String(Date.now()) }, docs: online() }, async ({ p }) => { await add(p, 501); await until(p, () => __fake.list('users/me/shelf').length == 1); await p.waitForTimeout(3500); deepEqual(await ev(p), []); });
test('an import of 120 records sends one notification', { docs: online() }, async ({ p }) => {
  await upload(p, '#csv', 'c.csv', csv(Array.from({ length: 120 }, (_, i) => 1000 + i)).replace(/2021-05-05 10:00:00/g, new Date().toISOString())); await until(p, () => __fake.list('users/me/shelf').length == 120 && __fake.list('users/me/events').length > 0);
  await p.waitForTimeout(3500); deepEqual(await p.evaluate(() => __fake.list('users/me/events').map(e => [e.t, e.n])), [['import', 120]]);
});

// ---------- 9. security ----------
const BAD = `x" onerror="window.HIT=1" y='<img src=x onerror="window.HIT=1">');window.HIT=1;('`, BADURL = 'https://a.googleusercontent.com/' + BAD;
const notHit = async p => { await p.waitForTimeout(500); equal(await p.evaluate(() => window.HIT), undefined, 'pretend harmful code ran'); };
const poke = p => p.evaluate(() => { for (const e of document.querySelectorAll('#frOv [onclick],#frOv img,#ntBox [onclick]')) if (/HIT/.test(e.getAttribute('onclick') || '') || e.hasAttribute('onerror')) window.HIT = 'found in page'; });
for (const [kind, photo] of [['picture link', BADURL], ['plain text', BAD]])
  test(`harmful code from other people cannot run (${kind})`, { recs: [rec(2)], docs: online({}, {
    'users/ann': { name: BAD, username: BAD, vis: 'public', photo, count: BAD, wcount: BAD }, 'usernames/ann': { uid: 'ann' },
    'users/me/followers/ann': { at: Date.now() - 1000, name: BAD, username: BAD, photo }, 'users/me/following/ann': { at: 1, name: BAD, username: BAD, photo },
    'users/ann/events/1': { t: 'add', id: BAD, artist: BAD, title: BAD, cover: photo, at: Date.now() - 5000 }, 'users/ann/events/2': { t: 'import', n: BAD, at: Date.now() - 4000 },
    'users/ann/shelf/1': { id: '1', d: JSON.stringify(rec(1, { artist: BAD, title: BAD, cover: photo, label: BAD, genres: [BAD], country: BAD, media: BAD, year: BAD })) } }) }, async ({ p }) => {
    await until(p, () => NT.length == 3); await p.evaluate(() => ntOpen()); await poke(p); await notHit(p);
    await p.evaluate(() => frOpen()); await p.waitForTimeout(400); await poke(p); await notHit(p);
    await p.evaluate(() => { $('frQ').value = 'ann'; return frFind(); }); await poke(p); await notHit(p);
    await p.evaluate(() => frView('ann')); await poke(p); await p.evaluate(() => frRec(0)); await notHit(p);
    await p.evaluate(() => invCard('ann', 'ann')); await poke(p); await notHit(p);
  });
test('harmful code in Discogs data cannot run', { discogs: path => path == '/database/search' ? { results: [{ id: 501, title: BAD, year: BAD, country: BAD, thumb: BAD, format: [BAD], label: [BAD], catno: BAD }], pagination: { items: 1, pages: 1 } } : { ...release(501), title: BAD, artists: [{ name: BAD, id: 5 }], notes: BAD, profile: BAD, country: BAD, images: [{ type: 'primary', uri: BADURL }], tracklist: [{ position: BAD, title: BAD, duration: BAD, extraartists: [{ id: 9, name: BAD, role: BAD }] }] } }, async ({ p }) => {
  await p.evaluate(() => { toggleAdd(); $('aq').value = 'x'; return searchDiscogs(); }); await notHit(p); await add(p, 501); equal(await count(p), 1);
  for (const m of ['grid', 'crate', 'flow', 'shelf', 'list']) { await p.evaluate(m => { closeModal(); $('mode').value = m; $('mode').onchange(); }, m); await notHit(p); }
  await p.evaluate(() => { bgFew = () => {}; setView('stats'); }); await notHit(p);
});
test('harmful code in a backup file cannot run', async ({ p }) => {
  await upload(p, '#rf', 'b.json', JSON.stringify({ recs: [rec(1, { id: BAD, artist: BAD, title: BAD, cover: BAD, label: BAD, tracks: [{ p: BAD, t: BAD, d: BAD }] }), rec(2)], wants: [] }));
  await until(p, () => recs.length == 2); await p.evaluate(() => openModal(recs[0].id)); await notHit(p);
});
test('normal names with quotes still look right', { recs: [rec(1, { artist: "Guns N' Roses", title: '"Heroes" 12"' })], docs: online({ name: "Pat O'Neill" }, cloud([rec(1, { artist: "Guns N' Roses", title: '"Heroes" 12"' })])) }, async ({ p }) => {
  match(await p.innerText('#view'), /Guns N' Roses/i); match(await p.innerText('#view'), /"Heroes" 12"/i); equal(await p.evaluate(() => fbProf.name), "Pat O'Neill");
});
test('tapping the version line does not unlock the app, and an old unlock is removed', { ls: { ...LIM, gbUnlock: '1' } }, async ({ p }) => {
  equal(await p.evaluate(() => { for (let i = 0; i < 20; i++) $('appV').click(); return limUnl(); }), false); equal(await p.evaluate(() => localStorage.gbUnlock), undefined);
});

// ---------- 10. quiz ----------
const PIX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const QR = Array.from({ length: 20 }, (_, i) => rec(i + 1, { label: 'Label ' + i % 6, cover: PIX, tracks: [{ p: 'A1', t: 'Song number ' + i, d: '' }], credits: [{ n: 'Player ' + i, id: 100 + i, ro: ['Guitar'] }] }));
const answer = (p, good = true) => p.evaluate(g => { const q = QZ.L[QZ.res.length]; qzPick(g ? q.o.indexOf(q.a) : q.o.findIndex(x => x !== q.a)); }, good);
const playAll = async p => { for (let i = 0, n = await p.evaluate(() => QZ.L.length); i < n; i++) { await answer(p); await p.click('#qzNx'); } };
test('quiz is hidden under 10 records and shows from 10', { recs: QR.slice(0, 9) }, async ({ p }) => { equal(await p.locator('#qzBtn').isVisible(), false); await add(p, 501); await p.evaluate(() => closeModal()); ok(await p.locator('#qzBtn').isVisible()); });
test('daily quiz: 10 questions, streak starts, cannot be played twice', { recs: QR, phone: true }, async ({ p }) => {
  await p.click('#qzBtn'); await p.click('text=Play today'); equal(await p.evaluate(() => QZ.L.length), 10); await playAll(p);
  match(await p.innerText('#qzOv'), /10 of 10[\s\S]*1 day in a row/); await p.evaluate(() => qzHome()); match(await p.innerText('#qzOv'), /Today's quiz is done/); await p.evaluate(() => qzDaily()); equal(await p.evaluate(() => QZ), null);
  await p.reload(); await p.waitForFunction(() => typeof qzBtn == 'function'); deepEqual(await p.evaluate(() => [qzStreak(), $('qzBtn').classList.contains('nw')]), [1, false]);
});
for (const [ago, was, want] of [[1, 6, 7], [2, 6, 1]]) test(`streak ${ago == 1 ? 'grows when you played yesterday' : 'starts again after a missed day'}`, { recs: QR }, async ({ p }) => {
  await p.evaluate(([a, w]) => { qzPut({ ...qzGet(), last: qzDay() - a, streak: w, top: w }); qzOpen(); }, [ago, was]); equal(await p.evaluate(() => qzStreak()), ago == 1 ? was : 0); await p.evaluate(() => qzDaily()); await playAll(p);
  deepEqual(await p.evaluate(() => [qzStreak(), qzGet().top]), [want, Math.max(was, want)]);
});
test('leaving the daily quiz half way carries on at the same question', { recs: QR }, async ({ p }) => {
  await p.evaluate(() => { qzOpen(); qzDaily(); }); await answer(p, false); const l = await p.evaluate(() => JSON.stringify(QZ.L)); await p.evaluate(() => qzClose()); await p.reload(); await p.waitForFunction(() => typeof qzBtn == 'function');
  await p.evaluate(() => { qzOpen(); qzDaily(); }); deepEqual(await p.evaluate(() => [JSON.stringify(QZ.L), QZ.res.length, QZ.res[0].ok]), [l, 1, 0]);
});
test('quiz questions always have one right answer and no repeated options', { recs: QR }, async ({ p }) => {
  const r = await p.evaluate(() => { const k = {}, bad = []; for (let i = 0; i < 80; i++) for (const q of qzMake(10)) { k[q.k] = 1; if (q.o.filter(x => x === q.a).length != 1 || new Set(q.o).size != q.o.length || q.o.length != (q.two ? 2 : 4)) bad.push(q);
    const x = recs.find(z => z.id == q.id); if (q.k == 'year' && q.a != x.year || q.k == 'label' && q.a != x.label || q.k == 'first' && Math.min(...q.two.map(z => z.y)) != q.two.find(z => z.n == q.a).y) bad.push(q); } return [Object.keys(k).length, bad.length]; }); deepEqual(r, [7, 0]);
});
test('free play: 10 questions, best score, and opening an album from the results', { recs: QR }, async ({ p }) => {
  await p.evaluate(() => { qzOpen(); qzFree(); }); equal(await p.evaluate(() => QZ.L.length), 10); await playAll(p); ok(await p.evaluate(() => qzGet().best >= 100 && qzGet().streak == 0));
  await p.locator('.qzL').first().click(); await until(p, () => $('modal').style.display == 'flex' && $('qzOv').style.display == 'none'); await p.waitForTimeout(800); ok(await p.locator('#modal').isVisible());
});
test('phone back button closes the quiz, not the app', { recs: QR }, async ({ p }) => { await p.evaluate(() => { qzOpen(); qzFree(); }); await p.goBack(); await until(p, () => $('qzOv').style.display == 'none'); equal(p.url(), URL0); });
test('harmful code in album names cannot run in the quiz', { recs: QR.map(r => ({ ...r, artist: BAD + r.id, title: BAD + r.id, label: BAD + r.label, tracks: [{ t: BAD + r.id }], credits: [{ n: BAD + r.id, id: r.id, ro: ['Guitar'] }] })) }, async ({ p }) => { await p.evaluate(() => { qzOpen(); qzFree(); }); await playAll(p); await notHit(p); });
test('quiz copes with bare records and missing covers', { recs: QR.map(r => ({ ...r, cover: 'https://a.googleusercontent.com/gone.jpg', tracks: undefined, credits: [], year: 0, label: '' })) }, async ({ p }) => { await p.evaluate(() => { qzOpen(); qzFree(); }); await p.waitForTimeout(800); ok(await p.evaluate(() => QZ && QZ.L[0].k != 'cover')); });

test('For you is gone, the other AI buttons still work with an AI key', { recs: many(12), phone: true, ls: { gkey: 'pretend', aiSug: '{}' } }, async ({ p }) => {
  ok(!/for you/i.test(await p.innerText('#bar1'))); equal(await p.evaluate(() => localStorage.aiSug), undefined); await p.evaluate(() => setView('want')); ok(!/suggest albums/i.test(await p.innerText('body')));
  await p.evaluate(() => { setView('col'); return openModal('1'); }); ok(await p.locator('#aiPBtn').isVisible()); await p.click('#aiPBtn'); match(await p.innerText('#aiP'), /Grade from a photo[\s\S]*story[\s\S]*question/i);
});

test('scanning several records: the old barcode number is gone each time', async ({ p }) => {
  await p.evaluate(() => { window.BarcodeDetector = class { async detect() { return window.CODE ? [{ rawValue: window.CODE }] : []; } }; const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); setInterval(() => { g.fillStyle = '#' + (100 + Math.floor(Math.random() * 899)); g.fillRect(0, 0, 64, 64); }, 60); const md = { getUserMedia: async () => c.captureStream(5) }; Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true }); toggleAdd(); });
  for (const code of ['5012345678900', '4006381333931']) {
    await p.evaluate(() => { window.CODE = ''; scanStart(); }); equal(await p.inputValue('#bcIn'), ''); await p.evaluate(c => { window.CODE = c; }, code);
    await until(p, c => $('bcIn').value == c && !!$('results').querySelector('.res'), code);
  }
  await p.evaluate(() => addRelease(501, 0)); equal(await count(p), 1); equal(await p.inputValue('#bcIn'), '');
  await p.evaluate(() => { closeModal(); $('bcIn').value = '123456'; adClose(); }); await p.waitForTimeout(400); await p.evaluate(() => toggleAdd()); equal(await p.inputValue('#bcIn'), '');
});

const SR = [['Pearl Jam', 'Ten', ['Jeremy Example'], 'Epic'], ['Fleetwood Mac', "Peter Green's Fleetwood Mac", ['Jeremy Spencer'], 'Blue Horizon'], ['Talking Heads', 'Remain In Light', ['David Byrne'], 'Sire'], ['AC/DC', 'Powerage', ['Bon Scott'], 'Atlantic'], ['Đorđe Balašević', 'Pub', ['Remi Kabaka'], 'Jugoton'], ["Guns N' Roses", 'Lies', ['Slash'], 'Geffen'], ['Azra (2)', 'Filigranski Pločnici', ['Branimir Štulić'], 'Jugoton']].map(([artist, title, c, label], i) => rec(i + 1, { artist, title, label, credits: c.map((n, k) => ({ n: String(n), id: 50 + i, ro: ['Guitar'] })) }));
test('search finds the start of words, not letters in the middle', { recs: SR }, async ({ p }) => {
  const find = q => p.evaluate(q => { $('q').value = q; $('q').oninput(); return filtered().map(r => +r.id).sort(); }, q);
  for (const [q, want] of [['rem', [3]], ['REM ', [3]], ['r.e.m.', [3]], ['jeremy', [1, 2]], ['jeremy spencer', [2]], ['acdc', [4]], ['ac/dc', [4]], ['balasevic', [5]], ['djo', []], ['đorđe', [5]], ['guns n roses', [6]], ["guns n'", [6]], ['jugoton', [5, 7]], ['azra (2)', [7]], ['azra jugoton', [7]], ['stulic', [7]], ['mac fleet', [2]], ['', [1, 2, 3, 4, 5, 6, 7]]]) deepEqual(await find(q), want, q);
  await p.evaluate(() => { recs = recs.filter(r => r.id != 3); recs.push({ ...recs[0], id: '9', artist: 'R.E.M.', title: 'Green', credits: [] }); }); deepEqual(await find('rem'), [9]);
  await p.evaluate(() => { recs = recs.filter(r => r.id != 9); $('q').value = 'REM'; $('q').oninput(); }); await until(p, () => /“REM” is not in your collection/.test($('view').textContent)); await p.click('#view button'); equal(await p.evaluate(() => filtered().length), 6);
});

// ---------- run ----------
(async () => {
  const want = process.argv.slice(2).join(' ').toLowerCase(), list = tests.filter(t => t.name.toLowerCase().includes(want)), bad = [], queue = [...list];
  if (!list.length) { console.log('No test matches "' + want + '"'); process.exit(1); }
  const browser = await pw.chromium.launch();
  const worker = async () => { for (let t; t = queue.shift();) { let s; try { s = await open(browser, t.opts); await t.fn(s); deepEqual(s.errors, [], 'the app reported an error'); deepEqual(s.unexpected, [], 'the app contacted an unknown website'); console.log('✅ ' + t.name); } catch (e) { bad.push(t.name); console.log('❌ ' + t.name + '\n   ' + String(e.message).slice(0, 700).replace(/\n/g, '\n   ') + (s && s.errors.length ? '\n   page: ' + s.errors[0] : '')); } if (s) await s.ctx.close(); } };
  await Promise.all([worker(), worker(), worker()]); await browser.close();
  console.log(`\n${list.length - bad.length} of ${list.length} passed`); process.exit(bad.length ? 1 : 0);
})();
