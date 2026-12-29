// Run: node test/bulk-lecture-days.test.js
// Loads main.js in a VM with a stub obsidian module; the timeout turns a hang into a failure.
const fs = require('fs'), assert = require('assert'), vm = require('vm');
const stub = new Proxy({}, { get: () => class {} });
const ctx = vm.createContext({ require: () => stub, module: { exports: {} } });
vm.runInContext(fs.readFileSync(__dirname + '/../main.js', 'utf8'), ctx);
const dates = (meetingDays) => JSON.parse(vm.runInContext(
  `JSON.stringify(parseBulkLectures('L1\\nL2', { startDate: '2026-01-05', meetingDays: ${JSON.stringify(meetingDays)} }).rows.map(r => r.date))`,
  ctx, { timeout: 2000 }));

// unknown day names only: no auto-dating (used to loop forever)
assert.deepStrictEqual(dates(['Monday', 'Wednesday']), ['', '']);
// known names still date on the pattern; unknown ones are ignored
assert.deepStrictEqual(dates(['Mon', 'Wed']), ['2026-01-05', '2026-01-07']);
assert.deepStrictEqual(dates(['Mon', 'Monday']), ['2026-01-05', '2026-01-12']);
console.log('ok');
