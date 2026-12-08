// Run: node test/experimental-update.test.js
// Pulls _experimentalUpdate/_experimentalApply out of main.js and runs them on a stub.
const fs = require('fs'), assert = require('assert');
const src = fs.readFileSync(__dirname + '/../main.js', 'utf8');
const a = src.indexOf('  _experimentalUpdate(mutate) {');
const b = src.indexOf('  // #46: everything onload() did');
const P = new Function('window', `return class { ${src.slice(a, b)} }`)({ setTimeout });
const make = (data) => Object.assign(new P(), {
  data, saves: 0, blocked: false, _saving: 0, _reloading: false,
  _reloadBlocked() { return this.blocked; },
  _normalizeData() {}, applyEinkClass() {}, applyUiScale() {}, refreshMainView() {},
  async save() { this.saves++; },
});
const wait = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  // waits while blocked; the user's edit (made to the old object) survives
  let p = make({ semesters: [{ name: 'a', title: 'x' }] });
  p.blocked = true;
  let ran = 0;
  const u = p._experimentalUpdate(d => { ran++; d.semesters[0].name = 'b'; });
  await wait(700);
  assert.strictEqual(ran, 0, 'must not run while blocked');
  p.data.semesters[0].title = 'user edit'; // dialog saves into current data
  p.blocked = false;
  await u;
  assert.strictEqual(ran, 1);
  assert.deepStrictEqual(p.data.semesters[0], { name: 'b', title: 'user edit' });
  assert.strictEqual(p.saves, 1);

  // waits for an in-flight save/reload
  p = make({ semesters: [] }); p._saving = 1;
  let done = false;
  const u2 = p._experimentalUpdate(d => { d.semesters.push(1); }).then(() => { done = true; });
  await wait(700); assert.strictEqual(done, false);
  p._saving = 0; await u2; assert.strictEqual(done, true);

  // concurrent calls run in order
  p = make({ semesters: [] });
  await Promise.all([1, 2, 3].map(n => p._experimentalUpdate(d => { d.semesters.push(n); })));
  assert.deepStrictEqual(p.data.semesters, [1, 2, 3]);

  // unchanged: no save; async mutate and bad shape throw; failed save rolls back
  p = make({ semesters: [] });
  await p._experimentalUpdate(() => {}); assert.strictEqual(p.saves, 0);
  await assert.rejects(p._experimentalUpdate(async () => {}), /synchronous/);
  await assert.rejects(p._experimentalUpdate(d => { d.semesters = null; }), /semesters/);
  const before = p.data; p.save = async () => { throw new Error('disk'); };
  await assert.rejects(p._experimentalUpdate(d => { d.semesters.push(1); }), /disk/);
  assert.strictEqual(p.data, before);
  // queue survives a rejection
  p.save = async () => { p.saves++; };
  await p._experimentalUpdate(d => { d.semesters.push(2); });
  assert.deepStrictEqual(p.data.semesters, [2]);
  console.log('ok');
})().catch(e => { console.error(e); process.exit(1); });
