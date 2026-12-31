/* --- Hold Course --- v1.19.1 */
'use strict';

const {
  Plugin,
  PluginSettingTab,
  ItemView,
  Modal,
  Setting,
  Notice,
  Menu,
  setIcon,
  getIconIds,
  FuzzySuggestModal,
  AbstractInputSuggest,
  MarkdownRenderChild,
  SuggestModal,
  prepareSimpleSearch,
  renderMatches,
  Platform,
} = require('obsidian');

// ─── Constants ────────────────────────────────────────────────────────────────

const VIEW_TYPE = 'hold-course-view';
const TODAY_VIEW_TYPE = 'hold-course-today';

// Discussion #18 (1.9.3): retuned so the six hues sit apart on the color
// wheel. The old set paired teal with green and coral with pink, which read as
// near-duplicates once users could pick colors side by side. Slot order is
// unchanged, so existing classes keep their index: teal→blue, coral→red,
// pink→magenta; amber is kept as-is. Every accent/accentDark clears 4.5:1 on
// white / #1e1e1e and on its own bg, except amber (3.7:1 on white), which is
// unchanged from earlier versions.
const COLOR_PALETTE = [
  { name: 'amber',   accent: '#BA7517', accentDark: '#E5A34F', accentEink: '#303030', accentDarkEink: '#F0F0F0', light: '#FAC775', bg: '#FAEEDA', text: '#633806' },
  { name: 'blue',    accent: '#1D4ED8', accentDark: '#60A5FA', accentEink: '#5A5A5A', accentDarkEink: '#C8C8C8', light: '#93C5FD', bg: '#EFF6FF', text: '#172554' },
  { name: 'red',     accent: '#B91C1C', accentDark: '#F87171', accentEink: '#424242', accentDarkEink: '#E4E4E4', light: '#FCA5A5', bg: '#FEF2F2', text: '#450A0A' },
  { name: 'purple',  accent: '#6D28D9', accentDark: '#A78BFA', accentEink: '#646464', accentDarkEink: '#B8B8B8', light: '#C4B5FD', bg: '#F5F3FF', text: '#2E1065' },
  { name: 'magenta', accent: '#A21CAF', accentDark: '#E879F9', accentEink: '#4F4F4F', accentDarkEink: '#D6D6D6', light: '#F0ABFC', bg: '#FDF4FF', text: '#4A044E' },
  { name: 'green',   accent: '#15803D', accentDark: '#4ADE80', accentEink: '#6C6C6C', accentDarkEink: '#ACACAC', light: '#86EFAC', bg: '#F0FDF4', text: '#052E16' },
];

const ASSIGNMENT_TYPE_STYLE = {
  'Reading':    { color: '#0A3D8F', colorDark: '#7EAFF7', colorEink: '#424242', colorDarkEink: '#D8D8D8', bg: '#E8F1FC' },
  'Writing':    { color: '#C05E0A', colorDark: '#F2A55A', colorEink: '#303030', colorDarkEink: '#F0F0F0', bg: '#FAEADC' },
  'Quiz':       { color: '#A0235F', colorDark: '#F088BB', colorEink: '#4F4F4F', colorDarkEink: '#C8C8C8', bg: '#F8E4EF' },
  'Exam':       { color: '#A0235F', colorDark: '#F088BB', colorEink: '#4F4F4F', colorDarkEink: '#C8C8C8', bg: '#F8E4EF' },
  'Project':    { color: '#4A6FA5', colorDark: '#9BBCE9', colorEink: '#5E5E5E', colorDarkEink: '#B0B0B0', bg: '#E4EBF5' },
  'Discussion': { color: '#5C7A00', colorDark: '#B3D45D', colorEink: '#555555', colorDarkEink: '#BEBEBE', bg: '#EBF3D6' },
  'Other':      { color: '#666666', colorDark: '#A8A8A8', colorEink: '#666666', colorDarkEink: '#A8A8A8', bg: '#F0F0F0' },
};

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Calendar "Show" filter entries.
const CAL_KIND_OPTIONS = [
  { value: null,         label: 'All' },
  { value: 'class',      label: 'Classes' }, // #75: everything but meetings; listed once a group exists
  { value: 'lecture',    label: 'Lectures' },
  { value: 'assignment', label: 'Assignments' },
  { value: 'exam',       label: 'Exams' },
  { value: 'meeting',    label: 'Meetings' }, // #75: listed once a group exists
];

const ASSIGNMENT_TYPES = ['Reading', 'Writing', 'Project', 'Discussion', 'Other'];

// Exam types (2026-10-23): built-ins, then the user's own
// (settings.customExamTypes), A–Z. "Exam" is the default; an exam with no
// stored type is an Exam, so older data needs no migration. Each type is
// its own grading category, so a midterm and a final can carry different
// weights. Exam and assignment type names never overlap.
const EXAM_TYPES = ['Exam', 'Midterm', 'Final', 'Quiz'];

// #44 C: a resource's role, used to group a syllabus reading list. Stored as
// resource.role; absent means none (the plain list). One role per resource,
// shared by every class it's tagged to. A per-class override can be added
// later as a new key without reshaping this one. (2026-10-21)
const RESOURCE_ROLES = { required: 'Required', recommended: 'Recommended' };

// The Library list's order (Principle 4): the class filter, then
// sem.librarySort (A–Z, Z–A, or by status). The resource detail's prev/next
// arrows walk the same list. (2026-10-21)
function getLibraryOrder(sem, filterClassId) {
  let resources = [...((sem && sem.resources) || [])];
  if (filterClassId) resources = resources.filter(r => (r.classIds || []).includes(filterClassId));
  const sortKey = (sem && sem.librarySort && sem.librarySort !== 'class') ? sem.librarySort : 'alpha-asc';
  const statusOrder = { 'in-progress': 0, 'unread': 1, 'done': 2 };
  if (sortKey === 'alpha-asc') {
    resources.sort((a, b) => a.title.localeCompare(b.title));
  } else if (sortKey === 'alpha-desc') {
    resources.sort((a, b) => b.title.localeCompare(a.title));
  } else if (sortKey === 'status') {
    resources.sort((a, b) => {
      const sa = statusOrder[a.status] ?? 1;
      const sb = statusOrder[b.status] ?? 1;
      return sa !== sb ? sa - sb : a.title.localeCompare(b.title);
    });
  }
  return resources;
}

function addResourceRoleSetting(contentEl, formData) {
  new Setting(contentEl)
    .setName('Required or recommended')
    .setDesc('Groups the reading list in an exported syllabus.')
    .addDropdown(drop => {
      drop.addOption('', '—');
      for (const [k, label] of Object.entries(RESOURCE_ROLES)) drop.addOption(k, label);
      drop.setValue(formData.role || '');
      drop.onChange(v => { formData.role = v; if (formData.onRoleChange) formData.onRoleChange(); });
    });
}

// ─── Library: reminder, My copy, bulk add (2026-10-29) ───────────────────────
// Two new optional resource keys, presence-only (Principles 1 and 5):
//   resource.reminder: a one-line note to yourself ("Can't find it, try ILL").
//     Separate from resource.notes (reading notes), so it can be cleared alone.
//   resource.myCopy: where your copy is ("Kindle", "Logos", "Borrowed").
// Both are private: neither is in the syllabus export.

const RESOURCE_TYPES = ['Book', 'PDF', 'Handout', 'Article', 'Online resource', 'Other'];
const MY_COPY_STARTERS = ['Print', 'Kindle', 'Logos', 'PDF', 'Borrowed', 'Library'];

// The small right-hand line on a Library row: "Required · Kindle". Either part
// alone when only one is set; '' when neither. One display rule (Principle 4).
function resourceMetaLine(resource) {
  if (!resource) return '';
  const parts = [];
  if (RESOURCE_ROLES[resource.role]) parts.push(RESOURCE_ROLES[resource.role]);
  const copy = (resource.myCopy || '').trim();
  if (copy) parts.push(copy);
  return parts.join(' · ');
}

// My copy suggestions: values already used on any resource in any semester
// (A–Z, first spelling seen wins), then the starters not already among them.
function myCopyOptions(semesters) {
  const seen = new Map();
  for (const sem of (semesters || [])) {
    for (const r of (sem.resources || [])) {
      const v = (r.myCopy || '').trim();
      if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
    }
  }
  const used = [...seen.values()].sort((a, b) => a.localeCompare(b));
  const starters = MY_COPY_STARTERS.filter(s => !seen.has(s.toLowerCase()));
  return [...used, ...starters];
}

function filterMyCopyOptions(options, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return [...options];
  return options.filter(o => o.toLowerCase().includes(q) && o.toLowerCase() !== q);
}

// For duplicate checks: case, punctuation, and a trailing "…" don't count.
function normalizeResourceText(s) {
  return (s || '').toLowerCase().replace(/[….]+\s*$/, '')
    .replace(/[‘’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

// The one duplicate rule (add dialog, bulk add, and later syllabus import).
//   exact: same title, and same author or either author blank;
//   possible: same title with a different author, or one title is the start
//     of the other ("What Is the Bible?" / "What Is the Bible and How…").
// Returns { kind, resource } or null. Exact wins over possible.
function findResourceMatch(resources, title, author) {
  const t = normalizeResourceText(title);
  if (!t) return null;
  const a = normalizeResourceText(author);
  let possible = null;
  for (const r of (resources || [])) {
    const rt = normalizeResourceText(r.title);
    if (!rt) continue;
    const ra = normalizeResourceText(r.author);
    if (rt === t) {
      if (!a || !ra || a === ra) return { kind: 'exact', resource: r };
      if (!possible) possible = { kind: 'possible', resource: r };
    } else if (!possible && (rt.startsWith(t + ' ') || t.startsWith(rt + ' '))) {
      possible = { kind: 'possible', resource: r };
    }
  }
  return possible;
}

// A list marker at the start of a pasted line: "1." "12)" "-" "*" "•" and the
// like, as lists copied from YouTube, an LMS page or a document come. Used by
// all three bulk adds, so the preview already shows clean titles. A number
// needs "." or ")" and no digit right after, and three digits at most, so
// "1 Corinthians", "3.2 Exercises" and "2001. A Space Odyssey" are kept whole.
// "-" and "*" need a space after them, so "-ism" isn't touched.
function stripListMarker(line) {
  return line.replace(/^\s*(?:[-*]\s+|[•▪◦·‣]\s*|\d{1,3}[.)](?!\d)\s*)/, '');
}

// Bulk add paste → { rows: [{ title, author }] }. One resource per line.
// Bullets and numbering are stripped. A tab splits title from author (two
// spreadsheet columns); otherwise the LAST lowercase " by " does, so "How to
// Read the Bible Book by Book by Gordon Fee" keeps its title. No split: title
// only. Lowercase only, so a title like "Stand By Me" isn't split.
function parseBulkResources(text) {
  const rows = [];
  for (const raw of (text || '').split(/\r?\n/)) {
    let line = raw.replace(/ /g, ' ').trim();
    line = stripListMarker(line).trim();
    if (!line) continue;
    let title = line, author = '';
    if (line.includes('\t')) {
      const cols = line.split('\t').map(s => s.trim()).filter(Boolean);
      title = cols[0] || '';
      author = cols.slice(1).join(', ');
    } else {
      const m = line.match(/^(.*\S)\s+by\s+(\S.*)$/);
      if (m) { title = m[1]; author = m[2]; }
    }
    title = title.replace(/\s+/g, ' ').replace(/[\s,;:–—-]+$/, '').trim();
    author = author.replace(/^by\s+/i, '').replace(/\s+/g, ' ').trim();
    if (!title) continue;
    rows.push({ title, author });
  }
  return { rows, counts: { resources: rows.length } };
}

// Add/Edit/Bulk resource dialogs share these field builders.
function addResourceTypeSetting(contentEl, formData) {
  new Setting(contentEl).setName('Type').addDropdown(drop => {
    drop.addOption('', '— Select type —');
    for (const t of RESOURCE_TYPES) drop.addOption(t, t);
    drop.setValue(formData.type || '');
    drop.onChange(v => { formData.type = v; });
  });
}

function addResourceClassesSetting(contentEl, classes, formData) {
  if (!classes || classes.length === 0) return;
  const setting = new Setting(contentEl).setName('Classes');
  const picker = setting.controlEl.createDiv('hc-days-picker');
  for (const cls of classes) {
    const chip = picker.createEl('button', { cls: 'hc-day-toggle', text: classLabel(cls), type: 'button' });
    if (formData.classIds.includes(cls.id)) chip.addClass('hc-day-toggle--active');
    chip.addEventListener('click', () => {
      const idx = formData.classIds.indexOf(cls.id);
      if (idx === -1) { formData.classIds.push(cls.id); chip.addClass('hc-day-toggle--active'); }
      else { formData.classIds.splice(idx, 1); chip.removeClass('hc-day-toggle--active'); }
      if (formData.onClassesChange) formData.onClassesChange();
    });
  }
}

function addResourceReminderSetting(contentEl, formData) {
  new Setting(contentEl)
    .setName('Reminder')
    .setDesc('A note to yourself, shown in the Library list.')
    .addText(text => {
      text.setPlaceholder('Can\'t find a copy, try the library').setValue(formData.reminder || '');
      text.onChange(v => { formData.reminder = v; });
    });
}

function addMyCopySetting(app, plugin, contentEl, formData) {
  new Setting(contentEl)
    .setName('My copy')
    .setDesc('Where your copy is.')
    .addText(text => {
      text.setPlaceholder('Kindle, Logos, Borrowed…').setValue(formData.myCopy || '');
      text.onChange(v => { formData.myCopy = v; });
      new MyCopySuggest(app, text.inputEl, myCopyOptions(plugin.data.semesters), v => {
        text.setValue(v);
        formData.myCopy = v;
      });
    });
}

// URL fields stay type="text": themes (Lumen among them) style text inputs but
// not type="url", which then drew a square, dark-bordered box. inputMode still
// brings up the URL keyboard on phones.
function urlInput(inputEl) {
  inputEl.inputMode = 'url';
  inputEl.setAttribute('autocapitalize', 'off');
  inputEl.spellcheck = false;
}

const TERMS = ['Winter', 'Spring', 'Summer', 'Fall'];

// Calendar order within a year. Consumed only through semesterRank() below.
const TERM_ORDER = { Winter: 0, Spring: 1, Summer: 2, Fall: 3 };

// Settable values. Absence of the key is the fourth state — "not set" — and it
// is the default, because the plugin genuinely does not know whether a class has
// started. Same reasoning as the semester parser: write null, never a guess.
const CLASS_STATUSES = ['ongoing', 'completed', 'dropped'];

// ─── Utilities ────────────────────────────────────────────────────────────────

// How a class is named wherever it's shown by its code: chips, breadcrumbs,
// back buttons, filters, Today. A class with no code falls back to its name,
// then "Untitled class" (2026-10-29: a code-less class showed blank chips and
// back buttons). With no class at all, ifMissing. Places that show the code
// beside the name (class header, dashboard card, Courses) keep the raw code.
function classLabel(cls, ifMissing = '') {
  if (!cls) return ifMissing;
  return String(cls.code || '').trim() || String(cls.name || '').trim() || 'Untitled class';
}

// "BIB 212 — Pentateuch", or whichever half exists.
function classFullName(cls) {
  const parts = [cls && cls.code, cls && cls.name].map(x => String(x || '').trim()).filter(Boolean);
  return parts.join(' — ') || 'Untitled class';
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
}

// A semester's position on the timeline. null means it has none at all — no
// year — and those sort last in BOTH directions, because reversing them would
// assert they are the oldest. A semester with a year but no term does have a
// position, just an imprecise one, so it reverses normally.
// Module-level rather than a method because both the plugin (deleteSemester)
// and the view (Courses sorting) need it, and they have no reference to each
// other. One definition, one rule.
function semesterRank(sem) {
  if (!sem || typeof sem.year !== 'number') return null;
  const t = sem.term in TERM_ORDER ? TERM_ORDER[sem.term] : -1;
  return sem.year * 10 + t;
}

// Ordering two semesters on the timeline. `dir` is 1 for oldest-first, -1 for
// newest-first. Undated semesters sort last in BOTH directions — the direction
// deliberately does not apply to them, because reversing them would assert they
// are the oldest, which is a claim the data does not support.
// Module-level for the same reason as semesterRank: this rule was written out by
// hand in three places (Courses primary sort, Courses secondary sort, and the
// semester switcher) and three copies is three chances to drift.
function compareSemestersByTimeline(a, b, dir = 1) {
  const ra = semesterRank(a);
  const rb = semesterRank(b);
  if (ra === null && rb === null) return 0;
  if (ra === null) return 1;
  if (rb === null) return -1;
  return dir * (ra - rb);
}

// Data-shape stamp. Absence of the key entirely is version 0 — the marker is the
// absence, not a stored zero. The number counts migrations applied, so a stamped
// file has been through both #1 (term/year parse) and #2 (semester removal).
// Migration #2 rewrites nothing. `removed` is presence-based and additive, so an
// old file simply has no such keys and every semester is visible, which is the
// correct answer already. The stamp ships anyway, and in the same commit, so the
// number never describes a coverage it does not have.
const CURRENT_DATA_VERSION = 2;

// A semester is hidden from the switcher when the key is present. Absent = visible,
// same presence-based pattern as class `status`. Nothing is archived, frozen, or
// made read-only — this governs one thing: whether the switcher draws it.
function isSemesterRemoved(sem) {
  return !!sem && 'removed' in sem;
}

// #12: absent = graded, the default and current behavior for every existing
// class (no migration needed). Present + true = grading hidden everywhere
// for that class — Grade fields, grade chips, on both assignments and
// exams. A truthiness check rather than an 'in' check deliberately, so a
// stray `notGraded: false`/undefined left behind by a save round-trip still
// reads as graded.
function isClassGraded(cls) {
  return !(cls && cls.notGraded);
}

// #25: "Online (no meeting time)". Presence-based like notGraded. While set,
// the class's meeting days, times, location, and meeting link are hidden and
// ignored, but kept, so turning it off brings them back. Start/end dates
// still apply (term window). (2026-10-10)
function isClassOnline(cls) {
  return !!(cls && cls.online);
}

// 1.14.0: Audit (taking the class without credit) and Self-paced (no set
// meetings). Presence-only, like online; a class can be both. Defaults, not
// rules: the class dialogs turn Track grades off with Audit and Online on
// with Self-paced, but nothing here ties them together. Separate from #75's
// class "kind": Audit is how you take a real class, kind is what the thing is.
function isClassAudit(cls) {
  return !!(cls && cls.audit);
}

function isClassSelfPaced(cls) {
  return !!(cls && cls.selfPaced);
}

// Badge labels for the class header and the dashboard card, in that order.
const CLASS_MODE_ICONS = { 'Audit': 'glasses', 'Self-paced': 'footprints' };
function classModeLabels(cls) {
  const labels = [];
  if (isClassAudit(cls)) labels.push('Audit');
  if (isClassSelfPaced(cls)) labels.push('Self-paced');
  return labels;
}

// ─── #67 Grades (F7) ─────────────────────────────────────────────────────────
// Grades are computed, never stored. Item `grade` stays free text and is read
// as a percent here. All class keys are additive and optional: gradeWeights
// ({ type: percent }), gradeScale (per-class override), targetGrade (letter or
// percent), credits, finalGrade (typed; wins over the computed letter).
// #75: notGraded also means "no credits". (2026-10-15)

const DEFAULT_GRADE_SCALE = [
  { letter: 'A', min: 93 }, { letter: 'A-', min: 90 },
  { letter: 'B+', min: 87 }, { letter: 'B', min: 83 }, { letter: 'B-', min: 80 },
  { letter: 'C+', min: 77 }, { letter: 'C', min: 73 }, { letter: 'C-', min: 70 },
  { letter: 'D+', min: 67 }, { letter: 'D', min: 63 }, { letter: 'D-', min: 60 },
  { letter: 'F', min: 0 },
];

// A usable scale: letter text and a finite minimum on every row, at least one
// row, highest minimum first. Returns a sorted copy, or null.
function normalizeGradeScale(scale) {
  if (!Array.isArray(scale)) return null;
  const rows = scale
    .filter(r => r && typeof r.letter === 'string' && r.letter.trim() && Number.isFinite(Number(r.min)))
    .map(r => ({ letter: r.letter.trim(), min: Number(r.min) }));
  if (!rows.length) return null;
  return rows.sort((a, b) => b.min - a.min);
}

// The one scale rule: the class override, else the settings scale, else the default.
function getGradeScale(plugin, cls) {
  return normalizeGradeScale(cls && cls.gradeScale)
    || normalizeGradeScale(plugin && plugin.data && plugin.data.settings && plugin.data.settings.gradeScale)
    || DEFAULT_GRADE_SCALE.map(r => ({ ...r }));
}

function letterForPercent(pct, scale) {
  if (!Number.isFinite(pct)) return '';
  const band = scale.find(r => pct >= r.min);
  return (band || scale[scale.length - 1]).letter;
}

// A letter's band on the scale (case-insensitive): { min, max }. The top band
// runs to 100; the bottom band starts at its own minimum.
function letterBand(letter, scale) {
  const key = String(letter || '').trim().toLowerCase();
  const i = scale.findIndex(r => r.letter.toLowerCase() === key);
  if (i < 0) return null;
  const max = i === 0 ? Math.max(100, scale[0].min) : scale[i - 1].min;
  return { min: scale[i].min, max };
}

// Reads an item's grade text as a percent: "92", "92%", "18/20" (90), or a
// letter on the scale (the middle of its band). Anything else returns null
// and is left out of the calculation.
function parseGrade(text, scale) {
  const s = String(text == null ? '' : text).trim();
  if (!s) return null;
  let m = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (m) {
    const den = Number(m[2]);
    return den > 0 ? (Number(m[1]) / den) * 100 : null;
  }
  m = s.match(/^(\d+(?:\.\d+)?)\s*%?$/);
  if (m) return Number(m[1]);
  const band = letterBand(s, scale);
  return band ? (band.min + band.max) / 2 : null;
}

// A target as a percent: a letter means the bottom of its band.
function parseTargetGrade(text, scale) {
  const s = String(text == null ? '' : text).trim();
  if (!s) return null;
  const m = s.match(/^(\d+(?:\.\d+)?)\s*%?$/);
  if (m) return Number(m[1]);
  const band = letterBand(s, scale);
  return band ? band.min : null;
}

// ─── The item walker (Principle 3) ───────────────────────────────────────────
// One way to walk assignments: class-level first, then each lecture's, in
// stored order. fn(assignment, lecture or null). Readings included; callers
// filter. (2026-10-15)
function forEachClassAssignment(cls, fn) {
  for (const a of ((cls && cls.assignments) || [])) fn(a, null);
  for (const lec of ((cls && cls.lectures) || [])) {
    for (const a of (lec.assignments || [])) fn(a, lec);
  }
}

// The same walk over semesters: fn(assignment, cls, lecture or null, sem).
// Pass one semester as [sem] to scope it.
function forEachAssignment(semesters, fn) {
  for (const sem of (semesters || [])) {
    for (const cls of (sem.classes || [])) {
      forEachClassAssignment(cls, (a, lec) => fn(a, cls, lec, sem));
    }
  }
}

// ─── Search (1.18.0) ──────────────────────────────────────────────────────────
// Everything the Search box can find, by title: classes, lectures,
// assignments, exams, Library resources in every semester that isn't
// removed, plus groups. The semester passed as currentSemId (the one being
// viewed) is listed first and its items marked current, so they rank first;
// groups live outside semesters and count as current. Each item carries what
// opening it needs: kind, sem, cls, and the item itself.
function buildSearchItems(data, currentSemId) {
  const items = [];
  const sems = ((data && data.semesters) || []).filter(s => !isSemesterRemoved(s));
  const ordered = [...sems.filter(s => s.id === currentSemId), ...sems.filter(s => s.id !== currentSemId)];
  for (const sem of ordered) {
    const current = sem.id === currentSemId;
    const add = (kind, title, extra) => {
      const t = String(title || '').trim();
      if (t) items.push({ kind, title: t, sem, current, ...extra });
    };
    for (const cls of (sem.classes || [])) {
      // The professor counts for the class and its lectures (user, 2026-12-10).
      const prof = String(cls.professorName || '').trim();
      add('class', classFullName(cls), { cls, prof });
      for (const lec of (cls.lectures || [])) add('lecture', lec.title, { cls, lec, prof, date: lec.date || '' });
      for (const exam of (cls.exams || [])) add('exam', exam.title || exam.type || 'Exam', { cls, exam, date: exam.dueDate || '' });
    }
    forEachAssignment([sem], (a, cls, lec) => add('assignment', a.title, { cls, lec: lec || null, assignment: a, date: a.dueDate || '' }));
    // A resource opens under a class: its first class, else the semester's
    // first. With no classes at all there's nowhere to show it.
    for (const res of (sem.resources || [])) {
      const classes = sem.classes || [];
      const cls = classes.find(c => (res.classIds || []).includes(c.id)) || classes[0];
      if (cls) add('resource', res.author ? `${res.title} — ${res.author}` : res.title, { cls, resource: res });
    }
  }
  for (const group of ((data && data.groups) || [])) {
    const t = String(group.name || '').trim();
    if (t) items.push({ kind: 'group', title: t, sem: null, current: true, group });
  }
  return items;
}

// The small line under a result: what it is, its class, its semester, and a
// date when it has one.
function searchItemMeta(item, iconShown = false) {
  const kindLabel = { class: 'Class', lecture: 'Lecture', exam: 'Exam', resource: 'Library', group: 'Group' }[item.kind]
    || (item.assignment && item.assignment.type) || 'Assignment';
  const parts = iconShown ? [] : [kindLabel];
  if (item.cls && item.kind !== 'class' && item.kind !== 'resource') parts.push(classLabel(item.cls));
  if (item.prof) parts.push(item.prof);
  if (item.sem) parts.push(item.sem.name);
  if (item.date) parts.push(formatDate(item.date));
  return parts.join(' · ');
}

// ─── The saved-meeting walker (Principle 3) ──────────────────────────────────
// #75: a group keeps what's saved on a meeting (note, topic, extra, skipped)
// in group.meetings, keyed by date. One way to walk them: fn(meeting, dateISO),
// oldest first, empty entries skipped. Saved dates only: a schedule date with
// nothing saved isn't stored, so what shows comes from getGroupMeetings().
// Rename following, the note count, the CSV, and backup restore and relink
// (1.16.0) all walk through here. (1.16.0)
function forEachGroupMeeting(group, fn) {
  const map = (group && group.meetings) || {};
  for (const date of Object.keys(map).sort()) {
    if (map[date]) fn(map[date], date);
  }
}

// The same walk over every group: fn(meeting, dateISO, group).
function forEachSavedMeeting(groups, fn) {
  for (const group of (groups || [])) {
    forEachGroupMeeting(group, (m, date) => fn(m, date, group));
  }
}

// A group's first and last saved dates, or null with nothing saved.
function groupSavedSpan(group) {
  let first = '', last = '';
  forEachGroupMeeting(group, (m, date) => { if (!first) first = date; last = date; });
  return first ? { first, last } : null;
}

// ─── F2 Export layer (#44) ───────────────────────────────────────────────────
// One walk over everything in a class that can carry a date, kept apart from
// any output format (syllabus first; ICS, CSV, course packs later). Each entry:
//   { kind: 'lecture' | 'assignment' | 'exam', item, lecture, number, date }
// lecture: the owning lecture for a nested assignment, else null.
// number: lectures only, 1-based in sortLecturesByRule order.
// date: lec.date or item.dueDate, '' when undated.
// Status, grades, and notes stay on `item`; each format decides what to show.
// (2026-10-21)
function collectClassEntries(cls) {
  const out = [];
  sortLecturesByRule((cls && cls.lectures) || []).forEach((lec, i) => {
    out.push({ kind: 'lecture', item: lec, lecture: null, number: i + 1, date: lec.date || '' });
  });
  forEachClassAssignment(cls, (a, lec) => {
    out.push({ kind: 'assignment', item: a, lecture: lec, number: null, date: a.dueDate || '' });
  });
  for (const ex of ((cls && cls.exams) || [])) {
    out.push({ kind: 'exam', item: ex, lecture: null, number: null, date: ex.dueDate || '' });
  }
  return out;
}

// ─── Calendar (ICS) format (1.14.0) ──────────────────────────────────────────
// Format-neutral events for one semester, from the F2 walker. Undated items
// are left out. opts.skip: a Set of 'lectures', 'assignments', 'exams'.
// A lecture is timed when its class meets that day (classMeetsOnDate, the
// calendar view's rule: first lecture of the day only); assignments and
// exams by their own optional times (itemTimes). Done items stay, with ✓.
// UID: the item's id, which never changes, so a re-import updates events
// instead of duplicating them (F3). Each event:
//   { uid, date, start, end, summary, location, description, busy }
function calendarEvents(sem, opts = {}) {
  const skip = opts.skip || new Set();
  const out = [];
  for (const cls of ((sem && sem.classes) || [])) {
    const code = String(cls.code || cls.name || '').trim();
    const stamped = new Set();
    collectClassEntries(cls).forEach((e, i) => {
      if (skip.has(e.kind + 's') || !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) return;
      const it = e.item;
      let times = null, label;
      if (e.kind === 'lecture') {
        const wd = WEEKDAY_NAMES[new Date(e.date + 'T12:00:00').getDay()];
        if (!stamped.has(e.date) && classMeetsOnDate(cls, e.date, wd)) {
          stamped.add(e.date);
          const t = classTimesOn(cls, wd);
          times = itemTimes({ kind: 'lecture', meetingStartTime: t.start, meetingEndTime: t.end });
        }
        // A title that's only "Lecture 3" isn't repeated ("Lecture 3: Lecture 3").
        const lt = /^lecture\s*\d+$/i.test(String(it.title || '').trim()) ? '' : it.title;
        label = `Lecture ${e.number}${lt ? ': ' + lt : ''}`;
      } else if (e.kind === 'assignment') {
        times = itemTimes({ kind: 'assignment', assignment: it });
        label = `${it.type || 'Assignment'}: ${it.title || 'Untitled'}`;
      } else {
        times = itemTimes({ kind: 'exam', exam: it });
        label = `${getExamType(it)}: ${it.title || 'Untitled'}`;
      }
      out.push({
        uid: `${it.id || (cls.id + '-' + e.kind + '-' + i)}@hold-course`,
        date: e.date,
        start: times ? times.start : '',
        end: times ? (times.end || times.start) : '',
        summary: (isDoneLike(it.status) ? '✓ ' : '') + (code ? code + ' · ' : '') + label,
        location: e.kind === 'lecture' && !isClassOnline(cls) ? String(cls.location || '').trim() : '',
        description: cls.name && cls.name !== code ? cls.name : '',
        busy: !!times && e.kind !== 'assignment',
      });
    });
  }
  return out;
}

// #75: "Romans Reading Group: Romans 8", the one label for a meeting in an export.
function meetingExportTitle(group, m) {
  return String(group.name || '').trim() + (m.topic ? ': ' + m.topic : '');
}

// How far ahead meetings go in the calendar file when the term has no dates.
const MEETING_EXPORT_DAYS = 183;

// Which dates a calendar file lists meetings for: from the semester's start or
// today, whichever is earlier (today, with no dates), through its end or about
// the next 6 months, whichever is later, so an ongoing club doesn't drop off
// over a break or before a coming term. A group's schedule has no last date of
// its own; its end date still applies.
function meetingExportWindow(sem, todayISO) {
  const span = semesterSpan(sem);
  const ahead = addDaysISO(todayISO, MEETING_EXPORT_DAYS);
  if (!span) return { from: todayISO, to: ahead };
  return { from: span.start < todayISO ? span.start : todayISO, to: span.end > ahead ? span.end : ahead };
}

// Every group's meetings in the window, as calendarEvents' shape. Skipped dates
// are left out. UID: the group's id and the date, neither of which a schedule
// edit changes, so a re-import updates events instead of duplicating them.
function meetingCalendarEvents(data, fromISO, toISO) {
  const out = [];
  for (const group of (data && data.groups) || []) {
    const found = findClassInSemesters(data.semesters, group.classId);
    for (const m of getGroupMeetings(group, fromISO, toISO)) {
      const times = itemTimes({ kind: 'meeting', meeting: m });
      out.push({
        uid: `${group.id}-${m.date.replace(/-/g, '')}@hold-course`,
        date: m.date,
        start: times ? times.start : '',
        end: times ? (times.end || times.start) : '',
        summary: meetingExportTitle(group, m),
        location: String(group.where || '').trim(),
        description: found ? String(found.cls.name || found.cls.code || '').trim() : '',
        busy: !!times,
      });
    }
  }
  return out;
}

function icsEscape(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

// Lines longer than 75 bytes (UTF-8) continue on the next line after a space.
function icsFold(line) {
  const out = [];
  let cur = '', len = 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0);
    const b = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (len + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; }
    cur += ch; len += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

// "20261027T020922Z"
function icsStamp(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

// Times are "floating" (no time zone): 9:00 stays 9:00 in the calendar's zone.
// Timed lectures and exams show as busy; assignments and all-day items as free.
function icsCalendar(events, name, stamp) {
  const d = iso => iso.replace(/-/g, '');
  const t = hhmm => hhmm.replace(':', '') + '00';
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LiveAQuietLife//Hold Course//EN',
    'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + icsEscape(name)];
  for (const ev of events) {
    L.push('BEGIN:VEVENT', 'UID:' + ev.uid, 'DTSTAMP:' + stamp);
    if (ev.start) {
      L.push('DTSTART:' + d(ev.date) + 'T' + t(ev.start), 'DTEND:' + d(ev.date) + 'T' + t(ev.end));
    } else {
      L.push('DTSTART;VALUE=DATE:' + d(ev.date), 'DTEND;VALUE=DATE:' + d(addDaysISO(ev.date, 1)));
    }
    L.push('SUMMARY:' + icsEscape(ev.summary));
    if (ev.location) L.push('LOCATION:' + icsEscape(ev.location));
    if (ev.description) L.push('DESCRIPTION:' + icsEscape(ev.description));
    L.push('TRANSP:' + (ev.busy ? 'OPAQUE' : 'TRANSPARENT'), 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(icsFold).join('\r\n') + '\r\n';
}

// ─── CSV format (1.14.0) ─────────────────────────────────────────────────────
// One row per lecture, assignment, and exam, from the F2 walker, then one per
// group meeting with a note or topic (#75). Lecture:
// the lecture's number, or for an assignment its lecture's. Times: an
// assignment's due time is Start time. UTF-8 with a BOM, so Excel reads
// accents; a leading = + @ gets a ' so spreadsheets don't run it as a formula.
const CSV_COLUMNS = ['Semester', 'Class code', 'Class', 'Kind', 'Lecture', 'Title', 'Type', 'Date', 'Start time', 'End time', 'Status', 'Grade'];

// ─── 1.16.0 backup restore (F1, first part: parse → preview → commit) ─────────
// exportBackup wraps the data as { holdCourseBackup: 1, pluginVersion,
// exported, data }. A file with a higher format number, a newer
// pluginVersion, or a newer dataVersion came from a newer Hold Course and is
// refused: this version could drop what it doesn't know. Restore replaces
// everything, settings included; merging waits for duplicate detection
// (1.17.0). Design: ROADMAP 2026-11-10 (design).
const BACKUP_FORMAT = 1;

// -1, 0, or 1 for two "1.16.0"-style versions; a missing part counts as 0.
function compareVersions(a, b) {
  const pa = String(a || '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

// A backup file's text → { backup: { pluginVersion, exported, data } }, or
// { error } with a message for the user.
function parseBackup(text, installedVersion) {
  let obj;
  try { obj = JSON.parse(text); } catch (e) { return { error: 'This file isn’t a Hold Course backup: it isn’t valid JSON.' }; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !('holdCourseBackup' in obj)) {
    return { error: 'This file isn’t a Hold Course backup. Make one with Export backup.' };
  }
  const data = obj.data;
  const ver = String(obj.pluginVersion || '');
  const newer = (typeof obj.holdCourseBackup === 'number' && obj.holdCourseBackup > BACKUP_FORMAT)
    || (!!ver && !!installedVersion && compareVersions(ver, installedVersion) > 0)
    || (!!data && typeof data.dataVersion === 'number' && data.dataVersion > CURRENT_DATA_VERSION);
  if (newer) {
    const from = ver ? `Hold Course ${ver}` : 'a newer Hold Course';
    const have = installedVersion ? ` This vault has ${installedVersion}.` : '';
    return { error: `This backup was made with ${from}, which is newer than the one installed.${have} Update Hold Course first, then restore.` };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.semesters)) {
    return { error: 'This backup has no Hold Course data in it.' };
  }
  return { backup: { pluginVersion: ver, exported: String(obj.exported || ''), data } };
}

// What the restore preview counts, for the current data or a backup's.
// Removed (hidden) semesters count too: a restore brings them back as well.
function backupCounts(data) {
  const sems = (data && data.semesters) || [];
  const c = { semesters: sems.length, classes: 0, lectures: 0, assignments: 0, exams: 0, resources: 0, groups: ((data && data.groups) || []).length, meetings: 0 };
  for (const sem of sems) {
    c.resources += (sem.resources || []).length;
    for (const cls of (sem.classes || [])) {
      c.classes++;
      c.lectures += (cls.lectures || []).length;
      c.exams += (cls.exams || []).length;
    }
  }
  forEachAssignment(sems, () => { c.assignments++; });
  forEachSavedMeeting(data && data.groups, () => { c.meetings++; });
  return c;
}

const BACKUP_COUNT_ROWS = [
  ['semesters', 'Semesters'], ['classes', 'Classes'], ['lectures', 'Lectures'],
  ['assignments', 'Assignments and readings'], ['exams', 'Exams'], ['resources', 'Library resources'],
  ['groups', 'Groups'], ['meetings', 'Meetings with a note, topic, or change'],
];

// Every note path the data links to, once each: syllabus, lecture,
// assignment, resource, and meeting notes (the same fields rename following
// keeps up to date).
function backupNotePaths(data) {
  const out = new Set();
  const add = p => { const v = String(p || '').trim(); if (v) out.add(v); };
  for (const sem of ((data && data.semesters) || [])) {
    for (const cls of (sem.classes || [])) {
      add(cls.syllabusNote);
      for (const lec of (cls.lectures || [])) lectureNotePaths(lec).forEach(add);
    }
    for (const r of (sem.resources || [])) add(r.vaultLink);
  }
  forEachAssignment(data && data.semesters, a => add(a.linkedNote));
  forEachSavedMeeting(data && data.groups, m => add(m.note));
  return [...out];
}

// The preview's line about where the backup came from.
function backupSourceText(path, backup) {
  const d = backup.exported ? new Date(backup.exported) : null;
  const when = d && !isNaN(d) ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const ver = backup.pluginVersion;
  if (ver && when) return `${path}: made with Hold Course ${ver} on ${when}.`;
  if (ver) return `${path}: made with Hold Course ${ver}.`;
  if (when) return `${path}: made on ${when}.`;
  return path;
}

function backupMissingNotesText(n) {
  if (!n) return '';
  return n === 1
    ? '1 note the backup links to isn’t in this vault. Its link will show as missing.'
    : `${n} notes the backup links to aren’t in this vault. Their links will show as missing.`;
}

function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) || s !== s.trim() ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// A group's saved meetings that have a note or topic, oldest first. Unsaved
// schedule dates and skipped dates aren't in it. Semester and class come from
// the linked class, and stay blank without one.
function meetingCsvRows(semesters, groups) {
  const rows = [];
  for (const group of groups || []) {
    const span = groupSavedSpan(group);
    if (!span) continue;
    const found = findClassInSemesters(semesters, group.classId);
    for (const m of getGroupMeetings(group, span.first, span.last, { includeAfterEnd: true })) {
      if (!hasMeetingContent(m)) continue;
      rows.push([
        found ? found.sem.name || '' : '', found ? found.cls.code || '' : '', found ? found.cls.name || '' : '',
        'Meeting', '', meetingExportTitle(group, m), '', m.date, m.start, m.end, '', '',
      ]);
    }
  }
  return rows;
}

function itemsCsv(semesters, groups) {
  const rows = [CSV_COLUMNS];
  for (const sem of (semesters || [])) {
    for (const cls of (sem.classes || [])) {
      const lecNum = new Map();
      for (const e of collectClassEntries(cls)) {
        if (e.kind === 'lecture') lecNum.set(e.item, e.number);
      }
      for (const e of collectClassEntries(cls)) {
        const it = e.item;
        const t = e.kind === 'assignment' ? itemTimes({ kind: 'assignment', assignment: it })
          : e.kind === 'exam' ? itemTimes({ kind: 'exam', exam: it }) : null;
        rows.push([
          sem.name || '', cls.code || '', cls.name || '',
          e.kind === 'lecture' ? 'Lecture' : e.kind === 'exam' ? 'Exam' : 'Assignment',
          e.kind === 'lecture' ? e.number : (e.lecture ? lecNum.get(e.lecture) || '' : ''),
          it.title || '',
          e.kind === 'lecture' ? '' : e.kind === 'exam' ? getExamType(it) : (it.type || ''),
          e.date, t ? t.start : '', t && !t.due ? t.end : '',
          statusLabel(it.status), e.kind === 'lecture' ? '' : (it.grade || ''),
        ]);
      }
    }
  }
  rows.push(...meetingCsvRows(semesters, groups));
  return '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ─── Task sync (#73, 1.16.0) ─────────────────────────────────────────────────
// One note Hold Course owns, with a checkbox per assignment, reading, and
// exam in the current semester that isn't done (plus items ticked today).
// Ticking or unticking there changes the item's status; nothing else is read
// back. Each line ends with ^hc-<id>, the item's permanent id, so a line is
// tied to its item whatever happens to the text.
// The first line is a hidden comment with a hash of the rest of the note, as
// Hold Course wrote it. A note whose hash still matches is untouched (written
// by Hold Course here or on another device), so nothing is read back from
// it: the device that wrote it has saved the same statuses, and they arrive
// in data.json. Only a note someone edited (hash no longer matches) is read
// back. That keeps two devices from both saving the same tick (#2, #46).
// Settings keys, all absent by default: taskSync (true when on),
// taskSyncName, taskSyncFolder, taskSyncGroupBy ('class'), taskSyncFormat
// ('dataview' | 'plain').
const TASK_SYNC_NAME_DEFAULT = 'Hold Course Tasks';
// The stamp comes after the note's properties: Obsidian reads properties only
// at the very top. A note from before the properties block (no frontmatter)
// still counts as Hold Course's.
const TASK_SYNC_STAMP = /^(?:---\r?\n[\s\S]*?\r?\n---\r?\n)?%% hold-course-tasks ([0-9a-f]{8}) %%\r?\n/;
// cssclasses puts hc-tasks on the note's view, so styles.css hides the
// ^hc- block IDs in this note only (Live Preview shows them; Reading view
// already hides them). The IDs stay in the file: sync still reads them.
const TASK_SYNC_FRONTMATTER = '---\ncssclasses:\n  - hc-tasks\n---\n';
const TASK_FORMATS = { tasks: 'Tasks', dataview: 'Dataview', plain: 'Plain' };
const TASK_GROUP_BY = { due: 'Due date', class: 'Class' };
const TASKS_PLUGIN_ID = 'obsidian-tasks-plugin';
// Block IDs allow letters, numbers, and dashes only.
const TASK_ID_OK = /^[A-Za-z0-9-]+$/;

// FNV-1a, 32 bits, as 8 hex digits. Not for security: it only tells
// "as Hold Course wrote it" from "edited since".
function taskSyncHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function taskSyncFolder(settings) {
  return String((settings && settings.taskSyncFolder) || '').trim()
    .replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

// The note's name without .md; blank or unusable means the default.
function taskSyncName(settings) {
  const raw = String((settings && settings.taskSyncName) || '').trim().replace(/\.md$/i, '');
  return (raw && safeFileName(raw)) || TASK_SYNC_NAME_DEFAULT;
}

function taskSyncPath(settings) {
  const folder = taskSyncFolder(settings);
  const name = taskSyncName(settings) + '.md';
  return folder ? folder + '/' + name : name;
}

// Sets taskSyncName and taskSyncFolder from a vault path, removing each key
// when it's back at its default.
function setTaskSyncPath(settings, path) {
  const p = String(path || '').replace(/\.md$/i, '');
  const slash = p.lastIndexOf('/');
  const folder = slash >= 0 ? p.slice(0, slash) : '';
  const name = slash >= 0 ? p.slice(slash + 1) : p;
  if (folder) settings.taskSyncFolder = folder; else delete settings.taskSyncFolder;
  if (name && name !== TASK_SYNC_NAME_DEFAULT) settings.taskSyncName = name; else delete settings.taskSyncName;
}

// What the note holds, from one semester: assignments and readings (the
// walker) and exams, in classes that are still going (#55). Items whose id
// can't be a block ID are left out.
function taskSyncEntries(sem) {
  const out = [];
  for (const cls of ((sem && sem.classes) || [])) {
    if (isClassInactive(cls)) continue;
    forEachClassAssignment(cls, (a) => {
      if (a && TASK_ID_OK.test(String(a.id || ''))) out.push({ kind: 'assignment', item: a, cls });
    });
    for (const ex of (cls.exams || [])) {
      if (ex && TASK_ID_OK.test(String(ex.id || ''))) out.push({ kind: 'exam', item: ex, cls });
    }
  }
  return out;
}

// { ours, intact }: ours when the note starts with Hold Course's stamp (an
// empty note counts too: nothing to lose); intact when the rest still
// matches the stamp's hash.
function taskFileState(text) {
  const t = String(text || '');
  if (!t.trim()) return { ours: true, intact: true };
  const m = t.match(TASK_SYNC_STAMP);
  if (!m) return { ours: false, intact: false };
  const rest = t.slice(m[0].length).replace(/\r\n/g, '\n');
  return { ours: true, intact: taskSyncHash(rest) === m[1] };
}

// Every task line with a ^hc- block ID: Map id → { mark, doneDate }. mark is
// the character in the box; doneDate is a done date in any of the three
// formats, or ''.
function parseTaskLines(text) {
  const out = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*[-*+] \[(.)\]/);
    if (!m) continue;
    const id = line.match(/\^hc-([A-Za-z0-9-]+)\s*$/);
    if (!id) continue;
    const done = line.match(/✅ (\d{4}-\d{2}-\d{2})/)
      || line.match(/\[completion::\s*(\d{4}-\d{2}-\d{2})\s*\]/)
      || line.match(/· done (\d{4}-\d{2}-\d{2})/);
    out.set(id[1], { mark: m[1], doneDate: done ? done[1] : '' });
  }
  return out;
}

// The status a box asks for, or null for no change. [x] → done; [/] → in
// progress (assignments only: exams are done or not); [ ] on a done item →
// not started, and on an in-progress one leaves it alone, since [ ] is how
// in progress is written without the Tasks plugin. Anything else: no change.
function taskMarkStatus(mark, status, kind) {
  if (mark === 'x' || mark === 'X') return isDoneLike(status) ? null : 'done';
  if (mark === '/') return (kind === 'assignment' && status !== 'in-progress') ? 'in-progress' : null;
  if (mark === ' ') return isDoneLike(status) ? 'not-started' : null;
  return null;
}

// The changes an edited note asks for: [{ entry, status }].
function taskReadBack(sem, parsed) {
  const out = [];
  for (const entry of taskSyncEntries(sem)) {
    const line = parsed.get(entry.item.id);
    if (!line) continue;
    const status = taskMarkStatus(line.mark, entry.item.status, entry.kind);
    if (status) out.push({ entry, status });
  }
  return out;
}

// A done item stays in the note only on the day it was ticked. The note is
// where that day is kept (not on the item, Principle 1): a line already
// ticked carries its done date; one ticked just now (in Hold Course, or in
// the note without a date) gets today's. Returns the date, or '' to leave
// the item out. Done before it was ever in the note: left out.
function taskDoneDate(prior, todayISO) {
  if (!prior) return '';
  const ticked = prior.mark === 'x' || prior.mark === 'X';
  if (!ticked || !prior.doneDate) return todayISO;
  return prior.doneDate === todayISO ? todayISO : '';
}

function taskLineTitle(entry) {
  const title = String(entry.item.title || '').replace(/\s+/g, ' ').trim() || 'Untitled';
  return `${title} (${classLabel(entry.cls)})`;
}

// One line. The due and done dates in the chosen format; the block ID last.
function taskLine(entry, mark, doneDate, format) {
  const due = entry.item.dueDate || '';
  let s = `- [${mark}] ${taskLineTitle(entry)}`;
  if (format === 'dataview') {
    if (due) s += ` [due:: ${due}]`;
    if (doneDate) s += ` [completion:: ${doneDate}]`;
  } else if (format === 'plain') {
    if (due) s += ` · due ${due}`;
    if (doneDate) s += ` · done ${doneDate}`;
  } else {
    if (due) s += ` 📅 ${due}`;
    if (doneDate) s += ` ✅ ${doneDate}`;
  }
  return s + ` ^hc-${entry.item.id}`;
}

function compareTaskRows(a, b) {
  const da = a.entry.item.dueDate || '', db = b.entry.item.dueDate || '';
  if (da !== db) return !da ? 1 : !db ? -1 : da.localeCompare(db);
  const ca = classLabel(a.entry.cls), cb = classLabel(b.entry.cls);
  if (ca !== cb) return ca.localeCompare(cb);
  return String(a.entry.item.title || '').localeCompare(String(b.entry.item.title || ''));
}

// The whole note. prior: parseTaskLines of the note as it is (for done
// dates). opts: { todayISO, format, groupBy, inProgress } where inProgress
// says [/] may be written (the Tasks plugin is on).
function taskSyncMarkdown(sem, prior, opts) {
  const today = opts.todayISO;
  const weekEnd = addDaysISO(today, 7);
  const rows = [];
  for (const entry of taskSyncEntries(sem)) {
    const status = entry.item.status;
    if (isDoneLike(status)) {
      const doneDate = taskDoneDate(prior.get(entry.item.id), today);
      if (doneDate) rows.push({ entry, mark: 'x', doneDate, done: true });
    } else {
      const mark = (status === 'in-progress' && opts.inProgress && entry.kind === 'assignment') ? '/' : ' ';
      rows.push({ entry, mark, doneDate: '', done: false });
    }
  }
  rows.sort(compareTaskRows);

  const sections = [];
  if (opts.groupBy === 'class') {
    for (const cls of ((sem && sem.classes) || [])) {
      const list = rows.filter(r => r.entry.cls === cls);
      if (list.length) sections.push([classFullName(cls), list]);
    }
  } else {
    const bucket = (r) => {
      if (r.done) return 'Done today';
      const d = r.entry.item.dueDate;
      if (!d) return 'No due date';
      if (d < today) return 'Overdue';
      if (d === today) return 'Today';
      if (d <= weekEnd) return 'Next 7 days';
      return 'Later';
    };
    for (const name of ['Overdue', 'Today', 'Next 7 days', 'Later', 'No due date', 'Done today']) {
      const list = rows.filter(r => bucket(r) === name);
      if (list.length) sections.push([name, list]);
    }
  }

  const lines = [];
  const term = sem ? (sem.name || 'this semester') : 'no semester yet';
  lines.push(`*Hold Course keeps this note (${term}). Tick a task here or in Hold Course and the other follows. Other changes here are replaced.*`);
  for (const [heading, list] of sections) {
    lines.push('', `## ${heading}`, '');
    for (const r of list) lines.push(taskLine(r.entry, r.mark, r.doneDate, opts.format));
  }
  const body = lines.join('\n') + '\n';
  return TASK_SYNC_FRONTMATTER + `%% hold-course-tasks ${taskSyncHash(body)} %%\n` + body;
}

// ─── Vault-task import (1.17.0) ──────────────────────────────────────────────
// Reads one checkbox line from a note the user owns, in any of four formats,
// whether or not its plugin is installed: plain, Tasks (emoji), Dataview
// ([key:: value]), Operon ({{key:: value}}). Returns null for a non-task line.
// Only the due date is kept as a date; other date fields are stripped from
// the title and left in the note. id is the line's own ID, if it has one:
// Operon's operonId, Tasks' 🆔, Dataview's [id:: ], or a ^block-id (the last
// one wins only when nothing else is there). Design: Vault task import
// design.md §3–4.
const VT_DATE = /(\d{4}-\d{2}-\d{2})/.source;
function parseVaultTaskLine(line) {
  const m = String(line || '').match(/^(\s*)[-*+] \[(.)\] ?(.*)$/);
  if (!m) return null;
  let rest = m[3];
  const out = { indent: m[1].replace(/\t/g, '    ').length, mark: m[2], title: '', dueDate: '', doneDate: '',
    id: null, format: 'plain', repeating: false, tags: [] };
  const take = (re) => { const r = rest.match(re); if (r) rest = rest.replace(re, ' '); return r; };
  // Operon: {{key:: value}} fields.
  const operon = {};
  rest = rest.replace(/\{\{\s*([A-Za-z]+)::\s*([^}]*?)\s*\}\}/g, (_, k, v) => { operon[k] = v; return ' '; });
  if (Object.keys(operon).length) {
    out.format = 'operon';
    if (operon.operonId) out.id = { kind: 'operon', value: operon.operonId };
    if (/^\d{4}-\d{2}-\d{2}/.test(operon.dateDue || '')) out.dueDate = operon.dateDue.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}/.test(operon.dateCompleted || '')) out.doneDate = operon.dateCompleted.slice(0, 10);
    if (operon.repeat) out.repeating = true;
  }
  // Dataview: [key:: value] or (key:: value).
  const dv = {};
  rest = rest.replace(/[\[(]\s*([A-Za-z][\w-]*)::\s*([^\])]*?)\s*[\])]/g, (_, k, v) => { dv[k.toLowerCase()] = v; return ' '; });
  if (Object.keys(dv).length && out.format === 'plain') out.format = 'dataview';
  if (!out.dueDate && /^\d{4}-\d{2}-\d{2}/.test(dv.due || '')) out.dueDate = dv.due.slice(0, 10);
  if (!out.doneDate && /^\d{4}-\d{2}-\d{2}/.test(dv.completion || '')) out.doneDate = dv.completion.slice(0, 10);
  if (!out.id && dv.id) out.id = { kind: 'dataview', value: dv.id };
  if (dv.repeat) out.repeating = true;
  // Tasks: emoji fields. Dates first, then the recurrence rule (text up to
  // the next emoji field), then 🆔 / ⛔ / priorities / 🏁.
  const emojiDate = (e) => take(new RegExp(e + /\uFE0F?\s*/.source + VT_DATE));
  const due = emojiDate('📅'); const done = emojiDate('✅');
  for (const e of ['⏳', '🛫', '➕', '❌']) emojiDate(e);
  const rec = take(/🔁\s*[^📅⏳🛫➕✅❌🆔⛔🏁🔺⏫🔼🔽⏬^#]*/u);
  const tid = take(/🆔\s*([\w-]+)/u);
  take(/⛔\s*[\w,\s-]*?(?=\s[^\w,\s-]|$)/u);
  take(/🏁\s*\w+/u);
  rest = rest.replace(/[🔺⏫🔼🔽⏬]️?/gu, ' ');
  if (due || done || rec || tid) { if (out.format === 'plain') out.format = 'tasks'; }
  if (!out.dueDate && due) out.dueDate = due[1];
  if (!out.doneDate && done) out.doneDate = done[1];
  if (rec) out.repeating = true;
  if (!out.id && tid) out.id = { kind: 'tasks', value: tid[1] };
  // A ^block-id at the end.
  const block = take(/\s\^([A-Za-z0-9-]+)\s*$/);
  if (block) out.blockId = block[1];
  if (!out.id && block) out.id = { kind: 'block', value: block[1] };
  // Tags are listed for class and filter matching, and taken out of the
  // title (user, 2026-12-01: cluttered otherwise; it also keeps a title
  // fingerprint steady when a tag is added or removed). A line that is only
  // tags keeps them as its title.
  out.tags = (rest.match(/(^|\s)#[^\s#]+/g) || []).map(t => t.trim().slice(1).toLowerCase());
  const bare = rest.replace(/(^|\s)#[^\s#]+/g, ' ').replace(/\s+/g, ' ').trim();
  out.title = bare || rest.replace(/\s+/g, ' ').trim();
  return out;
}

// Which notes are read (design §1, Q1): a note in a listed folder, or a task
// whose line or note carries a listed tag. Folders and tags come from
// Settings; nothing listed reads nothing (Principle 5). Hold Course's own
// tasks note and .trash are always left out. Tags without '#', lowercase.
function vaultTaskFolderMatch(path, folders) {
  const p = String(path || '');
  return (folders || []).some(f => {
    const d = String(f || '').trim().replace(/^\/+|\/+$/g, '');
    return d === '' ? false : (p === d || p.startsWith(d + '/'));
  });
}
function normTag(t) { return String(t || '').trim().replace(/^#/, '').toLowerCase(); }
function vaultTaskIncluded(path, noteTags, lineTags, opts) {
  const p = String(path || '');
  if (!p.endsWith('.md') || p.startsWith('.trash/') || p === opts.skipPath) return false;
  if (vaultTaskFolderMatch(p, opts.folders)) return true;
  const want = (opts.tags || []).map(normTag).filter(Boolean);
  if (!want.length) return false;
  // A tag matches itself and its children: #hc matches #hc/bib212.
  const hit = (t) => { const n = normTag(t); return want.some(w => n === w || n.startsWith(w + '/')); };
  return (noteTags || []).some(hit) || (lineTags || []).some(hit);
}

// A class code in a comparable form: "BIB 212", "bib-212", "#BIB212" → "bib212".
function normClassCode(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

// Which class a task goes to (design §2, Q2), in order: (1) a code on the
// line, as a tag (#BIB212, #hc/BIB212) or in the title ("BIB 212", any
// spacing); (2) the note's folder (the class's Create note folder) or a
// note the class links (syllabus, lecture, assignment notes); (3) the class
// remembered for this note. More than one class at a step means that step
// can't decide. Returns { cls, by } or null (the preview asks).
function matchVaultTaskClass(task, classes, opts) {
  const list = (classes || []).filter(c => c && !isClassInactive(c));
  const one = (arr, by) => (arr.length === 1 ? { cls: arr[0], by } : null);
  const tagCodes = new Set((task.tags || []).map(t => normClassCode(normTag(t).split('/').pop())));
  const byCode = list.filter(c => {
    const code = normClassCode(c.code);
    if (code.length < 2) return false;
    if (tagCodes.has(code)) return true;
    const parts = String(c.code).trim().split(/[\s\-_.]+/).filter(Boolean).map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return parts.length > 0 && new RegExp('(^|[^A-Za-z0-9])' + parts.join('[\\s\\-_.]*') + '(?![A-Za-z0-9])', 'i').test(task.title || '');
  });
  if (byCode.length) return one(byCode, 'code');
  const path = String(task.path || '');
  const folders = opts.classFolders || new Map();
  const byFolder = list.filter(c => {
    const f = folders.get(c.id);
    if (f && path.startsWith(f + '/')) return true;
    if (String(c.syllabusNote || '').trim() === path) return true;
    let linked = false;
    for (const lec of (c.lectures || [])) if (lectureNotePaths(lec).includes(path)) linked = true;
    forEachClassAssignment(c, a => { if (String(a.linkedNote || '').trim() === path) linked = true; });
    return linked;
  });
  if (byFolder.length) return one(byFolder, 'folder');
  const remembered = opts.remembered && opts.remembered[path];
  const r = remembered && list.find(c => c.id === remembered);
  return r ? { cls: r, by: 'remembered' } : null;
}

// The identity an imported item keeps in item.uid (F3; design §4, Q3).
// Operon and Tasks IDs are vault-wide; a block ID or Dataview id is only
// unique within its note, so the path goes with it. No ID: a fingerprint of
// the note and the title, which breaks on a rename (the preview's
// "Same task?" puts it back together).
function vaultTaskUid(path, parsed) {
  const id = parsed && parsed.id;
  if (id && (id.kind === 'operon' || id.kind === 'tasks')) return `${id.kind}:${id.value}`;
  if (id) return `${id.kind}:${path}#${id.value}`;
  return `title:${path}#${String((parsed && parsed.title) || '').toLowerCase().replace(/\s+/g, ' ').trim()}`;
}

// A box's status: x → done, / → in progress, space → not started; other
// marks (cancelled, custom) → null.
function vaultMarkStatus(mark) {
  if (mark === 'x' || mark === 'X') return 'done';
  if (mark === '/') return 'in-progress';
  if (mark === ' ') return 'not-started';
  return null;
}
function vaultItemStatus(a) { return isDoneLike(a.status) ? 'done' : (a.status === 'in-progress' ? 'in-progress' : 'not-started'); }

// Every item imported from a note, by uid: Map uid → { item, cls }.
function vaultTaskIndex(sem) {
  const out = new Map();
  for (const cls of ((sem && sem.classes) || [])) {
    forEachClassAssignment(cls, (a) => {
      if (a && a.uid && a.source && a.source.kind === 'vault-task') out.set(a.uid, { item: a, cls });
    });
  }
  return out;
}

// The plan the preview shows (F1: parse → preview → commit; design §5–7).
// found: [{ path, line, parsed, uid, match }] from the scan; index from
// vaultTaskIndex; scanned: the paths read. Rows:
//  new      a task not imported yet. Open ones only: a task already done or
//           cancelled in the note isn't brought in. cls is null when no
//           class matched (the preview asks).
//  changed  an imported item whose note changed: one entry per field
//           (title, dueDate, status). Offered checked when only the note
//           changed; when both sides changed, Hold Course wins (unchecked).
//  same     an imported item that matches its line (counted in unchanged).
//  gone     an imported item whose line isn't in a note that was read, or
//           was cancelled there. Kept unless checked; checked removes it.
// empty: no tasks found at all where items were imported before (a folder
// renamed, a sync not finished): nothing is offered for removal.
const VT_FIELDS = ['title', 'dueDate', 'status'];
function planVaultImport(found, index, scanned) {
  const rows = { new: [], changed: [], gone: [], same: [], unchanged: 0, empty: false };
  const seenUids = new Set();
  for (const t of (found || [])) {
    if (seenUids.has(t.uid)) continue; // the same ID twice: the first wins
    seenUids.add(t.uid);
    const hit = index.get(t.uid);
    const noteStatus = vaultMarkStatus(t.parsed.mark);
    if (!hit) {
      if (noteStatus && noteStatus !== 'done') rows.new.push({ task: t, cls: t.match ? t.match.cls : null, by: t.match ? t.match.by : null, checked: true });
      continue;
    }
    if (!noteStatus) { rows.gone.push({ item: hit.item, cls: hit.cls, reason: 'cancelled', checked: false }); continue; }
    const seen = (hit.item.source && hit.item.source.seen) || {};
    const note = { title: t.parsed.title, dueDate: t.parsed.dueDate, status: noteStatus };
    const hc = { title: hit.item.title, dueDate: hit.item.dueDate || '', status: vaultItemStatus(hit.item) };
    const fields = [];
    for (const f of VT_FIELDS) {
      if (f in seen && note[f] === seen[f]) continue; // the note didn't change
      if (note[f] === hc[f]) continue;               // already the same
      const hcChanged = f in seen && hc[f] !== seen[f];
      fields.push({ field: f, from: hc[f], to: note[f], conflict: hcChanged, checked: !hcChanged });
    }
    if (fields.length) rows.changed.push({ item: hit.item, cls: hit.cls, task: t, fields });
    else { rows.unchanged++; rows.same.push({ item: hit.item, cls: hit.cls, task: t }); }
  }
  if ((found || []).length === 0 && index.size > 0) { rows.empty = true; return rows; }
  const read = new Set(scanned || []);
  for (const [uid, hit] of index) {
    if (seenUids.has(uid)) continue;
    const p = hit.item.source && hit.item.source.path;
    if (!p || read.has(p)) rows.gone.push({ item: hit.item, cls: hit.cls, reason: 'missing', checked: false });
  }
  return rows;
}

// Settings (1.17.0), all absent by default (Principle 5): vaultTaskFolders
// and vaultTaskTags (lists; tags without '#'), vaultTaskClassByNote
// ({ note path: class id }, the classes picked in the preview).
function vaultTaskList(text, isTags) {
  const out = [];
  for (const raw of String(text || '').split(isTags ? /[\s,]+/ : /[\n,]+/)) {
    const v = isTags ? normTag(raw) : raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}
function vaultTaskOn(settings) {
  return !!settings && ((settings.vaultTaskFolders || []).length > 0 || (settings.vaultTaskTags || []).length > 0);
}

// A note's own tags from its frontmatter: tags/tag, a list or a string.
function frontmatterTags(fm) {
  if (!fm) return [];
  const out = [];
  for (const k of ['tags', 'tag']) {
    const v = fm[k];
    const list = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[\s,]+/) : []);
    for (const t of list) { const n = normTag(t); if (n) out.push(n); }
  }
  return out;
}

// Reads one note's tasks (design §1, §3). Lines in code blocks are left
// out, and so are Hold Course's own lines (^hc- IDs). The note's tags are
// its frontmatter tags plus tags on lines that aren't tasks; a tag on a
// task line counts for that line only. Returns [{ line, text, parsed }]
// for the lines that count, or [] when none do.
function readVaultNote(path, text, fmTags, opts) {
  const lines = String(text || '').split(/\r?\n/);
  const tasks = [];
  const noteTags = (fmTags || []).map(normTag);
  let fence = null;
  lines.forEach((l, i) => {
    const f = l.match(/^\s*(```+|~~~+)/);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; return; }
    if (fence) return;
    const parsed = parseVaultTaskLine(l);
    if (parsed) {
      if (parsed.blockId && /^hc-/.test(parsed.blockId)) return;
      if (parsed.title) tasks.push({ line: i, text: l, parsed });
      return;
    }
    for (const m of (l.match(/(^|\s)#[^\s#]+/g) || [])) noteTags.push(normTag(m));
  });
  return tasks.filter(t => vaultTaskIncluded(path, noteTags, t.parsed.tags, opts));
}

// The scan (design §1–4): notes [{ path, text, fmTags }] → { found, scanned }
// for planVaultImport. Notes are read in path order, so "the first wins"
// (the same ID twice) is the same every time.
function collectVaultTasks(notes, classes, opts) {
  const found = [], scanned = [];
  const sorted = [...(notes || [])].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const n of sorted) {
    if (n.path === opts.skipPath || String(n.path).startsWith('.trash/') || !String(n.path).endsWith('.md')) continue;
    scanned.push(n.path);
    for (const t of readVaultNote(n.path, n.text, n.fmTags, opts)) {
      const task = { path: n.path, line: t.line, text: t.text, parsed: t.parsed, uid: vaultTaskUid(n.path, t.parsed) };
      task.match = matchVaultTaskClass({ ...t.parsed, path: n.path }, classes, opts);
      found.push(task);
    }
  }
  return { found, scanned };
}

// The note's values for one task, in the fields Hold Course compares.
function vaultNoteValues(t) {
  return { title: t.parsed.title, dueDate: t.parsed.dueDate || '', status: vaultMarkStatus(t.parsed.mark) };
}

// What an item keeps of its line: where it is and what was read last.
function vaultTaskSource(t) {
  return { kind: 'vault-task', path: t.path, format: t.parsed.format, seen: vaultNoteValues(t) };
}

// A field's new value on the item. Status: a box left open doesn't undo
// in progress (choice 3, as in task sync).
function vaultSetField(item, field, value) {
  if (field === 'status') {
    if (!value) return;
    if (value === 'not-started' && item.status === 'in-progress') return;
    item.status = value;
  } else if (field === 'dueDate') {
    item.dueDate = value || '';
    if (!value) delete item.dueTime;
  } else {
    item.title = value;
  }
}

// An import refreshes what an item last saw, which also clears write-back's
// holds, so a line that was out of date is tried again. An Operon repeat's
// hold stays: that line still can't be ticked from here.
function vaultKeepHold(prev, next) {
  if (prev && prev.held && prev.held.why === 'repeat') next.held = prev.held;
  return next;
}

// Commit (design §5–7): applies the checked parts of a plan.
//  new rows: added through opts.add(cls, fields) (the plugin's
//    addAssignment), with uid and source; a class picked in the preview
//    (row.picked) is remembered for the note through opts.remember.
//  changed rows: the checked fields; every field's note value is then
//    "seen", so a field left unchecked (Hold Course wins) isn't offered again.
//  same rows: seen and path refreshed.
//  gone rows: checked → opts.remove(cls, item). Unless the row is matched
//    by "Same task?" (row.sameAs = a new row): the item takes the new line's
//    uid and path, and the note's changes where Hold Course didn't change
//    the field; that new row isn't added.
// Returns { added, updated, removed, relinked, skipped } (skipped: checked
// new rows with no class).
function applyVaultPlan(rows, opts) {
  const out = { added: 0, updated: 0, removed: 0, relinked: 0, skipped: 0 };
  const taken = new Set((rows.gone || []).filter(g => g.sameAs).map(g => g.sameAs));
  for (const row of (rows.new || [])) {
    if (!row.checked || taken.has(row)) continue;
    if (!row.cls) { out.skipped++; continue; }
    const t = row.task;
    const item = opts.add(row.cls, { title: t.parsed.title, type: 'Other', dueDate: t.parsed.dueDate || '' });
    if (!item) continue;
    vaultSetField(item, 'status', vaultMarkStatus(t.parsed.mark));
    item.uid = t.uid;
    item.source = vaultTaskSource(t);
    if (row.picked && opts.remember) opts.remember(t.path, row.cls.id);
    out.added++;
  }
  for (const row of (rows.changed || [])) {
    let n = 0;
    for (const f of row.fields) if (f.checked) { vaultSetField(row.item, f.field, f.to); n++; }
    row.item.source = vaultKeepHold(row.item.source, vaultTaskSource(row.task));
    if (n) out.updated++;
  }
  for (const row of (rows.same || [])) row.item.source = vaultKeepHold(row.item.source, vaultTaskSource(row.task));
  for (const row of (rows.gone || [])) {
    if (row.sameAs) {
      const t = row.sameAs.task;
      const seen = (row.item.source && row.item.source.seen) || {};
      const note = vaultNoteValues(t);
      const hc = { title: row.item.title, dueDate: row.item.dueDate || '', status: vaultItemStatus(row.item) };
      for (const f of VT_FIELDS) if (!(f in seen) || hc[f] === seen[f]) vaultSetField(row.item, f, note[f]);
      row.item.uid = t.uid;
      row.item.source = vaultTaskSource(t);
      out.relinked++;
    } else if (row.checked) {
      opts.remove(row.cls, row.item);
      out.removed++;
    }
  }
  return out;
}

// A note or folder renamed in Obsidian: imported items, remembered classes,
// and the folder list follow it. A uid holding the path (block, Dataview,
// title) is rewritten with it. remap(path) → new path or null. Returns the
// number of changes.
function vaultTaskRemap(data, remap) {
  let count = 0;
  for (const sem of (data.semesters || [])) {
    for (const cls of (sem.classes || [])) {
      forEachClassAssignment(cls, (a) => {
        const src = a && a.source;
        if (!src || src.kind !== 'vault-task') return;
        const next = remap(src.path);
        if (!next) return;
        const m = String(a.uid || '').match(/^(block|dataview|title):/);
        if (m && a.uid.startsWith(`${m[1]}:${src.path}#`)) a.uid = `${m[1]}:${next}#` + a.uid.slice(m[0].length + src.path.length + 1);
        src.path = next;
        count++;
      });
    }
  }
  const s = data.settings || {};
  if (s.vaultTaskClassByNote) {
    for (const p of Object.keys(s.vaultTaskClassByNote)) {
      const next = remap(p);
      if (next) { s.vaultTaskClassByNote[next] = s.vaultTaskClassByNote[p]; delete s.vaultTaskClassByNote[p]; count++; }
    }
  }
  if (s.vaultTaskFolders) {
    s.vaultTaskFolders = s.vaultTaskFolders.map(f => { const next = remap(f); if (next) count++; return next || f; });
  }
  return count;
}

// ─── Vault-task write-back (1.17.0, design §8) ───────────────────────────────
// With write-back on (Settings → Import), marking an imported item done or
// not done in Hold Course ticks or unticks its line in the note, with a done
// date in the line's own format. Only done ↔ not done is written; in
// progress stays Hold Course's. The line is found by the item's uid. A line
// that's gone, or whose title or due date isn't what was last imported, is
// left alone, and the next import sorts it out.

// Items whose done state differs from what was last seen in their note,
// unless write-back already declined that state (source.held).
function vaultWriteBackPending(sem) {
  const out = [];
  for (const { item } of vaultTaskIndex(sem).values()) {
    const src = item.source;
    if (!src.path || !src.seen || !src.seen.status) continue;
    const done = isDoneLike(item.status);
    if (done === (src.seen.status === 'done')) continue;
    if (src.held && src.held.done === done) continue;
    out.push(item);
  }
  return out;
}

// Operon's modified stamp: local time, YYYY-MM-DDTHH:MM:SS.
function vaultLocalStamp(d) {
  return `${isoOfDate(d)}T${hhmmOfDate(d)}:${String(d.getSeconds()).padStart(2, '0')}`;
}

// A ^block-id not used in the note yet. Not "hc-": those are task sync's.
function vaultNewBlockId(text) {
  let id;
  do { id = 'task-' + Math.random().toString(36).slice(2, 8); } while (id.length < 11 || String(text).includes('^' + id));
  return id;
}

// A field goes before a trailing ^block-id, or at the end.
function vaultAppendField(line, field) {
  const m = line.match(/^(.*?)(\s\^[A-Za-z0-9-]+\s*)$/);
  return m ? `${m[1].replace(/\s+$/, '')} ${field}${m[2]}` : `${line.replace(/\s+$/, '')} ${field}`;
}
function vaultSetMark(line, mark) { return line.replace(/^(\s*[-*+] \[).(\])/, (_, a, b) => a + mark + b); }

// One line ticked (done) or unticked, the way its format does it:
//  Operon: the box, {{dateCompleted:: }} and {{datetimeModified:: }}, as
//    Operon's own tick writes them. A repeating one is left alone: a raw
//    tick doesn't make Operon's next occurrence (tested, Operon 4.9.0).
//  Tasks or plain, with the Tasks plugin on: what its API returns
//    (opts.toggle), which makes the next one of a 🔁 task and may return no
//    line at all (🏁 delete).
//  Tasks without the plugin: the box and ✅ date; a 🔁 line warns that the
//    next one wasn't made. Dataview: the box and [completion:: ]. Plain:
//    the box.
// Returns { lines, warn } or { skip }.
function vaultToggleLine(line, parsed, done, opts) {
  if (parsed.format === 'operon') {
    if (parsed.repeating) return { skip: 'repeat' };
    let l = vaultSetMark(line.replace(/\s*\{\{\s*(dateCompleted|datetimeModified)::[^}]*\}\}/g, ''), done ? 'x' : ' ');
    if (done) l = vaultAppendField(l, `{{dateCompleted:: ${opts.today}}}`);
    return { lines: [vaultAppendField(l, `{{datetimeModified:: ${opts.stamp}}}`)], warn: null };
  }
  if ((parsed.format === 'tasks' || parsed.format === 'plain') && opts.toggle) {
    let r = null;
    try { r = opts.toggle(line); } catch (e) { r = null; }
    if (typeof r === 'string') return { lines: r === '' ? [] : r.split(/\r?\n/), warn: null };
  }
  let l = vaultSetMark(line, done ? 'x' : ' ');
  let warn = null;
  if (parsed.format === 'tasks') {
    l = l.replace(/\s*✅️?\s*\d{4}-\d{2}-\d{2}/u, '');
    if (done) { l = vaultAppendField(l, `✅ ${opts.today}`); if (parsed.repeating) warn = 'repeat'; }
  } else if (parsed.format === 'dataview') {
    l = l.replace(/\s*[\[(]\s*completion::[^\])]*[\])]/i, '');
    if (done) l = vaultAppendField(l, `[completion:: ${opts.today}]`);
  }
  return { lines: [l], warn };
}

// Write-back for one note: items are the imported items whose line is in it.
// Returns { text, results }, a result per item:
//  { item, ok: true, status, uid, same, warn }: status is the note's now
//    (same: it already matched, nothing written); uid changes when a line
//    with no ID of its own got a ^block-id (design Q3), which makes every
//    later match exact.
//  { item, ok: false, why }: 'missing' (no line with its uid), 'changed'
//    (title or due date not what was last imported, or cancelled), 'repeat'
//    (a repeating Operon task: tick it in Operon).
// A line that got a block ID earlier, when this item's uid wasn't saved
// (reloaded mid-run), is still found by its title.
function vaultWriteBack(path, text, items, opts) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = String(text).split(/\r?\n/);
  const results = [];
  const find = (uid) => {
    let fence = null, fallback = -1, fp = null;
    for (let i = 0; i < lines.length; i++) {
      const f = lines[i].match(/^\s*(```+|~~~+)/);
      if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; continue; }
      if (fence) continue;
      const p = parseVaultTaskLine(lines[i]);
      if (!p || !p.title || (p.blockId && /^hc-/.test(p.blockId))) continue;
      if (vaultTaskUid(path, p) === uid) return { at: i, parsed: p };
      if (fallback < 0 && uid.startsWith('title:') && p.id && p.id.kind === 'block' && /^task-/.test(p.id.value)
        && vaultTaskUid(path, { title: p.title }) === uid) { fallback = i; fp = p; }
    }
    return fallback >= 0 ? { at: fallback, parsed: fp, uid: vaultTaskUid(path, fp) } : null;
  };
  for (const item of (items || [])) {
    const seen = (item.source && item.source.seen) || {};
    const done = isDoneLike(item.status);
    const hit = find(String(item.uid || ''));
    if (!hit) { results.push({ item, ok: false, why: 'missing' }); continue; }
    const parsed = hit.parsed;
    let uid = hit.uid || item.uid;
    const noteStatus = vaultMarkStatus(parsed.mark);
    if (!noteStatus || parsed.title !== seen.title || (parsed.dueDate || '') !== (seen.dueDate || '')) {
      results.push({ item, ok: false, why: 'changed' });
      continue;
    }
    if ((noteStatus === 'done') === done) { results.push({ item, ok: true, status: noteStatus, uid, same: true, warn: null }); continue; }
    let line = lines[hit.at];
    if (!parsed.id && opts.blockId) {
      const id = opts.blockId(lines.join('\n'));
      line = line.replace(/\s+$/, '') + ' ^' + id;
      uid = `block:${path}#${id}`;
    }
    const r = vaultToggleLine(line, parsed, done, opts);
    if (r.skip) { results.push({ item, ok: false, why: r.skip }); continue; }
    lines.splice(hit.at, 1, ...r.lines);
    results.push({ item, ok: true, status: done ? 'done' : 'not-started', uid, same: false, warn: r.warn });
  }
  return { text: lines.join(eol), results };
}

// The notice lines for what write-back left alone or couldn't finish.
function vaultWriteBackMessages(results) {
  const out = [];
  for (const r of (results || [])) {
    const t = `"${r.item.title}"`;
    const note = String((r.item.source && r.item.source.path) || '').split('/').pop().replace(/\.md$/, '');
    if (r.ok && r.warn === 'repeat') out.push(`${t} was ticked in ${note}, but the Tasks plugin is off, so its next repeat wasn't made.`);
    else if (r.why === 'missing') out.push(`${t}: its line in ${note} wasn't found, so nothing was ticked there.`);
    else if (r.why === 'changed') out.push(`${t}: its line in ${note} changed since the last import, so it was left alone. Import tasks to bring it up to date.`);
    else if (r.why === 'repeat') out.push(`${t} repeats in Operon: tick it in ${note} with Operon too, so Operon makes the next one.`);
  }
  return out;
}

// Monday of the week holding an ISO date.
function weekMondayISO(iso) {
  const d = new Date(iso + 'T12:00:00');
  return addDaysISO(iso, -((d.getDay() + 6) % 7));
}

// #44 syllabus schedule, format-neutral. Two shapes:
//   { mode: 'weeks', weeks: [{ number, start, end, days: [{ date, lectures, items }] }], undated }
//   { mode: 'list', undated }   (nothing in the class has a date)
// undated: { lectures: [{ entry, items }], loose: [entries] }.
// Week 1 is the Monday-to-Sunday week holding the class start date, or the
// earliest dated entry if that comes first. An undated assignment under a
// dated lecture shows with that lecture (withLecture: true). Within a day:
// lectures, then exams, then assignments in walker order.
function buildSyllabusSchedule(cls) {
  const entries = collectClassEntries(cls);
  const items = entries.filter(e => e.kind !== 'lecture');
  const lectures = entries.filter(e => e.kind === 'lecture');
  const shown = items.map(e => (!e.date && e.lecture && e.lecture.date)
    ? { ...e, date: e.lecture.date, withLecture: true } : e);

  const undated = { lectures: [], loose: [] };
  for (const lec of lectures) {
    if (lec.date) continue;
    undated.lectures.push({ entry: lec, items: shown.filter(e => !e.date && e.lecture === lec.item) });
  }
  undated.loose = shown.filter(e => !e.date && !e.lecture);

  const dated = [...lectures, ...shown].filter(e => e.date);
  if (!dated.length) return { mode: 'list', undated };

  const earliest = dated.reduce((m, e) => (e.date < m ? e.date : m), dated[0].date);
  const anchor = (cls.startDate && cls.startDate < earliest) ? cls.startDate : earliest;
  const week1 = weekMondayISO(anchor);
  const order = { lecture: 0, exam: 1, assignment: 2 };
  const byWeek = new Map();
  for (const e of dated) {
    const n = Math.floor(daysBetweenISO(week1, e.date) / 7) + 1;
    if (!byWeek.has(n)) byWeek.set(n, new Map());
    const days = byWeek.get(n);
    if (!days.has(e.date)) days.set(e.date, []);
    days.get(e.date).push(e);
  }
  const weeks = [...byWeek.keys()].sort((a, b) => a - b).map(n => {
    const start = addDaysISO(week1, (n - 1) * 7);
    const days = [...byWeek.get(n).keys()].sort().map(date => {
      const list = byWeek.get(n).get(date).map((e, i) => ({ e, i }))
        .sort((x, y) => (order[x.e.kind] - order[y.e.kind]) || (x.i - y.i)).map(x => x.e);
      return { date, lectures: list.filter(e => e.kind === 'lecture'), items: list.filter(e => e.kind !== 'lecture') };
    });
    return { number: n, start, end: addDaysISO(start, 6), days };
  });
  return { mode: 'weeks', weeks, undated };
}

function formatDateYear(iso) {
  if (!iso) return '';
  return new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// #44 syllabus, Markdown format. The course header always comes first; the
// sections after it follow the syllabus note (opts.noteText, see
// syllabusBlocks). Readings, Grading, and Schedule are generated here.
// Never shows status, grades, or progress. Possibly private fields only when
// opts asks: keyConcepts (lec.notes), noteTitles (lec.vaultLink,
// assignment.linkedNote, as [[path|title]]), itemNotes (assignment and exam
// notes). Lines end in two spaces where a break is wanted (a hard break that
// works with or without strict line breaks).
function syllabusMarkdown(cls, sem, opts) {
  opts = opts || {};
  let L = [];
  // Runs fn with L pointed at a fresh array and returns what it pushed, so
  // each generated section can be built first and placed later.
  const capture = fn => { const saved = L; L = []; fn(); const out = L; L = saved; return out; };
  const br = s => L.push(s + '  ');
  L.push(`# ${[cls.code, cls.name].filter(Boolean).join(' — ') || 'Syllabus'}`, '');

  const term = [];
  if (sem && sem.name) term.push(sem.name);
  if (cls.startDate && cls.endDate) term.push(`${formatDate(cls.startDate)} – ${formatDateYear(cls.endDate)}`);
  else if (cls.startDate) term.push(`Begins ${formatDateYear(cls.startDate)}`);
  else if (cls.endDate) term.push(`Ends ${formatDateYear(cls.endDate)}`);
  if (term.length) br(term.join(' · '));

  const credits = getClassCredits(cls);
  if (credits != null) br(`**Credits:** ${credits}`);
  const person = (name, email) => [name, email].filter(Boolean).join(' · ');
  if (cls.professorName || cls.professorEmail) br(`**Professor:** ${person(cls.professorName, cls.professorEmail)}`);
  if (cls.officeHours) br(`**Office hours:** ${cls.officeHours}`);
  if (cls.taName || cls.taEmail) br(`**TA:** ${person(cls.taName, cls.taEmail)}`);
  if (cls.taOfficeHours) br(`**TA office hours:** ${cls.taOfficeHours}`);
  if (isClassOnline(cls)) {
    br(`**Format:** Online${cls.location ? ' · ' + cls.location : ''}`);
  } else if ((cls.meetingDays || []).length) {
    const bits = [classScheduleText(cls, ', ', { startOnly: true })];
    if (cls.location) bits.push(cls.location);
    br(`**Meets:** ${bits.join(' · ')}`);
  } else if (cls.location) {
    br(`**Location:** ${cls.location}`);
  }
  if (L[L.length - 1] !== '') L.push('');

  const lecLine = e => `Lecture ${e.number}${e.item.title ? ': ' + e.item.title : ''}`;
  const titleOf = item => item.title || 'Untitled';
  // Free text from notes: blank lines dropped, a leading # escaped so a note
  // can't start a heading inside the syllabus.
  const textLines = (text, indent) => String(text || '').split(/\r?\n/)
    .map(x => x.trimEnd()).filter(x => x.trim())
    .map(x => indent + x.replace(/^(\s*)#/, '$1\\#') + '  ');
  const noteLink = path => {
    if (opts.noteExists && !opts.noteExists(path)) return '';
    const p = String(path || '').trim().replace(/\.md$/i, '');
    return p ? `[[${p}|${p.split('/').pop()}]]` : '';
  };
  const lectureBlock = (e, day) => {
    L.push(`**${day ? day + ' — ' : ''}${lecLine(e)}**  `);
    const links = opts.noteTitles ? lectureNotePaths(e.item).map(noteLink).filter(Boolean) : [];
    if (links.length) L.push(`Notes: ${links.join(' · ')}  `);
    if (opts.keyConcepts) L.push(...textLines(e.item.notes, ''));
  };
  const itemLines = e => {
    let head = e.kind === 'exam' ? `- **${getExamType(e.item)}:** ${titleOf(e.item)}` : `- ${e.item.type || 'Other'}: ${titleOf(e.item)}`;
    if (opts.noteTitles && noteLink(e.item.linkedNote)) head += ` · ${noteLink(e.item.linkedNote)}`;
    const body = opts.itemNotes ? textLines(e.item.notes, '  ') : [];
    return body.length ? [head + '  ', ...body] : [head];
  };
  // #44 C: Library resources tagged to this class, grouped by role. With no
  // roles set it's one plain list; with roles, unmarked ones go under "Other".
  const reading = syllabusReadingGroups(cls, sem);
  const readingsBody = capture(() => {
    const bookLine = r => `- ${r.author ? r.author + ', ' : ''}*${titleOf(r)}*`;
    for (const g of reading) {
      if (g.label) L.push(`**${g.label}**  `);
      for (const r of g.items) L.push(bookLine(r));
      L.push('');
    }
  });

  // #44 B: weights by type (F7) and the grading scale. Only for a graded
  // class with weights set; nothing otherwise. opts.scale is the scale the
  // plugin resolved (class → settings → default); without it, class → default.
  const grading = syllabusGrading(cls, opts.scale);
  const gradingBody = capture(() => {
    if (!grading) return;
    L.push('| Category | Weight |', '|---|---|');
    const cell = t => String(t).replace(/\|/g, '\\|');
    for (const w of grading.weights) L.push(`| ${cell(w.category)} | ${formatPercent(w.weight)}% |`);
    L.push(`| **Total** | **${formatPercent(grading.total)}%** |`, '');
    L.push('| Grade | Percent |', '|---|---|');
    for (const r of grading.scale) L.push(`| ${cell(r.letter)} | ${r.label} |`);
    L.push('');
  });

  const s = buildSyllabusSchedule(cls);
  const hasUndated = s.undated.lectures.length || s.undated.loose.length;
  const scheduleBody = capture(() => {
    if (s.mode === 'weeks') {
      for (const w of s.weeks) {
        L.push(`### Week ${w.number} · ${formatDate(w.start)} – ${formatDate(w.end)}`, '');
        for (const d of w.days) {
          const day = formatDateWithDay(d.date);
          if (d.lectures.length) for (const lec of d.lectures) lectureBlock(lec, day);
          else L.push(`**${day}**  `);
          for (const it of d.items) L.push(...itemLines(it));
          L.push('');
        }
      }
      if (hasUndated) L.push('### Not yet scheduled', '');
    }
    if (hasUndated) {
      for (const u of s.undated.lectures) {
        lectureBlock(u.entry, '');
        for (const it of u.items) L.push(...itemLines(it));
        L.push('');
      }
      if (s.undated.loose.length) {
        if (s.undated.lectures.length) L.push('**Other work**  ');
        for (const it of s.undated.loose) L.push(...itemLines(it));
        L.push('');
      }
    }
  });

  // #44 A: place sections in the note's order. A generated section shows its
  // content, then any text written under its heading in the note; a plain
  // note section shows only when it has text (an untouched template heading
  // stays out).
  // Text above the note's first "## " is an introduction, right after the
  // course header (syllabusIntro).
  const intro = syllabusIntro(opts.noteText);
  if (intro.length) L.push(...intro, '');

  const generated = { readings: readingsBody, grading: gradingBody, schedule: scheduleBody };
  const hasText = lines => lines.some(x => x.trim());
  for (const b of syllabusBlocks(opts.noteText)) {
    const gen = b.key ? generated[b.key] : [];
    if (!hasText(gen) && !hasText(b.body)) continue;
    L.push(`## ${b.heading}`, '');
    if (hasText(gen)) L.push(...gen, '');
    if (hasText(b.body)) L.push(...b.body, '');
  }
  return L.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

// #44 A, format-neutral: the syllabus note split at its "## " headings.
// Returns [{ heading, key, body: [lines] }] in note order. key is
// 'readings' | 'grading' | 'schedule' for the generated sections (first
// match only; a repeat is a plain section), else null. Text above the first
// "## " isn't a block (see syllabusIntro), and fenced code blocks are never
// split. With a note (any string, even empty), a generated section appears
// only where the note has its heading: deleting the heading leaves it out
// (the export dialog says so, syllabusOmitted). No note (null/undefined)
// means just those three, in that order.
const SYLLABUS_KEYS = ['readings', 'grading', 'schedule'];
const SYLLABUS_HEADINGS = { readings: 'Readings', grading: 'Grading', schedule: 'Schedule' };
// Common syllabus wordings, so a renamed heading still gets its content.
// Matched lowercased, with * _ : stripped.
const SYLLABUS_ALIASES = {};
for (const [key, names] of Object.entries({
  readings: ['readings', 'reading', 'required reading', 'required readings', 'texts', 'course texts',
    'required texts', 'textbooks', 'required textbooks', 'books', 'course materials', 'required materials',
    'materials', 'bibliography'],
  grading: ['grading', 'grades', 'grade breakdown', 'grading policy', 'assessment', 'assessments', 'evaluation'],
  schedule: ['schedule', 'course schedule', 'class schedule', 'weekly schedule', 'tentative schedule',
    'calendar', 'course calendar', 'course outline'],
})) for (const n of names) SYLLABUS_ALIASES[n] = key;
// #44 A: the note's text above its first "## " (outside code fences), as
// lines. Left out: frontmatter, %% %% and <!-- --> comments (hidden in
// Obsidian too), and "# " title lines (a note's own title isn't the
// syllabus's). [] when there's nothing else, or no note.
function syllabusIntro(noteText) {
  if (noteText == null) return [];
  const lines = [];
  let fence = null;
  for (const raw of String(noteText).split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    const f = line.match(/^\s*(```|~~~)/);
    if (f) fence = fence ? (line.trim().startsWith(fence) ? null : fence) : f[1];
    if (!fence && !f && /^##\s+\S/.test(line)) break;
    lines.push(line);
  }
  const text = lines.join('\n')
    .replace(/^---\n[\s\S]*?\n---(\n|$)/, '')
    .replace(/%%[\s\S]*?%%/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const out = text.split('\n').map(x => x.replace(/\s+$/, '')).filter(x => !/^#\s/.test(x));
  while (out.length && !out[0].trim()) out.shift();
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out;
}

// Other names the export dialog's "Not included" warning suggests.
const SYLLABUS_EXAMPLES = {
  Readings: ['Texts', 'Course Materials'],
  Grading: ['Assessment', 'Grade Breakdown'],
  Schedule: ['Calendar', 'Course Outline'],
};

function syllabusBlocks(noteText) {
  if (noteText == null) return SYLLABUS_KEYS.map(key => ({ heading: SYLLABUS_HEADINGS[key], key, body: [] }));
  const blocks = [];
  let cur = null;
  let fence = null;
  for (const raw of String(noteText || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    const f = line.match(/^\s*(```|~~~)/);
    if (f) fence = fence ? (line.trim().startsWith(fence) ? null : fence) : f[1];
    const h = !fence && !f && line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (h) {
      const heading = h[1].trim();
      const norm = heading.toLowerCase().replace(/[*_:]/g, '').trim();
      let key = SYLLABUS_ALIASES[norm] || null;
      if (key && blocks.some(b => b.key === key)) key = null;
      cur = { heading, key, body: [] };
      blocks.push(cur);
    } else if (cur) {
      cur.body.push(line);
    }
  }
  for (const b of blocks) {
    while (b.body.length && !b.body[0].trim()) b.body.shift();
    while (b.body.length && !b.body[b.body.length - 1].trim()) b.body.pop();
  }
  return blocks;
}

// #44 A: generated sections that have content but no heading in the note, so
// the export leaves them out. Headings in SYLLABUS_KEYS order; [] with no note.
function syllabusOmitted(cls, sem, noteText, scale) {
  if (noteText == null) return [];
  const present = new Set(syllabusBlocks(noteText).map(b => b.key).filter(Boolean));
  const s = buildSyllabusSchedule(cls);
  const has = {
    readings: syllabusReadingGroups(cls, sem).length > 0,
    grading: !!syllabusGrading(cls, scale),
    schedule: (s.mode === 'weeks' && s.weeks.length > 0) || s.undated.lectures.length > 0 || s.undated.loose.length > 0,
  };
  return SYLLABUS_KEYS.filter(k => has[k] && !present.has(k)).map(k => SYLLABUS_HEADINGS[k]);
}

// #44 A: what "Create syllabus note" writes. The comment at the top is above
// the first heading, so it never reaches the export (and Obsidian hides it in
// Reading view).
const SYLLABUS_NOTE_TEMPLATE = [
  '%% Hold Course syllabus note. Export syllabus reads this note but never changes it; it writes a separate "Syllabus" note. Text above the first heading becomes an introduction. Each "## " section below is copied in this order; empty ones are left out. Readings, Grading, and Schedule are filled in from the class (Library books, grade weights, dates), followed by anything you write under them. Delete one of those three headings to leave that section out; move it to change where it goes. %%',
  '',
  '## Description', '', '',
  '## Objectives', '', '',
  '## Readings', '', '',
  '## Requirements', '', '',
  '## Grading', '', '',
  '## Policies', '', '',
  '## Schedule', '',
].join('\n');

// #44 C, format-neutral: [{ label, items }] in order Required, Recommended,
// then unmarked. label is null when no resource has a role (one plain list).
// Stored order is kept within each group. Empty groups are left out.
function syllabusReadingGroups(cls, sem) {
  const mine = ((sem && sem.resources) || []).filter(r => (r.classIds || []).includes(cls.id));
  if (!mine.length) return [];
  const roleOf = r => (RESOURCE_ROLES[r.role] ? r.role : '');
  if (!mine.some(roleOf)) return [{ label: null, items: mine }];
  return [
    { label: RESOURCE_ROLES.required, items: mine.filter(r => roleOf(r) === 'required') },
    { label: RESOURCE_ROLES.recommended, items: mine.filter(r => roleOf(r) === 'recommended') },
    { label: 'Other', items: mine.filter(r => !roleOf(r)) },
  ].filter(g => g.items.length);
}

// #44 B, format-neutral: { weights: [{ category, weight }], total, scale:
// [{ letter, label }] } or null (ungraded class, or no weights). Weights keep
// the order they were entered in. Scale labels: "93 and above" for the top
// band, "90–92.9" style below it, "Below 60" for a 0 minimum.
function syllabusGrading(cls, scale) {
  if (!isClassGraded(cls)) return null;
  const w = getGradeWeights(cls);
  if (!w) return null;
  const weights = Object.entries(w).map(([category, weight]) => ({ category, weight }));
  const total = weights.reduce((sum, x) => sum + x.weight, 0);
  const rows = normalizeGradeScale(scale) || getGradeScale(null, cls);
  const labeled = rows.map((r, i) => {
    if (i === 0) return { letter: r.letter, label: `${formatPercent(r.min)} and above` };
    const below = rows[i - 1].min;
    if (r.min <= 0) return { letter: r.letter, label: `Below ${formatPercent(below)}` };
    return { letter: r.letter, label: `${formatPercent(r.min)}–${formatPercent(below - 0.1)}` };
  });
  return { weights, total, scale: labeled };
}

// A file name Obsidian accepts: drops \ / : * ? " < > | # ^ [ ] and trims.
// #13: the Interface scale is kept apart for desktop and mobile, since data.json
// syncs between them. uiScale is desktop's (and the older shared value);
// uiScaleMobile is present once mobile has its own. Absent on mobile = uiScale.
function uiScaleFor(settings, isMobile) {
  return (isMobile && settings.uiScaleMobile) || settings.uiScale || 100;
}

// Moving the slider changes only this kind of device. The first desktop change
// first copies the shared value to mobile, so the phone stays where it was.
function setUiScaleFor(settings, value, isMobile) {
  if (isMobile) { settings.uiScaleMobile = value; return; }
  if (settings.uiScaleMobile === undefined) settings.uiScaleMobile = settings.uiScale || 100;
  settings.uiScale = value;
}

function safeFileName(name) {
  // Obsidian refuses a name ending in a dot or a space ("Book Club Jr.").
  return String(name || '').replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '') || 'Untitled';
}

// ─── Lecture and assignment notes (1.14.0, #74) ──────────────────────────────
// Create on a lecture's or assignment's note field writes a new note in
// "<Notes folder>/<code>/", named by a pattern, from a template note or the
// built-in default, then links and opens it. Never overwrites.
const NOTE_NAME_DEFAULTS = { lecture: '{code} L{n} {title}', assignment: '{code} {title}' };
const NOTE_TOKENS = ['title', 'code', 'class', 'n', 'date', 'professor'];

// The fill-ins for one lecture or assignment. n is the lecture's number (for
// an assignment, its lecture's, if it has one), two digits.
function noteTokens(kind, cls, item, n) {
  const title = String(item.title || '').trim() || (kind === 'lecture' && n ? `Lecture ${n}` : 'Untitled');
  const date = (kind === 'lecture' ? item.date : item.dueDate) || '';
  return {
    title,
    code: String(cls.code || cls.name || '').trim(),
    class: String(cls.name || cls.code || '').trim(),
    n: n ? String(n).padStart(2, '0') : '',
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
    professor: String(cls.professorName || '').trim(),
  };
}

// "{code} L{n} {title}" → "OT 5200 L02 Primeval History". Unknown {tokens} stay.
function fillNoteName(pattern, tokens, allowed = NOTE_TOKENS) {
  const p = String(pattern || '').trim();
  return safeFileName(p.replace(/\{(\w+)\}/g, (m, k) => allowed.includes(k) ? tokens[k] : m));
}

// A linked note that isn't in the vault. The one wording (Principle 4).
function missingNoteText(path) {
  return `Note missing: ${String(path || '').trim().split('/').pop()}`;
}

// 1.18.0: a lecture can have up to three notes, all under Lecture Notes.
// vaultLink is the first (the one it always had); vaultLink2 and vaultLink3
// are the two added fields. Anything that reads a lecture's notes goes
// through these, so rename following, missing-note flags, Copy class,
// backups, task import and the syllabus all see every one.
const LECTURE_NOTE_KEYS = ['vaultLink', 'vaultLink2', 'vaultLink3'];
function lectureNotePaths(lec) {
  return LECTURE_NOTE_KEYS.map(k => String((lec && lec[k]) || '').trim()).filter(Boolean);
}

// {{title}}-style fills in a template note. Everything else (Templater's
// <% %>, unknown {{tokens}}) is left as written.
function fillNoteTemplate(text, tokens, allowed = NOTE_TOKENS) {
  return String(text || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => allowed.includes(k) ? tokens[k] : m);
}

// A YAML string, quoted unless plainly safe (and not number- or bool-like).
function yamlString(v) {
  const s = String(v);
  const plain = /^[A-Za-z][\w .()&'\/-]*$/.test(s) && !/\s$/.test(s) && !/^(true|false|null|yes|no|on|off)$/i.test(s);
  return plain ? s : JSON.stringify(s);
}

// No template set: frontmatter for Bases (course, lecture, date, type) + a title.
function defaultNoteContent(kind, tokens, item) {
  const L = ['---'];
  if (tokens.code) L.push(`course: ${yamlString(tokens.code)}`);
  if (tokens.n) L.push(`lecture: ${Number(tokens.n)}`);
  if (tokens.date) L.push(`date: ${tokens.date}`);
  L.push(`type: ${kind}`);
  if (kind === 'assignment' && item.type) L.push(`assignment-type: ${yamlString(item.type)}`);
  L.push('---', '', `# ${tokens.title}`, '', '');
  return L.join('\n');
}

// Every graded item in a class: assignments (class-level and per lecture)
// except Readings, plus exams under their exam type ("Exam" by default).
function getGradedItems(cls) {
  const out = [];
  forEachClassAssignment(cls, a => { if (a.type !== 'Reading') out.push({ item: a, category: a.type || 'Other' }); });
  for (const ex of (cls.exams || [])) out.push({ item: ex, category: getExamType(ex) });
  return out;
}

// Positive weights only; null when the class has none (plain average).
function getGradeWeights(cls) {
  const w = cls && cls.gradeWeights;
  if (!w || typeof w !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(w)) {
    const n = Number(v);
    if (n > 0) out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}

// The one grade calculation. Returns:
//   current      percent so far (graded work only), or null
//   letter       current letter on the class's scale
//   weightTotal  sum of weights (null when unweighted)
//   unweighted   items whose category has no weight (left out when weighted)
//   unweightedCats  their count by category
//   unreadable   items whose grade text couldn't be read (left out)
//   remaining    count of items with no grade yet (plus empty weighted categories)
//   target       target percent, or null
//   needed       average needed on the remaining work to reach the target,
//                or null (no target, or nothing remaining)
//   reached      with nothing remaining: whether the target is met
// Inside a category each item counts equally. The final grade is linear in
// the remaining average x: final = base + slope * x.
function computeClassGrade(plugin, cls) {
  const scale = getGradeScale(plugin, cls);
  const weights = getGradeWeights(cls);
  const res = {
    scale, current: null, letter: '', weightTotal: null,
    unweighted: [], unweightedCats: {}, unreadable: [], remaining: 0,
    target: parseTargetGrade(cls && cls.targetGrade, scale), needed: null, reached: null,
  };
  const cats = {};
  for (const { item, category } of getGradedItems(cls || {})) {
    if (weights && !(category in weights)) {
      res.unweighted.push(item);
      res.unweightedCats[category] = (res.unweightedCats[category] || 0) + 1;
      continue;
    }
    const c = cats[category] || (cats[category] = { sum: 0, graded: 0, open: 0 });
    const text = (item.grade || '').trim();
    if (!text) { c.open++; continue; }
    const pct = parseGrade(text, scale);
    if (pct === null) { res.unreadable.push(item); continue; }
    c.sum += pct; c.graded++;
  }

  let base = 0, slope = 0;
  if (weights) {
    const total = Object.values(weights).reduce((s, v) => s + v, 0);
    res.weightTotal = total;
    let curSum = 0, curW = 0;
    for (const [cat, w] of Object.entries(weights)) {
      const c = cats[cat] || { sum: 0, graded: 0, open: 0 };
      const share = w / total;
      const n = c.graded + c.open;
      if (n === 0) { slope += share; res.remaining++; continue; }
      if (c.graded) { curSum += w * (c.sum / c.graded); curW += w; }
      base += share * (c.sum / n);
      slope += share * (c.open / n);
      res.remaining += c.open;
    }
    if (curW > 0) res.current = curSum / curW;
  } else {
    let sum = 0, graded = 0, open = 0;
    for (const c of Object.values(cats)) { sum += c.sum; graded += c.graded; open += c.open; }
    const n = graded + open;
    if (graded) res.current = sum / graded;
    if (n) { base = sum / n; slope = open / n; }
    res.remaining = open;
  }

  res.letter = letterForPercent(res.current, scale);
  if (res.target !== null) {
    if (slope > 0) res.needed = (res.target - base) / slope;
    else if (res.current !== null) res.reached = base >= res.target;
  }
  return res;
}

// The class's final grade for display and later transcript use: the typed
// value wins; otherwise the computed letter. Null for ungraded classes.
function getClassFinalGrade(plugin, cls) {
  if (!isClassGraded(cls)) return null;
  const typed = (cls.finalGrade || '').trim();
  if (typed) return { text: typed, typed: true };
  const g = computeClassGrade(plugin, cls);
  return g.current === null ? null : { text: g.letter, typed: false, percent: g.current };
}

// #75 groundwork: an ungraded class carries no credits.
function getClassCredits(cls) {
  if (!isClassGraded(cls)) return null;
  const raw = cls && cls.credits;
  if (raw == null || String(raw).trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// One decimal at most: 85 → "85", 85.25 → "85.3".
function formatPercent(n) {
  return String(Math.round(n * 10) / 10);
}

// The target sentence for the Grades tab. Returns { text, warn } or null.
function gradeTargetText(g, raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (g.target === null) {
    return { warn: true, text: `Couldn’t read “${s}”. Use a letter from your grading scale or a percent.` };
  }
  const goal = /^\d+(\.\d+)?$/.test(s) ? `${s}%` : s;
  if (g.needed !== null) {
    const n = g.needed;
    if (n <= 0) return { warn: false, text: `You’ll reach ${goal} even with zeros on the remaining work.` };
    const need = `${formatPercent(n)}%`;
    if (n > 100) return { warn: true, text: `To reach ${goal}, you’d need an average of ${need} on the remaining work. That’s over 100%, so it would take extra credit.` };
    return { warn: false, text: `To reach ${goal}, you need an average of ${need} (${letterForPercent(n, g.scale)}) on the remaining work.` };
  }
  if (g.reached === true) return { warn: false, text: `No work remains, and your grade meets ${goal}.` };
  if (g.reached === false) return { warn: true, text: `No work remains, and your grade is below ${goal}.` };
  return { warn: false, text: 'Add assignments or exams to see what you need.' };
}

// Scale editor shared by Settings and the Grades tab. `rows` is the current
// scale; onChange gets the new, sorted scale. At least one row always stays.
function renderGradeScaleEditor(container, rows, onChange) {
  const box = container.createDiv('hc-scale-editor');
  const current = normalizeGradeScale(rows) || DEFAULT_GRADE_SCALE.map(r => ({ ...r }));
  const commit = next => onChange(normalizeGradeScale(next) || current);
  const inputs = []; // [letter, min] per row, for re-keying focus after a re-sort
  current.forEach((r, i) => {
    const row = box.createDiv('hc-scale-row');
    const letter = row.createEl('input', { cls: 'hc-scale-letter', attr: { type: 'text', 'aria-label': 'Letter', 'data-hc-focus': `sl:${i}` } });
    letter.value = r.letter;
    row.createSpan({ cls: 'hc-scale-sep', text: 'from' });
    const min = row.createEl('input', { cls: 'hc-scale-min', attr: { type: 'number', step: 'any', 'aria-label': 'Minimum percent', 'data-hc-focus': `sm:${i}` } });
    min.value = String(r.min);
    row.createSpan({ cls: 'hc-scale-sep', text: '%' });
    inputs.push([letter, min]);
    const update = () => {
      const minVal = min.value.trim() === '' ? NaN : Number(min.value);
      // A blank letter or minimum puts the old value back instead of
      // silently dropping the row. Remove is the way to delete one.
      if (!letter.value.trim() || !Number.isFinite(minVal)) {
        letter.value = r.letter;
        min.value = String(r.min);
        new Notice('A letter needs a name and a minimum percent. To delete a row, use Remove.');
        return;
      }
      const next = current.map(x => ({ ...x }));
      next[i] = { letter: letter.value, min: minVal };
      // Rows re-sort by minimum on redraw. Re-key every field to the row's
      // new position, so focus restore lands on the same row, not the same index.
      const order = next.map((_, j) => j).sort((a, b) => next[b].min - next[a].min);
      order.forEach((oldIdx, newIdx) => {
        inputs[oldIdx][0].setAttribute('data-hc-focus', `sl:${newIdx}`);
        inputs[oldIdx][1].setAttribute('data-hc-focus', `sm:${newIdx}`);
      });
      commit(next);
    };
    letter.addEventListener('change', update);
    min.addEventListener('change', update);
    if (current.length > 1) {
      const del = row.createEl('button', { cls: 'hc-btn hc-btn--sm hc-scale-remove', text: 'Remove', attr: { 'aria-label': `Remove ${r.letter}` } });
      del.addEventListener('click', () => commit(current.filter((_, j) => j !== i)));
    }
  });
  const addBtn = box.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Add a letter' });
  addBtn.addEventListener('click', () => {
    const low = current[current.length - 1];
    commit([...current, { letter: 'New', min: Math.max(0, low.min - 10) }]);
  });
}

// ─── #72 Attendance ──────────────────────────────────────────────────────────
// Meetings come from the schedule (classMeetsOnDate), start date through
// today, worked out each time and never stored. Only marks are stored:
// cls.attendance = { 'YYYY-MM-DD': 'absent' | 'excused' | 'cancelled' }.
// Present is the absence of a key, so unmarked meetings count as present.
// Keys: trackAttendance (presence, like online), attendanceMin (optional
// percent). Excused and cancelled meetings are left out of the percent.
// (2026-10-15)

const ATTENDANCE_STATUSES = ['present', 'absent', 'excused', 'cancelled'];
const ATTENDANCE_LABELS = { present: 'Present', absent: 'Absent', excused: 'Excused', cancelled: 'Cancelled' };
const ATTENDANCE_NEAR_POINTS = 5;

// ─── Per-day class times (1.16.0) ─────────────────────────────────────────
// A class's usual time is meetingStartTime/meetingEndTime. Days that differ
// are in meetingDayTimes, e.g. { Fri: { start: '13:00', end: '14:15' } },
// present only when some day differs (Principle 1). Every reader of a class's
// time goes through classTimesOn (Principle 4).

// A class's time on one weekday ('Mon'...): that day's own time if it has
// one, otherwise the usual time. → { start, end }, '' when unset.
function classTimesOn(cls, weekday) {
  const own = cls && cls.meetingDayTimes && cls.meetingDayTimes[weekday];
  if (own && own.start && own.end) return { start: own.start, end: own.end };
  return { start: (cls && cls.meetingStartTime) || '', end: (cls && cls.meetingEndTime) || '' };
}

// The class's meeting days grouped by time, in the class's day order.
//   → [{ days: ['Mon', 'Wed'], start, end }]; one entry when all days match.
function classTimeGroups(cls) {
  const groups = [];
  for (const day of (cls && cls.meetingDays) || []) {
    const t = classTimesOn(cls, day);
    const g = groups.find(x => x.start === t.start && x.end === t.end);
    if (g) g.days.push(day);
    else groups.push({ days: [day], start: t.start, end: t.end });
  }
  return groups;
}

// A time range for display: both times as a range, a start alone, or ''.
// opts.startOnly: show a start with no end (the syllabus export does).
function classTimeText(start, end, opts = {}) {
  if (start && end) return formatTimeRange(start, end);
  return start && opts.startOnly ? formatTimeShort(start) : '';
}

// When a class meets, as text: "Mon · Wed · 9:00–10:15" with one time (as
// before 1.16.0), "Mon · Wed 9:00–10:15 · Fri 1:00–2:15" with mixed times.
// daySep joins days that share a time; the syllabus export uses ', '.
function classScheduleText(cls, daySep = ' · ', opts = {}) {
  const groups = classTimeGroups(cls);
  if (groups.length <= 1) {
    const days = (cls && cls.meetingDays) || [];
    const time = groups.length ? classTimeText(groups[0].start, groups[0].end, opts) : '';
    return [days.join(daySep), time].filter(Boolean).join(' · ');
  }
  return groups.map(g => [g.days.join(daySep), classTimeText(g.start, g.end, opts)].filter(Boolean).join(' ')).join(' · ');
}

// The class dialog's per-day rows. formData.dayTimes holds only rows the
// user has changed; others show the usual time, so changing the usual time
// moves every day that wasn't changed.
function formDayTimes(formData, day) {
  const own = formData.dayTimes && formData.dayTimes[day];
  return own ? { start: own.start || '', end: own.end || '' } : { start: formData.meetingStartTime || '', end: formData.meetingEndTime || '' };
}

function setFormDayTime(formData, day, key, value) {
  if (!formData.dayTimes) formData.dayTimes = {};
  formData.dayTimes[day] = { ...formDayTimes(formData, day), [key]: value };
}

// The switch shows only with two or more meeting days: with one, there's no
// other day to differ from, so its time is just the usual time.
function classDayTimesAvailable(formData) {
  return !!formData && !formData.online && DAYS.filter(d => (formData.meetingDays || []).includes(d)).length >= 2;
}

// What the dialog saves as meetingDayTimes: the meeting days whose time
// differs from the usual one, or null (switch off or hidden, or none differ).
function classDayTimesForSave(formData) {
  if (!classDayTimesAvailable(formData) || !formData.dayTimesOn) return null;
  const out = {};
  for (const day of DAYS) {
    if (!(formData.meetingDays || []).includes(day)) continue;
    const t = formDayTimes(formData, day);
    if (t.start !== (formData.meetingStartTime || '') || t.end !== (formData.meetingEndTime || '')) out[day] = { start: t.start, end: t.end };
  }
  return Object.keys(out).length ? out : null;
}

// The dialog's starting values from a saved class (Edit class).
function classDayTimesFormData(cls) {
  const saved = (cls && cls.meetingDayTimes) || {};
  const dayTimes = {};
  for (const [day, t] of Object.entries(saved)) {
    if (t && t.start && t.end) dayTimes[day] = { start: t.start, end: t.end };
  }
  return { dayTimesOn: Object.keys(dayTimes).length > 0, dayTimes };
}

// A full schedule: meeting days, both times, and both dates.
function hasMeetingSchedule(cls) {
  return !!(cls && cls.meetingDays && cls.meetingDays.length &&
    cls.meetingStartTime && cls.meetingEndTime && cls.startDate && cls.endDate);
}

// Whether attendance applies: turned on, a full schedule, not online.
function isAttendanceTracked(cls) {
  return !!(cls && cls.trackAttendance) && !isClassOnline(cls) && hasMeetingSchedule(cls);
}

function getAttendanceMin(cls) {
  const raw = cls && cls.attendanceMin;
  if (raw == null || String(raw).trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null;
}

// Meeting dates from the start date through `untilISO` (inclusive), oldest first.
function getMeetingDates(cls, untilISO) {
  if (!hasMeetingSchedule(cls)) return [];
  const out = [];
  const last = cls.endDate < untilISO ? cls.endDate : untilISO;
  let guard = 0;
  for (let d = cls.startDate; d <= last && guard < 2000; d = addDaysISO(d, 1), guard++) {
    const weekday = WEEKDAY_NAMES[new Date(d + 'T12:00:00').getDay()];
    if (classMeetsOnDate(cls, d, weekday)) out.push(d);
  }
  return out;
}

// Whether a date is a scheduled meeting of the class.
function isMeetingDate(cls, dateISO) {
  if (!dateISO) return false;
  return classMeetsOnDate(cls, dateISO, WEEKDAY_NAMES[new Date(dateISO + 'T12:00:00').getDay()]);
}

function getAttendanceMark(cls, dateISO) {
  const v = cls && cls.attendance && cls.attendance[dateISO];
  return ATTENDANCE_STATUSES.includes(v) && v !== 'present' ? v : 'present';
}

// Present removes the key; the map is removed when empty (absent = default).
function setAttendanceMark(cls, dateISO, status) {
  const map = { ...((cls && cls.attendance) || {}) };
  if (status === 'present' || !ATTENDANCE_STATUSES.includes(status)) delete map[dateISO];
  else map[dateISO] = status;
  if (Object.keys(map).length) cls.attendance = map; else delete cls.attendance;
}

// The one attendance rule. Returns null when attendance doesn't apply.
//   meetings  [{ date, status }] newest first
//   present, absent, excused, cancelled  counts
//   percent   present ÷ (present + absent), or null with nothing counted
//   min       the class minimum, or null
//   level     'below' | 'near' | 'ok' | null (null without a minimum)
function getAttendanceState(cls, todayISO) {
  if (!isAttendanceTracked(cls)) return null;
  const dates = getMeetingDates(cls, todayISO || getTodayISO());
  const res = { meetings: [], present: 0, absent: 0, excused: 0, cancelled: 0, percent: null, min: getAttendanceMin(cls), level: null };
  for (const date of dates) {
    const status = getAttendanceMark(cls, date);
    res[status]++;
    res.meetings.push({ date, status });
  }
  res.meetings.reverse();
  const counted = res.present + res.absent;
  if (counted) res.percent = (res.present / counted) * 100;
  if (res.min !== null && res.percent !== null) {
    res.level = res.percent < res.min ? 'below'
      : res.percent <= res.min + ATTENDANCE_NEAR_POINTS ? 'near' : 'ok';
  }
  return res;
}

// "Attendance 92% · minimum 75%" (with absences in brackets), or a
// no-meetings-yet line.
function attendanceSummaryText(st) {
  if (!st) return '';
  if (st.percent === null) return st.meetings.length ? 'Attendance: no meetings counted yet' : 'Attendance: no meetings yet';
  let t = `Attendance ${formatPercent(st.percent)}%`;
  if (st.absent) t += ` (${st.absent} ${st.absent === 1 ? 'absence' : 'absences'})`;
  if (st.min !== null) t += ` · minimum ${formatPercent(st.min)}%`;
  return t;
}

function getColor(index) {
  return COLOR_PALETTE[index % COLOR_PALETTE.length];
}

// #62: custom types share the Other style, even one named like an unused
// entry in the style table (e.g. "Quiz").
function getTypeStyle(type) {
  const builtIn = ASSIGNMENT_TYPES.includes(type) || type === 'Exam';
  return (builtIn && ASSIGNMENT_TYPE_STYLE[type]) || ASSIGNMENT_TYPE_STYLE['Other'];
}

// ─── #62 Custom assignment types ─────────────────────────────────────────────
// Built-in types stay fixed. Custom types are names stored in
// settings.customTypes, shared by every class and semester. An assignment
// stores its type as plain text, same as before. (2026-10-10)

const NEW_TYPE_OPTION = '__hc_new_type__';
const MAX_TYPE_NAME = 30;

function getCustomTypes(plugin) {
  const list = plugin && plugin.data && plugin.data.settings && plugin.data.settings.customTypes;
  return Array.isArray(list) ? list.filter(t => typeof t === 'string' && t.trim()) : [];
}

// Built-ins in their usual order, custom types A–Z, Other last.
function getAssignmentTypes(plugin) {
  const custom = [...getCustomTypes(plugin)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return [...ASSIGNMENT_TYPES.filter(t => t !== 'Other'), ...custom, 'Other'];
}

// Checks a typed name. Returns { name } for a new name, { existing } when it
// matches a type already in the list (any case), or { error }. `except` is
// the type being renamed, so renaming "lab" to "Lab" is allowed.
function checkTypeName(plugin, raw, except = null) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Type name is required.' };
  if (name.length > MAX_TYPE_NAME) return { error: `Keep type names to ${MAX_TYPE_NAME} characters or fewer.` };
  const lower = name.toLowerCase();
  const examMatch = getExamTypes(plugin).find(t => t.toLowerCase() === lower);
  if (examMatch) return { error: `${examMatch} is an exam type, and exams have their own tab. Choose another name.` };
  const match = getAssignmentTypes(plugin).find(t => t.toLowerCase() === lower && t !== except);
  if (match) return { existing: match };
  return { name };
}

// ─── Exam types ──────────────────────────────────────────────────────────────

function getExamType(exam) {
  return (exam && typeof exam.type === 'string' && exam.type.trim()) || 'Exam';
}

function getCustomExamTypes(plugin) {
  const list = plugin && plugin.data && plugin.data.settings && plugin.data.settings.customExamTypes;
  return Array.isArray(list) ? list.filter(t => typeof t === 'string' && t.trim()) : [];
}

// Built-ins in their usual order, then custom types A–Z.
function getExamTypes(plugin) {
  const custom = [...getCustomExamTypes(plugin)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return [...EXAM_TYPES, ...custom];
}

// The one-time notice for _migrateTypeClashes.
function typeClashNotice(renames) {
  const list = renames.map(([a, b]) => a + ' → ' + b).join(', ');
  return renames.length === 1
    ? 'Hold Course: ' + renames[0][0] + ' is now a built-in exam type, so your assignment type was renamed ' + renames[0][1] + '. Rename it under Settings → Assignment types.'
    : 'Hold Course: these are now built-in exam types, so your assignment types were renamed: ' + list + '. Rename them under Settings → Assignment types.';
}

// Same contract as checkTypeName, for exam types. A name already used by an
// assignment type is refused: the two would share one weight.
function checkExamTypeName(plugin, raw, except = null) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Type name is required.' };
  if (name.length > MAX_TYPE_NAME) return { error: `Keep type names to ${MAX_TYPE_NAME} characters or fewer.` };
  const lower = name.toLowerCase();
  const assignMatch = getAssignmentTypes(plugin).find(t => t.toLowerCase() === lower);
  if (assignMatch) return { error: `${assignMatch} is an assignment type. Choose another name.` };
  const match = getExamTypes(plugin).find(t => t.toLowerCase() === lower && t !== except);
  if (match) return { existing: match };
  return { name };
}

// What addTypeDropdown and the settings lists need for each kind of type.
const TYPE_KINDS = {
  assignment: {
    list: p => getAssignmentTypes(p), custom: p => getCustomTypes(p), check: checkTypeName,
    add: (p, n) => p.addCustomType(n), title: 'New assignment type', placeholder: 'Lab, Presentation, Field trip',
  },
  exam: {
    list: p => getExamTypes(p), custom: p => getCustomExamTypes(p), check: checkExamTypeName,
    add: (p, n) => p.addCustomExamType(n), title: 'New exam type', placeholder: 'Oral exam, Practical, Lab exam',
  },
};

// Type dropdown shared by Add, Edit, and Bulk add assignment. "New type…"
// asks for a name and selects it. A current value that's no longer in the
// list is still offered, so opening and saving never changes it. `exclude`
// drops types (#9 tab locks).
function addTypeDropdown(setting, plugin, { value, exclude = [], onChange, kind = 'assignment' }) {
  const K = TYPE_KINDS[kind];
  setting.addDropdown(drop => {
    let current = value;
    const fill = () => {
      drop.selectEl.empty();
      const types = K.list(plugin).filter(t => !exclude.includes(t));
      if (current && !types.includes(current)) types.push(current);
      for (const t of types) drop.addOption(t, t);
      drop.addOption(NEW_TYPE_OPTION, 'New type…');
      drop.setValue(current);
    };
    fill();
    drop.onChange(v => {
      if (v !== NEW_TYPE_OPTION) { current = v; onChange(v); return; }
      drop.setValue(current); // stays put until a name is given
      new AssignmentTypeNameModal(plugin.app, {
        title: K.title,
        value: '',
        button: 'Add type',
        placeholder: K.placeholder,
        onSubmit: (raw) => {
          const r = K.check(plugin, raw);
          if (r.error) { new Notice(r.error); return false; }
          const name = r.existing || r.name;
          if (r.name) { K.add(plugin, name); plugin.save(); }
          if (exclude.includes(name)) { new Notice(`${name} can't be chosen here.`); return true; }
          current = name;
          fill();
          onChange(name);
          return true;
        },
      }).open();
    });
  });
}

// Dark-theme awareness: pastel pills (light bg + dark text) are self-contained
// and safe on any theme, but accent colors used as text directly on the theme
// background need a brighter variant on dark themes.
// #53: the automatic color for a class arriving in `classes` — the lowest
// palette index no other class there uses. Count-based assignment
// (classes.length % N) repeated a color as soon as a class was deleted or
// moved out. When all six are taken a repeat is unavoidable, so it takes the
// least-used color, the lowest index on a tie (1.16.0; it used the count,
// which could land on a color used twice while another was used once).
// `skip` excludes a class already in the list. Groups pass their list too.
function firstFreeColorIndex(classes, skip) {
  const n = COLOR_PALETTE.length;
  const counts = new Array(n).fill(0);
  for (const c of classes || []) {
    if (c !== skip && typeof c.colorIndex === 'number') counts[((c.colorIndex % n) + n) % n]++;
  }
  let best = 0;
  for (let i = 1; i < n; i++) {
    if (counts[i] < counts[best]) best = i;
  }
  return best;
}

function isDarkTheme() {
  return document.body.classList.contains('theme-dark');
}

// #68: grayscale mode keeps a color's contrast (luminance survives the
// conversion), so text that is weak in color stays weak in gray. The .hc-eink
// CSS only lifts --text-muted/--text-faint; colored text is set inline from
// here and needs its own branch.
//
// Before #22, only colors under 4.5:1 got an `*Eink` shade (amber accent 3.72
// on white; Writing/Project/Discussion pills 3.69/4.26/4.32 on their own bg),
// same hue so color e-ink screens kept the cue. (LiveAQuietLife, 2026-10-09)
//
// #22 (fastermadman): grayscale mode swaps every class/type color for a
// true neutral gray (R=G=B, `accentEink`/`colorEink` for light themes, `accentDarkEink`/
// `colorDarkEink` for dark). A hue converts to gray unpredictably depending on
// the panel's own color filter, so neutral steps are the safe choice on both
// grayscale and color e-ink. Light grays sit between luminance 0.03 and 0.15
// so the badge text clears 4.5:1 on its own light bg; dark grays clear 4.5:1
// on #1e1e1e. Normal mode is unchanged. Due dates: see paintDue().
// (LiveAQuietLife, 2026-12-21)
function isEink() {
  return document.body.classList.contains('hc-eink');
}

// Status symbols: a shape per due urgency, so overdue/today/soon read without
// color (e-ink, grayscale phones). Opt-in via the `statusSymbols` setting,
// mirrored on <body> as .hc-status-symbols like .hc-eink above.
const URGENCY_ICON = { overdue: 'clock-alert', today: 'alarm-clock', soon: 'clock' };

function addStatusIcon(el, urgency) {
  const icon = URGENCY_ICON[urgency];
  if (!icon || !document.body.classList.contains('hc-status-symbols')) return;
  const span = createSpan({ cls: 'hc-status-icon' });
  setIcon(span, icon);
  el.prepend(span);
}

// Today overview rows: with Status symbols on, the urgency shape replaces the
// round dot (so it can't collide with the e-ink ring on .hc-today-dot). Items
// more than a week out have no symbol and keep the dot.
function addTodayMarker(row, info) {
  const icon = info && URGENCY_ICON[info.urgency];
  if (icon && document.body.classList.contains('hc-status-symbols')) {
    const span = row.createSpan({ cls: 'hc-today-icon' });
    setIcon(span, icon);
    span.style.color = info.color;
    return;
  }
  row.createDiv('hc-today-dot').style.background = info ? info.color : '#999';
}

function accentText(color) {
  if (isEink()) return (isDarkTheme() ? color.accentDarkEink : color.accentEink) || color.accent;
  if (isDarkTheme()) return color.accentDark || color.accent;
  return color.accent;
}

// Class color as a fill (bar, dot, accent strip). Same grays as accentText,
// which also keeps the steps apart on a colorless fill.
function accentFill(color) {
  return accentText(color);
}

function typeText(style) {
  if (isEink()) return (isDarkTheme() ? style.colorDarkEink : style.colorEink) || style.color;
  if (isDarkTheme()) return style.colorDark || style.color;
  return style.color;
}

// Text on a pastel pill (its own light bg), which stays light in both themes,
// so no dark-theme branch: only the grayscale shade.
function pillText(style) {
  return isEink() ? (style.colorEink || style.color) : style.color;
}

// Class color as text on its own pastel bg (badges).
function accentOnBg(color) {
  return isEink() ? (color.accentEink || color.accent) : color.accent;
}

// Overdue/today red. `onPill`: drawn on a pastel pill rather than the theme bg.
// Grayscale mode drops the hue: near-black on a pill, the theme's own text
// color elsewhere (normal mode keeps #E24B4A).
function dueRed(onPill) {
  if (!isEink()) return '#E24B4A';
  return onPill ? '#1A1A1A' : 'var(--text-normal)';
}

// Due-date text. Grayscale mode has no red/amber, so overdue and today are
// bold to stand out on any panel, and "soon" stays at full text color (fainter
// is harder to read on e-ink). (LiveAQuietLife, 2026-12-21)
function dueBold(urgency) {
  return isEink() && (urgency === 'overdue' || urgency === 'today');
}

function paintDue(el, info) {
  el.style.color = info.color;
  if (dueBold(info.urgency)) el.style.fontWeight = '700';
}

function getTodayISO() {
  const d = new Date();
  return makeISO(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function getWeekEndISO() {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  return makeISO(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function formatDate(isoDate) {
  if (!isoDate) return '';
  const d = new Date(isoDate + 'T12:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatDateWithDay(isoDate) {
  if (!isoDate) return '';
  const d = new Date(isoDate + 'T12:00:00');
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function getDaysUntil(isoDate) {
  if (!isoDate) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(isoDate + 'T12:00:00');
  return Math.floor((target - today) / (1000 * 60 * 60 * 24));
}

function getDueInfo(isoDate) {
  const diff = getDaysUntil(isoDate);
  if (diff === null) return null;
  const dateStr = formatDate(isoDate);
  const amber     = isEink() ? 'var(--text-normal)' : (isDarkTheme() ? '#E5A34F' : '#BA7517');
  const amberNote = isEink() ? amber : (isDarkTheme() ? '#E5A34F' : '#854F0B');
  const red       = dueRed(false);
  const redNote   = isEink() ? red : '#A32D2D';
  if (diff < 0)  return { label: `${dateStr} · overdue`, color: red, note: 'Overdue', noteColor: redNote, urgency: 'overdue' };
  if (diff === 0) {
    // Opt-in (`dueTodayOrange`, mirrored on <body>): due today in orange, so it
    // reads as "now" without sharing overdue's red. Color mode only: grayscale
    // keeps today bold instead (Valdemar on #30; LiveAQuietLife, 2026-12-22).
    if (!isEink() && document.body.classList.contains('hc-due-today-orange')) {
      const orange     = isDarkTheme() ? '#F4693A' : '#E2531F';
      const orangeNote = isDarkTheme() ? '#F4693A' : '#B03A12';
      return { label: `${dateStr} · today`, color: orange, note: 'Today', noteColor: orangeNote, urgency: 'today' };
    }
    return { label: `${dateStr} · today`,   color: red, note: 'Today',   noteColor: redNote, urgency: 'today' };
  }
  if (diff === 1) return { label: `${dateStr} · tomorrow`,color: amber, note: 'Tomorrow',noteColor: amberNote, urgency: 'soon' };
  if (diff <= 7)  return { label: `${dateStr} · ${diff} days`, color: amber, note: `${diff} days`, noteColor: amberNote, urgency: 'soon' };
  return { label: dateStr, color: 'var(--text-muted)', note: `${diff} days`, noteColor: 'var(--text-faint)', urgency: 'upcoming' };
}

// Whether a due date falls outside the class's own scheduled window — a
// validity check, distinct from getDueInfo()'s time-to-due urgency. Both
// dates must be set on the class (§1.3 fields); a class without them never
// flags anything, same silent-when-absent pattern as classMeetsOnDate().
function isOutsideClassWindow(dueDate, cls) {
  if (!dueDate || !cls || !cls.startDate || !cls.endDate) return false;
  return dueDate < cls.startDate || dueDate > cls.endDate;
}

// Assignment-type icons (Lucide, via Obsidian's setIcon). Off by default
// (the `showTypeIcons` setting). Exams and meetings only get icons in the
// places that show a kind word (Today meta, calendar popover, search).
const EXAM_TYPE_ICONS = { Exam: 'file-check', Midterm: 'file-check', Final: 'file-check', Quiz: 'circle-help' };
const MEETING_ICON = 'users';

const ASSIGNMENT_TYPE_ICONS = {
  Reading: 'book-open',
  Writing: 'notebook-pen', // not 'pencil', Hold Course's Edit icon (LiveAQuietLife, 2026-12-22)
  Project: 'layers',
  Discussion: 'message-square',
  Other: 'more-horizontal',
};

// Icon for an assignment type: built-ins have a fixed one; any other type is
// the user's own, with a Lucide name from settings.customTypeIcons, else a
// suggestion for common names, else a plain tag.
const CUSTOM_TYPE_ICON_SUGGESTIONS = { preparation: 'clipboard-list', lab: 'flask-conical', presentation: 'presentation' };
function typeIconName(type, settings) {
  if (!type) return null;
  if (ASSIGNMENT_TYPE_ICONS[type]) return ASSIGNMENT_TYPE_ICONS[type];
  const own = settings && settings.customTypeIcons && settings.customTypeIcons[type];
  return own || CUSTOM_TYPE_ICON_SUGGESTIONS[String(type).toLowerCase()] || 'tag';
}

// One place for "which icon stands for this item's kind": lectures use
// Lucide's presentation (graduation-cap is Hold Course's own Obsidian icon),
// exams and meetings their own, assignments their type's icon.
function itemKindIcon(item, settings) {
  if (item.kind === 'lecture') return { icon: 'presentation', label: 'Lecture' };
  if (item.kind === 'meeting') return { icon: MEETING_ICON, label: 'Meeting' };
  if (item.kind === 'exam') {
    const t = getExamType(item.exam);
    return EXAM_TYPE_ICONS[t] ? { icon: EXAM_TYPE_ICONS[t], label: t } : null;
  }
  if (item.kind === 'assignment' && item.assignment.type) {
    return { icon: typeIconName(item.assignment.type, settings), label: item.assignment.type };
  }
  return null;
}

// Puts the icon into el (label kept as tooltip and aria-label).
function setKindIcon(el, k) {
  el.setAttribute('aria-label', k.label);
  el.setAttribute('title', k.label);
  setIcon(el, k.icon);
}

function typeIconsOn(settings) {
  return !!(settings && (settings.showTypeIcons));
}

// Fills a type pill with the type's icon (label kept as tooltip and
// aria-label), or with its name when icons are off. Custom types get their
// own icon or a tag (typeIconName).
function fillTypePill(pill, type, settings) {
  const icon = typeIconsOn(settings) ? typeIconName(type, settings) : null;
  if (!icon) { pill.setText(type); return; }
  pill.addClass('hc-assign-pill--icon');
  pill.setAttribute('aria-label', type);
  pill.setAttribute('title', type);
  setIcon(pill, icon);
}

// Small standalone flag icon, rendered next to a title — deliberately NOT
// merged into getDueInfo()'s due-note badge. That badge answers "how soon,"
// this answers "does it even fit the term" — two different questions, kept
// visually separate so the due-note's red/amber never gets reinterpreted as
// meaning this instead. Suppressed once done: a completed item outside the
// window isn't actionable anymore.
function renderTermWindowFlag(container, dueDate, cls, isDone) {
  if (isDone) return;
  if (!isOutsideClassWindow(dueDate, cls)) return;
  const flag = container.createSpan({ cls: 'hc-term-window-flag' });
  setIcon(flag, 'alert-triangle');
  const label = `Due ${formatDate(dueDate)} — outside ${cls.name || cls.code || 'this class'}'s ${formatDate(cls.startDate)}–${formatDate(cls.endDate)} window`;
  flag.setAttribute('aria-label', label);
  // aria-label only, no title: setting both stacks the browser's native
  // tooltip on top of Obsidian's own, showing the same text twice. Matches
  // the convention used everywhere else in this file (status pills, etc.).
}

// #63 (F6): module-level handles for the free helpers below, which have no
// plugin argument. Set once in onload(). Absent (as in scenario scripts that
// never call onload) means "can't measure", and the helpers say so rather
// than throwing.
const HC = { plugin: null, measure: null };

const DEFAULT_WORDS_PER_MINUTE = 225;

// #63: settings.wordsPerMinute absent means the default. Not written on load.
function getWordsPerMinute() {
  const v = HC.plugin && HC.plugin.data && HC.plugin.data.settings
    ? parseInt(HC.plugin.data.settings.wordsPerMinute, 10) : NaN;
  return v > 0 ? v : DEFAULT_WORDS_PER_MINUTE;
}

// ─── F6: measuring ──────────────────────────────────────────────────────────
// One service that measures a vault note, so #63 (reading pace), #20 (writing
// progress), and later time estimates and the heavy-week warning all count
// the same way. Returns plain data; callers decide what it means. New kinds
// of measure (pages, minutes) get added as new keys on the result.

// Removes what isn't read as prose: frontmatter is cut by the caller;
// comments, embeds, URLs, link targets, HTML tags, callout markers, footnote
// refs, block IDs, and numbered-list numbers go here. Link text stays ([[a|b]] → b, [t](u) → t).
// Markdown punctuation needs no stripping: the word pattern ignores it.
function stripForCount(line) {
  return line
    .replace(/!\[\[[^\]]*\]\]/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, ' $2 ')
    .replace(/\[\[([^\]]*)\]\]/g, (_, t) => ' ' + t.replace(/[#^]/g, ' ') + ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, ' $1 ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s*(>\s*)+\[![^\]]*\][+-]?/, ' ')
    .replace(/\[\^[^\]]*\]/g, ' ')
    .replace(/\s\^[A-Za-z0-9-]+\s*$/, ' ')
    .replace(/^\s*(>\s*)*\d+[.)]\s/, ' ');
}

// Words are runs of letters/digits (with marks, so pointed Hebrew and
// accented Greek count as one word), joined by an apostrophe, hyphen, or
// period ("don't", "well-known", "e.g"). Chinese and Japanese characters
// count one each, as Obsidian's own word count does.
const WORD_PATTERN = /[぀-ヿ㐀-䶿一-鿿]|[\p{L}\p{N}\p{M}]+(?:['’.\-][\p{L}\p{N}\p{M}]+)*/gu;

function countWords(text) {
  const m = text.match(WORD_PATTERN);
  return m ? m.length : 0;
}

// Measures a note's Markdown text: total words, plus each heading with
// `start` (words before it) and `through` (words up to the end of its
// section — the next heading at the same or a higher level — so finishing
// an H2 includes its H3s). Headings inside code fences don't count as
// headings. Heading words count as part of their own section.
function measureMarkdown(raw) {
  let text = String(raw || '').replace(/\r\n?/g, '\n');
  const fm = text.match(/^---\n[\s\S]*?\n---(\n|$)/);
  if (fm) text = text.slice(fm[0].length);
  text = text.replace(/%%[\s\S]*?%%/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ');

  let words = 0;
  let fence = null;
  const headings = [];
  for (const line of text.split('\n')) {
    const f = line.match(/^\s*(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    const h = fence ? null : line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) {
      const label = stripForCount(h[2]).replace(/[*_=~`]/g, '').replace(/\s+/g, ' ').trim();
      headings.push({ level: h[1].length, text: label || h[2].trim(), start: words });
    }
    words += countWords(stripForCount(line));
  }
  for (let i = 0; i < headings.length; i++) {
    let end = words;
    for (let j = i + 1; j < headings.length; j++) {
      if (headings[j].level <= headings[i].level) { end = headings[j].start; break; }
    }
    headings[i].through = end;
  }
  return { words, headings };
}

// Caches one measure per note, keyed by path and checked against the file's
// mtime and size, so an edited note is recounted the next time it's viewed —
// no file watcher. peek() is synchronous for render code: it returns what's
// cached (marked stale if the file changed) and starts a recount in the
// background; onUpdate fires once counts land so views can repaint. A file
// that can't be read is cached as unreadable, so a failure can't loop.
class NoteMeasureService {
  constructor(app, onUpdate) {
    this.app = app;
    this.onUpdate = onUpdate;
    this.cache = new Map();
    this.pending = new Map(); // path → in-flight count
    this._timer = null;
  }

  resolve(path) {
    const p = (path || '').trim();
    if (!p) return null;
    let f = this.app.vault.getAbstractFileByPath(p);
    if (!f || !f.extension) {
      f = this.app.metadataCache.getFirstLinkpathDest(p.replace(/\.md$/i, ''), '') || null;
    }
    return f && f.extension ? f : null;
  }

  isMarkdown(path) {
    const f = this.resolve(path);
    return !!f && f.extension.toLowerCase() === 'md';
  }

  _fresh(f) {
    const c = this.cache.get(f.path);
    return c && c.mtime === f.stat.mtime && c.size === f.stat.size ? c : null;
  }

  // { status: 'missing' } | { status: 'pending' } | { status: 'ok', words, headings, stale? }
  peek(path) {
    const f = this.resolve(path);
    if (!f || f.extension.toLowerCase() !== 'md') return { status: 'missing' };
    const fresh = this._fresh(f);
    if (fresh) return fresh.m ? { status: 'ok', ...fresh.m } : { status: 'missing' };
    this._count(f).then(() => this._notify());
    const old = this.cache.get(f.path);
    return old && old.m ? { status: 'ok', stale: true, ...old.m } : { status: 'pending' };
  }

  // Awaitable version for dialogs: always returns an up-to-date measure, or
  // null when the note is missing or unreadable.
  async measure(path) {
    const f = this.resolve(path);
    if (!f || f.extension.toLowerCase() !== 'md') return null;
    const fresh = this._fresh(f) || await this._count(f);
    return fresh && fresh.m ? { ...fresh.m } : null;
  }

  // One read per file at a time; a second caller shares the first's result.
  _count(f) {
    if (this.pending.has(f.path)) return this.pending.get(f.path);
    const stamp = { mtime: f.stat.mtime, size: f.stat.size };
    const p = this.app.vault.cachedRead(f)
      .then(t => measureMarkdown(t), () => null)
      .then(m => {
        const entry = { ...stamp, m };
        this.cache.set(f.path, entry);
        this.pending.delete(f.path);
        return entry;
      });
    this.pending.set(f.path, p);
    return p;
  }

  _notify() {
    if (this._timer || !this.onUpdate) return;
    this._timer = setTimeout(() => { this._timer = null; this.onUpdate(); }, 50);
  }
}

// ─── Reading pace ───────────────────────────────────────────────────────────

// #30: target date resolution for reading-pace tracking. targetDateOverride
// wins when present; otherwise falls back to the assignment's own due date.
// Leaving it absent (rather than always writing the due date in) is what lets
// the pace line track a moved due date for free, with no sync logic needed.
function getReadingPaceTargetDate(assignment) {
  const rp = assignment.readingPace;
  if (!rp) return null;
  return rp.targetDateOverride || assignment.dueDate || null;
}

// #63: which heading a stored mark points at. Marks store the heading's text,
// level, and which occurrence it is (n), so two "Summary" H2s stay apart.
function findMarkedHeading(headings, mark) {
  let seen = 0;
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    if (h.level === mark.level && h.text === mark.heading) {
      if (seen === (mark.n || 0)) return i;
      seen++;
    }
  }
  return -1;
}

// #63: words read under a mark. absent → not started; {end} → finished;
// {percent}; {heading, level, n} → through that heading's section. A heading
// that's gone falls back to the count saved when it was logged (lost: true).
function resolveWordsRead(rp, m) {
  const mark = rp.wordMark;
  if (!mark) return { read: 0, lost: false };
  if (mark.end) return { read: m.words, lost: false };
  if (mark.percent !== undefined) {
    return { read: Math.round(m.words * Math.min(100, Math.max(0, mark.percent)) / 100), lost: false };
  }
  const i = findMarkedHeading(m.headings, mark);
  if (i < 0) return { read: Math.min(rp.wordsRead || 0, m.words), lost: true };
  return { read: m.headings[i].through, lost: false };
}

// #63: the one place the pace numbers are worked out (Principle 4). The
// inline line, the compact column, and the Assignments sort all read it.
// Returns null when there's nothing to show (no readingPace, or hidden).
// Otherwise { unit, status: 'ok'|'missing'|'pending', remaining, total,
// days, perDay, ... }. remaining/perDay are pages for pages, minutes for
// words. days is null with no target date and <= 0 once it's passed.
// Days-remaining is counted inclusively (+1) so a due-today target resolves
// to 1 day, not 0.
function getReadingPaceState(assignment) {
  const rp = assignment.readingPace;
  if (!rp || rp.hidden) return null;

  const target = getReadingPaceTargetDate(assignment);
  const days = target ? getDaysUntil(target) + 1 : null;

  if (rp.unit !== 'words') {
    const remaining = (rp.totalPages || 0) - (rp.pagesRead || 0);
    return {
      unit: 'pages', status: 'ok', remaining, days,
      perDay: remaining > 0 && days > 0 ? remaining / days : null,
    };
  }

  const m = HC.measure ? HC.measure.peek(assignment.linkedNote) : { status: 'missing' };
  if (m.status !== 'ok') return { unit: 'words', status: m.status, days };
  const { read, lost } = resolveWordsRead(rp, m);
  const wordsLeft = Math.max(0, m.words - read);
  const wpm = getWordsPerMinute();
  const remaining = Math.ceil(wordsLeft / wpm);
  return {
    unit: 'words', status: 'ok', remaining, days, lost, wpm,
    wordsLeft, wordsTotal: m.words,
    perDay: remaining > 0 && days > 0 ? remaining / days : null,
  };
}

// #63: "40 min", "1 h 5 min", "2 h".
function formatMinutes(n) {
  if (n < 60) return `${n} min`;
  const h = Math.floor(n / 60), m = n % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

const PACE_PER_DAY_TOOLTIP = (what) => `Recalculated from what's left, spread evenly across the days remaining — not a fixed target for today alone. ${what} lowers it; a day passing raises it.`;

// #30: compact one-line reading-pace indicator. Returns null when there's
// nothing to show — no readingPace, or hidden — so the call site can treat
// absence as "render nothing" rather than an empty string.
// Returns { text, tooltip } rather than a bare string — tooltip is only set
// on the per-day state for pages, since that's the one whose
// live-recalculating nature reads as a bug on first encounter. #63: word
// readings always carry a tooltip, since that's where the word count lives.
function getReadingPaceLine(assignment) {
  const s = getReadingPaceState(assignment);
  if (!s) return null;

  if (s.unit === 'words') {
    if (s.status === 'missing') return { text: 'Linked note missing', tooltip: null };
    if (s.status === 'pending') return { text: 'Counting words…', tooltip: null };
    const fmt = (n) => n.toLocaleString('en-US');
    const words = `${fmt(s.wordsLeft)} of ${fmt(s.wordsTotal)} words left, at ${s.wpm} words a minute.`;
    if (s.remaining <= 0) return { text: '0 min left', tooltip: words };
    const left = `~${formatMinutes(s.remaining)} left`;
    if (s.days === null) return { text: left, tooltip: words };
    if (s.days <= 0) return { text: `${left} — target date passed`, tooltip: words };
    return {
      text: `${left}, ${s.days} day${s.days === 1 ? '' : 's'} — ~${formatMinutes(Math.ceil(s.perDay))}/day`,
      tooltip: `${words} ${PACE_PER_DAY_TOOLTIP('Logging progress')}`,
    };
  }

  const remaining = s.remaining;
  if (remaining <= 0) return { text: '0 pages remaining', tooltip: null };
  const pages = `${remaining} page${remaining === 1 ? '' : 's'}`;
  if (s.days === null) return { text: `${pages} remaining`, tooltip: null };
  if (s.days <= 0) return { text: `${pages} remaining — target date passed`, tooltip: null };

  // #30 follow-up: show the inputs, not just the quotient. Math.ceil alone
  // collapsed 20/5 and 19/5 to the same "~4", so logging a page looked like
  // it did nothing — the number only visibly moves when a day passes. One
  // decimal makes a log register immediately, and surfacing pages-left and
  // days-left makes it obvious which term changed.
  const perDayText = Number.isInteger(s.perDay) ? String(s.perDay) : s.perDay.toFixed(1);
  return {
    text: `${pages} left, ${s.days} day${s.days === 1 ? '' : 's'} — ${perDayText}/day`,
    tooltip: PACE_PER_DAY_TOOLTIP('Logging pages'),
  };
}

// #15: column-width variant of getReadingPaceLine. The inline version's copy
// ("19 pages left, 5 days — 3.8/day") is written to be read once, in place;
// a table column needs the same states in a few characters. Deliberately
// a separate function rather than a mode flag on getReadingPaceLine — the two
// have different callers, different widths, and no shared formatting beyond
// the underlying numbers (which both take from getReadingPaceState).
function getReadingPaceCompact(assignment) {
  const s = getReadingPaceState(assignment);
  if (!s) return null;

  if (s.status === 'missing') return { text: 'No note', state: 'passed' };
  if (s.status === 'pending') return { text: '…', state: 'plain' };
  if (s.remaining <= 0) return { text: '0 left', state: 'done' };

  const left = s.unit === 'words' ? formatMinutes(s.remaining) : String(s.remaining);
  if (s.days === null) return { text: `${left} left`, state: 'plain' };
  if (s.days <= 0) return { text: `${left} left`, state: 'passed' };

  // One decimal for pages, so the column moves when a log lands — same
  // reason as the inline line above. Still compact: "3.8/day". Minutes are
  // whole: a logged section moves them by far more than one.
  if (s.unit === 'words') return { text: `${formatMinutes(Math.ceil(s.perDay))}/day`, state: 'plain' };
  return { text: `${Number.isInteger(s.perDay) ? s.perDay : s.perDay.toFixed(1)}/day`, state: 'plain' };
}

// Sort key for the Assignments "Reading estimate" column: work per day,
// unrounded, to match the display. Pages/day and minutes/day share one scale
// here — each is "how much a day" in the unit shown. Untracked, missing, and
// still-counting rows return null and sink like undated ones.
function getReadingPaceRank(assignment) {
  const s = getReadingPaceState(assignment);
  if (!s || s.status !== 'ok') return null;
  if (s.remaining <= 0) return 0;
  if (s.days === null || s.days <= 0) return s.remaining;
  return s.perDay;
}

// Reading time for a lecture's readings (Discussion #20 follow-up,
// 2026-12-06): the lecture page's "~1 h 5 min of reading · ~40 min left".
// Counts readings with a linked Markdown note: one tracked by words uses its
// logged progress; one with no pace setup counts whole until it's done.
// Readings tracked in pages, and PDFs or other files, can't be timed and are
// left out. null when nothing can be timed.
function getLectureReadingTime(lec) {
  let words = 0, wordsLeft = 0, timed = 0, pending = false;
  for (const a of (lec.assignments || [])) {
    if (a.type !== 'Reading' || !a.linkedNote) continue;
    const rp = a.readingPace;
    if (rp && rp.unit !== 'words') continue;
    const m = HC.measure ? HC.measure.peek(a.linkedNote) : { status: 'missing' };
    if (m.status === 'pending') { pending = true; continue; }
    if (m.status !== 'ok' || !m.words) continue;
    timed++;
    words += m.words;
    if (isDoneLike(a.status)) continue;
    const read = rp ? resolveWordsRead(rp, m).read : 0;
    wordsLeft += Math.max(0, m.words - read);
  }
  if (!timed) return pending ? { pending: true, timed: 0 } : null;
  const wpm = getWordsPerMinute();
  return { total: Math.ceil(words / wpm), left: Math.ceil(wordsLeft / wpm), timed, pending, wpm };
}

// The line itself: { text, tooltip } or null.
function getLectureReadingTimeLine(lec) {
  const r = getLectureReadingTime(lec);
  if (!r) return null;
  if (!r.timed) return { text: 'Counting words…', tooltip: null };
  const total = `~${formatMinutes(r.total)} of reading`;
  const text = r.left >= r.total ? total
    : r.left === 0 ? `${total} · all read`
    : `${total} · ~${formatMinutes(r.left)} left`;
  return {
    text,
    tooltip: `From ${r.timed} reading${r.timed === 1 ? '' : 's'} with a linked note, at ${r.wpm} words a minute. Readings tracked in pages, or linked to a PDF, aren't counted.`,
  };
}

// ─── Writing goal (#20) ─────────────────────────────────────────────────────
// The reverse of reading pace: a target word count, measured against the
// linked draft note by the same F6 service. Nothing to log — what's written
// is what's in the note. Presence-based like readingPace: assignment.
// writingGoal = { targetWords, targetDateOverride?, hidden? }.

function getWritingGoalState(assignment) {
  const g = assignment.writingGoal;
  if (!g || g.hidden) return null;
  const target = g.targetDateOverride || assignment.dueDate || null;
  const days = target ? getDaysUntil(target) + 1 : null;
  const m = HC.measure ? HC.measure.peek(assignment.linkedNote) : { status: 'missing' };
  if (m.status !== 'ok') return { status: m.status, days };
  const goal = g.targetWords || 0;
  const left = Math.max(0, goal - m.words);
  return {
    status: 'ok', goal, written: m.words, left, days,
    perDay: left > 0 && days > 0 ? left / days : null,
  };
}

// { text, tooltip } or null, same contract as getReadingPaceLine. Words per
// day are whole: a writing session moves them by far more than one.
function getWritingGoalLine(assignment) {
  const s = getWritingGoalState(assignment);
  if (!s) return null;
  if (s.status === 'missing') return { text: 'Draft note missing', tooltip: null };
  if (s.status === 'pending') return { text: 'Counting words…', tooltip: null };

  const fmt = (n) => n.toLocaleString('en-US');
  const written = `${fmt(s.written)} of ${fmt(s.goal)} words written.`;
  if (s.left <= 0) return { text: `Goal reached — ${fmt(s.written)} of ${fmt(s.goal)} words`, tooltip: null };
  const left = `${fmt(s.left)} word${s.left === 1 ? '' : 's'} to go`;
  if (s.days === null) return { text: left, tooltip: written };
  if (s.days <= 0) return { text: `${left} — target date passed`, tooltip: written };
  return {
    text: `${left}, ${s.days} day${s.days === 1 ? '' : 's'} — ~${fmt(Math.ceil(s.perDay))}/day`,
    tooltip: `${written} ${PACE_PER_DAY_TOOLTIP('Writing more')}`,
  };
}

// #55: one definition of "this class has stopped surfacing" — completed or
// dropped. Calendar/Today (getItemsForDate), the dashboard strip, and global
// Assignments all read it, so the three can't disagree again.
function isClassInactive(cls) {
  return !!cls && (cls.status === 'completed' || cls.status === 'dropped');
}

// Prev/next class arrows (2026-12-05): the semester's ongoing classes in
// Overview order (sem.classes), skipping completed and dropped ones. A
// finished class gets no arrows (user: arrows there looked out of place;
// the breadcrumb leads back). null also when there is no other ongoing
// class to go to, so the class page shows no arrows (Principle 5).
function getClassNeighbours(sem, classId) {
  const classes = (sem && sem.classes) || [];
  const at = classes.findIndex(c => c.id === classId);
  if (at === -1 || isClassInactive(classes[at])) return null;
  let prev = null, next = null;
  for (let i = at - 1; i >= 0; i--) if (!isClassInactive(classes[i])) { prev = classes[i]; break; }
  for (let i = at + 1; i < classes.length; i++) if (!isClassInactive(classes[i])) { next = classes[i]; break; }
  if (!prev && !next) return null;
  const ongoing = classes.filter(c => !isClassInactive(c));
  return { prev, next, index: ongoing.indexOf(classes[at]), total: ongoing.length };
}

// Arrange classes (2026-12-05): puts sem.classes in the order of `ids`. The
// Overview draws cards in that order and everything else that lists classes
// follows it, so no new field. Matched by id: a class missing from `ids`
// (added meanwhile, e.g. by sync) keeps its place after the listed ones, and
// an id with no class is ignored. Returns whether the order changed.
function reorderClasses(sem, ids) {
  if (!sem || !Array.isArray(sem.classes)) return false;
  const byId = new Map(sem.classes.map(c => [c.id, c]));
  const listed = [];
  for (const id of ids || []) {
    const c = byId.get(id);
    if (c && !listed.includes(c)) listed.push(c);
  }
  const rest = sem.classes.filter(c => !listed.includes(c));
  const next = listed.concat(rest);
  if (next.every((c, i) => c === sem.classes[i])) return false;
  sem.classes = next;
  return true;
}

// `activeOnly` skips completed/dropped classes (#55). Each row also carries
// `classInactive`, so a caller that keeps them can still tell them apart.
function getAllAssignments(semester, activeOnly = false) {
  const all = [];
  for (const cls of (semester.classes || [])) {
    if (activeOnly && isClassInactive(cls)) continue;
    const classInactive = isClassInactive(cls);
    for (const a of (cls.assignments || [])) {
      all.push({ ...a, classId: cls.id, classCode: classLabel(cls), colorIndex: cls.colorIndex, classInactive });
    }
    for (const lec of (cls.lectures || [])) {
      for (const a of (lec.assignments || [])) {
        all.push({ ...a, classId: cls.id, classCode: classLabel(cls), colorIndex: cls.colorIndex, classInactive, lectureId: lec.id });
      }
    }
  }
  return all;
}

function getNextAssignmentDue(cls) {
  const pending = [];
  for (const a of (cls.assignments || [])) {
    if (!isDoneLike(a.status) && a.dueDate) pending.push(a);
  }
  for (const lec of (cls.lectures || [])) {
    for (const a of (lec.assignments || [])) {
      if (!isDoneLike(a.status) && a.dueDate) pending.push(a);
    }
  }
  if (!pending.length) return null;
  return pending.sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
}

// #70: lecture order. `list` is in entry order (cls.lectures is append-only).
// Undated lectures keep their place; dated lectures are sorted by date within
// the positions dated lectures hold. All-dated or all-undated lists come out
// the same as the old rule, which sent every undated lecture to the end, so an
// undated Lecture 1 sorted after a dated Lecture 2. (2026-10-10)
function sortLecturesByRule(list) {
  const dated = list.filter(l => l.date).sort((a, b) => a.date.localeCompare(b.date));
  let i = 0;
  return list.map(l => (l.date ? dated[i++] : l));
}

function getLecturesSorted(cls) {
  return sortLecturesByRule(cls.lectures || []);
}

// Whether a class has zero schedule/date data anywhere — no meeting days,
// and no lecture, assignment, or exam carries a date. Distinct from simply
// having nothing due right now: a dated class with an empty queue still
// isn't "self-paced," it's just caught up. Gates the "Next up" card fallback
// so it only fires for classes with no dates at all, not partially-dated
// ones between assignments.
function isSelfPacedClass(cls) {
  if (!isClassOnline(cls) && cls.meetingDays?.length) return false;
  for (const lec of (cls.lectures || [])) {
    if (lec.date) return false;
    for (const a of (lec.assignments || [])) {
      if (a.dueDate) return false;
    }
  }
  for (const a of (cls.assignments || [])) {
    if (a.dueDate) return false;
  }
  for (const exam of (cls.exams || [])) {
    if (exam.dueDate) return false;
  }
  return true;
}

// The self-paced equivalent of getNextAssignmentDue(): no due date exists to
// sort by, so "what's next" means the first not-done lecture in entry order
// instead. A reading tied to that lecture (lec.assignments, type 'Reading')
// surfaces as prep, not as a second due date — matches how the user already
// reads: before the lecture it's nested under, on no particular date.
function getNextUp(cls) {
  const sorted = getLecturesSorted(cls);
  for (let i = 0; i < sorted.length; i++) {
    const lec = sorted[i];
    if (isDoneLike(lec.status)) continue;
    const reading = (lec.assignments || []).find(a => a.type === 'Reading' && !isDoneLike(a.status)) || null;
    return { lecture: lec, lectureNumber: i + 1, reading };
  }
  return null;
}

// ─── Bulk lecture paste parsing ───────────────────────────────────────────────

const BULK_MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};

const BULK_DAY_NUM = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// Inverse of BULK_DAY_NUM, indexed by Date.getDay() (0 = Sun). Used to test
// whether a given dateISO falls on one of a class's meetingDays.
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function isValidYMD(year, month1, day) {
  if (month1 < 1 || month1 > 12 || day < 1) return false;
  const daysInMonth = new Date(year, month1, 0).getDate();
  return day <= daysInMonth;
}

// Parses a single trailing token as a date. Returns ISO string or null.
// Accepted: YYYY-MM-DD · "Aug 24" / "August 24, 2026" / "24 Aug" · 8/24 / 8/24/2026.
// Numeric form reads month-first; auto-flips when the first number can't be a month.
function parseBulkDateToken(token, defaultYear) {
  const t = token.trim();
  if (!t) return null;

  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    const y = +m[1], mo = +m[2], d = +m[3];
    return isValidYMD(y, mo, d) ? makeISO(y, mo, d) : null;
  }

  m = t.match(/^([A-Za-z]+)\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/);
  if (m) {
    const mo = BULK_MONTHS[m[1].toLowerCase()];
    if (!mo) return null;
    const y = m[3] ? +m[3] : defaultYear, d = +m[2];
    return isValidYMD(y, mo, d) ? makeISO(y, mo, d) : null;
  }

  m = t.match(/^(\d{1,2})\s+([A-Za-z]+)\.?(?:,?\s+(\d{4}))?$/);
  if (m) {
    const mo = BULK_MONTHS[m[2].toLowerCase()];
    if (!mo) return null;
    const y = m[3] ? +m[3] : defaultYear, d = +m[1];
    return isValidYMD(y, mo, d) ? makeISO(y, mo, d) : null;
  }

  m = t.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (m) {
    let mo = +m[1], d = +m[2];
    if (mo > 12 && d <= 12) { const tmp = mo; mo = d; d = tmp; }
    let y = defaultYear;
    if (m[3]) y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return isValidYMD(y, mo, d) ? makeISO(y, mo, d) : null;
  }

  return null;
}

// Splits a pasted line into { title, date }. Only a trailing tab- or
// comma-separated token that parses as a date is claimed; commas inside
// titles are safe. Lines that are nothing but a date stay titles.
// #52: tries the last separator, then the one before it. A date written
// with a year ("August 24, 2026") has its own comma, so the last separator
// alone handed the parser just " 2026" and the date was lost into the title.
// Stops at two: one comma inside the date is the only case that needs it,
// and going further back would start swallowing commas from titles.
// (2026-10-06)
function splitBulkLine(line, defaultYear) {
  const isSep = (ch) => ch === '\t' || ch === ',';
  let end = line.length;
  for (let tries = 0; tries < 2; tries++) {
    let sepIdx = -1;
    for (let i = end - 1; i > 0; i--) {
      if (isSep(line[i])) { sepIdx = i; break; }
    }
    if (sepIdx <= 0) break;
    const candidate = line.slice(sepIdx + 1);
    const title = line.slice(0, sepIdx).trim();
    if (title) {
      const iso = parseBulkDateToken(candidate, defaultYear);
      if (iso) return { title, date: iso };
    }
    end = sepIdx;
  }
  return { title: line.trim(), date: '' };
}

// Parses the full paste. opts = { startDate: ISO|'' , meetingDays: ['Mon',...] }.
// Auto-dating is active only when both a start date and at least one day are set.
// When active, interior blank lines consume a meeting slot (a skipped date);
// lines with an explicit date do not consume a slot. When inactive, blank
// lines are ignored. Leading/trailing blank lines are always ignored.
function parseBulkLectures(text, opts) {
  const startDate = (opts && opts.startDate) || '';
  const meetingDays = (opts && opts.meetingDays) || [];
  // Gate on the day numbers, not the names: a stored name outside Mon..Sun
  // (e.g. "Monday") would leave nextSlot() with no day to land on, looping forever.
  const dayNums = meetingDays.map(d => BULK_DAY_NUM[d]).filter(n => n !== undefined);
  const patternActive = !!startDate && dayNums.length > 0;
  const defaultYear = startDate ? +startDate.slice(0, 4) : new Date().getFullYear();

  let lines = text.split('\n').map(l => l.replace(/\s+$/, ''));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();

  // Lists copied from YouTube come double-spaced: a blank line after every
  // lecture. When every lecture has a blank line before the next one (three
  // lectures or more), one blank line is only spacing, so each gap loses one
  // blank line: in such a paste, two blank lines mark a skipped meeting.
  const isBlank = (l) => !l.trim();
  let doubleSpaced = false;
  if (lines.filter(l => !isBlank(l)).length >= 3 &&
      lines.every((l, i) => i === 0 || isBlank(l) || isBlank(lines[i - 1]))) {
    doubleSpaced = true;
    lines = lines.filter((l, i) => !(isBlank(l) && !isBlank(lines[i - 1])));
  }

  let cursor = null;
  if (patternActive) {
    const start = new Date(startDate + 'T12:00:00');
    cursor = { date: start, dayNums };
  }
  const nextSlot = () => {
    while (!cursor.dayNums.includes(cursor.date.getDay())) cursor.date.setDate(cursor.date.getDate() + 1);
    const iso = makeISO(cursor.date.getFullYear(), cursor.date.getMonth() + 1, cursor.date.getDate());
    cursor.date.setDate(cursor.date.getDate() + 1);
    return iso;
  };

  const rows = [];
  const counts = { lectures: 0, dated: 0, undated: 0, skipped: 0 };
  for (const raw of lines) {
    if (!raw.trim()) {
      if (patternActive) { rows.push({ kind: 'skip', date: nextSlot() }); counts.skipped++; }
      continue;
    }
    const { title, date } = splitBulkLine(stripListMarker(raw), defaultYear);
    if (!title) continue;
    let finalDate = date;
    let source = date ? 'explicit' : 'none';
    if (!date && patternActive) { finalDate = nextSlot(); source = 'pattern'; }
    const wordCount = title.split(/\s+/).filter(Boolean).length;
    const shortTitle = title.length < 20 || wordCount < 3;
    rows.push({ kind: 'lecture', title, date: finalDate, source, shortTitle });
    counts.lectures++;
    if (finalDate) counts.dated++; else counts.undated++;
  }
  return { rows, counts, patternActive, doubleSpaced };
}

// Parses a bulk-assignment paste. Deliberately simpler than the lecture parser:
// there is no date syntax and no pattern engine — every non-blank line is one
// whole title (commas, page ranges, and chapter lists stay intact), and blank
// lines are ignored everywhere. Due date and type are supplied by the modal,
// not the text. A leading list marker ("1.", "-") is dropped.
function parseBulkAssignments(text) {
  const lines = (text || '').split('\n');
  const rows = [];
  for (const raw of lines) {
    const title = stripListMarker(raw.trim()).trim();
    if (!title) continue;
    rows.push({ title });
  }
  return { rows, counts: { assignments: rows.length } };
}

// Edit lectures (2026-12-06, user): new dates for the checked lectures, in
// the order given, one per meeting day from the first day on, as Bulk add
// dates a paste. Lectures that had a date are re-dated (user). Returns a Map
// id → ISO date, or null until a first day and a meeting day are picked.
function planLectureDates(ids, startDate, meetingDays) {
  if (!startDate || !ids || !ids.length) return null;
  const dayNums = (meetingDays || []).map(d => BULK_DAY_NUM[d]).filter(n => n !== undefined);
  if (!dayNums.length) return null;
  const cur = new Date(startDate + 'T12:00:00');
  if (Number.isNaN(cur.getTime())) return null;
  const out = new Map();
  for (const id of ids) {
    while (!dayNums.includes(cur.getDay())) cur.setDate(cur.getDate() + 1);
    out.set(id, makeISO(cur.getFullYear(), cur.getMonth() + 1, cur.getDate()));
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

// How many assignments and readings go with these lectures (for the delete
// confirmation).
function countLectureItems(cls, ids) {
  const set = new Set(ids);
  return (cls.lectures || []).filter(l => set.has(l.id)).reduce((n, l) => n + (l.assignments || []).length, 0);
}

function getAssignmentsSorted(cls) {
  const items = [];
  for (const a of (cls.assignments || [])) {
    items.push({ assignment: a, lectureId: null });
  }
  for (const lec of getLecturesSorted(cls)) {
    for (const a of (lec.assignments || [])) {
      items.push({ assignment: a, lectureId: lec.id });
    }
  }
  items.sort((a, b) => {
    if (!a.assignment.dueDate && !b.assignment.dueDate) return 0;
    if (!a.assignment.dueDate) return 1;
    if (!b.assignment.dueDate) return -1;
    return a.assignment.dueDate.localeCompare(b.assignment.dueDate);
  });
  return items;
}

function getExamsSorted(cls) {
  return [...(cls.exams || [])].sort((a, b) => {
    if (!a.dueDate && !b.dueDate) return 0;
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  });
}

function classStatusLabel(status) {
  if (!status) return '—';
  return status.charAt(0).toUpperCase() + status.slice(1);
}

// Conservative semester-name parser. Returns { term, year }, both null unless
// the name contains exactly one recognized term token AND exactly one plausible
// 4-digit year. A wrong guess sorts silently and permanently wrong with no
// visible cause; an honest null is fixable in five seconds. So: guess less.
function parseSemesterName(name) {
  const fail = { term: null, year: null };
  if (typeof name !== 'string') return fail;

  // \b guards reject FA26, 20265, and other near-misses outright.
  const years = name.match(/\b\d{4}\b/g) || [];
  if (years.length !== 1) return fail;

  const year = parseInt(years[0], 10);
  if (year < 1900 || year > 2199) return fail;

  const lower = name.toLowerCase();
  const found = [];
  for (const t of TERMS) {
    if (new RegExp('\\b' + t.toLowerCase() + '\\b').test(lower)) found.push(t);
  }
  if (/\bautumn\b/.test(lower) && found.indexOf('Fall') === -1) found.push('Fall');
  if (found.length !== 1) return fail;

  return { term: found[0], year };
}

// F5 groundwork: whether a status counts as finished. Only 'done' today;
// later states (submitted, graded, returned — 1.22.0) join here, so every
// "is it finished?" check changes in one place. Labels, CSS state classes,
// and the done/not-done toggles still name 'done' directly: they're about
// that one state, not "finished". (2026-10-15)
function isDoneLike(status) {
  return status === 'done';
}

function statusLabel(status) {
  if (status === 'done') return 'Done';
  if (status === 'in-progress') return 'In progress';
  return 'Not started';
}

function cycleStatus(status) {
  if (status === 'not-started') return 'in-progress';
  if (status === 'in-progress') return 'done';
  return 'not-started';
}

function formatDateLong(isoDate) {
  if (!isoDate) return '';
  const d = new Date(isoDate + 'T12:00:00');
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

// 12h / 24h (Discussion #20, 2026-12-06): settings.timeFormat is '12h' or
// '24h'; absent means Auto, which follows the system's region settings as
// before. Storage stays 24h "HH:MM" whatever is chosen.
function timeFormatSetting() {
  const f = HC.plugin && HC.plugin.data && HC.plugin.data.settings && HC.plugin.data.settings.timeFormat;
  return f === '12h' || f === '24h' ? f : 'auto';
}

// Whether times are shown and picked on a 24-hour clock. Auto asks the
// system how it writes 1 PM.
function uses24hClock() {
  const f = timeFormatSetting();
  if (f !== 'auto') return f === '24h';
  return /13/.test(new Date(2000, 0, 1, 13, 0).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
}

// Stored as 24h "HH:MM"; displayed per the Time format setting (Auto: per
// locale). Anchored to an arbitrary date — only the time-of-day portion is used.
function formatTimeShort(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return '';
  const d = new Date(2000, 0, 1, h, m);
  const f = timeFormatSetting();
  if (f === '24h') return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (f === '12h') return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

// 1.14.0: an exam's times, checked on save. Returns a message or ''.
function examTimeProblem(f) {
  if (f.endTime && !f.startTime) return 'Set a start time, or clear the end time.';
  if (f.startTime && f.endTime && f.endTime <= f.startTime) return 'End time must be after the start time.';
  return '';
}

function formatTimeRange(startHHMM, endHHMM) {
  return `${formatTimeShort(startHHMM)} – ${formatTimeShort(endHHMM)}`;
}

// Storage stays 24h "HH:MM" everywhere — these only convert for display in
// the custom picker's hour/minute/AM-PM controls.
function parse24hTo12h(hhmm) {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  const period = h >= 12 ? 'PM' : 'AM';
  let hour12 = h % 12;
  if (hour12 === 0) hour12 = 12;
  return { hour12, minute: m, period };
}

function to24h(hour12, minute, period) {
  let h = hour12 % 12;
  if (period === 'PM') h += 12;
  return `${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// Discussion #18 / #53: class color swatches for Add and Edit class. Palette
// only, by design — each entry is five tuned shades (accent, dark accent,
// light, bg, text), and a free hex would have to derive all five and could
// fail contrast in dark mode. Sharing a color is allowed on purpose (one color
// per department/level); the tooltip names who else uses it so a duplicate is
// never a surprise. `classes` is the semester's list, `self` the class being
// edited (null when adding), so it doesn't report itself as "also used by".
function renderColorPicker(contentEl, classes, self, initialIndex, onPick) {
  const setting = new Setting(contentEl).setName('Color');
  const picker = setting.controlEl.createDiv('hc-color-picker');
  const swatches = [];
  const select = (i) => {
    swatches.forEach((s, j) => {
      s.toggleClass('hc-color-swatch--active', j === i);
      s.setAttr('aria-pressed', j === i ? 'true' : 'false');
    });
  };
  COLOR_PALETTE.forEach((color, i) => {
    const name = color.name.charAt(0).toUpperCase() + color.name.slice(1);
    const users = (classes || [])
      .filter(c => c !== self && typeof c.colorIndex === 'number' && c.colorIndex % COLOR_PALETTE.length === i)
      .map(c => classLabel(c));
    const sw = picker.createEl('button', { cls: 'hc-color-swatch', type: 'button' });
    sw.style.background = accentText(color);
    sw.setAttr('aria-label', name);
    sw.setAttr('title', users.length ? `${name} — also used by ${users.join(', ')}` : name);
    sw.addEventListener('click', () => { select(i); onPick(i); });
    swatches.push(sw);
  });
  select(initialIndex % COLOR_PALETTE.length);
}

// Custom time picker — hour/minute dropdowns plus an AM/PM toggle styled
// like the day-toggle chips, replacing the native OS time control. 5-minute
// increments (typical class start times don't need finer).
// #54: what's shown is what's saved. An empty value used to display 9:00 AM
// while storing '', so an untouched "9:00 AM" failed validation, and with no
// empty option a set time could never be cleared. Now the hour list starts
// with "—": empty shows "—" with minute and AM/PM disabled; picking an hour
// emits a time at once (minute 00 / AM unless already chosen); picking "—"
// emits '' and disables the rest again.
function renderTimePicker(contentEl, labelText, initialValue, onChange) {
  const setting = new Setting(contentEl).setName(labelText);
  buildTimePicker(setting.controlEl, labelText, initialValue, onChange);
  return setting;
}

// The picker itself, in parentEl (1.16.0: split out so a per-day row can hold
// two). labelText names the hour menu for screen readers.
function buildTimePicker(parentEl, labelText, initialValue, onChange) {
  if (uses24hClock()) return buildTimePicker24(parentEl, labelText, initialValue, onChange);
  const wrap = parentEl.createDiv('hc-time-picker');

  const parsed = parse24hTo12h(initialValue);
  let isSet = !!parsed;
  let hour12 = parsed ? parsed.hour12 : null;
  let minute = parsed ? parsed.minute : 0;
  let period = parsed ? parsed.period : 'AM';

  const hourSel = wrap.createEl('select', { cls: 'hc-time-select' });
  hourSel.setAttr('aria-label', `${labelText} hour`);
  const blank = hourSel.createEl('option', { text: '—', value: '' });
  if (!isSet) blank.selected = true;
  for (let h = 1; h <= 12; h++) {
    const opt = hourSel.createEl('option', { text: String(h), value: String(h) });
    if (h === hour12) opt.selected = true;
  }

  wrap.createSpan({ cls: 'hc-time-colon', text: ':' });

  const minSel = wrap.createEl('select', { cls: 'hc-time-select' });
  for (let m = 0; m < 60; m += 5) {
    const opt = minSel.createEl('option', { text: String(m).padStart(2, '0'), value: String(m) });
    if (m === minute) opt.selected = true;
  }

  const toggle = wrap.createDiv('hc-time-period-toggle');
  const amBtn = toggle.createEl('button', { cls: 'hc-time-period-btn', text: 'AM', type: 'button' });
  const pmBtn = toggle.createEl('button', { cls: 'hc-time-period-btn', text: 'PM', type: 'button' });

  const applyPeriodStyle = () => {
    amBtn.toggleClass('hc-time-period-btn--active', isSet && period === 'AM');
    pmBtn.toggleClass('hc-time-period-btn--active', isSet && period === 'PM');
  };
  const applyEnabled = () => {
    minSel.disabled = !isSet;
    amBtn.disabled = !isSet;
    pmBtn.disabled = !isSet;
    wrap.toggleClass('hc-time-picker--empty', !isSet);
    applyPeriodStyle();
  };
  applyEnabled();

  const emit = () => onChange(isSet ? to24h(hour12, minute, period) : '');

  hourSel.addEventListener('change', () => {
    if (hourSel.value === '') {
      isSet = false;
    } else {
      isSet = true;
      hour12 = Number(hourSel.value);
    }
    applyEnabled();
    emit();
  });
  minSel.addEventListener('change', () => { minute = Number(minSel.value); emit(); });
  amBtn.addEventListener('click', () => { if (!isSet) return; period = 'AM'; applyPeriodStyle(); emit(); });
  pmBtn.addEventListener('click', () => { if (!isSet) return; period = 'PM'; applyPeriodStyle(); emit(); });
}

// The 24-hour picker (2026-12-06): hours 00–23, no AM/PM. Same rules as the
// 12-hour one (#54): "—" is empty and disables the minutes; picking an hour
// emits at once. A saved time off the 5-minute steps keeps its minute.
function buildTimePicker24(parentEl, labelText, initialValue, onChange) {
  const wrap = parentEl.createDiv('hc-time-picker');
  const m0 = /^(\d{1,2}):(\d{2})$/.exec(initialValue || '');
  let isSet = !!m0 && +m0[1] < 24 && +m0[2] < 60;
  let hour = isSet ? +m0[1] : null;
  let minute = isSet ? +m0[2] : 0;

  const hourSel = wrap.createEl('select', { cls: 'hc-time-select' });
  hourSel.setAttr('aria-label', `${labelText} hour`);
  const blank = hourSel.createEl('option', { text: '—', value: '' });
  if (!isSet) blank.selected = true;
  for (let h = 0; h < 24; h++) {
    const opt = hourSel.createEl('option', { text: String(h).padStart(2, '0'), value: String(h) });
    if (h === hour) opt.selected = true;
  }

  wrap.createSpan({ cls: 'hc-time-colon', text: ':' });

  const minSel = wrap.createEl('select', { cls: 'hc-time-select' });
  const mins = [];
  for (let m = 0; m < 60; m += 5) mins.push(m);
  if (!mins.includes(minute)) { mins.push(minute); mins.sort((a, b) => a - b); }
  for (const m of mins) {
    const opt = minSel.createEl('option', { text: String(m).padStart(2, '0'), value: String(m) });
    if (m === minute) opt.selected = true;
  }

  const applyEnabled = () => {
    minSel.disabled = !isSet;
    wrap.toggleClass('hc-time-picker--empty', !isSet);
  };
  applyEnabled();

  const emit = () => onChange(isSet ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` : '');

  hourSel.addEventListener('change', () => {
    if (hourSel.value === '') isSet = false;
    else { isSet = true; hour = Number(hourSel.value); }
    applyEnabled();
    emit();
  });
  minSel.addEventListener('change', () => { minute = Number(minSel.value); emit(); });
}

// Month/week grid pills are narrow, so a lecture that picked up a merged
// class time gets a short start-time prefix rather than the full range —
// enough to sort your day at a glance without crowding the cell.
function calItemDisplayTitle(item) {
  const start = itemStartTime(item);
  return start ? `${formatTimeShort(start)} · ${item.title}` : item.title;
}

function resourceStatusLabel(status) {
  if (status === 'done') return 'Done';
  if (status === 'in-progress') return 'In Progress';
  return 'Unread';
}

function cycleResourceStatus(status) {
  if (status === 'unread') return 'in-progress';
  if (status === 'in-progress') return 'done';
  return 'unread';
}

// ─── Calendar helpers ─────────────────────────────────────────────────────────

function makeISO(year, month1, day) {
  return `${year}-${String(month1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDaysISO(dateISO, n) {
  const d = new Date(dateISO + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return makeISO(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

// #64: days from a to b (ISO dates), noon-anchored like addDaysISO so a DST
// change can't round a day away.
function daysBetweenISO(a, b) {
  const da = new Date(a + 'T12:00:00'), db = new Date(b + 'T12:00:00');
  return Math.round((db - da) / 86400000);
}

// #64: the shift Copy class applies — whole weeks, so a Mon/Wed class stays
// Mon/Wed. Rounded up, so no shifted date lands before the new start date
// (the term-window flag would mark it). 0 when the dates already match.
function copyShiftDays(oldStartISO, newStartISO) {
  return Math.ceil(daysBetweenISO(oldStartISO, newStartISO) / 7) * 7;
}

function getWeekStartISO(dateISO) {
  const d = new Date(dateISO + 'T12:00:00');
  const daysBack = (d.getDay() + 6) % 7; // Mon = 0
  return addDaysISO(dateISO, -daysBack);
}

// ─── Groups (#75, 1.15.0) ─────────────────────────────────────────────────
// Clubs, study groups, and regular meetings. Groups live in data.groups,
// outside semesters, so a club that runs for years is one record and needs no
// copying between terms. Design: `Groups design (#75).md`.

// F4 repeat rule. One object, general on purpose: recurring assignments
// (1.16.0) carry the same shape.
//   { every: 'week' | '2weeks' | 'month', days: ['Tue', …], nth: 1–4 | -1, weekday: 'Tue' }
// week and 2weeks read `days`; month reads nth + weekday (-1 = last).
const REPEAT_EVERY = ['week', '2weeks', 'month'];
const REPEAT_NTH = [1, 2, 3, 4, -1];
const REPEAT_NTH_LABELS = { 1: 'First', 2: 'Second', 3: 'Third', 4: 'Fourth', '-1': 'Last' };
const WEEKDAY_FULL = { Sun: 'Sunday', Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday' };

function isValidRepeat(r) {
  if (!r || !REPEAT_EVERY.includes(r.every)) return false;
  if (r.every === 'month') return REPEAT_NTH.includes(r.nth) && r.weekday in BULK_DAY_NUM;
  return Array.isArray(r.days) && r.days.some(d => d in BULK_DAY_NUM);
}

// The nth weekday (0 = Sun) of a month as ISO, or null (no fifth, etc.).
// nth -1 is the last one.
function nthWeekdayOfMonth(year, month1, weekdayNum, nth) {
  const daysIn = new Date(year, month1, 0).getDate();
  if (nth === -1) {
    const lastWd = new Date(year, month1 - 1, daysIn, 12).getDay();
    return makeISO(year, month1, daysIn - ((lastWd - weekdayNum + 7) % 7));
  }
  const firstWd = new Date(year, month1 - 1, 1, 12).getDay();
  const day = 1 + ((weekdayNum - firstWd + 7) % 7) + (nth - 1) * 7;
  return day <= daysIn ? makeISO(year, month1, day) : null;
}

// Dates the rule lands on within [fromISO, toISO], oldest first, never before
// anchorISO (the series start). Every-2-weeks counts from the first scheduled
// day on or after the anchor: that day's Mon–Sun week is "on", so the first
// meeting is never skipped. A bad rule gives [].
function repeatDates(repeat, anchorISO, fromISO, toISO) {
  if (!isValidRepeat(repeat) || !anchorISO || !toISO) return [];
  const from = fromISO && fromISO > anchorISO ? fromISO : anchorISO;
  if (from > toISO) return [];
  const out = [];
  if (repeat.every === 'month') {
    const wd = BULK_DAY_NUM[repeat.weekday];
    let y = +from.slice(0, 4), m = +from.slice(5, 7);
    for (let guard = 0; guard < 2400 && makeISO(y, m, 1) <= toISO; guard++) {
      const d = nthWeekdayOfMonth(y, m, wd, repeat.nth);
      if (d && d >= from && d <= toISO) out.push(d);
      if (++m > 12) { m = 1; y++; }
    }
    return out;
  }
  const nums = new Set(repeat.days.map(d => BULK_DAY_NUM[d]).filter(n => n !== undefined));
  let firstDay = anchorISO;
  for (let i = 0; i < 6 && !nums.has(new Date(firstDay + 'T12:00:00').getDay()); i++) firstDay = addDaysISO(firstDay, 1);
  const anchorWeek = getWeekStartISO(firstDay);
  for (let d = from, guard = 0; d <= toISO && guard < 40000; d = addDaysISO(d, 1), guard++) {
    if (!nums.has(new Date(d + 'T12:00:00').getDay())) continue;
    if (repeat.every === '2weeks' && Math.round(daysBetweenISO(anchorWeek, getWeekStartISO(d)) / 7) % 2) continue;
    out.push(d);
  }
  return out;
}

// The one way to say a repeat rule in words (Principle 4).
//   "Tuesdays" · "Tuesdays and Thursdays" · "Mon, Wed, Fri" · "Every other Tuesday"
//   · "First Tuesday of the month" · "" for a bad rule
function describeRepeat(r) {
  if (!isValidRepeat(r)) return '';
  if (r.every === 'month') return `${REPEAT_NTH_LABELS[r.nth]} ${WEEKDAY_FULL[r.weekday]} of the month`;
  const days = DAYS.filter(d => r.days.includes(d));
  let list;
  if (days.length === 1) list = WEEKDAY_FULL[days[0]] + 's';
  else if (days.length === 2) list = `${WEEKDAY_FULL[days[0]]}s and ${WEEKDAY_FULL[days[1]]}s`;
  else list = days.join(', ');
  if (r.every === '2weeks') return days.length === 1 ? `Every other ${WEEKDAY_FULL[days[0]]}` : `Every other week: ${list}`;
  return list;
}

// ─── Recurring assignments (1.16.0) ─────────────────────────────────────────
// A series is a way to create ordinary assignments. Each occurrence is a
// normal assignment plus seriesId and seriesN; the rule is kept once in
// cls.series so the series can be edited or ended. Nothing else reads the
// rule: every other reader sees plain assignments. Design: `Recurring
// assignments design.md`.
//   series = { id, title ('… #{n}'), type, anchor: 'meetings' | 'repeat',
//     repeat (week / 2weeks only), startDate, endDate | count, dueTime,
//     atClassStart, linkedBook, skipped: ['YYYY-MM-DD'] }
const SERIES_MAX = 150;

function findSeries(cls, seriesId) {
  return ((cls && cls.series) || []).find(s => s.id === seriesId) || null;
}

// "Every class meeting" needs the full schedule and a class that meets.
function seriesMeetingsAvailable(cls) {
  return hasMeetingSchedule(cls) && !isClassOnline(cls);
}

// The last day a series can reach: its end date, else the class's, else a
// year from its start (a count series in a class with no end date).
function seriesLastDate(series, cls) {
  if (series.endDate) return series.endDate;
  if (cls && cls.endDate) return cls.endDate;
  return series.startDate ? addDaysISO(series.startDate, 365) : '';
}

// Every date the rule lands on, skipped ones included, oldest first.
function seriesRuleDates(series, cls) {
  if (!series || !series.startDate) return [];
  const last = seriesLastDate(series, cls);
  if (!last || last < series.startDate) return [];
  if (series.anchor === 'meetings') {
    if (!seriesMeetingsAvailable(cls)) return [];
    return getMeetingDates(cls, last).filter(d => d >= series.startDate);
  }
  if (!series.repeat || series.repeat.every === 'month') return [];
  return repeatDates(series.repeat, series.startDate, series.startDate, last);
}

function seriesTitle(pattern, n) {
  return String(pattern || '').replace(/\{n\}/g, String(n)).trim();
}

// The first lecture (in display order) dated dateISO, or null.
function lectureOnDate(cls, dateISO) {
  return getLecturesSorted(cls).find(l => l.date === dateISO) || null;
}

// The assignment fields for one occurrence. At class start reads that day's
// own time, so per-day class times come through.
function seriesOccurrence(series, cls, dateISO, n) {
  const out = {
    title: seriesTitle(series.title, n),
    type: series.type || 'Other',
    dueDate: dateISO,
    seriesId: series.id,
    seriesN: n,
  };
  let time = series.dueTime || '';
  if (series.atClassStart && series.anchor === 'meetings') {
    time = classTimesOn(cls, WEEKDAY_NAMES[new Date(dateISO + 'T12:00:00').getDay()]).start || '';
  }
  if (time) out.dueTime = time;
  if (series.type === 'Reading' && series.linkedBook) out.linkedBook = series.linkedBook;
  return out;
}

// Untouched = nothing of yours on it yet, so Edit series and End series may
// replace or remove it. One rule (Principle 4).
function isOccurrenceUntouched(a) {
  if (!a) return false;
  if (a.status && a.status !== 'not-started') return false;
  if (String(a.grade || '').trim() || String(a.notes || '').trim() || a.linkedNote) return false;
  const rp = a.readingPace;
  if (rp && ((rp.pagesRead || 0) > 0 || (rp.wordsRead || 0) > 0 || rp.wordMark)) return false;
  return true;
}

// A series' occurrences in the class: [{ assignment, lecture }], by due date.
function seriesOccurrences(cls, seriesId) {
  const out = [];
  forEachClassAssignment(cls, (a, lec) => { if (a.seriesId === seriesId) out.push({ assignment: a, lecture: lec }); });
  return out.sort((x, y) => (x.assignment.dueDate || '').localeCompare(y.assignment.dueDate || '')
    || (x.assignment.seriesN || 0) - (y.assignment.seriesN || 0));
}

// What a create or an edit would do. existing = seriesOccurrences() for an
// edit, [] for a new series. Touched occurrences are kept as they are (and a
// rule date matching one isn't added again); untouched ones are replaced.
// Numbers re-flow past skipped dates and continue after the highest kept
// number before each date. A count counts kept and new together.
//   → { rows: [{ date, skipped, n, fields, lecture, examDay }], kept, remove, capped }
function planSeries(series, cls, existing = []) {
  const kept = existing.filter(o => !isOccurrenceUntouched(o.assignment));
  const remove = existing.filter(o => isOccurrenceUntouched(o.assignment));
  const keptDates = new Set(kept.map(o => o.assignment.dueDate).filter(Boolean));
  const skipped = new Set(series.skipped || []);
  const examDates = new Set(((cls && cls.exams) || []).map(e => e.dueDate).filter(Boolean));
  const limit = series.count > 0 ? Math.min(series.count, SERIES_MAX) : SERIES_MAX;
  const events = seriesRuleDates(series, cls)
    .filter(d => !keptDates.has(d))
    .map(d => ({ date: d, kind: skipped.has(d) ? 'skip' : 'new' }))
    .concat(kept.map(o => ({ date: o.assignment.dueDate || '', kind: 'kept', n: o.assignment.seriesN || 0 })))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'kept' ? -1 : 1));
  const rows = [];
  let n = 0, total = 0, capped = false;
  for (const ev of events) {
    if (ev.kind === 'kept') { total++; n = Math.max(n, ev.n); continue; }
    if (total >= limit) { if (ev.kind === 'new') { capped = !(series.count > 0); break; } continue; }
    const lecture = lectureOnDate(cls, ev.date);
    const row = { date: ev.date, skipped: ev.kind === 'skip', n: null, fields: null, lecture, examDay: examDates.has(ev.date) };
    if (!row.skipped) {
      n++; total++;
      row.n = n;
      row.fields = seriesOccurrence(series, cls, ev.date, n);
    }
    rows.push(row);
  }
  return { rows, kept, remove, capped };
}

// "Every class meeting" · "Weekly on Mondays" · "Every other Monday"
function describeSeries(series) {
  if (!series) return '';
  if (series.anchor === 'meetings') return 'Every class meeting';
  const r = describeRepeat(series.repeat);
  if (!r) return '';
  return series.repeat.every === 'week' ? `Weekly on ${r}` : r;
}

// The dialog's fields for a new series (series null) or an existing one.
function seriesFormData(cls, series, todayISO, type) {
  if (series) {
    const meetings = series.anchor === 'meetings';
    return {
      title: series.title || '',
      type: series.type || type || 'Other',
      every: meetings ? 'meetings' : series.repeat.every,
      days: meetings ? [] : [...(series.repeat.days || [])],
      due: series.atClassStart ? 'class' : (series.dueTime ? 'time' : 'none'),
      dueTime: series.dueTime || '',
      startDate: series.startDate || '',
      ends: series.count > 0 ? 'count' : (cls && cls.endDate && series.endDate === cls.endDate ? 'class' : 'date'),
      endDate: series.endDate || '',
      count: series.count > 0 ? String(series.count) : '',
      linkedBook: series.linkedBook || '',
      skipped: [...(series.skipped || [])],
    };
  }
  const meetings = seriesMeetingsAvailable(cls);
  return {
    title: '',
    type: type || 'Other',
    every: meetings ? 'meetings' : 'week',
    days: [],
    due: meetings ? 'class' : 'none',
    dueTime: '',
    startDate: cls && cls.startDate && cls.startDate > todayISO ? cls.startDate : todayISO,
    ends: cls && cls.endDate ? 'class' : 'date',
    endDate: '',
    count: '',
    linkedBook: '',
    skipped: [],
  };
}

// A message for the first problem, or ''.
function validateSeriesForm(f, cls) {
  if (!String(f.title || '').trim()) return 'Title is required.';
  if (f.every === 'meetings') {
    if (!seriesMeetingsAvailable(cls)) return 'This class has no meeting schedule. Choose Weekly or Every 2 weeks.';
  } else if (!f.days.length) return 'Choose at least one day.';
  if (f.due === 'class' && f.every !== 'meetings') return 'At class start needs Every class meeting.';
  if (f.due === 'time' && !f.dueTime) return 'Choose a due time.';
  if (!f.startDate) return 'Choose a start date.';
  if (f.ends === 'class' && !(cls && cls.endDate)) return 'This class has no end date. Choose a date or a number of times.';
  if (f.ends === 'date') {
    if (!f.endDate) return 'Choose an end date.';
    if (f.endDate < f.startDate) return 'The end date is before the start date.';
  }
  if (f.ends === 'count') {
    const n = Number(f.count);
    if (!Number.isInteger(n) || n < 1) return 'Enter how many times.';
    if (n > SERIES_MAX) return `At most ${SERIES_MAX} times.`;
  }
  return '';
}

// The series record from the dialog (id added by the caller).
function seriesFromForm(f, cls) {
  const s = { title: String(f.title).trim(), type: f.type || 'Other', startDate: f.startDate };
  if (f.every === 'meetings') s.anchor = 'meetings';
  else { s.anchor = 'repeat'; s.repeat = { every: f.every, days: DAYS.filter(d => f.days.includes(d)) }; }
  if (f.due === 'class') s.atClassStart = true;
  else if (f.due === 'time' && f.dueTime) s.dueTime = f.dueTime;
  if (f.ends === 'count') s.count = Number(f.count);
  else s.endDate = f.ends === 'class' ? cls.endDate : f.endDate;
  if (s.type === 'Reading' && f.linkedBook) s.linkedBook = f.linkedBook;
  const skipped = (f.skipped || []).filter(d => d >= s.startDate).sort();
  if (skipped.length) s.skipped = skipped;
  return s;
}

// Whether a group's run [startDate, endDate] overlaps [fromISO, toISO].
// No endDate = ongoing.
function groupRunsDuring(group, fromISO, toISO) {
  if (!group || !group.startDate) return false;
  return group.startDate <= toISO && (!group.endDate || group.endDate >= fromISO);
}

function isGroupEnded(group, todayISO) {
  return !!(group && group.endDate && group.endDate < todayISO);
}

// The tag on a group's card and page. The end date is the last day, so a group
// ended today still counts as running, but End group needs something to show.
function groupEndTag(group, todayISO) {
  if (isGroupEnded(group, todayISO)) return 'ENDED';
  return group && group.endDate === todayISO ? 'ENDS TODAY' : '';
}

// A saved meeting entry holds only what's set: note, topic, skipped, extra.
function hasMeetingContent(m) {
  return !!(m && (m.note || m.topic));
}

// The one rule for a group's meetings in [fromISO, toISO], oldest first:
// schedule dates inside the group's run, plus saved extras, plus any saved
// meeting with a note or topic (so changing the schedule never hides a note),
// minus skipped dates without a note. opts.includeSkipped keeps skipped ones,
// marked, for the group page. Saved dates after the group's end date are left
// out, so an ended group leaves the Calendar, Today, and the calendar file;
// opts.includeAfterEnd keeps them for the group page and the CSV record, so no
// note is orphaned. A date the schedule also lands on isn't reported as extra.
//   → [{ date, start, end, note, topic, extra, skipped, offSchedule }]
function getGroupMeetings(group, fromISO, toISO, opts = {}) {
  if (!group || !group.startDate || !fromISO || !toISO || fromISO > toISO) return [];
  const saved = group.meetings || {};
  const lo = fromISO > group.startDate ? fromISO : group.startDate;
  const hi = group.endDate && group.endDate < toISO ? group.endDate : toISO;
  const scheduled = new Set(lo <= hi ? repeatDates(group.repeat, group.startDate, lo, hi) : []);
  const dates = new Set(scheduled);
  forEachGroupMeeting(group, (m, d) => {
    if (group.endDate && d > group.endDate && !opts.includeAfterEnd) return;
    if (d >= fromISO && d <= toISO && (m.extra || hasMeetingContent(m))) dates.add(d);
  });
  const out = [];
  for (const date of [...dates].sort()) {
    const m = saved[date] || {};
    const skipped = !!m.skipped && !m.note;
    if (skipped && !opts.includeSkipped) continue;
    out.push({
      date,
      start: group.startTime || '',
      end: group.endTime || '',
      note: m.note || '',
      topic: m.topic || '',
      extra: !!m.extra && !scheduled.has(date),
      skipped,
      offSchedule: !scheduled.has(date) && !m.extra,
    });
  }
  return out;
}

// The next meeting on or after todayISO, or null. Looks a year ahead.
function getNextGroupMeeting(group, todayISO) {
  const list = getGroupMeetings(group, todayISO, addDaysISO(todayISO, 400));
  return list.length ? list[0] : null;
}

// Set or clear one field of a saved meeting, presence-only (Principle 1):
// empty values remove the key, an empty entry is removed, and an empty map is
// removed from the group.
function setGroupMeetingField(group, dateISO, key, value) {
  const map = { ...(group.meetings || {}) };
  const entry = { ...(map[dateISO] || {}) };
  if (value === '' || value === false || value == null) delete entry[key];
  else entry[key] = value;
  if (Object.keys(entry).length) map[dateISO] = entry; else delete map[dateISO];
  if (Object.keys(map).length) group.meetings = map; else delete group.meetings;
}

// A semester's date range, taken from its classes (semesters themselves have
// no dates): earliest class start to latest class end. Null when either end
// is unknown. The one rule for "the term's dates" (Principle 4).
function semesterSpan(sem) {
  let start = '', end = '';
  for (const cls of (sem && sem.classes) || []) {
    if (cls.startDate && (!start || cls.startDate < start)) start = cls.startDate;
    if (cls.endDate && (!end || cls.endDate > end)) end = cls.endDate;
  }
  return start && end && start <= end ? { start, end } : null;
}

// Groups to show for a semester: every group that hasn't ended, whether or not
// it has started, so one you're planning ahead for can be found. An ended group
// shows only if it ran during the semester's dates.
function groupsForSemester(groups, sem, todayISO) {
  const span = semesterSpan(sem);
  return (groups || []).filter(g => {
    if (!g.startDate) return false;
    return !isGroupEnded(g, todayISO) || (!!span && groupRunsDuring(g, span.start, span.end));
  });
}

// The Calendar's month grid: 6 weeks from the Monday on or before the 1st.
// month is 0-based, as calMonth is.
const MONTH_GRID_DAYS = 42;
function monthGridStartISO(year, month) {
  const firstISO = makeISO(year, month + 1, 1);
  const offset = (new Date(firstISO + 'T12:00:00').getDay() + 6) % 7;
  return addDaysISO(firstISO, -offset);
}

// The Calendar legend's Meetings: the groups with a meeting drawn in
// [fromISO, toISO], in saved order (1.16.0). The legend explains the pills on
// screen, so it follows the grid, not groupsForSemester(): an ended group from
// another term is listed in a month it met in, and a group with nothing in
// view (not started yet, or ended) is left out.
function calendarLegendGroups(groups, fromISO, toISO) {
  if (!fromISO || !toISO) return [];
  return (groups || []).filter(g => getGroupMeetings(g, fromISO, toISO).length > 0);
}

// What the Delete semester dialog says about groups: they aren't part of a
// semester, so they stay, and a study group for one of its classes loses the
// link (see deleteSemester). Empty with no groups (Principle 5).
function deleteSemesterGroupNote(groups, sem) {
  const all = groups || [];
  if (!all.length) return '';
  const classIds = new Set(((sem && sem.classes) || []).map(c => c.id));
  const linked = all.filter(g => classIds.has(g.classId)).length;
  if (all.length === 1) {
    return "Your group isn't part of a semester, so it will stay." +
      (linked ? ' It will lose its link to a class here.' : '');
  }
  return `Your ${all.length} groups aren't part of a semester, so they will stay.` +
    (linked ? ` ${linked === 1 ? '1 of them' : linked + ' of them'} will lose ${linked === 1 ? 'its link' : 'their links'} to a class here.` : '');
}

// What the Delete class dialog says about study groups linked to the class.
function deleteClassGroupNote(groups, classId) {
  const linked = (groups || []).filter(g => g.classId === classId);
  if (!linked.length) return '';
  if (linked.length === 1) return `The group "${linked[0].name}" will stay and lose its link to this class.`;
  return `${linked.length} groups linked to this class will stay and lose their links to it.`;
}

// ─── Groups (#75, 1.15.0): the Add group / Edit group form ─────────────────
// Pure, so the dialog and the tests share one rule. formData:
//   { name, classId, every, days, nth, weekday, startTime, endTime, where,
//     startDate, until: 'term' | 'date' | 'ongoing', endDate, colorIndex }
// `span` is semesterSpan() of the semester the dialog opened in, or null
// ("End of this term" is hidden without one).
function groupFormData(group, span, todayISO, defaultColor) {
  const g = group || {};
  const r = g.repeat || {};
  let until = 'ongoing';
  if (!group) until = span ? 'term' : 'ongoing';
  else if (g.endDate) until = span && g.endDate === span.end ? 'term' : 'date';
  return {
    name: g.name || '',
    classId: g.classId || '',
    every: REPEAT_EVERY.includes(r.every) ? r.every : 'week',
    days: Array.isArray(r.days) ? [...r.days] : [],
    nth: REPEAT_NTH.includes(r.nth) ? r.nth : 1,
    weekday: r.weekday in BULK_DAY_NUM ? r.weekday : WEEKDAY_NAMES[new Date((g.startDate || todayISO) + 'T12:00:00').getDay()],
    startTime: g.startTime || '',
    endTime: g.endTime || '',
    where: g.where || '',
    startDate: g.startDate || todayISO,
    until,
    endDate: g.endDate || '',
    colorIndex: typeof g.colorIndex === 'number' ? g.colorIndex : (defaultColor || 0),
  };
}

// Picking a class fills the color and the end date from it (design §2).
// "End of this term" stays when the class ends with the term.
function applyGroupClassChoice(formData, cls, span) {
  formData.classId = cls ? cls.id : '';
  if (!cls) return;
  if (typeof cls.colorIndex === 'number') formData.colorIndex = cls.colorIndex;
  if (cls.endDate) {
    if (span && cls.endDate === span.end) formData.until = 'term';
    else { formData.until = 'date'; formData.endDate = cls.endDate; }
  }
}

// The repeat object the form describes: only the keys its kind reads.
function groupFormRepeat(formData) {
  if (formData.every === 'month') return { every: 'month', nth: formData.nth, weekday: formData.weekday };
  return { every: formData.every, days: DAYS.filter(d => (formData.days || []).includes(d)) };
}

// The end date the form saves: '' = ongoing.
function groupFormEndDate(formData, span) {
  if (formData.until === 'term') return span ? span.end : '';
  if (formData.until === 'date') return formData.endDate || '';
  return '';
}

// An error message, or null.
function validateGroupForm(formData, span) {
  if (!String(formData.name || '').trim()) return 'Group name is required.';
  if (formData.every !== 'month' && !(formData.days || []).length) return 'Pick at least one day.';
  if (!isValidRepeat(groupFormRepeat(formData))) return 'Pick when the group repeats.';
  const { startTime, endTime } = formData;
  if ((startTime || endTime) && !(startTime && endTime)) return 'Set both start and end time, or neither.';
  if (startTime && endTime && endTime <= startTime) return 'End time must be after start time.';
  if (!formData.startDate) return 'Start date is required.';
  if (formData.until === 'date' && !formData.endDate) return 'Pick the date the group runs until.';
  const end = groupFormEndDate(formData, span);
  if (end && end < formData.startDate) {
    return formData.until === 'term' ? 'This term ends before the start date. Pick a date or Ongoing.' : 'The end date must be on or after the start date.';
  }
  return null;
}

// The group fields the form sets. Blank optional fields come back as
// undefined, so updateGroup removes them (presence-only, Principle 1).
// Meetings are never touched here: a schedule change keeps every saved one.
function groupFieldsFromForm(formData, span) {
  const opt = (v) => { const s = String(v || '').trim(); return s || undefined; };
  return {
    name: String(formData.name).trim(),
    colorIndex: formData.colorIndex,
    repeat: groupFormRepeat(formData),
    startTime: opt(formData.startTime),
    endTime: opt(formData.endTime),
    where: opt(formData.where),
    startDate: formData.startDate,
    endDate: opt(groupFormEndDate(formData, span)),
    classId: opt(formData.classId),
  };
}

// ─── Groups (#75, 1.15.0): what the Overview card and the group page show ──

const GROUP_UPCOMING_SHOWN = 5;

// "Tuesdays · 7:00 PM – 8:30 PM". The one schedule line (Principle 4).
function groupScheduleLine(group) {
  const bits = [describeRepeat(group.repeat)];
  if (group.startTime && group.endTime) bits.push(formatTimeRange(group.startTime, group.endTime));
  return bits.filter(Boolean).join(' · ');
}

// "Sep 2026 – ongoing" · "Sep 2026 – Dec 2026"
function groupRunLabel(group) {
  const my = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  if (!group.startDate) return '';
  return `${my(group.startDate)} – ${group.endDate ? my(group.endDate) : 'ongoing'}`;
}

// "Tue, Nov 10 · 7:00 PM"
function groupMeetingWhen(m) {
  return m.start ? `${formatDateWithDay(m.date)} · ${formatTimeShort(m.start)}` : formatDateWithDay(m.date);
}

// "Where" is free text; a web address inside it shows as a link.
//   → { text, url }, either may be ''
function parseGroupWhere(where) {
  const s = String(where || '').trim();
  const m = s.match(/https?:\/\/[^\s<>"]+/i);
  if (!m) return { text: s, url: '' };
  // Trailing punctuation isn't part of the address, and neither is a closing
  // parenthesis with no opening one inside it (a /wiki/A_(b) address keeps its own).
  let url = m[0];
  let closed = false;
  for (;;) {
    if (/[.,;:!?]$/.test(url)) url = url.slice(0, -1);
    else if (url.endsWith(')') && url.split(')').length > url.split('(').length) { url = url.slice(0, -1); closed = true; }
    else break;
  }
  // "Zoom (address)" loses the empty parentheses; "(join at address)" keeps its pair.
  let before = s.slice(0, m.index);
  if (closed) before = /\(\s*$/.test(before) ? before.replace(/\(\s*$/, '') : before.trimEnd() + ')';
  const text = (before + ' ' + s.slice(m.index + m[0].length)).replace(/\s+/g, ' ').replace(/^[\s,;:·–-]+|[\s,;:·–-]+$/g, '');
  return { text, url };
}

// The group page's two lists, skipped dates included. Upcoming starts today,
// soonest first: the next few meetings, plus any date with something saved on it
// (topic, note, added date, skip) however far out, so it can always be found and
// changed. A skipped date doesn't use up one of the few. Past is everything
// before today, newest first; it reaches back past startDate so an older saved
// note stays listed after the start date moves.
function groupMeetingLists(group, todayISO) {
  const span = groupSavedSpan(group);
  let latest = addDaysISO(todayISO, 400);
  if (span && span.last > latest) latest = span.last;
  let counted = 0;
  const upcoming = getGroupMeetings(group, todayISO, latest, { includeSkipped: true, includeAfterEnd: true }).filter(m => {
    const keep = m.skipped || m.extra || hasMeetingContent(m) || counted < GROUP_UPCOMING_SHOWN;
    if (!m.skipped) counted++;
    return keep;
  });
  let earliest = group.startDate || todayISO;
  if (span && span.first < earliest) earliest = span.first;
  const past = getGroupMeetings(group, earliest, addDaysISO(todayISO, -1), { includeSkipped: true, includeAfterEnd: true }).reverse();
  return { upcoming, past };
}

// End group sets the end date to today. Nothing to end when the group already
// has, and a group that hasn't started yet is deleted or edited instead (an
// end date before the start date would fail Edit group's own check).
function canEndGroup(group, todayISO) {
  if (group.startDate && group.startDate > todayISO) return false;
  return !(group.endDate && group.endDate <= todayISO);
}

// Add meeting's check: an error message, or null. A skipped date is fair game
// (adding it brings it back), and so is a scheduled date with nothing saved on
// it when there's a topic to add, which is how a far-off date gets planned.
function groupMeetingDateProblem(group, dateISO, topic) {
  if (!dateISO) return 'Pick a date.';
  if (group.startDate && dateISO < group.startDate) return `This group starts ${formatDateYear(group.startDate)}. Pick that date or later.`;
  if (group.endDate && dateISO > group.endDate) return `This group runs until ${formatDateYear(group.endDate)}. Pick that date or earlier.`;
  const [taken] = getGroupMeetings(group, dateISO, dateISO);
  if (!taken) return null;
  if (taken.extra || hasMeetingContent(taken)) return 'There is already a meeting on that date. Use the menu on its row to change it.';
  return String(topic || '').trim() ? null : 'That date is already on the schedule. Add a topic to plan it.';
}

// A date on the schedule just loses its skip; any other date is saved as extra.
function addGroupMeeting(group, dateISO, topic) {
  setGroupMeetingField(group, dateISO, 'skipped', false);
  if (!repeatDates(group.repeat, group.startDate, dateISO, dateISO).length) setGroupMeetingField(group, dateISO, 'extra', true);
  if (String(topic || '').trim()) setGroupMeetingField(group, dateISO, 'topic', String(topic).trim());
}

// Takes an added (or no longer scheduled) date off the list. Callers keep this
// away from a date with a note, which stays listed until the note is unlinked.
function removeGroupMeeting(group, dateISO) {
  for (const key of ['extra', 'topic', 'skipped']) setGroupMeetingField(group, dateISO, key, false);
}

// ─── Groups (#75, 1.15.0): meeting notes ───────────────────────────────────
// Same flow as 1.14.0's lecture notes. Settings → Notes holds the name pattern
// (meetingNoteName) and template (meetingTemplate); blank uses the defaults.
const MEETING_NOTE_NAME_DEFAULT = '{group} {date}';
const MEETING_NOTE_TOKENS = ['group', 'date', 'topic', 'class'];
const MEETING_TEMPLATE_TOKENS = [...MEETING_NOTE_TOKENS, 'time', 'where'];

function meetingNoteTokens(group, m, cls) {
  return {
    group: String(group.name || '').trim(),
    date: m.date,
    topic: String(m.topic || '').trim(),
    class: cls ? String(cls.name || cls.code || '').trim() : '',
    code: cls ? String(cls.code || cls.name || '').trim() : '',
    time: formatItemTime(itemTimes({ kind: 'meeting', meeting: m })),
    where: String(group.where || '').trim(),
  };
}

function defaultMeetingNoteContent(tokens) {
  const L = ['---', `group: ${yamlString(tokens.group)}`];
  if (tokens.code) L.push(`course: ${yamlString(tokens.code)}`);
  L.push(`date: ${tokens.date}`, 'type: meeting', '---', '');
  L.push(`# ${tokens.group}, ${formatDate(tokens.date)}`, '', '## Agenda', '', '## Notes', '', '## Action items', '', '');
  return L.join('\n');
}

// A class meets today by its recurring schedule only when every one of these
// is set and matches: meetingDays includes today's weekday, both times are
// set, and dateISO falls inside startDate/endDate inclusive. Any piece
// missing means no meeting today — this is what keeps every existing vault
// unchanged until all five §1.3 fields are filled in.
function classMeetsOnDate(cls, dateISO, weekdayName) {
  const t = classTimesOn(cls, weekdayName); // 1.16.0: that day's own time
  return !!(
    !isClassOnline(cls) &&
    cls.meetingDays?.includes(weekdayName) &&
    t.start && t.end &&
    cls.startDate && cls.endDate &&
    dateISO >= cls.startDate && dateISO <= cls.endDate
  );
}

function getItemsForDate(sem, dateISO, filterClassId) {
  const items = [];
  const weekdayName = WEEKDAY_NAMES[new Date(dateISO + 'T12:00:00').getDay()];

  for (const cls of (sem.classes || [])) {
    if (filterClassId && cls.id !== filterClassId) continue;
    // Completed/dropped classes stop surfacing on every date-driven surface —
    // Today, Tomorrow, month, and week all read this same list.
    if (isClassInactive(cls)) continue;

    let firstLectureItemToday = null;
    for (const lec of (cls.lectures || [])) {
      if (lec.date === dateISO) {
        const item = { kind: 'lecture', title: lec.title, cls, lec };
        items.push(item);
        if (!firstLectureItemToday) firstLectureItemToday = item;
      }
    }
    for (const a of (cls.assignments || [])) {
      if (a.dueDate === dateISO) {
        items.push({ kind: 'assignment', title: a.title, cls, assignment: a, lectureId: null });
      }
    }
    for (const lec of (cls.lectures || [])) {
      for (const a of (lec.assignments || [])) {
        if (a.dueDate === dateISO) {
          items.push({ kind: 'assignment', title: a.title, cls, assignment: a, lectureId: lec.id });
        }
      }
    }
    for (const exam of (cls.exams || [])) {
      if (exam.dueDate === dateISO) {
        items.push({ kind: 'exam', title: exam.title, cls, exam });
      }
    }

    // §1.3 — stamp the class's meeting time onto the first lecture already
    // on this date, when this date matches the class's recurring schedule.
    // No lecture, no stamp: nothing is invented on days without real data,
    // and a makeup lecture on an off-schedule day stays untimed, same as
    // lectures always have.
    if (firstLectureItemToday && classMeetsOnDate(cls, dateISO, weekdayName)) {
      const t = classTimesOn(cls, weekdayName);
      firstLectureItemToday.meetingStartTime = t.start;
      firstLectureItemToday.meetingEndTime   = t.end;
    }
  }
  return items;
}

// A class by id, in any semester (a group's class can be in another one).
//   → { cls, sem } or null
function findClassInSemesters(semesters, classId) {
  if (!classId) return null;
  for (const sem of semesters || []) {
    const cls = (sem.classes || []).find(c => c.id === classId);
    if (cls) return { cls, sem };
  }
  return null;
}

// #75: a date's meetings as date items, kind 'meeting'. Groups live outside
// semesters, so this sits beside getItemsForDate rather than inside it: the
// agenda walks every semester and must list a meeting once. Skipped dates are
// left out. A meeting has no done state and is never overdue. cls is the
// linked class or null. Unlike a class, a group's schedule IS its data, so
// these are the one thing the calendar lists without an entered record.
function getMeetingItemsForDate(data, dateISO, filterClassId) {
  const items = [];
  for (const group of (data && data.groups) || []) {
    if (filterClassId && group.classId !== filterClassId) continue;
    for (const meeting of getGroupMeetings(group, dateISO, dateISO)) {
      const found = findClassInSemesters(data.semesters, group.classId);
      items.push({ kind: 'meeting', title: group.name, group, meeting, cls: found ? found.cls : null });
    }
  }
  return items;
}

// One semester's items for a date plus every group's meetings: the Calendar
// and the Today sidebar's list.
function getDayItems(plugin, sem, dateISO, filterClassId) {
  return [...(sem ? getItemsForDate(sem, dateISO, filterClassId) : []), ...getMeetingItemsForDate(plugin.data, dateISO, filterClassId)];
}

// Each group's next meeting within `days` days of fromISO, soonest first, at
// most `limit`: the Today strip's column. One row per group, so a group that
// meets three times a week doesn't crowd out the others.
function getUpcomingMeetings(groups, fromISO, days, limit) {
  const out = [];
  const to = addDaysISO(fromISO, days - 1);
  for (const group of groups || []) {
    const [meeting] = getGroupMeetings(group, fromISO, to);
    if (meeting) out.push({ group, meeting });
  }
  out.sort((a, b) => a.meeting.date.localeCompare(b.meeting.date) || a.meeting.start.localeCompare(b.meeting.start));
  return out.slice(0, limit);
}

// "Today · 7:00 PM", "Tue, Nov 10". The strip is narrow, so only today's
// meeting carries its time.
function stripMeetingWhen(m, todayISO) {
  if (m.date !== todayISO) return formatDateWithDay(m.date);
  return m.start ? `Today · ${formatTimeShort(m.start)}` : 'Today';
}

// A class page's line for a group that points at it.
function studyGroupLine(group, todayISO) {
  const head = `Study group: ${group.name}`;
  if (isGroupEnded(group, todayISO)) return `${head} · ended`;
  const next = getNextGroupMeeting(group, todayISO);
  return next ? `${head} · next ${groupMeetingWhen(next)}` : head;
}

// The Courses page's list: running groups by name, then ended ones, latest
// end first.
function coursesGroupOrder(groups, todayISO) {
  const name = (g) => String(g.name || '');
  const running = (groups || []).filter(g => !isGroupEnded(g, todayISO)).sort((a, b) => name(a).localeCompare(name(b)));
  const ended = (groups || []).filter(g => isGroupEnded(g, todayISO)).sort((a, b) => b.endDate.localeCompare(a.endDate) || name(a).localeCompare(name(b)));
  return [...running, ...ended];
}

// "3 notes", "1 note", "No notes". A link to a missing file doesn't count.
function groupNoteCountLabel(group, isMissing) {
  let n = 0;
  forEachGroupMeeting(group, m => { if (m.note && !isMissing(m.note)) n++; });
  return n === 0 ? 'No notes' : n === 1 ? '1 note' : `${n} notes`;
}

function getCalItemStyle(item) {
  if (item.kind === 'lecture' || item.kind === 'meeting') {
    const c = getColor(item.kind === 'meeting' ? item.group.colorIndex : item.cls.colorIndex);
    return { color: accentOnBg(c), bg: c.bg };
  }
  // #68: copy with the pill-text shade; callers draw color on bg.
  if (item.kind === 'exam')       { const t = getTypeStyle('Exam'); return { color: pillText(t), bg: t.bg }; }
  if (item.kind === 'assignment') { const t = getTypeStyle(item.assignment.type); return { color: pillText(t), bg: t.bg }; }
  return { color: '#666', bg: '#F0F0F0' };
}

// Done-ness for any date item (lecture, assignment, exam). Was a Today view
// method; #71 shares it with the daily note agenda.
function isItemDone(item) {
  if (item.kind === 'lecture')    return isDoneLike(item.lec.status);
  if (item.kind === 'assignment') return isDoneLike(item.assignment.status);
  if (item.kind === 'exam')       return isDoneLike(item.exam.status);
  return false;
}

// 1.14.0 (F4): the one place that says when a date item happens. A lecture
// has a time once a class meeting slot is merged onto it (getItemsForDate,
// §1.3); an assignment has an optional due time (assignment.dueTime); an
// exam an optional start and end (exam.startTime, exam.endTime). All
// "HH:MM", absent = untimed. Returns { start, end, due } or null.
function itemTimes(item) {
  if (item.kind === 'lecture') {
    return item.meetingStartTime ? { start: item.meetingStartTime, end: item.meetingEndTime || '', due: false } : null;
  }
  if (item.kind === 'assignment') {
    return item.assignment.dueTime ? { start: item.assignment.dueTime, end: '', due: true } : null;
  }
  if (item.kind === 'exam') {
    return item.exam.startTime ? { start: item.exam.startTime, end: item.exam.endTime || '', due: false } : null;
  }
  if (item.kind === 'meeting') {
    return item.meeting.start ? { start: item.meeting.start, end: item.meeting.end || '', due: false } : null;
  }
  return null;
}

// "due 11:59 PM", "9:00 AM – 11:00 AM", "9:00 AM", or ''.
function formatItemTime(t) {
  if (!t) return '';
  if (t.due) return `due ${formatTimeShort(t.start)}`;
  return t.end ? formatTimeRange(t.start, t.end) : formatTimeShort(t.start);
}

function itemStartTime(item) {
  const t = itemTimes(item);
  return t ? t.start : null;
}

// Untimed first, then timed by start time — the Today sidebar's order.
function orderDayItems(items) {
  const untimed = items.filter(i => !itemStartTime(i));
  const timed = items.filter(i => itemStartTime(i))
    .sort((a, b) => itemStartTime(a).localeCompare(itemStartTime(b)));
  return { untimed, timed };
}

// One item pill, shared by the Today sidebar and the daily note agenda (#71).
// opts.note: extra meta text (the agenda's "due Oct 9"); opts.subline: a
// line under the pill (pace or word goal).
function renderTodayItem(container, item, onClick, opts = {}) {
  const style  = getCalItemStyle(item);
  const isDone = isItemDone(item);
  const row    = container.createDiv('hc-today-item');

  const pill = row.createDiv('hc-today-pill');
  if (isDone) {
    pill.style.background = 'var(--background-modifier-border)';
    pill.style.color      = 'var(--text-muted)';
  } else {
    pill.style.background = style.bg;
    pill.style.color      = style.color;
  }
  if (item.kind === 'lecture' || item.kind === 'meeting') pill.addClass('hc-today-pill--lecture');

  const titleEl = pill.createDiv({ cls: 'hc-today-item-title', text: item.title });
  if (isDone) titleEl.style.textDecoration = 'line-through';

  const meta = pill.createDiv({ cls: 'hc-today-item-meta' });
  const typeIcon = typeIconsOn(opts.settings) ? itemKindIcon(item, opts.settings) : null;
  if (typeIcon) {
    // Icons on: the type word becomes an icon after the first "·".
    const time = formatItemTime(itemTimes(item));
    // A group meeting not tied to a class has no label: start with the icon
    // rather than a stray "·" (LiveAQuietLife, 2026-12-22).
    const lbl = classLabel(item.cls);
    if (lbl) meta.createSpan({ text: lbl + ' ·' });
    setKindIcon(meta.createSpan({ cls: 'hc-today-type-icon' }), typeIcon);
    const rest = [time, item.kind === 'meeting' ? item.meeting.topic : '', opts.note].filter(Boolean).join(' · ');
    if (rest) meta.createSpan({ text: '· ' + rest });
  } else {
    meta.setText(itemMetaText(item) + (opts.note ? ' · ' + opts.note : ''));
  }

  // #24: term-window flag, missing from this view in the original sweep —
  // the pill layout doesn't use the hc-title-flag-row wrapper the other
  // eight sites share, so it was skipped. Rendered onto the meta line
  // rather than the title so a long title still ellipsizes against the
  // full pill width. Lectures are deliberately excluded: they have no due
  // date, so there is nothing to check them against.
  if (item.kind === 'assignment') {
    renderTermWindowFlag(meta, item.assignment.dueDate, item.cls, isDone);
  } else if (item.kind === 'exam') {
    renderTermWindowFlag(meta, item.exam.dueDate, item.cls, isDone);
  }

  if (opts.subline) row.createDiv({ cls: 'hc-agenda-subline', text: opts.subline });

  row.addEventListener('click', () => onClick(item));
}

function itemMetaText(item) {
  if (item.kind === 'meeting') {
    return [classLabel(item.cls), 'Meeting', formatItemTime(itemTimes(item)), item.meeting.topic].filter(Boolean).join(' · ');
  }
  const kind = item.kind === 'lecture' ? 'Lecture'
    : item.kind === 'exam' ? getExamType(item.exam) : item.assignment.type;
  const time = formatItemTime(itemTimes(item));
  return classLabel(item.cls) + ' · ' + kind + (time ? ' · ' + time : '');
}

// ─── Daily note agenda (#71) ────────────────────────────────────────────────
// Kept as plain data ("what's on day X") with rendering on top, so the ICS
// export and reminders can reuse it later.

// { date, overdue: [items], items: [items] }.
// - items: every semester's items for the date (getItemsForDate, so the #55
//   completed/dropped rule applies), in the Today sidebar's order. Every
//   semester rather than the current one, so an old daily note still shows
//   its own day.
// - overdue: current semester only, so years of unticked items don't pile up.
//   Assignments due before the date and not done, oldest first: "overdue as
//   of that day", read live, so items finished since then drop off.
function getAgendaForDate(plugin, dateISO) {
  const { untimed, timed } = orderDayItems(getAllItemsForDate(plugin, dateISO));

  const overdue = [];
  const cur = plugin.getCurrentSemester();
  forEachAssignment(cur ? [cur] : [], (a, cls, lec) => {
    if (isClassInactive(cls)) return;
    if (a.dueDate && a.dueDate < dateISO && !isDoneLike(a.status)) {
      overdue.push({ kind: 'assignment', title: a.title, cls, assignment: a, lectureId: lec ? lec.id : null });
    }
  });
  overdue.sort((a, b) => a.assignment.dueDate.localeCompare(b.assignment.dueDate));

  return { date: dateISO, overdue, items: [...untimed, ...timed] };
}

// Every semester's items for a date (removed semesters left out), plus every
// group's meetings. The agenda and reminders (1.16.0) both read this.
function getAllItemsForDate(plugin, dateISO) {
  const all = [];
  for (const sem of (plugin.data.semesters || [])) {
    if (isSemesterRemoved(sem)) continue;
    all.push(...getItemsForDate(sem, dateISO, null));
  }
  all.push(...getMeetingItemsForDate(plugin.data, dateISO, null));
  return all;
}

// The pace or word goal line for an agenda item, or null.
function agendaSubline(item) {
  if (item.kind !== 'assignment') return null;
  const line = getReadingPaceLine(item.assignment) || getWritingGoalLine(item.assignment);
  return line ? line.text : null;
}

// ─── Reminders (1.16.0) ──────────────────────────────────────────────────────
// Obsidian notices only: a daily summary, and "coming up" alerts a set time
// before a timed item. Everything is read from getAllItemsForDate and
// itemTimes (Principles 3 and 4), so reminders add no fields to items. Off
// by default. What has been shown is kept on this device (Obsidian's local
// storage), not in data.json, so a reminder never sets off a sync.
// Settings, each absent = default (Principle 1):
//   reminders: true                  turned on
//   reminderSummary: false           daily summary off
//   reminderSummaryTime: 'HH:MM'     default 08:00
//   reminderUpcoming: false          coming-up alerts off
//   reminderLeadClass / Due / Exam   minutes before; defaults 15, 60, 1440
//   reminderSkip: ['lectures', ...]  kinds left out, like calendarSkip
//   reminderSound: true              a chime with coming-up alerts
const REMINDER_STORE_KEY = 'hold-course-reminders';
const REMINDER_SUMMARY_DEFAULT = '08:00';
const REMINDER_LEADS = {
  class: { key: 'reminderLeadClass', def: 15, options: [5, 10, 15, 30, 60] },
  due:   { key: 'reminderLeadDue', def: 60, options: [15, 30, 60, 120, 180, 1440] },
  exam:  { key: 'reminderLeadExam', def: 1440, options: [30, 60, 120, 1440, 2880] },
};
const REMINDER_KIND_KEYS = { lecture: 'lectures', assignment: 'assignments', exam: 'exams', meeting: 'meetings' };
const REMINDER_NOTICE_MAX = 3; // more at once are joined into one notice
const REMINDER_DAY_MAX = 4;    // items named per day in the summary

function reminderSummaryOn(settings) { return settings.reminderSummary !== false; }
function reminderUpcomingOn(settings) { return settings.reminderUpcoming !== false; }
function reminderSummaryTime(settings) {
  return /^\d{2}:\d{2}$/.test(settings.reminderSummaryTime || '') ? settings.reminderSummaryTime : REMINDER_SUMMARY_DEFAULT;
}

// Which lead time an item uses: due work, exams, or classes and meetings.
function reminderLeadGroup(item) {
  return item.kind === 'assignment' ? 'due' : item.kind === 'exam' ? 'exam' : 'class';
}
function reminderLead(settings, group) {
  const g = REMINDER_LEADS[group];
  const v = Number(settings[g.key]);
  return v > 0 ? v : g.def;
}

// "5 min", "1 hour", "3 hours", "1 day", "2 days".
function formatLeadMinutes(m) {
  if (m < 60) return `${m} min`;
  if (m < 1440) { const h = m / 60; return `${h} hour${h === 1 ? '' : 's'}`; }
  const d = m / 1440;
  return `${d} day${d === 1 ? '' : 's'}`;
}

// An item kind turned on, and the item not done.
function reminderWants(settings, item) {
  const skip = new Set(settings.reminderSkip || []);
  return !skip.has(REMINDER_KIND_KEYS[item.kind]) && !isItemDone(item);
}

function dateOfISOTime(dateISO, hhmm) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  return new Date(y, m - 1, d, h, mi);
}
function isoOfDate(d) { return makeISO(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
function hhmmOfDate(d) { return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }

// One key per item and occurrence. The start time is part of it, so moving
// an item to a new time reminds again; a new lead time doesn't.
function reminderKey(item, dateISO, start) {
  const id = item.kind === 'lecture' ? item.lec.id
    : item.kind === 'assignment' ? item.assignment.id
    : item.kind === 'exam' ? item.exam.id
    : item.group.id;
  return `${item.kind}:${id}:${dateISO}:${start}`;
}

// "in 15 min", "in 1 hour", "at 2:00 PM", "tomorrow at 9:00 AM", "Fri at 9:00 AM".
function reminderWhen(at, now) {
  const mins = Math.ceil((at - now) / 60000);
  if (mins < 60) return `in ${mins} min`;
  if (mins === 60) return 'in 1 hour';
  const time = formatTimeShort(hhmmOfDate(at));
  const day = isoOfDate(at), today = isoOfDate(now);
  if (day === today) return `at ${time}`;
  if (day === addDaysISO(today, 1)) return `tomorrow at ${time}`;
  return `${at.toLocaleDateString('en-US', { weekday: 'short' })} at ${time}`;
}

// The alert's lines: what and when, then the lecture's title or the
// meeting's place when there is one.
function reminderLines(item, at, now) {
  const when = reminderWhen(at, now);
  const code = item.cls ? classLabel(item.cls) : '';
  if (item.kind === 'lecture') {
    return [`${code} starts ${when}`, item.lec.title || ''].filter(Boolean);
  }
  if (item.kind === 'meeting') {
    return [`${item.group.name || 'Group'} meets ${when}`, parseGroupWhere(item.group.where).text].filter(Boolean);
  }
  const what = code ? `${item.title} (${code})` : item.title;
  return [`${what} ${item.kind === 'assignment' ? 'is due' : 'starts'} ${when}`];
}

// The coming-up alerts due at `now` that `fired` hasn't seen: the item has a
// time, its lead time has begun, and it hasn't started yet (one that has is
// already on Today). Soonest first.
//   → [{ key, date, item, at, lines }]
function getDueReminders(plugin, now, fired) {
  const settings = plugin.data.settings;
  const maxLead = Math.max(...Object.keys(REMINDER_LEADS).map(g => reminderLead(settings, g)));
  const today = isoOfDate(now);
  const out = [];
  for (let d = 0; d <= Math.ceil(maxLead / 1440); d++) {
    const date = addDaysISO(today, d);
    for (const item of getAllItemsForDate(plugin, date)) {
      if (!reminderWants(settings, item)) continue;
      const t = itemTimes(item);
      if (!t || !t.start) continue;
      const at = dateOfISOTime(date, t.start);
      const from = new Date(at.getTime() - reminderLead(settings, reminderLeadGroup(item)) * 60000);
      if (now < from || now >= at) continue;
      const key = reminderKey(item, date, t.start);
      if (fired && fired[key]) continue;
      out.push({ key, date, item, at, lines: reminderLines(item, at, now) });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// A summary line's text for one item: class, title, and time.
function reminderSummaryLabel(item) {
  const time = formatItemTime(itemTimes(item));
  const code = item.cls ? classLabel(item.cls) : '';
  let what;
  if (item.kind === 'lecture') what = code;
  else if (item.kind === 'meeting') what = item.group.name || 'Group';
  else what = code ? `${item.title} (${code})` : item.title;
  if (item.kind === 'assignment' && !time) return `${what} due`;
  return time ? `${what} ${time}` : what;
}

// The daily summary: today's and tomorrow's items not done (kinds turned off
// left out), and the overdue count. null when there's nothing (Principle 5).
// nowHHMM: a class, meeting, or exam that has already ended today is left
// out, for a summary shown late in the day. Work due earlier today stays.
//   → { lines: ['Today: …', 'Tomorrow: …', '2 overdue'] } or null
function getReminderSummary(plugin, todayISO, nowHHMM) {
  const settings = plugin.data.settings;
  const lines = [];
  const day = (label, items) => {
    const list = items.filter(i => reminderWants(settings, i));
    if (!list.length) return;
    const names = list.slice(0, REMINDER_DAY_MAX).map(reminderSummaryLabel);
    if (list.length > REMINDER_DAY_MAX) names.push(`${list.length - REMINDER_DAY_MAX} more`);
    lines.push(`${label}: ${names.join(' · ')}`);
  };
  const ag = getAgendaForDate(plugin, todayISO);
  day('Today', ag.items.filter(i => {
    const t = itemTimes(i);
    if (!nowHHMM || !t || t.due) return true;
    return (t.end || t.start) > nowHHMM;
  }));
  const next = orderDayItems(getAllItemsForDate(plugin, addDaysISO(todayISO, 1)));
  day('Tomorrow', [...next.untimed, ...next.timed]);
  const skip = new Set(settings.reminderSkip || []);
  if (ag.overdue.length && !skip.has('assignments')) lines.push(`${ag.overdue.length} overdue`);
  const heavy = plugin.visibleHeavyWeeks ? plugin.visibleHeavyWeeks() : [];
  if (heavy.length) lines.push(heavyWeekTitle(heavy[0], todayISO));
  return lines.length ? { lines } : null;
}

// A short two-note chime, made in code (no sound file), at the device's
// volume. Returns false where there's no Web Audio.
function playReminderChime() {
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (!AC) return false;
  try {
    const ctx = new AC();
    const t0 = ctx.currentTime;
    for (const [freq, delay] of [[880, 0], [1318.5, 0.18]]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + delay);
      gain.gain.exponentialRampToValueAtTime(0.25, t0 + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + delay + 0.6);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0 + delay);
      osc.stop(t0 + delay + 0.65);
    }
    window.setTimeout(() => { if (ctx.close) ctx.close(); }, 1500);
    return true;
  } catch (e) {
    return false;
  }
}

// ─── Heavy-week warning (1.16.0) ─────────────────────────────────────────────
// A week's score: 1 point for each assignment due, an exam 2 (1–3 in
// Settings), counting only what isn't done, so finishing early clears it.
// Lectures and meetings don't count: they're the same every week. Weeks run
// Monday to Sunday, like the Calendar. Read from the F2 walker
// (collectClassEntries) over a semester's active classes (Principle 3).
// A week is heavy when what's left in it reaches the threshold:
//   Automatic (default): 1.5× the semester's usual week (the median of weeks
//     with anything due, past and future, done or not), and at least 5;
//   Fixed: heavyWeekThreshold points (default 6).
// Settings, absent = default (Principle 1): heavyWeek: false (off),
// heavyWeekMode: 'fixed', heavyWeekThreshold, heavyExamPoints (1 or 3).
const HEAVY_WEEKS_AHEAD = 3;
const HEAVY_RATIO = 1.5;
const HEAVY_FLOOR = 5;
const HEAVY_FIXED_DEFAULT = 6;
const HEAVY_EXAM_DEFAULT = 2;
const HEAVY_DISMISS_KEY = 'hold-course-heavy-dismissed';
const EINK_KEY = 'hold-course-eink';

function heavyWeekOn(settings) { return settings.heavyWeek !== false; }
function heavyExamPoints(settings) {
  const v = Number(settings.heavyExamPoints);
  return [1, 2, 3].includes(v) ? v : HEAVY_EXAM_DEFAULT;
}
function heavyFixedThreshold(settings) {
  const v = parseInt(settings.heavyWeekThreshold, 10);
  return v > 0 ? v : HEAVY_FIXED_DEFAULT;
}

// Each week with anything due, by its Monday:
//   Map(mondayISO → { week, total, items: [{ kind, item, cls, lecture, date, points }] })
// total counts everything (the usual week); items are only those not done.
function semesterWeekLoads(sem, settings) {
  const examPts = heavyExamPoints(settings);
  const weeks = new Map();
  for (const cls of (sem && sem.classes) || []) {
    if (isClassInactive(cls)) continue;
    for (const e of collectClassEntries(cls)) {
      if (e.kind === 'lecture' || !e.date) continue;
      const points = e.kind === 'exam' ? examPts : 1;
      const week = getWeekStartISO(e.date);
      let w = weeks.get(week);
      if (!w) { w = { week, total: 0, items: [] }; weeks.set(week, w); }
      w.total += points;
      if (!isDoneLike(e.item.status)) w.items.push({ kind: e.kind, item: e.item, cls, lecture: e.lecture, date: e.date, points });
    }
  }
  return weeks;
}

function medianOf(nums) {
  const a = [...nums].sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

// The points a week needs to be heavy. Infinity with nothing due at all.
function heavyThreshold(weeks, settings) {
  if (settings.heavyWeekMode === 'fixed') return heavyFixedThreshold(settings);
  const totals = [...weeks.values()].map(w => w.total).filter(n => n > 0);
  if (!totals.length) return Infinity;
  return Math.max(HEAVY_FLOOR, medianOf(totals) * HEAVY_RATIO);
}

// Heavy weeks from this week on, soonest first: the next `weeksAhead` weeks
// (3 by default; the Calendar passes more). This week counts only what's due
// from today on; what's already overdue is shown as overdue.
//   → [{ week, end, points, count, exams, busiest, classes, minutes, items }]
function getHeavyWeeks(sem, settings, todayISO, weeksAhead = HEAVY_WEEKS_AHEAD) {
  if (!sem || !heavyWeekOn(settings)) return [];
  const weeks = semesterWeekLoads(sem, settings);
  const threshold = heavyThreshold(weeks, settings);
  const first = getWeekStartISO(todayISO);
  const last = addDaysISO(first, 7 * (weeksAhead - 1));
  const out = [];
  for (const week of [...weeks.keys()].sort()) {
    if (week < first || week > last) continue;
    const items = weeks.get(week).items.filter(i => week !== first || i.date >= todayISO);
    const points = items.reduce((n, i) => n + i.points, 0);
    if (points >= threshold) out.push(heavyWeekInfo(week, items, points));
  }
  return out;
}

// The details a warning shows: counts, the busiest day, the classes, and
// reading time where it's already known (reading pace by words, F6).
function heavyWeekInfo(week, items, points) {
  const byDay = new Map();
  for (const i of items) byDay.set(i.date, (byDay.get(i.date) || 0) + i.points);
  let busiest = null;
  for (const [date, n] of [...byDay.entries()].sort()) if (!busiest || n > busiest.points) busiest = { date, points: n };
  // Named only when one day clearly has the most, and at least 2 points.
  if (busiest && (busiest.points < 2 || [...byDay.values()].filter(n => n === busiest.points).length > 1)) busiest = null;
  const classes = [...new Set(items.map(i => classLabel(i.cls)))];
  let minutes = 0;
  for (const i of items) {
    if (i.kind !== 'assignment') continue;
    const st = getReadingPaceState(i.item);
    if (st && st.unit === 'words' && st.status === 'ok' && st.remaining > 0) minutes += st.remaining;
  }
  return {
    week, end: addDaysISO(week, 6), points, items,
    count: items.length, exams: items.filter(i => i.kind === 'exam').length,
    busiest: busiest ? busiest.date : null, classes, minutes,
  };
}

// "this week", "next week (Nov 23–29)", "Nov 30–Dec 6".
function heavyWeekRange(w, todayISO) {
  const first = getWeekStartISO(todayISO);
  const end = w.week.slice(0, 7) === w.end.slice(0, 7)
    ? String(new Date(w.end + 'T12:00:00').getDate()) : formatDate(w.end);
  const range = `${formatDate(w.week)}–${end}`;
  if (w.week === first) return 'this week';
  if (w.week === addDaysISO(first, 7)) return `next week (${range})`;
  return range;
}

// "Heavy week: next week (Nov 23–29)" and "7 items due (2 exams), busiest Thu ·
// HIST 210, BIB 501 · ~4 h reading known".
function heavyWeekTitle(w, todayISO) { return `Heavy week: ${heavyWeekRange(w, todayISO)}`; }
function heavyWeekDetail(w) {
  const parts = [];
  let what = `${w.count} item${w.count === 1 ? '' : 's'} due`;
  if (w.exams) what += ` (${w.exams} exam${w.exams === 1 ? '' : 's'})`;
  if (w.busiest) what += `, busiest ${new Date(w.busiest + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' })}`;
  parts.push(what);
  if (w.classes.length) parts.push(w.classes.join(', '));
  if (w.minutes) parts.push(`~${formatMinutes(w.minutes)} reading known`);
  return parts.join(' · ');
}

// Shown keys older than two days are dropped, so the store stays small.
function pruneReminderFired(fired, todayISO) {
  const keep = addDaysISO(todayISO, -2);
  for (const k of Object.keys(fired)) if (!(fired[k] >= keep)) delete fired[k];
}

function getDailyNoteFormat(app) {
  try {
    const dn = app.internalPlugins && app.internalPlugins.getPluginById('daily-notes');
    const f = dn && dn.instance && dn.instance.options && dn.instance.options.format;
    return f || 'YYYY-MM-DD';
  } catch (e) {
    return 'YYYY-MM-DD';
  }
}

// Which date an agenda shows: a "date:" line in the block wins (YYYY-MM-DD or
// "today"); then the note's name read with the Daily Notes format (a format
// with folders, like YYYY/MM/YYYY-MM-DD, is matched against the end of the
// path); otherwise today. Returns { date } or { error } for a bad date line.
function resolveAgendaDate(app, source, sourcePath) {
  const line = (source || '').match(/^\s*date:\s*(.+?)\s*$/m);
  if (line) {
    const v = line[1];
    if (v.toLowerCase() === 'today') return { date: getTodayISO() };
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m && isValidYMD(+m[1], +m[2], +m[3])) return { date: v };
    return { error: `Couldn't read the date “${v}”. Use YYYY-MM-DD, or "today".` };
  }

  const path = (sourcePath || '').replace(/\.md$/i, '');
  if (path) {
    const format = getDailyNoteFormat(app);
    const depth = format.split('/').length;
    const tail = path.split('/').slice(-depth).join('/');
    const mo = typeof window !== 'undefined' && window.moment;
    if (mo) {
      const d = mo(tail, format, true);
      if (d.isValid()) return { date: d.format('YYYY-MM-DD') };
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(tail)) {
      return { date: tail };
    }
  }
  return { date: getTodayISO() };
}

// The live block's view.
function renderAgenda(el, plugin, dateISO) {
  el.empty();
  const root = el.createDiv('hc-agenda');
  const ag = getAgendaForDate(plugin, dateISO);
  const open = (item) => plugin.openItem(item);

  if (ag.overdue.length) {
    const sec = root.createDiv('hc-today-section');
    addStatusIcon(sec.createDiv({ cls: 'hc-today-section-label', text: 'Overdue' }), 'overdue');
    for (const item of ag.overdue) {
      renderTodayItem(sec, item, open, { note: `due ${formatDate(item.assignment.dueDate)}`, subline: agendaSubline(item), settings: plugin.data.settings });
    }
  }

  const sec = root.createDiv('hc-today-section');
  sec.createDiv({ cls: 'hc-today-section-label', text: formatDateWithDay(dateISO) });
  if (!ag.items.length) {
    sec.createDiv({ cls: 'hc-today-empty-msg', text: 'Nothing scheduled.' });
    return;
  }
  for (const item of ag.items) renderTodayItem(sec, item, open, { subline: agendaSubline(item), settings: plugin.data.settings });
}

// The snapshot command's Markdown. Plain bullets, not checkboxes, so the
// Tasks plugin and the like don't pick the lines up as tasks; done items
// are struck through.
function agendaMarkdown(plugin, dateISO) {
  const ag = getAgendaForDate(plugin, dateISO);
  const lines = [];
  const bullet = (item, note) => {
    const title = isItemDone(item) ? `~~${item.title}~~` : item.title;
    lines.push(`- ${title} · ${itemMetaText(item)}${note ? ' · ' + note : ''}`);
    const sub = agendaSubline(item);
    if (sub) lines.push(`    - ${sub}`);
  };
  if (ag.overdue.length) {
    lines.push('**Overdue**');
    for (const item of ag.overdue) bullet(item, `due ${formatDate(item.assignment.dueDate)}`);
    lines.push('');
  }
  lines.push(`**${formatDateWithDay(dateISO)}**`);
  if (!ag.items.length) lines.push('Nothing scheduled.');
  for (const item of ag.items) bullet(item, null);
  return lines.join('\n') + '\n';
}

// ─── Plugin ───────────────────────────────────────────────────────────────────

class HoldCoursePlugin extends Plugin {
  async onload() {
    // #46: disk-change tracking state. _diskStamp is the {mtime, size} of
    // data.json as of our last own read or write; anything else on disk
    // means someone outside this app wrote it. (LiveAQuietLife, 2026-10-03)
    this._diskStamp = null;
    this._saving = 0;
    this._reloading = false;
    this._recheckTimer = null;
    this._pendingForce = false;

    const changed = await this._loadAndNormalize();
    // #63 (F6): handles for the free pace helpers. A finished word count
    // repaints the main view, the only place pace lines show.
    HC.plugin = this;
    HC.measure = new NoteMeasureService(this.app, () => { this.refreshMainView(); this.refreshAgendaBlocks(); });
    // #71: live agenda blocks currently on screen; repainted on every change.
    this._agendaBlocks = new Set();
    this.applyEinkClass();
    this.applyUiScale();

    this._settingTab = new HoldCourseSettingTab(this.app, this);
    this.addSettingTab(this._settingTab);

    // EXPERIMENTAL: for companion plugins, reached as
    // app.plugins.plugins['hold-course'].api.experimental. May change or be
    // removed in any release; check `version` before relying on it.
    this.api = { experimental: { version: 1, update: (mutate) => this._experimentalUpdate(mutate) } };

    // saveData directly rather than save() — no views exist yet at this point.
    if (changed) await this.saveData(this.data);
    await this._recordDiskStamp();

    // #46: Obsidian's onExternalSettingsChange doesn't fire on the receiving
    // device when a sync tool writes data.json (reproduced desktop → Android,
    // 2026-09-17). These three triggers cover that gap. visibilitychange is
    // the one that matters on Android — window focus isn't reliable on app
    // resume there. The interval is only a backstop; one stat() call is
    // cheap, and timers pause while the app is backgrounded anyway.
    // All three route through _reloadIfChanged, so overlapping fires are
    // harmless: the second finds nothing changed. (LiveAQuietLife, 2026-10-03)
    this.registerDomEvent(window, 'focus', () => this._reloadIfChanged());
    this.registerDomEvent(document, 'visibilitychange', () => {
      if (document.visibilityState === 'visible') { this._reloadIfChanged(); this._reminderCheck(); }
    });
    this.registerInterval(window.setInterval(() => { this._reloadIfChanged(); this._taskDayCheck(); this._reminderCheck(); }, 60 * 1000));

    // #49: keep stored note paths pointing at their notes when a note or
    // folder is moved or renamed. (LiveAQuietLife, 2026-10-03)
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this._onVaultRename(file, oldPath)));
    this.registerEvent(this.app.workspace.on('active-leaf-change', (leaf) => this._onActiveLeafChange(leaf)));
    // #73: the tasks note edited here, or arriving by sync.
    this.registerEvent(this.app.vault.on('modify', (file) => this._onTaskFileEvent(file)));
    this.registerEvent(this.app.vault.on('create', (file) => this._onTaskFileEvent(file)));

    this.registerView(VIEW_TYPE, (leaf) => new HoldCourseView(leaf, this));
    this.registerView(TODAY_VIEW_TYPE, (leaf) => new HoldCourseTodayView(leaf, this));

    this.addRibbonIcon('graduation-cap', 'Hold Course', () => this.activateView());
    this.addRibbonIcon('calendar-clock', 'Hold Course — Today', () => this.activateTodayView());

    this.addCommand({
      id: 'open-hold-course',
      name: 'Open Hold Course',
      callback: () => this.activateView(),
    });

    // 1.18.0: search by title, also from the Search box in the top bar.
    this.addCommand({ id: 'search', name: 'Search', callback: () => this.openSearch() });

    // 1.14.0 exports.
    this.addCommand({ id: 'export-calendar', name: 'Export calendar (.ics)', callback: () => this.writeCalendar(false) });
    this.addCommand({ id: 'export-csv', name: 'Export items as CSV', callback: () => this.exportCsv() });
    this.addCommand({ id: 'export-backup', name: 'Export backup (JSON)', callback: () => this.exportBackup() });
    this.addCommand({ id: 'restore-backup', name: 'Restore backup (JSON)', callback: () => this.startRestore() }); // 1.16.0
    this.addCommand({ id: 'import-vault-tasks', name: 'Import tasks from notes', callback: () => this.startVaultImport() }); // 1.17.0

    // #71: daily note agenda. The block is live: nothing is written into the
    // note. Each rendered block registers itself and is dropped when Obsidian
    // unloads it (note closed, re-rendered, or edited).
    this.registerMarkdownCodeBlockProcessor('hold-course-agenda', (source, el, ctx) => {
      const block = {
        draw: () => {
          const r = resolveAgendaDate(this.app, source, ctx.sourcePath);
          if (r.error) {
            el.empty();
            el.createDiv({ cls: 'hc-agenda-error', text: `Hold Course agenda: ${r.error}` });
            return;
          }
          renderAgenda(el, this, r.date);
        },
      };
      block.draw();
      const child = new MarkdownRenderChild(el);
      child.register(() => this._agendaBlocks.delete(block));
      ctx.addChild(child);
      this._agendaBlocks.add(block);
    });

    this.addCommand({
      id: 'hc-insert-agenda-block',
      name: 'Insert live agenda block',
      editorCallback: (editor) => editor.replaceSelection('```hold-course-agenda\n```\n'),
    });

    this.addCommand({
      id: 'hc-insert-agenda',
      name: 'Insert agenda as text',
      editorCallback: (editor, view) => {
        const r = resolveAgendaDate(this.app, '', view && view.file ? view.file.path : '');
        editor.replaceSelection(agendaMarkdown(this, r.date));
      },
    });

    this.addCommand({
      id: 'open-hold-course-today',
      name: 'Open Hold Course — Today',
      callback: () => this.activateTodayView(),
    });

    this.addCommand({
      id: 'hc-add-class',
      name: 'Add a class',
      callback: () => this.withSemester(NO_SEMESTER_CLASS_INTRO, (sem) => {
        // The Overview lands on Classes, as its Add class button does. (1.16.0)
        new AddClassModal(this.app, this, sem.id, () => {
          this.save();
          this.redrawViews(v => { v.dashboardTab = 'Classes'; });
        }).open();
      }),
    });

    // #75
    this.addCommand({
      id: 'hc-add-group',
      name: 'Add a group',
      callback: () => this.withSemester(NO_SEMESTER_GROUP_INTRO, (sem) => {
        new GroupModal(this.app, this, sem, null, (group) => {
          this.save();
          const view = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0]?.view;
          if (view instanceof HoldCourseView) view._showAddedGroup(group, sem);
        }).open();
      }),
    });

    this.addCommand({
      id: 'hc-open-calendar',
      name: 'Open calendar',
      callback: () => this.activateAndNavigate('calendar'),
    });

    this.addCommand({
      id: 'hc-show-global-assignments',
      name: 'Show global assignments',
      callback: () => this.activateAndNavigate('assignments'),
    });

    this.addCommand({
      id: 'hc-add-library-resource',
      name: 'Add a library resource',
      callback: () => {
        const sem = this._getActiveSemester();
        if (!sem) { new Notice('No active semester. Create one in Hold Course first.'); return; }
        new AddResourceModal(this.app, this, sem.id, sem.classes, () => {
          this.save();
          this.redrawViews(); // so an open Library shows it (1.16.0)
        }).open();
      },
    });

    this.addCommand({
      id: 'hc-add-lecture',
      name: 'Add a lecture',
      callback: () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
        const view = leaf?.view instanceof HoldCourseView ? leaf.view : null;
        if (!view || view.screen !== 'class' || !view.currentClassId) {
          new Notice('Navigate to a class first to add a lecture.');
          return;
        }
        // This command is class-scoped, so the semester must be the one the
        // class is actually in — which is not always the current semester once
        // Courses can show a class without switching terms.
        const sem = view._getViewedSemester();
        if (!sem) { new Notice('No active semester. Create one in Hold Course first.'); return; }
        new AddLectureModal(this.app, this, sem.id, view.currentClassId, () => {
          this.save();
          view.render();
        }).open();
      },
    });

    this.addCommand({
      id: 'hc-add-assignment',
      name: 'Add an assignment',
      callback: () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
        const view = leaf?.view instanceof HoldCourseView ? leaf.view : null;
        if (!view || view.screen !== 'class' || !view.currentClassId) {
          new Notice('Navigate to a class first to add an assignment.');
          return;
        }
        // Class-scoped: resolve the semester the class is in, not the current one.
        const sem = view._getViewedSemester();
        if (!sem) { new Notice('No active semester. Create one in Hold Course first.'); return; }
        const cls = (sem.classes || []).find(c => c.id === view.currentClassId);
        if (!cls) { new Notice('Could not find the current class.'); return; }
        new AddAssignmentModal(this.app, this, sem.id, cls, () => {
          this.save();
          view.render();
        }).open();
      },
    });

    // 1.16.0: recurring assignments; from the Readings tab it adds readings.
    this.addCommand({
      id: 'hc-add-recurring-assignment',
      name: 'Add a recurring assignment',
      callback: () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
        const view = leaf?.view instanceof HoldCourseView ? leaf.view : null;
        if (!view || view.screen !== 'class' || !view.currentClassId) {
          new Notice('Navigate to a class first to add a recurring assignment.');
          return;
        }
        const sem = view._getViewedSemester();
        if (!sem) { new Notice('No active semester. Create one in Hold Course first.'); return; }
        const cls = (sem.classes || []).find(c => c.id === view.currentClassId);
        if (!cls) { new Notice('Could not find the current class.'); return; }
        const opts = view.currentTab === 'Readings' ? { lockedType: 'Reading' } : { defaultType: 'Writing', excludeTypes: ['Reading'] };
        new RecurringAssignmentModal(this.app, this, sem.id, cls, null, opts, () => {
          this.save();
          view.render();
        }).open();
      },
    });

    // #7: exports the on-disk data.json to a timestamped file in the plugin
    // folder — a one-click version of the manual backup already recommended
    // in the README. Reads the persisted file directly rather than
    // re-serializing this.data, so the snapshot reflects what's actually on
    // disk. No pruning/retention logic by design .
    this.addCommand({
      id: 'hc-export-data-snapshot',
      name: 'Export Hold Course data snapshot',
      callback: async () => {
        const adapter = this.app.vault.adapter;
        const dataPath = `${this.manifest.dir}/data.json`;
        const now = new Date();
        const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, '-');
        const backupPath = `${this.manifest.dir}/hold-course-backup-${stamp}.json`;
        try {
          const contents = await adapter.read(dataPath);
          await adapter.write(backupPath, contents);
          new Notice(`Snapshot saved: ${backupPath}`);
        } catch (e) {
          new Notice('Could not create snapshot — see console for details.');
          console.error(e);
        }
      },
    });

    // 1.14.0: skipTodayOnStartup (present only when off) leaves Today closed
    // until opened from the ribbon or the command.
    // When Hold Course is enabled after the layout is ready (a reload, an
    // update, or a delayed start through Lazy Loader), Obsidian takes this
    // plugin's open tabs away and puts them back only after onload returns.
    // Checking right away found no Today tab and opened a second one, one
    // more on every reload. So wait a tick, then keep one Today tab.
    this.app.workspace.onLayoutReady(() => {
      window.setTimeout(() => {
        this.tidyTodayLeaves();
        if (!this.data.settings.skipTodayOnStartup) this.activateTodayView();
        if (this.data.settings.taskSync) this.syncTasks(); // #73
        this._reminderCheck(); // 1.16.0
      }, 0);
    });
  }

  onunload() {
    // Stops any api.experimental.update() still waiting (see _experimentalUpdate).
    this._unloaded = true;
    window.clearTimeout(this._recheckTimer);
    clearTimeout(this._calTimer);
    clearTimeout(this._taskTimer);
    for (const doc of this._hcDocs()) {
      doc.body.classList.remove('hc-eink');
      doc.body.classList.remove('hc-scaled');
      doc.body.style.removeProperty('--hc-ui-scale');
    }
    // #39: clear the measured offsets alongside the other body-level cleanup
    document.body.style.removeProperty('--hc-root-top');
    document.body.style.removeProperty('--hc-toolbar-h');
    document.body.style.removeProperty('--hc-navbar-h');
  }

  // Per device, in Obsidian's local storage for this vault, so a synced
  // data.json never carries it from a phone to an e-ink tablet or back.
  // null = never set on this device.
  _einkStored() {
    if (this._einkMem === undefined) {
      let saved = null;
      try { saved = this.app.loadLocalStorage ? this.app.loadLocalStorage(EINK_KEY) : null; } catch (e) { saved = null; }
      this._einkMem = typeof saved === 'boolean' ? saved : null;
    }
    return this._einkMem;
  }
  isEinkMode() { return this._einkStored() === true; }
  setEinkMode(on) {
    this._einkMem = !!on;
    try { if (this.app.saveLocalStorage) this.app.saveLocalStorage(EINK_KEY, this._einkMem); } catch (e) { /* kept in memory */ }
  }

  applyEinkClass() {
    for (const doc of this._hcDocs()) {
      doc.body.classList.toggle('hc-eink', this.isEinkMode());
      doc.body.classList.toggle('hc-due-today-orange', !!this.data.settings.dueTodayOrange);
      doc.body.classList.toggle('hc-status-symbols', !!this.data.settings.statusSymbols);
    }
  }

  // 1.17.1: Obsidian 1.16.0's native interface on phones draws Settings and
  // the sidebars in documents of their own, and a modal opened while a
  // sidebar is open goes in the sidebar's. Anything Hold Course looks for or
  // marks on `document` alone misses those. This lists every document
  // Hold Course can be showing in: the main one, each Hold Course view's
  // (Today in a phone sidebar, or a pop-out window on desktop), both
  // sidebars', and the Settings tab's while it's drawn. On anything older
  // it's just the main document.
  _hcDocs() {
    const docs = new Set([document]);
    const add = el => { const d = el && el.ownerDocument; if (d && d.body) docs.add(d); };
    const ws = this.app && this.app.workspace;
    if (ws) {
      if (ws.getLeavesOfType) {
        for (const t of [VIEW_TYPE, TODAY_VIEW_TYPE]) {
          for (const leaf of ws.getLeavesOfType(t)) add(leaf.view && leaf.view.containerEl);
        }
      }
      add(ws.leftSplit && ws.leftSplit.containerEl);
      add(ws.rightSplit && ws.rightSplit.containerEl);
    }
    if (this._settingsShown()) add(this._settingTab.containerEl);
    return [...docs];
  }

  // Hold Course's Settings tab is on screen. Shown from display() until
  // hide(), and only while it's still in a page, so a missed hide() can't
  // hold reloads back for good.
  _settingsShown() {
    const t = this._settingTab;
    return !!(t && t._shown && t.containerEl && t.containerEl.isConnected);
  }

  // #13: zoom (not font-size) so text, icons, gaps, and padding all scale
  // together instead of just the words getting bigger and everything else
  // staying cramped. zoom is Chromium-only — works on desktop Obsidian and
  // Android (both Chromium/WebView), does nothing on iOS/WebKit. That's a
  // known, accepted gap, not a bug: the setting is simply inert there.
  // Set on <body> as a CSS variable, same shape as the eink class, but
  // applied to .hc-root/.hc-today-root specifically in CSS rather than
  // body itself, so it never touches the rest of Obsidian's own UI.
  // 100 (zoom: 1) is a no-op, so this is always safe to apply unconditionally
  // — no separate on/off gate needed the way einkMode has one.
  applyUiScale() {
    const scale = uiScaleFor(this.data.settings, !!Platform.isMobile);
    // Gated behind a class (see styles.css) so zoom is genuinely absent at
    // 100%, not just present with a no-op value — zoom is non-standard
    // and carries known compositor quirks.
    for (const doc of this._hcDocs()) {
      doc.body.style.setProperty('--hc-ui-scale', scale / 100);
      doc.body.classList.toggle('hc-scaled', scale !== 100);
    }
  }

  // #2: fires when an external process (e.g. a sync script) modifies
  // data.json on disk, so changes appear without an Obsidian restart.
  // Deliberately a plain reload, not a merge — see hc-logic-notes #2 for
  // the rejected alternatives.
  // #46: now routes through _reloadIfChanged like the other triggers, with
  // force set because Obsidian has already told us the file changed.
  // (LiveAQuietLife, 2026-10-03)
  async onExternalSettingsChange() {
    await this._reloadIfChanged(true);
  }

  // EXPERIMENTAL (api.experimental.update). `mutate` gets a copy of the data
  // and must be synchronous: from the clone to the swap there is no await, so
  // an edit the user makes meanwhile can't land in between and be overwritten.
  // One save and one repaint per call, and only when something changed.
  // The caller owns what it changes; nothing is checked except the shape.
  // Returns what `mutate` returned.
  // Waits first while the user is editing (same test as the sync reload,
  // _reloadBlocked): an open dialog or focused field holds objects from the
  // old data, and its save would write into them after the swap and lose the
  // edit silently. So the user's edit lands first, this change goes on top.
  // Calls run one at a time. No timeout: it stays pending while a modal is open.
  // (review of #24)
  // If Hold Course is turned off or updated while a call waits, the call
  // rejects instead: this copy's data is stale by then, and saving it would
  // overwrite whatever the new copy has saved since. (LiveAQuietLife, 2026-12-17)
  _experimentalUpdate(mutate) {
    if (typeof mutate !== 'function') return Promise.reject(new Error('Hold Course API: update() takes a function'));
    const gone = () => new Error('Hold Course API: Hold Course was unloaded; nothing was changed');
    const run = async () => {
      if (this._unloaded) throw gone();
      while (this._reloadBlocked() || this._reloading || this._saving > 0) {
        await new Promise(r => window.setTimeout(r, 500));
        if (this._unloaded) throw gone();
      }
      return this._experimentalApply(mutate);
    };
    const p = (this._apiQueue || Promise.resolve()).then(run);
    this._apiQueue = p.catch(() => {});
    return p;
  }

  async _experimentalApply(mutate) {
    const draft = structuredClone(this.data);
    const result = mutate(draft);
    if (result instanceof Promise) throw new Error('Hold Course API: update() takes a synchronous function');
    if (!draft || !Array.isArray(draft.semesters)) throw new Error('Hold Course API: update() left no semesters list');
    if (JSON.stringify(draft) !== JSON.stringify(this.data)) {
      const prev = this.data;
      this.data = draft;
      this._normalizeData();
      try {
        await this.save();
      } catch (e) {
        this.data = prev; // memory must not run ahead of disk
        throw e;
      }
      this.applyEinkClass();
      this.applyUiScale();
      this.refreshMainView();
    }
    return result;
  }

  // #46: everything onload() did to turn raw data.json into a usable
  // this.data, pulled out so a reload gets the identical treatment. Before
  // this, a reload skipped the settings defaults and migrations, so a file
  // with no settings block would have broken the settings tab.
  // Returns true if normalizing changed anything that needs writing back.
  // (LiveAQuietLife, 2026-10-03)
  async _loadAndNormalize() {
    this.data = await this.loadData() || { currentSemesterId: null, semesters: [] };
    return this._normalizeData();
  }

  // Settings defaults and additive migrations on this.data, shared by a load
  // and a backup restore (1.16.0), so restored data gets the same treatment.
  // Returns true if anything changed.
  _normalizeData() {
    this.data.settings = this.data.settings || {};
    // #13: additive — existing users' settings object already exists, so the
    // `||` above never runs for them. uiScale needs its own explicit check,
    // same principle as the migration functions below: only ever write keys
    // that were absent.
    if (this.data.settings.uiScale === undefined) this.data.settings.uiScale = 100;
    // Additive migrations: only ever write keys that were absent.
    let changed = this._migrateSemesters();
    // 1.18.1: einkMode moved out of data.json to this device's local storage.
    // Each device copies the old value once, the first time it runs this
    // version. The key itself stays in data.json for now: an older Hold Course
    // on another device still reads it, and deleting it would turn grayscale
    // off there until that device updates. Remove it in a later release.
    // (LiveAQuietLife, 2026-12-17)
    if ('einkMode' in this.data.settings && this._einkStored() === null) {
      this.setEinkMode(this.data.settings.einkMode === true);
    }
    if (this._migrateDataVersion()) changed = true;
    const renames = this._migrateTypeClashes();
    if (renames.length) {
      changed = true;
      new Notice(typeClashNotice(renames), 20000);
    }
    return changed;
  }

  _dataPath() {
    return `${this.manifest.dir}/data.json`;
  }

  async _readDiskStamp() {
    try {
      const st = await this.app.vault.adapter.stat(this._dataPath());
      return st ? { mtime: st.mtime, size: st.size } : null;
    } catch (e) {
      return null;
    }
  }

  async _recordDiskStamp() {
    this._diskStamp = await this._readDiskStamp();
  }

  // #46: a reload swaps this.data for fresh objects. Anything still holding
  // the old ones would write into a detached copy and lose the edit silently:
  // every modal (including Obsidian's settings window) captures objects at
  // open, and a focused field on a detail screen saves into its closure on
  // blur. So: while either is true, wait. Any open modal counts, not just
  // ours — checking all of them is cheaper than being wrong about one.
  // (LiveAQuietLife, 2026-10-03)
  // 1.17.1: in every document Hold Course shows in (see _hcDocs), plus
  // Hold Course's Settings tab itself, which on a 1.16.0 phone isn't a
  // .modal-container in the main page.
  _reloadBlocked() {
    if (this._settingsShown()) return true;
    for (const doc of this._hcDocs()) {
      if (doc.querySelector('.modal-container')) return true;
      const a = doc.activeElement;
      if (a && a.matches && a.matches('input, textarea, select')
          && a.closest('.hc-root, .hc-today-root')) return true;
    }
    return false;
  }

  // Retry shortly instead of waiting a full interval — a modal closing is
  // the moment the user is looking at the screen again.
  _scheduleRecheck(force) {
    if (force) this._pendingForce = true;
    window.clearTimeout(this._recheckTimer);
    this._recheckTimer = window.setTimeout(() => {
      const f = this._pendingForce;
      this._pendingForce = false;
      this._reloadIfChanged(f);
    }, 2000);
  }

  // #46: the single path for every reload trigger. Compares for "different",
  // never "newer": Syncthing preserves the source file's mtime, so an
  // incoming file can be older than our own last save on this device.
  // Known limit: an edit made here before this check runs is still saved
  // over the synced file. This narrows that window; it doesn't close it.
  // (LiveAQuietLife, 2026-10-03)
  // The guard is claimed before the first await, not after the stat check:
  // on Android, focus and visibilitychange fire in the same instant on
  // resume (confirmed in vault, 2026-10-03), and a guard set later let both
  // calls through to reload twice. A forced call that arrives mid-check is
  // queued rather than dropped, since Obsidian has already said the file
  // changed.
  async _reloadIfChanged(force = false) {
    if (this._reloading) { if (force) this._scheduleRecheck(true); return; }
    if (this._saving > 0) { if (force) this._scheduleRecheck(true); return; }

    this._reloading = true;
    try {
      const stamp = await this._readDiskStamp();
      if (!stamp) return;
      const same = this._diskStamp
        && stamp.mtime === this._diskStamp.mtime
        && stamp.size === this._diskStamp.size;
      if (same && !force) return;

      if (this._reloadBlocked()) { this._scheduleRecheck(force); return; }

      const changed = await this._loadAndNormalize();
      this.applyEinkClass();
      this.applyUiScale();
      if (changed) {
        await this.saveData(this.data);
      }
      await this._recordDiskStamp();
      this.refreshTodayView();
      this.refreshMainView();
    } finally {
      this._reloading = false;
    }
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
  }

  async activateTodayView() {
    const { workspace } = this.app;
    if (this.tidyTodayLeaves()) return;
    const leaf = workspace.getRightLeaf(false);
    await leaf.setViewState({ type: TODAY_VIEW_TYPE, active: true });
    workspace.revealLeaf(leaf);
  }

  // Keeps one Today tab and closes the rest; returns the one kept, or null.
  // Extra copies came from the reload race in onload. Copies saved while the
  // view wasn't registered come back as unloaded tabs with a ghost icon, so
  // prefer a loaded copy and load the one kept.
  tidyTodayLeaves() {
    const leaves = [];
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.getViewState().type === TODAY_VIEW_TYPE) leaves.push(leaf);
    });
    if (!leaves.length) return null;
    const keep = leaves.find(l => l.view instanceof HoldCourseTodayView) || leaves[0];
    for (const leaf of leaves) if (leaf !== keep) leaf.detach();
    if (!(keep.view instanceof HoldCourseTodayView)) keep.loadIfDeferred?.();
    return keep;
  }

  async activateAndNavigate(screen) {
    await this.activateView();
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (leaf?.view instanceof HoldCourseView) leaf.view.navigate(screen);
  }

  _getActiveSemester() {
    const id = this.data.currentSemesterId;
    return this.data.semesters.find(s => s.id === id) || null;
  }

  // Redraw every open Hold Course tab after a command changes data, keeping
  // the scroll position; each tab stays on its screen. `before` runs on each
  // view first. Commands have no view of their own to redraw. (1.16.0)
  redrawViews(before) {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (!(leaf.view instanceof HoldCourseView)) continue;
      if (before) before(leaf.view);
      leaf.view.render(true);
    }
  }

  refreshTodayView() {
    const leaves = this.app.workspace.getLeavesOfType(TODAY_VIEW_TYPE);
    for (const leaf of leaves) {
      if (leaf.view instanceof HoldCourseTodayView) leaf.view.render();
    }
    // #71: every path that repaints Today (save, reload from disk) also
    // repaints agenda blocks, since they show the same items.
    this.refreshAgendaBlocks();
  }

  refreshAgendaBlocks() {
    for (const b of (this._agendaBlocks || [])) b.draw();
  }

  // 1.18.0: the Search box. The semester being viewed in the main tab (or the
  // current one) ranks first.
  openSearch() {
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    const view = leaf && leaf.view instanceof HoldCourseView ? leaf.view : null;
    const sem = view ? view._getViewedSemester() : this.getCurrentSemester();
    const items = buildSearchItems(this.data, sem ? sem.id : null);
    new SearchSuggestModal(this.app, items, item => this.openSearchResult(item), this.data.settings).open();
  }

  // Opens a search result in the main tab. An item in another semester passes
  // that semester, as a click through from Courses does.
  async openSearchResult(item) {
    await this.activateView();
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (leaf && leaf.loadIfDeferred) await leaf.loadIfDeferred();
    const view = leaf && leaf.view;
    if (!(view instanceof HoldCourseView)) return;
    if (item.kind === 'group') { view.navigateToGroup(item.group.id); return; }
    const cur = this.getCurrentSemester();
    const semId = cur && item.sem && item.sem.id === cur.id ? null : (item.sem ? item.sem.id : null);
    const c = item.cls.id;
    if (item.kind === 'class')      view.navigate('class', c, null, null, null, null, semId);
    if (item.kind === 'lecture')    view.navigate('lecture', c, item.lec.id, null, null, null, semId);
    if (item.kind === 'assignment') view.navigate('assignment', c, item.lec ? item.lec.id : null, item.assignment.id, null, null, semId);
    if (item.kind === 'exam')       view.navigate('exam', c, null, null, item.exam.id, null, semId);
    if (item.kind === 'resource')   view.navigate('resource', c, null, null, null, item.resource.id, semId);
  }

  // Opens a date item (lecture, assignment, exam) in the main view. Was the
  // Today view's _navigateToItem; #71 shares it with the agenda.
  async openItem(item) {
    const { workspace } = this.app;

    // Ensure main HC tab is open
    let mainLeaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!mainLeaf) {
      mainLeaf = workspace.getLeaf('tab');
      await mainLeaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(mainLeaf);

    // Navigate to the item
    const view = mainLeaf.view;
    if (!(view instanceof HoldCourseView)) return;

    if (item.kind === 'lecture')    view.navigate('lecture',    item.cls.id, item.lec.id);
    if (item.kind === 'assignment') view.navigate('assignment', item.cls.id, item.lectureId, item.assignment.id);
    if (item.kind === 'exam')       view.navigate('exam',       item.cls.id, null, null, item.exam.id);
    if (item.kind === 'meeting')    view.navigateToGroup(item.group.id);
  }

  // Companion to refreshTodayView() — same pattern, main dashboard view.
  // Used by onExternalSettingsChange (#2) since a reload from disk needs
  // to repaint whatever screen the user's currently looking at, not just
  // the Today sidebar.
  refreshMainView() {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE);
    for (const leaf of leaves) {
      // #46: render(true) keeps the scroll position — a background sync
      // landing shouldn't throw a long list back to the top.
      if (leaf.view instanceof HoldCourseView) leaf.view.render(true);
    }
  }

  // #49: note links are stored as plain path text — lec.vaultLink,
  // assignment.linkedNote (class-level and lecture-nested), resource.vaultLink
  // — so nothing followed a note when it moved, and the link died with
  // "Note not found in vault". This rewrites every stored path that matched
  // the old one, across all semesters, then saves once.
  // The prefix branch covers a renamed or moved folder: every stored path
  // inside it moves too. It's safe whether Obsidian sends one event for the
  // folder or one per file — a path already rewritten can't match again.
  // On a synced second device the move arrives as delete + create, so no
  // rename fires there; it gets the corrected paths through data.json (#46)
  // instead. Doesn't repair links that were already broken before this.
  // (LiveAQuietLife, 2026-10-03)
  async _onVaultRename(file, oldPath) {
    const newPath = file && file.path;
    if (!newPath || !oldPath || newPath === oldPath) return;
    const prefix = oldPath + '/';
    const remap = (p) => {
      if (!p) return null;
      if (p === oldPath) return newPath;
      if (p.startsWith(prefix)) return newPath + p.slice(oldPath.length);
      return null;
    };
    let count = 0;
    const fix = (obj, key) => {
      const next = remap(obj[key]);
      if (next) { obj[key] = next; count++; }
    };
    for (const sem of (this.data.semesters || [])) {
      for (const cls of (sem.classes || [])) {
        fix(cls, 'syllabusNote'); // #44
        for (const lec of (cls.lectures || [])) LECTURE_NOTE_KEYS.forEach(k => fix(lec, k));
        for (const a of this._allClassAssignments(cls)) fix(a, 'linkedNote');
      }
      for (const r of (sem.resources || [])) fix(r, 'vaultLink');
    }
    // #75: meeting notes. Groups live outside semesters.
    forEachSavedMeeting(this.data.groups, m => fix(m, 'note'));
    // #73: the tasks note, renamed or moved in Obsidian (or its folder): follow
    // it while sync is on. Renamed to something that isn't a note: let it go.
    if (this.data.settings && this.data.settings.taskSync) {
      const next = remap(taskSyncPath(this.data.settings));
      if (next && /\.md$/i.test(next)) { setTaskSyncPath(this.data.settings, next); count++; }
    }
    // 1.17.0: imported tasks, remembered classes, and the folder list.
    count += vaultTaskRemap(this.data, remap);
    // #44: the syllabus folder setting follows a renamed folder too.
    if (this.data.settings) fix(this.data.settings, 'syllabusFolder');
    // 1.14.0: and the notes folder and template settings.
    if (this.data.settings) {
      for (const k of ['notesFolder', 'meetingNotesFolder', 'lectureTemplate', 'assignmentTemplate', 'meetingTemplate', 'exportFolder']) fix(this.data.settings, k);
    }
    if (count) {
      await this.save();
      this.refreshMainView();
    } else {
      // Bug #3 (1.16.0): no link followed the rename, but a note may have been
      // renamed onto a link that was missing. Redraw only a screen that shows it.
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        if (leaf.view instanceof HoldCourseView && leaf.view._showsNote(newPath)) leaf.view.render(true);
      }
    }
  }

  async save() {
    // #46: _saving keeps a reload check from mistaking our own in-flight
    // write for an external one; the stamp afterwards marks this write as
    // ours so the next check doesn't reload it. (LiveAQuietLife, 2026-10-03)
    this._saving++;
    try {
      await this.saveData(this.data);
      await this._recordDiskStamp();
    } finally {
      this._saving--;
    }
    this.refreshTodayView();
    if (this.data.settings && this.data.settings.calendarAutoUpdate) this._queueCalendar();
    if (this.data.settings && this.data.settings.taskSync) this._queueTasks(2000); // #73
    if (this.data.settings && this.data.settings.vaultTaskWriteBack) this._queueWriteBack(); // 1.17.0
  }

  // ─── Vault-task import (1.17.0) ────────────────────────────────────────────
  // The scan: every note in a listed folder, and every note where a listed
  // tag appears (by Obsidian's index; a note not indexed yet is read anyway).
  // Hold Course's tasks note and .trash are left out. Returns
  // { found, scanned } for planVaultImport, or null with no semester.
  async scanVaultTasks() {
    const settings = this.data.settings;
    const sem = this.getCurrentSemester();
    if (!sem) return null;
    const folders = settings.vaultTaskFolders || [];
    const tags = (settings.vaultTaskTags || []).map(normTag).filter(Boolean);
    const skipPath = taskSyncPath(settings);
    const cache = this.app.metadataCache;
    const hit = (t) => { const n = normTag(t); return tags.some(w => n === w || n.startsWith(w + '/')); };
    const notes = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const path = file.path;
      if (path === skipPath || path.startsWith('.trash/')) continue;
      const meta = cache && cache.getFileCache ? cache.getFileCache(file) : null;
      if (!vaultTaskFolderMatch(path, folders)) {
        if (!tags.length) continue;
        if (meta) {
          const all = [...frontmatterTags(meta.frontmatter), ...((meta.tags || []).map(t => t.tag))];
          if (!all.some(hit)) continue;
        }
      }
      const text = await this.app.vault.cachedRead(file);
      notes.push({ path, text, fmTags: frontmatterTags(meta && meta.frontmatter) });
    }
    const classFolders = new Map((sem.classes || []).map(c => [c.id, this.classNotesFolder(c)]));
    return collectVaultTasks(notes, sem.classes || [], {
      folders, tags, skipPath, classFolders, remembered: settings.vaultTaskClassByNote || {},
    });
  }

  // "Import tasks from notes": scan, then the preview (or a notice when
  // there's nothing to show).
  async startVaultImport(onDone) {
    const settings = this.data.settings;
    if (!vaultTaskOn(settings)) {
      new Notice('Choose the folders or tags to read tasks from first, in Settings → Import.');
      return;
    }
    const sem = this.getCurrentSemester();
    if (!sem) { new Notice('Add a semester first: imported tasks go into its classes.'); return; }
    const scan = await this.scanVaultTasks();
    if (!scan) return;
    const index = vaultTaskIndex(sem);
    const plan = planVaultImport(scan.found, index, scan.scanned);
    if (!plan.empty && !plan.new.length && !plan.changed.length && !plan.gone.length) {
      new Notice(plan.unchanged
        ? `Nothing new: the ${plan.unchanged === 1 ? 'task' : plan.unchanged + ' tasks'} in your notes already match Hold Course.`
        : `No open tasks found in ${scan.scanned.length === 1 ? '1 note' : scan.scanned.length + ' notes'}.`);
      return;
    }
    new VaultImportModal(this.app, this, sem, plan, scan, onDone).open();
  }

  // Commit the preview's choices (applyVaultPlan), save once, and say what
  // happened.
  async applyVaultImport(sem, plan) {
    const settings = this.data.settings;
    const res = applyVaultPlan(plan, {
      add: (cls, f) => this.addAssignment(sem.id, cls.id, null, f),
      remove: (cls, item) => this.deleteAssignment(sem.id, cls.id, item.id),
      remember: (path, classId) => {
        if (!settings.vaultTaskClassByNote) settings.vaultTaskClassByNote = {};
        settings.vaultTaskClassByNote[path] = classId;
      },
    });
    await this.save();
    this.refreshMainView();
    const parts = [];
    if (res.added) parts.push(`${res.added} added`);
    if (res.updated) parts.push(`${res.updated} updated`);
    if (res.relinked) parts.push(`${res.relinked} matched to a renamed line`);
    if (res.removed) parts.push(`${res.removed} removed`);
    new Notice(parts.length ? `Tasks imported: ${parts.join(', ')}.` : 'Nothing was changed.');
    return res;
  }

  // ─── Vault-task write-back (1.17.0, design §8) ─────────────────────────────
  // Each save queues a run; a run writes the notes whose imported items'
  // done state changed in Hold Course (vaultWriteBackPending), one
  // app.vault.process per note, then saves what was written as "seen". The
  // save after it finds nothing more to do.
  _queueWriteBack() {
    clearTimeout(this._wbTimer);
    this._wbTimer = setTimeout(() => { this._wbTimer = null; this.writeBackVaultTasks(); }, 1000);
  }

  // The Tasks plugin's API, when Tasks is on and has the toggle (7.2.0+).
  _tasksApi() {
    if (!this._tasksPluginOn()) return null;
    const p = this.app.plugins && this.app.plugins.plugins && this.app.plugins.plugins[TASKS_PLUGIN_ID];
    const api = p && p.apiV1;
    return api && typeof api.executeToggleTaskDoneCommand === 'function' ? api : null;
  }

  async writeBackVaultTasks() {
    if (!this.data.settings.vaultTaskWriteBack) return;
    if (this._wbBusy) { this._wbAgain = true; return; }
    this._wbBusy = true;
    try {
      const data = this.data;
      const pending = vaultWriteBackPending(this.getCurrentSemester());
      if (!pending.length) return;
      const byPath = new Map();
      for (const a of pending) {
        const p = a.source.path;
        if (!byPath.has(p)) byPath.set(p, []);
        byPath.get(p).push(a);
      }
      const now = new Date();
      const api = this._tasksApi();
      const all = [];
      for (const [path, items] of byPath) {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!file || file.children) { for (const item of items) all.push({ item, ok: false, why: 'missing' }); continue; }
        let results = [];
        await this.app.vault.process(file, (text) => {
          const r = vaultWriteBack(path, text, items, {
            today: isoOfDate(now),
            stamp: vaultLocalStamp(now),
            toggle: api ? (line) => api.executeToggleTaskDoneCommand(line, path) : null,
            blockId: vaultNewBlockId,
          });
          results = r.results;
          return r.text;
        });
        all.push(...results);
        if (this.data !== data) return; // reloaded from disk: the next save tries again
      }
      for (const r of all) {
        const src = r.item.source;
        if (r.ok) {
          src.seen.status = r.status;
          r.item.uid = r.uid;
          delete src.held;
        } else {
          src.held = { done: isDoneLike(r.item.status), why: r.why };
        }
      }
      await this.save();
      this.refreshMainView();
      const msgs = vaultWriteBackMessages(all);
      if (msgs.length) new Notice(msgs.join('\n'), 10000);
    } catch (e) {
      console.error('Hold Course: writing back to notes failed', e);
      new Notice('Hold Course couldn\'t tick a task in your notes: ' + (e.message || e));
    } finally {
      this._wbBusy = false;
      if (this._wbAgain) { this._wbAgain = false; this._queueWriteBack(); }
    }
  }

  // ─── Semester helpers ──────────────────────────────────────────────────────

  // One-time parse of term + year out of existing semester names. Guarded on the
  // *presence* of the key, not its truthiness, so a semester that parsed to null
  // (or that the user deliberately cleared) is never re-guessed on a later load.
  // Returns true if anything changed.
  _migrateSemesters() {
    let changed = false;
    for (const sem of (this.data.semesters || [])) {
      if ('term' in sem) continue;
      const parsed = parseSemesterName(sem.name || '');
      sem.term = parsed.term;
      sem.year = parsed.year;
      changed = true;
    }
    return changed;
  }

  // Migration #2. There is deliberately nothing to rewrite: `removed` is
  // presence-based, so an unstamped file already reads correctly as
  // "every semester visible". This writes the stamp and only the stamp, so that
  // migration #3 has a shape number to branch on instead of guessing from keys.
  _migrateDataVersion() {
    if ('dataVersion' in this.data) return false;
    this.data.dataVersion = CURRENT_DATA_VERSION;
    return true;
  }

  // 1.13.0: Midterm, Final, and Quiz became built-in exam types. A custom
  // assignment type with one of those names (any case), made in 1.12.0 or
  // earlier, would share a grade category and weight with the exam type.
  // Rename it "<name> (assign.)" (" 2", " 3"… if taken), with its
  // assignments, weights, and filters (renameCustomType). Runs on every load,
  // so a device still on 1.12.0 that adds one later is caught too. Returns
  // [[old, new], …]. (2026-10-24)
  _migrateTypeClashes() {
    const renames = [];
    for (const old of [...getCustomTypes(this)]) {
      const lower = old.toLowerCase();
      if (!getExamTypes(this).some(t => t.toLowerCase() === lower)) continue;
      const taken = new Set([...getAssignmentTypes(this), ...getExamTypes(this)].map(t => t.toLowerCase()));
      const base = old + ' (assign.)';
      let name = base;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = base + ' ' + n;
      this.renameCustomType(old, name);
      renames.push([old, name]);
    }
    return renames;
  }

  getCurrentSemester() {
    const sems = this.data.semesters || [];
    const byId = sems.find(s => s.id === this.data.currentSemesterId);
    // A removed semester must never be the current one. The invariant is enforced
    // at removal time; re-checking on read self-heals a hand-edited data.json
    // rather than showing a semester the switcher refuses to list.
    if (byId && !isSemesterRemoved(byId)) return byId;
    // Rank the fallback by timeline, not array order. Falling back to sems[0]
    // here would reintroduce exactly the bug fixed in 1.5.1's deleteSemester.
    // sems[0] survives only as a last resort for the degenerate case where every
    // semester is removed — showing something beats showing nothing.
    const fallbackId = this._mostRecentSemesterId();
    return sems.find(s => s.id === fallbackId) || sems[0] || null;
  }

  // Semesters the switcher draws. Courses deliberately does NOT use this — it is
  // the cross-semester record and shows everything regardless.
  visibleSemesters() {
    return (this.data.semesters || []).filter(s => !isSemesterRemoved(s));
  }

  removedSemesters() {
    return (this.data.semesters || []).filter(s => isSemesterRemoved(s));
  }

  // Hides a semester from the switcher. Nothing else changes: the object stays in
  // semesters[] with all its contents, and Courses keeps showing its classes as
  // fully editable. Refuses to hide the last visible semester — that would leave
  // the switcher with nothing to name and no route back except the restore list.
  removeSemesterFromList(id) {
    const sem = (this.data.semesters || []).find(s => s.id === id);
    if (!sem || isSemesterRemoved(sem)) return false;
    if (this.visibleSemesters().length <= 1) return false;
    sem.removed = true;
    if (this.data.currentSemesterId === id) {
      this.data.currentSemesterId = this._mostRecentSemesterId();
    }
    return true;
  }

  // The way back. Restores and selects in one action — you came here to go there.
  restoreSemester(id) {
    const sem = (this.data.semesters || []).find(s => s.id === id);
    if (!sem) return false;
    delete sem.removed;
    this.data.currentSemesterId = id;
    return true;
  }

  setCurrentSemester(id) {
    this.data.currentSemesterId = id;
  }

  addSemester(name, term = null, year = null) {
    const sem = {
      id: generateId(),
      name: name.trim(),
      term: term || null,
      year: (typeof year === 'number' && !isNaN(year)) ? year : null,
      classes: [],
    };
    if (!this.data.semesters) this.data.semesters = [];
    this.data.semesters.push(sem);
    if (!this.data.currentSemesterId) this.data.currentSemesterId = sem.id;
    return sem;
  }

  // An action that needs a semester: with none, Create semester opens first and
  // the action carries on after it. Cancelling that dialog ends the action.
  withSemester(intro, run) {
    const sem = this.getCurrentSemester();
    if (sem) { run(sem); return; }
    new AddSemesterModal(this.app, this, () => {
      this.save();
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        if (leaf.view instanceof HoldCourseView) leaf.view.render();
      }
      run(this.getCurrentSemester());
    }, intro).open();
  }

  updateSemester(id, updates) {
    const sem = (this.data.semesters || []).find(s => s.id === id);
    if (!sem) return;
    if (typeof updates.name === 'string') sem.name = updates.name.trim();
    if ('term' in updates) sem.term = updates.term || null;
    if ('year' in updates) {
      sem.year = (typeof updates.year === 'number' && !isNaN(updates.year))
        ? updates.year
        : null;
    }
  }

  deleteSemester(id) {
    // #75: a study group for one of its classes stays and loses the link.
    const doomed = (this.data.semesters || []).find(s => s.id === id);
    const goneClasses = new Set(((doomed && doomed.classes) || []).map(c => c.id));
    for (const g of this.data.groups || []) if (goneClasses.has(g.classId)) delete g.classId;
    this.data.semesters = (this.data.semesters || []).filter(s => s.id !== id);
    if (this.data.currentSemesterId === id) {
      this.data.currentSemesterId = this._mostRecentSemesterId();
    }
  }

  // Which semester to land on after the current one goes away — by deletion or by
  // removal from the list. Most recent by timeline position, matching how Courses
  // orders them. Undated semesters lose to any dated one; if every survivor is
  // undated there is no basis to prefer one, so the first is as good an answer as
  // any. Only visible semesters are candidates: landing on a removed one would put
  // the switcher on a semester it refuses to list.
  _mostRecentSemesterId() {
    const sems = this.visibleSemesters();
    if (!sems.length) return null;
    let best = sems[0];
    let bestRank = semesterRank(best);
    for (let i = 1; i < sems.length; i++) {
      const rank = semesterRank(sems[i]);
      if (rank === null) continue;
      if (bestRank === null || rank > bestRank) {
        best = sems[i];
        bestRank = rank;
      }
    }
    return best.id;
  }

  // ─── Class helpers ─────────────────────────────────────────────────────────

  addClass(semesterId, classData) {
    const sem = this.data.semesters.find(s => s.id === semesterId);
    if (!sem) return null;
    // #53 / Discussion #18: a color picked in Add class wins; otherwise the
    // lowest unused one.
    const picked = classData.colorPicked && typeof classData.colorIndex === 'number';
    const colorIndex = picked ? classData.colorIndex : firstFreeColorIndex(sem.classes);
    const cls = {
      id: generateId(),
      colorIndex,
      code: classData.code.trim(),
      name: classData.name.trim(),
      courseUrl: (classData.courseUrl || '').trim(),
      meetingLink: (classData.meetingLink || '').trim(),
      professorName: classData.professorName.trim(),
      professorEmail: classData.professorEmail.trim(),
      officeHours: (classData.officeHours || '').trim(),
      taName: (classData.taName || '').trim(),
      taEmail: (classData.taEmail || '').trim(),
      taOfficeHours: (classData.taOfficeHours || '').trim(),
      meetingDays: classData.meetingDays || [],
      location: (classData.location || '').trim(),
      startDate: classData.startDate || '',
      endDate: classData.endDate || '',
      meetingStartTime: classData.meetingStartTime || '',
      meetingEndTime: classData.meetingEndTime || '',
      lectures: [],
      assignments: [],
      exams: [],
      resources: [],
    };
    // #12: absence is graded (the default) — key only added when the class
    // is explicitly marked ungraded, matching the removed/status idiom.
    if (classData.trackGrades === false) cls.notGraded = true;
    if (classData.online) cls.online = true; // #25
    if (classData.audit) cls.audit = true; // 1.14.0
    if (classData.selfPaced) cls.selfPaced = true;
    const dayTimes = classDayTimesForSave(classData); // 1.16.0
    if (dayTimes) cls.meetingDayTimes = dayTimes;
    // Presence-based like notGraded: absent = automatic color.
    if (picked) cls.colorPicked = true;
    sem.classes.push(cls);
    return cls;
  }

  updateClass(semesterId, classId, updates) {
    const cls = this.findClass(semesterId, classId);
    if (cls) Object.assign(cls, updates);
  }

  // #48: deleting a class used to leave its Library resources behind, still
  // tagged to a class that no longer existed, while the confirmation said
  // they'd be removed. The dialog and the delete both read this one plan, so
  // what the dialog promises is exactly what happens.
  //   - tagged only to this class → deleted
  //   - also tagged to another class → kept, this class's tag removed
  //   - linked as a book by another class's assignment → kept and untagged,
  //     even if tagged only here; deleting it would turn that assignment's
  //     book into "Book missing from Library"
  // Tags pointing at classes that no longer exist don't count as "another
  // class" — they're leftovers from deletes made before this fix.
  // Resources not tagged to this class are never touched.
  // (LiveAQuietLife, 2026-10-03)
  _classResourcePlan(semesterId, classId) {
    const sem = (this.data.semesters || []).find(s => s.id === semesterId);
    if (!sem) return { toDelete: [], toUntag: [] };
    const liveIds = new Set((sem.classes || []).map(c => c.id));
    const linkedElsewhere = new Set();
    for (const c of (sem.classes || [])) {
      if (c.id === classId) continue;
      for (const a of this._allClassAssignments(c)) {
        if (a.linkedBook) linkedElsewhere.add(a.linkedBook);
      }
    }
    const toDelete = [], toUntag = [];
    for (const r of (sem.resources || [])) {
      const ids = r.classIds || [];
      if (!ids.includes(classId)) continue;
      const others = ids.filter(id => id !== classId && liveIds.has(id));
      if (others.length === 0 && !linkedElsewhere.has(r.id)) toDelete.push(r);
      else toUntag.push(r);
    }
    return { toDelete, toUntag };
  }

  deleteClass(semesterId, classId) {
    const sem = this.data.semesters.find(s => s.id === semesterId);
    if (!sem) return;
    const { toDelete, toUntag } = this._classResourcePlan(semesterId, classId);
    for (const r of toUntag) r.classIds = (r.classIds || []).filter(id => id !== classId);
    if (toDelete.length) {
      const gone = new Set(toDelete.map(r => r.id));
      sem.resources = (sem.resources || []).filter(r => !gone.has(r.id));
    }
    sem.classes = sem.classes.filter(c => c.id !== classId);
    // #75: a study group for this class stays and loses the link.
    for (const g of this.data.groups || []) if (g.classId === classId) delete g.classId;
  }

  // ─── Group helpers (#75) ───────────────────────────────────────────────────
  // data.groups is top-level and additive: absent = no groups.

  findGroup(groupId) {
    return (this.data.groups || []).find(g => g.id === groupId) || null;
  }

  addGroup(fields) {
    const group = { id: generateId() };
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) group[k] = v;
    if (!this.data.groups) this.data.groups = [];
    this.data.groups.push(group);
    return group;
  }

  // undefined removes a key; meetings are left alone.
  updateGroup(groupId, fields) {
    const group = this.findGroup(groupId);
    if (!group) return null;
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'id' || k === 'meetings') continue;
      if (v === undefined) delete group[k]; else group[k] = v;
    }
    return group;
  }

  // Meeting notes in the vault are left alone (design §5).
  deleteGroup(groupId) {
    if (!this.data.groups) return;
    this.data.groups = this.data.groups.filter(g => g.id !== groupId);
    if (!this.data.groups.length) delete this.data.groups;
  }

  // Sets the end date to today; the group shows as ended from tomorrow.
  endGroup(groupId, todayISO = getTodayISO()) {
    return this.updateGroup(groupId, { endDate: todayISO });
  }

  // A group's linked class can live in any semester. → { cls, sem } or null.
  findClassAnywhere(classId) {
    return findClassInSemesters(this.data.semesters, classId);
  }

  // Classes a group can be "for": the semester's, plus the class it already
  // points to when that one lives in another semester, so editing never
  // drops the link by accident.
  groupClassChoices(sem, group) {
    const list = [...((sem && sem.classes) || [])];
    if (group && group.classId && !list.some(c => c.id === group.classId)) {
      for (const s of this.data.semesters || []) {
        const c = (s.classes || []).find(x => x.id === group.classId);
        if (c) { list.push(c); break; }
      }
    }
    return list;
  }

  findClass(semesterId, classId) {
    const sem = this.data.semesters.find(s => s.id === semesterId);
    return sem ? sem.classes.find(c => c.id === classId) : null;
  }

  // Every assignment on a class, class-level and lecture-nested alike. Both
  // places hold real assignments and both can carry a linkedBook.
  _allClassAssignments(cls) {
    const out = [...(cls.assignments || [])];
    for (const lec of (cls.lectures || [])) out.push(...(lec.assignments || []));
    return out;
  }

  // Semesters a class can be moved into. Removed semesters are deliberately
  // absent: removal takes away routes to a semester, and the answer is always
  // "restore it first". A move target list including them would be a second
  // route, reintroducing exactly what removal exists to prevent.
  moveTargetsFor(sourceSemesterId) {
    return this.visibleSemesters().filter(s => s.id !== sourceSemesterId);
  }

  // Moves a class, with everything inside it, into another semester.
  // lectures/assignments/exams live *on* the class object and travel for free.
  // Resources do not: they live at sem.resources[] and only point at classes via
  // classIds, so they have to be handled explicitly or the class arrives with an
  // empty Library and its linkedBook references stop resolving.
  moveClass(sourceSemesterId, targetSemesterId, classId) {
    if (sourceSemesterId === targetSemesterId) return false;
    const source = (this.data.semesters || []).find(s => s.id === sourceSemesterId);
    const target = (this.data.semesters || []).find(s => s.id === targetSemesterId);
    if (!source || !target || isSemesterRemoved(target)) return false;

    const idx = (source.classes || []).findIndex(c => c.id === classId);
    if (idx === -1) return false;
    const cls = source.classes[idx];

    // Which resources this class actually depends on: the ones tagged to it, plus
    // any it links to without being tagged (possible if a tag was removed after
    // the link was made). Catching both means no linkedBook is left behind.
    const linked = new Set(
      this._allClassAssignments(cls).map(a => a.linkedBook).filter(Boolean)
    );
    const relevant = (source.resources || []).filter(
      r => (r.classIds || []).includes(classId) || linked.has(r.id)
    );

    if (!target.resources) target.resources = [];
    const idMap = new Map();

    // #50: "nothing left behind needs it" used to mean only "no other class
    // tags it". A book can also be needed by a staying class's reading that
    // links it as linkedBook without tagging it — moving that record broke
    // the reading's link ("Book missing from Library"). Same two checks
    // _classResourcePlan() (#48) uses for delete: other live tags, or a link
    // from another class's assignment. Tags pointing at classes that no
    // longer exist don't count as staying behind. (2026-10-06)
    const liveIds = new Set((source.classes || []).map(c => c.id));
    const linkedElsewhere = new Set();
    for (const c of (source.classes || [])) {
      if (c.id === classId) continue;
      for (const a of this._allClassAssignments(c)) {
        if (a.linkedBook) linkedElsewhere.add(a.linkedBook);
      }
    }

    for (const res of relevant) {
      const remaining = (res.classIds || []).filter(id => id !== classId);
      const neededBehind = remaining.some(id => liveIds.has(id)) || linkedElsewhere.has(res.id);
      if (!neededBehind) {
        // Nothing left behind needs it — move the record itself. Same id, so
        // linkedBook keeps resolving with no remap.
        source.resources = source.resources.filter(r => r.id !== res.id);
        res.classIds = [classId];
        target.resources.push(res);
      } else {
        // Classes staying behind still reference it (by tag or by link). Copy
        // so neither side loses anything. The original keeps its other tags
        // as they were; if it was only linked, it stays untagged, same
        // outcome #48 gives a linked-elsewhere resource on delete. A NEW id, deliberately: reusing it would work today only
        // because every lookup is semester-scoped, and would be a landmine for a
        // future cross-semester Library.
        const copy = { ...res, id: generateId(), classIds: [classId] };
        res.classIds = remaining;
        target.resources.push(copy);
        idMap.set(res.id, copy.id);
      }
    }

    // Point the moved class's assignments at whichever record travelled with them.
    if (idMap.size) {
      for (const a of this._allClassAssignments(cls)) {
        if (a.linkedBook && idMap.has(a.linkedBook)) a.linkedBook = idMap.get(a.linkedBook);
      }
    }

    // An automatic color is reassigned on arrival (#53: lowest unused in the
    // target), so the move doesn't create a duplicate. A color the user picked
    // (Discussion #18) travels with the class — a shared color is intentional.
    source.classes.splice(idx, 1);
    if (!target.classes) target.classes = [];
    if (!cls.colorPicked) cls.colorIndex = firstFreeColorIndex(target.classes);
    target.classes.push(cls);
    return true;
  }

  // #64: copies a class, with its lectures, assignments, exams, and Library
  // books, into any semester (its own included). The original is untouched.
  // opts.dateMode: 'shift' (needs opts.newStartDate and a class startDate),
  // 'clear', or 'keep'. opts.keepNotes: keep written notes and vault links.
  // Always reset: statuses, grades, reading progress, book status, class
  // status. Returns the new class, or null.
  // ─── #62 custom assignment types ─────────────────────────────────────────

  // ─── #44 Syllabus export ───────────────────────────────────────────────────

  // Folder setting; absent or blank means the vault root.
  syllabusFolder() {
    return String(this.data.settings.syllabusFolder || '').trim()
      .replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  }

  // "<folder>/<code> Syllabus.md"
  syllabusPath(cls) {
    const folder = this.syllabusFolder();
    const name = `${safeFileName(`${cls.code || cls.name} Syllabus`)}.md`;
    return folder ? `${folder}/${name}` : name;
  }

  exportSyllabus(cls, sem) {
    new SyllabusExportModal(this.app, this, cls, sem).open();
  }

  // #44 A: the linked syllabus note's path, or '' when unset or missing.
  syllabusNotePath(cls) {
    const p = String((cls && cls.syllabusNote) || '').trim();
    const f = p ? this.app.vault.getAbstractFileByPath(p) : null;
    return f && f.extension && f.extension.toLowerCase() === 'md' ? f.path : '';
  }

  // Its text, or null (no note, or the note is missing: silent, Principle 5).
  // null, not '': an empty note still means "only the headings I wrote".
  async readSyllabusNote(cls) {
    const p = this.syllabusNotePath(cls);
    if (!p) return null;
    return this.app.vault.read(this.app.vault.getAbstractFileByPath(p));
  }

  // The default syllabus note path: "<folder>/<code> Syllabus notes.md".
  syllabusNoteDefaultPath(cls) {
    const folder = this.syllabusFolder();
    const name = `${safeFileName(`${cls.code || cls.name} Syllabus notes`)}.md`;
    return folder ? `${folder}/${name}` : name;
  }

  // "Create syllabus note" from the template. When the default path is
  // taken, the caller asks first (SyllabusNoteChoiceModal): mode 'existing'
  // links that note as is; 'new' writes "… Syllabus notes 2.md", " 3"…
  // Never overwrites. Returns the path.
  async createSyllabusNote(cls, mode) {
    const folder = this.syllabusFolder();
    let path = this.syllabusNoteDefaultPath(cls);
    if (this.app.vault.getAbstractFileByPath(path)) {
      if (mode !== 'new') return path;
      const base = path.replace(/\.md$/, '');
      for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = `${base} ${n}.md`;
    }
    if (folder && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
    await this.app.vault.create(path, SYLLABUS_NOTE_TEMPLATE);
    new Notice(`Syllabus note created: ${path}`);
    return path;
  }

  // ─── 1.14.0 exports: calendar (ICS), CSV, JSON backup ───────────────────

  // Export folder setting; absent or blank means the vault root.
  exportFolder() {
    return String(this.data.settings.exportFolder || '').trim()
      .replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  }

  _exportPath(name) {
    const f = this.exportFolder();
    return f ? f + '/' + name : name;
  }

  // Always the same file, so a calendar subscribed to it keeps its address.
  calendarPath() {
    return this._exportPath('Hold Course.ics');
  }

  // The current semester's calendar text plus group meetings, or null with
  // neither a semester nor a group (groups don't belong to a semester).
  calendarText() {
    const sem = this.getCurrentSemester();
    if (!sem && !(this.data.groups || []).length) return null;
    const skip = new Set(this.data.settings.calendarSkip || []);
    const events = calendarEvents(sem, { skip });
    if (!skip.has('meetings')) {
      const w = meetingExportWindow(sem, getTodayISO());
      events.push(...meetingCalendarEvents(this.data, w.from, w.to));
    }
    return icsCalendar(events, sem ? 'Hold Course · ' + (sem.name || 'Semester') : 'Hold Course', icsStamp(new Date()));
  }

  // Writes (or replaces) Hold Course.ics. Skips the write when only the
  // DTSTAMP lines would change, so syncing doesn't churn. quiet: no notices
  // (the auto-update). Returns the path, or null.
  async writeCalendar(quiet) {
    try {
      const text = this.calendarText();
      if (text === null) {
        if (!quiet) new Notice('No semester to export.');
        return null;
      }
      const path = this.calendarPath();
      await this._ensureFolder(this.exportFolder());
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file) {
        const strip = s => s.replace(/^DTSTAMP:.*$/gm, '');
        if (strip(await this.app.vault.read(file)) !== strip(text)) await this.app.vault.modify(file, text);
      } else {
        await this.app.vault.create(path, text);
      }
      if (!quiet) new Notice('Calendar saved: ' + path + '. Import it into your calendar app.');
      return path;
    } catch (e) {
      console.error('Hold Course: calendar export failed', e);
      if (!quiet) new Notice('Calendar export failed: ' + (e.message || e));
      return null;
    }
  }

  // "Keep the calendar file up to date": rewrite a moment after each save.
  _queueCalendar() {
    clearTimeout(this._calTimer);
    this._calTimer = setTimeout(() => { this._calTimer = null; this.writeCalendar(true); }, 2000);
  }

  // ─── #73 task sync (1.16.0) ────────────────────────────────────────────────

  taskSyncPath() {
    return taskSyncPath(this.data.settings);
  }

  // [/] is written only when the Tasks plugin is on: it shows [/] as in
  // progress, and without it Obsidian draws any filled box as checked.
  _tasksPluginOn() {
    const on = this.app.plugins && this.app.plugins.enabledPlugins;
    return !!(on && typeof on.has === 'function' && on.has(TASKS_PLUGIN_ID));
  }

  // Reads ticks back from the note if someone edited it, then writes it
  // fresh (only when the text would change). One run at a time: a call
  // during a run runs once more after it. A reload from disk mid-run (#46)
  // swaps this.data, so the run starts over on the new data.
  // opts.fromFile: the run comes only from the note changing. An untouched
  // note (hash intact) is then left as it is: it's Hold Course's own write,
  // here or from another device, and that device's data.json, with the same
  // ticks, is on its way. Writing it over from this device's older data
  // would undo them.
  async syncTasks(opts = {}) {
    if (!this.data.settings.taskSync) return;
    if (this._taskBusy) { this._taskRerun(opts.fromFile); return; }
    this._taskBusy = true;
    try {
      const data = this.data;
      const settings = data.settings;
      const vault = this.app.vault;
      const path = taskSyncPath(settings);
      const file = vault.getAbstractFileByPath(path);
      if (file && file.children) { this._taskWarn(path, 'folder'); return; }
      let prior = new Map();
      let current = null;
      if (file) {
        current = await vault.read(file);
        if (this.data !== data) { this._taskRerun(opts.fromFile); return; }
        const state = taskFileState(current);
        if (!state.ours) { this._taskWarn(path, 'taken'); return; }
        if (state.intact && opts.fromFile) return;
        prior = parseTaskLines(current);
        if (!state.intact) {
          const changes = taskReadBack(this.getCurrentSemester(), prior);
          for (const c of changes) c.entry.item.status = c.status;
          if (changes.length) {
            await this.save();
            this.refreshMainView();
            if (this.data !== data) { this._taskRerun(false); return; }
          }
        }
      }
      const today = getTodayISO();
      const text = taskSyncMarkdown(this.getCurrentSemester(), prior, {
        todayISO: today,
        format: settings.taskSyncFormat,
        groupBy: settings.taskSyncGroupBy,
        inProgress: this._tasksPluginOn(),
      });
      this._taskDay = today;
      if (current === text) return;
      if (file) {
        await vault.modify(file, text);
      } else {
        await this._ensureFolder(taskSyncFolder(settings));
        await vault.create(path, text);
      }
    } catch (e) {
      console.error('Hold Course: task sync failed', e);
    } finally {
      this._taskBusy = false;
      const again = this._taskAgain;
      this._taskAgain = null;
      if (again) this.syncTasks({ fromFile: again === 'file' });
    }
  }

  // Runs once more after this run; a local change anywhere in the queue wins
  // over note-only changes.
  _taskRerun(fromFile) {
    this._taskAgain = (this._taskAgain === 'local' || !fromFile) ? 'local' : 'file';
  }

  // Once per path and reason, so a paused sync doesn't nag on every save.
  _taskWarn(path, why) {
    const key = why + ':' + path;
    if (this._taskWarned === key) return;
    this._taskWarned = key;
    new Notice(why === 'folder'
      ? `Task sync is paused: "${path}" is a folder. Choose another note name in Settings → Export.`
      : `Task sync is paused: "${path}" is a note Hold Course didn't make, so it's left alone. Choose another note name or folder in Settings → Export.`, 10000);
  }

  // A save queues a local run; the note changing queues a fromFile one. A
  // local one already waiting stays local.
  _queueTasks(delay, fromFile = false) {
    const local = !fromFile || (!!this._taskTimer && this._taskQueuedLocal);
    clearTimeout(this._taskTimer);
    this._taskQueuedLocal = local;
    this._taskTimer = setTimeout(() => {
      this._taskTimer = null;
      this.syncTasks({ fromFile: !this._taskQueuedLocal });
    }, delay);
  }

  // The note changed (an edit here, or a copy arriving by sync). Read it a
  // moment later, so a plugin that writes twice is read once, and soon, so
  // the fresh note is written before a sync tool sends the edited one on.
  // Our own writes come through here too; they find nothing to do. Before
  // the layout is ready, Obsidian sends 'create' for every file it indexes.
  _onTaskFileEvent(file) {
    if (!this.data.settings.taskSync || !file || !this.app.workspace.layoutReady) return;
    if (file.path !== this.taskSyncPath()) return;
    this._queueTasks(300, true);
  }

  // Reminders (1.16.0): run by the once-a-minute timer, on startup, and when
  // the app comes back to the front (timers pause while a phone is in the
  // background). The summary counts as shown on a day with nothing to say.
  _reminderCheck() {
    const settings = this.data.settings;
    if (!settings.reminders || !this.app.workspace.layoutReady) return;
    const now = new Date();
    const today = isoOfDate(now);
    const store = this._reminderStore();
    let changed = false;
    if (reminderSummaryOn(settings) && store.summaryDay !== today && hhmmOfDate(now) >= reminderSummaryTime(settings)) {
      store.summaryDay = today;
      changed = true;
      const sum = getReminderSummary(this, today, hhmmOfDate(now));
      if (sum) this._showReminder(['Hold Course', ...sum.lines], 'Open Today', () => this.activateTodayView());
    }
    if (reminderUpcomingOn(settings)) {
      const due = getDueReminders(this, now, store.fired);
      for (const r of due) { store.fired[r.key] = r.date; changed = true; }
      if (due.length && settings.reminderSound) this._playReminderSound(); // one chime, however many
      if (due.length > REMINDER_NOTICE_MAX) {
        this._showReminder([`${due.length} reminders`, ...due.map(r => r.lines[0])], 'Open Today', () => this.activateTodayView());
      } else {
        for (const r of due) this._showReminder(r.lines, 'Open', () => this.openItem(r.item));
      }
    }
    if (changed) {
      pruneReminderFired(store.fired, today);
      this._saveReminderStore();
    }
  }

  _playReminderSound() { return playReminderChime(); }

  // Heavy weeks (1.16.0) for the current semester, less those dismissed with
  // "Got it" on this device (local storage, like reminders).
  visibleHeavyWeeks() {
    const sem = this.getCurrentSemester();
    const gone = this._heavyDismissed();
    return getHeavyWeeks(sem, this.data.settings, getTodayISO()).filter(w => !gone[w.week]);
  }
  _heavyDismissed() {
    if (!this._heavyGone) {
      let saved = null;
      try { saved = this.app.loadLocalStorage ? this.app.loadLocalStorage(HEAVY_DISMISS_KEY) : null; } catch (e) { saved = null; }
      this._heavyGone = saved && typeof saved === 'object' ? saved : {};
    }
    return this._heavyGone;
  }
  dismissHeavyWeek(week) {
    const gone = this._heavyDismissed();
    const keep = getWeekStartISO(getTodayISO());
    for (const k of Object.keys(gone)) if (k < keep) delete gone[k];
    gone[week] = true;
    try { if (this.app.saveLocalStorage) this.app.saveLocalStorage(HEAVY_DISMISS_KEY, gone); } catch (e) { /* kept in memory */ }
  }

  // What this device has shown, from Obsidian's local storage for this vault.
  _reminderStore() {
    if (!this._reminderMem) {
      let saved = null;
      try { saved = this.app.loadLocalStorage ? this.app.loadLocalStorage(REMINDER_STORE_KEY) : null; } catch (e) { saved = null; }
      this._reminderMem = saved && typeof saved === 'object' ? saved : {};
    }
    if (!this._reminderMem.fired || typeof this._reminderMem.fired !== 'object') this._reminderMem.fired = {};
    return this._reminderMem;
  }
  _saveReminderStore() {
    try { if (this.app.saveLocalStorage) this.app.saveLocalStorage(REMINDER_STORE_KEY, this._reminderMem); } catch (e) { /* kept in memory */ }
  }

  // A notice that stays until clicked. Clicking anywhere closes it; the
  // button also opens the item (or Today).
  _showReminder(lines, buttonText, open) {
    const msg = typeof createFragment === 'function'
      ? createFragment(f => {
          lines.forEach((l, i) => f.createDiv({ cls: i ? 'hc-reminder-line' : 'hc-reminder-head', text: l }));
          const b = f.createEl('button', { cls: 'hc-reminder-open', text: buttonText });
          b.addEventListener('click', () => open());
        })
      : lines.join('\n');
    const n = new Notice(msg, 0);
    const el = n && n.noticeEl;
    if (el && el.addClass) el.addClass('hc-reminder');
    return n;
  }

  // Due-date headings move at midnight (Today, Overdue), and yesterday's
  // ticks leave the note.
  _taskDayCheck() {
    if (this.data.settings.taskSync && this._taskDay && this._taskDay !== getTodayISO()) this.syncTasks();
  }

  // Changing the note's name or folder moves Hold Course's note there
  // through Obsidian, so links to it follow and its tasks never show twice
  // in Tasks or Dataview searches. A note already at the new path is left
  // alone, and so is the setting. Returns true when the setting changed.
  async setTaskSyncLocation(name, folder) {
    const s = this.data.settings;
    const next = Object.assign({}, s);
    if (String(name || '').trim()) next.taskSyncName = String(name).trim(); else delete next.taskSyncName;
    if (String(folder || '').trim()) next.taskSyncFolder = String(folder).trim(); else delete next.taskSyncFolder;
    const from = taskSyncPath(s), to = taskSyncPath(next);
    const apply = () => {
      for (const k of ['taskSyncName', 'taskSyncFolder']) {
        if (k in next) s[k] = next[k]; else delete s[k];
      }
    };
    if (from !== to) {
      const vault = this.app.vault;
      if (vault.getAbstractFileByPath(to)) {
        new Notice(`"${to}" already exists, so Hold Course left both notes alone and is still using "${from}".`, 10000);
        return false;
      }
      const file = s.taskSync ? vault.getAbstractFileByPath(from) : null;
      if (file && !file.children && taskFileState(await vault.read(file)).ours) {
        try {
          await this._ensureFolder(taskSyncFolder(next));
          await this.app.fileManager.renameFile(file, to);
        } catch (e) {
          console.error('Hold Course: moving the tasks note failed', e);
          new Notice('Couldn\'t move the tasks note: ' + (e.message || e));
          return false;
        }
      }
    }
    apply();
    this._taskWarned = null;
    await this.save();
    if (s.taskSync) this.syncTasks();
    return true;
  }

  async startTaskSync() {
    this.data.settings.taskSync = true;
    this._taskWarned = null;
    await this.save();
    await this.syncTasks();
  }

  // Turning sync off asks what to do with the note: keep it (the default) or
  // move it to Obsidian's trash. No note, or not Hold Course's: nothing to
  // ask. onDone runs either way, chosen or cancelled.
  async turnOffTaskSync(onDone) {
    const file = this.app.vault.getAbstractFileByPath(this.taskSyncPath());
    let ours = false;
    if (file && !file.children) {
      try { ours = taskFileState(await this.app.vault.read(file)).ours; } catch (e) { ours = false; }
    }
    if (!ours) {
      await this.stopTaskSync(false);
      if (onDone) onDone();
      return;
    }
    new TaskSyncOffModal(this.app, file.path, async (choice) => {
      if (choice) await this.stopTaskSync(choice === 'trash');
      if (onDone) onDone();
    }).open();
  }

  async stopTaskSync(trash) {
    const file = this.app.vault.getAbstractFileByPath(this.taskSyncPath());
    delete this.data.settings.taskSync;
    clearTimeout(this._taskTimer);
    this._taskTimer = null;
    await this.save();
    if (!trash || !file) return;
    try {
      await this.app.vault.trash(file, false);
    } catch (e) {
      console.error('Hold Course: trashing the tasks note failed', e);
      new Notice('Couldn\'t move the tasks note to the trash: ' + (e.message || e));
    }
  }

  // A new file each time: "<name> 2.<ext>" and so on if the name is taken.
  async _writeNewExport(name, text) {
    await this._ensureFolder(this.exportFolder());
    let path = this._exportPath(name);
    const dot = path.lastIndexOf('.');
    const base = path.slice(0, dot), ext = path.slice(dot);
    for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++) path = base + ' ' + i + ext;
    await this.app.vault.create(path, text);
    return path;
  }

  // Every lecture, assignment, and exam in every semester (removed ones left
  // out), then group meetings with a note or topic.
  async exportCsv() {
    try {
      const sems = (this.data.semesters || []).filter(s => !isSemesterRemoved(s));
      const path = await this._writeNewExport('Hold Course items ' + getTodayISO() + '.csv', itemsCsv(sems, this.data.groups));
      new Notice('CSV saved: ' + path);
      return path;
    } catch (e) {
      console.error('Hold Course: CSV export failed', e);
      new Notice('CSV export failed: ' + (e.message || e));
      return null;
    }
  }

  // All of Hold Course's data, wrapped so a restore (1.16.0) can tell
  // what it is and which version wrote it.
  async exportBackup() {
    try {
      const path = await this._writeNewExport('Hold Course backup ' + getTodayISO() + '.json', this._backupText());
      new Notice('Backup saved: ' + path);
      return path;
    } catch (e) {
      console.error('Hold Course: backup failed', e);
      new Notice('Backup failed: ' + (e.message || e));
      return null;
    }
  }

  // The backup file's text; also the snapshot taken before a restore.
  _backupText() {
    return JSON.stringify({
      holdCourseBackup: BACKUP_FORMAT,
      pluginVersion: (this.manifest && this.manifest.version) || '',
      exported: new Date().toISOString(),
      data: this.data,
    }, null, 2);
  }

  // 1.16.0: the vault's Hold Course backups, newest first: .json files that
  // carry the backup wrapper. Newer ones are listed too, so choosing one
  // says why it can't be restored.
  async findBackupFiles() {
    const out = [];
    for (const f of this.app.vault.getFiles()) {
      if (f.extension !== 'json') continue;
      try {
        if ((await this.app.vault.cachedRead(f)).includes('"holdCourseBackup"')) out.push(f);
      } catch (e) { /* unreadable: not offered */ }
    }
    return out.sort((a, b) => ((b.stat && b.stat.mtime) || 0) - ((a.stat && a.stat.mtime) || 0));
  }

  // Restore backup: pick a file, check it, then the preview. onDone runs
  // after a restore (Settings redraws itself with it).
  async startRestore(onDone) {
    const files = await this.findBackupFiles();
    if (!files.length) {
      new Notice('No Hold Course backups in this vault. Export backup makes one. To use a backup from somewhere else, copy it into the vault first.', 10000);
      return;
    }
    new BackupPickSuggestModal(this.app, files, f => this.previewRestore(f, onDone)).open();
  }

  async previewRestore(file, onDone) {
    let text;
    try {
      text = await this.app.vault.read(file);
    } catch (e) {
      new Notice('Couldn’t read ' + file.path + ': ' + (e.message || e));
      return;
    }
    const res = parseBackup(text, (this.manifest && this.manifest.version) || '');
    if (res.error) { new Notice(res.error, 10000); return; }
    new RestoreBackupModal(this.app, this, file, res.backup, onDone).open();
  }

  // Replaces everything, settings included, with the backup's data. The
  // current data is saved as a new backup first; if that can't be written,
  // nothing changes. Open tabs go back to the Overview, since the screen
  // they showed may not exist in the backup. Returns the snapshot's path, or
  // null.
  async restoreBackup(backup) {
    let snapshot;
    try {
      snapshot = await this._writeNewExport('Hold Course backup before restore ' + getTodayISO() + '.json', this._backupText());
    } catch (e) {
      console.error('Hold Course: snapshot before restore failed', e);
      new Notice('Restore stopped: your current data couldn’t be saved first (' + (e.message || e) + '). Nothing changed.', 10000);
      return null;
    }
    this.data = JSON.parse(JSON.stringify(backup.data));
    this._normalizeData();
    await this.save();
    this.applyEinkClass();
    this.applyUiScale();
    this.redrawViews(v => v.resetToOverview());
    new Notice('Backup restored. Your data from before the restore is in ' + snapshot + '.', 10000);
    return snapshot;
  }

  // ─── 1.14.0 lecture and assignment notes (#74) ──────────────────────────

  // Whether a saved link points at nothing, for every screen that shows one.
  // A missing note stays visible as missing, and only the user's own action
  // (Create note, Browse, Remove) changes the link: a note can look missing
  // because it hasn't synced yet, so nothing here ever clears it. Before the
  // layout is ready the vault may not be listed yet, so nothing counts as missing.
  noteIsMissing(path) {
    const p = String(path || '').trim();
    if (!p || !this.app.workspace.layoutReady) return false;
    return !this.app.vault.getAbstractFileByPath(p);
  }

  // A folder setting, tidied; absent or blank gives ''.
  _folderSetting(key) {
    return String(this.data.settings[key] || '').trim()
      .replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  }

  // Notes folder setting; absent or blank means the vault root.
  notesFolder() {
    return this._folderSetting('notesFolder');
  }

  // #75: meeting notes can have their own folder; blank uses the Notes folder.
  meetingNotesFolder() {
    return this._folderSetting('meetingNotesFolder') || this.notesFolder();
  }

  // The class's subfolder: "<Notes folder>/<code>".
  classNotesFolder(cls) {
    const folder = this.notesFolder();
    const sub = safeFileName(cls.code || cls.name || 'Class');
    return folder ? `${folder}/${sub}` : sub;
  }

  // kind 'lecture' or 'assignment'; n is the lecture number (or null).
  itemNotePath(kind, cls, item, n) {
    const key = kind === 'lecture' ? 'lectureNoteName' : 'assignmentNoteName';
    const pattern = String(this.data.settings[key] || '').trim() || NOTE_NAME_DEFAULTS[kind];
    return `${this.classNotesFolder(cls)}/${fillNoteName(pattern, noteTokens(kind, cls, item, n))}.md`;
  }

  async _ensureFolder(path) {
    let cur = '';
    for (const part of String(path || '').split('/').filter(Boolean)) {
      cur = cur ? `${cur}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(cur)) await this.app.vault.createFolder(cur);
    }
  }

  // "Name.md" is taken: "Name 2.md", "Name 3.md"…
  _nextFreeNotePath(path) {
    const base = path.replace(/\.md$/, '');
    let next = path;
    for (let i = 2; this.app.vault.getAbstractFileByPath(next); i++) next = `${base} ${i}.md`;
    return next;
  }

  // A template setting's text, or null for the built-in default: none set, or
  // the note is gone (with a notice).
  async _readNoteTemplate(key) {
    const tplPath = String(this.data.settings[key] || '').trim();
    if (!tplPath) return null;
    const tpl = this.app.vault.getAbstractFileByPath(tplPath);
    if (tpl && tpl.extension) return this.app.vault.read(tpl);
    new Notice(`Template not found: ${tplPath}. Used the default instead.`);
    return null;
  }

  // Writes the note and returns its path. When the name is taken, the caller
  // asks first (SyllabusNoteChoiceModal): mode 'existing' returns that path
  // as is; 'new' writes "… 2.md", " 3"… Never overwrites. A template that's
  // gone falls back to the default, with a notice.
  async createItemNote(kind, cls, item, n, mode) {
    let path = this.itemNotePath(kind, cls, item, n);
    if (this.app.vault.getAbstractFileByPath(path)) {
      if (mode !== 'new') return path;
      path = this._nextFreeNotePath(path);
    }
    const tokens = noteTokens(kind, cls, item, n);
    const tpl = await this._readNoteTemplate(kind === 'lecture' ? 'lectureTemplate' : 'assignmentTemplate');
    const content = tpl !== null ? fillNoteTemplate(tpl, tokens) : defaultNoteContent(kind, tokens, item);
    await this._ensureFolder(path.slice(0, path.lastIndexOf('/')));
    await this.app.vault.create(path, content);
    return path;
  }

  // The Create button on the lecture and assignment screens: ask if the
  // name is taken, create, onLinked(path), then open the note in a new tab.
  createAndLinkNote(kind, cls, item, n, onLinked) {
    const existing = this.itemNotePath(kind, cls, item, n);
    // 1.18.0: when that name is already one of this lecture's notes, a second
    // Create note means another note, so it's "… 2" without asking.
    const own = kind === 'lecture' && lectureNotePaths(item).includes(existing);
    this._createNoteFlow(
      existing,
      (mode) => this.createItemNote(kind, cls, item, n, own ? 'new' : mode),
      onLinked,
      own,
    );
  }

  // "<Meeting notes folder>/<group name>/<name>.md"
  meetingNotePath(group, m) {
    const folder = this.meetingNotesFolder();
    const sub = safeFileName(group.name);
    const found = this.findClassAnywhere(group.classId);
    const pattern = String(this.data.settings.meetingNoteName || '').trim() || MEETING_NOTE_NAME_DEFAULT;
    const name = fillNoteName(pattern, meetingNoteTokens(group, m, found && found.cls), MEETING_NOTE_TOKENS);
    return `${folder ? `${folder}/${sub}` : sub}/${name}.md`;
  }

  // Same promises as createItemNote: never overwrites.
  async createMeetingNote(group, m, mode) {
    let path = this.meetingNotePath(group, m);
    if (this.app.vault.getAbstractFileByPath(path)) {
      if (mode !== 'new') return path;
      path = this._nextFreeNotePath(path);
    }
    const found = this.findClassAnywhere(group.classId);
    const tokens = meetingNoteTokens(group, m, found && found.cls);
    const tpl = await this._readNoteTemplate('meetingTemplate');
    const content = tpl !== null ? fillNoteTemplate(tpl, tokens, MEETING_TEMPLATE_TOKENS) : defaultMeetingNoteContent(tokens);
    await this._ensureFolder(path.slice(0, path.lastIndexOf('/')));
    await this.app.vault.create(path, content);
    return path;
  }

  // The Create button on a group page's meeting row.
  createAndLinkMeetingNote(group, m, onLinked) {
    this._createNoteFlow(
      this.meetingNotePath(group, m),
      (mode) => this.createMeetingNote(group, m, mode),
      onLinked,
    );
  }

  // Closing a tab makes Obsidian show the tab to its right, which is often
  // unrelated. So a note opened from Hold Course's main view remembers that tab,
  // and closing the note (while looking at it) comes back. Only when Obsidian
  // landed in Hold Course's own tab group: a note in a split leaves it visible.
  async _openWithReturn(open) {
    const ws = this.app.workspace;
    const recent = ws.getMostRecentLeaf ? ws.getMostRecentLeaf() : null;
    const back = recent && recent.view && recent.view.getViewType() === VIEW_TYPE ? recent : null;
    await open();
    if (!back) return;
    const leaf = ws.getMostRecentLeaf();
    if (!leaf || leaf === back) return;
    if (!this._noteReturns) this._noteReturns = new Map();
    this._noteReturns.set(leaf, back);
    this._lastActiveLeaf = leaf;
  }

  openNoteFile(file) {
    return this._openWithReturn(() => this.app.workspace.getLeaf('tab').openFile(file));
  }

  openNoteLink(path, mode = false) {
    return this._openWithReturn(() => this.app.workspace.openLinkText(path, '', mode));
  }

  _leafIsOpen(target) {
    let found = false;
    this.app.workspace.iterateAllLeaves((leaf) => { if (leaf === target) found = true; });
    return found;
  }

  _onActiveLeafChange(leaf) {
    const prev = this._lastActiveLeaf;
    this._lastActiveLeaf = leaf;
    const returns = this._noteReturns;
    if (!returns || !returns.size) return;
    const back = prev && !this._leafIsOpen(prev) ? returns.get(prev) : null;
    for (const key of [...returns.keys()]) if (!this._leafIsOpen(key)) returns.delete(key);
    if (back && leaf && leaf !== back && leaf.parent === back.parent && this._leafIsOpen(back)) {
      // After Obsidian finishes closing the tab, or its choice wins.
      window.setTimeout(() => {
        if (this._leafIsOpen(back)) this.app.workspace.setActiveLeaf(back, { focus: true });
      }, 0);
    }
  }

  _createNoteFlow(existing, create, onLinked, skipAsk = false) {
    const run = async (mode) => {
      let path;
      try {
        path = await create(mode);
      } catch (e) {
        console.error('Hold Course: create note', e);
        new Notice(`Couldn't create the note: ${e.message || e}`);
        return;
      }
      await onLinked(path);
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file) await this.openNoteFile(file);
    };
    if (!skipAsk && this.app.vault.getAbstractFileByPath(existing)) {
      new SyllabusNoteChoiceModal(this.app, existing, run, {
        title: 'A note with this name already exists',
        body: `${existing} is already in your vault. Use it, or start a new note? Starting a new one leaves the old note where it is.`,
      }).open();
    } else {
      run('new');
    }
  }

  // mode 'overwrite' replaces an existing file; otherwise an existing name
  // gets " 2", " 3"… (Save as new copy). Opens the note afterwards.
  async writeSyllabus(cls, sem, opts, mode) {
    try {
      const folder = this.syllabusFolder();
      if (folder && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
      const noteText = await this.readSyllabusNote(cls);
      const content = syllabusMarkdown(cls, sem, { ...opts, scale: getGradeScale(this, cls), noteText, noteExists: (p) => !this.noteIsMissing(p) });
      let path = this.syllabusPath(cls);
      let file = this.app.vault.getAbstractFileByPath(path);
      // Never overwrite the syllabus note itself.
      if (file && mode === 'overwrite' && path !== this.syllabusNotePath(cls)) {
        await this.app.vault.modify(file, content);
      } else {
        const base = path.replace(/\.md$/, '');
        for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = `${base} ${n}.md`;
        file = await this.app.vault.create(path, content);
      }
      await this.openNoteFile(file);
      new Notice(`Syllabus saved: ${file.path}`);
    } catch (e) {
      console.error('Hold Course: syllabus export failed', e);
      new Notice(`Syllabus export failed: ${e.message || e}`);
    }
  }

  // Every assignment in every semester (Principle 3: the one walker).
  _forEachAssignment(fn) {
    forEachAssignment(this.data.semesters, fn);
  }

  addCustomType(name) {
    const settings = this.data.settings;
    if (!Array.isArray(settings.customTypes)) settings.customTypes = [];
    if (!settings.customTypes.includes(name)) settings.customTypes.push(name);
  }

  addCustomExamType(name) {
    const settings = this.data.settings;
    if (!Array.isArray(settings.customExamTypes)) settings.customExamTypes = [];
    if (!settings.customExamTypes.includes(name)) settings.customExamTypes.push(name);
  }

  _forEachExam(fn) {
    for (const sem of (this.data.semesters || [])) {
      for (const cls of (sem.classes || [])) {
        for (const ex of (cls.exams || [])) fn(ex);
      }
    }
  }

  countExamsOfType(type) {
    let n = 0;
    this._forEachExam(ex => { if (getExamType(ex) === type) n++; });
    return n;
  }

  // Renames the exam type and every exam using it. Returns the count changed.
  renameCustomExamType(oldName, newName) {
    const list = getCustomExamTypes(this);
    const i = list.indexOf(oldName);
    if (i === -1) return 0;
    list[i] = newName;
    this.data.settings.customExamTypes = list;
    let n = 0;
    this._forEachExam(ex => { if (getExamType(ex) === oldName) { ex.type = newName; n++; } });
    this._retargetGradeWeights(oldName, newName);
    return n;
  }

  // Removes the exam type; exams using it become Exam, and its weight is
  // added to Exam's. Returns the count.
  deleteCustomExamType(name) {
    this.data.settings.customExamTypes = getCustomExamTypes(this).filter(t => t !== name);
    let n = 0;
    this._forEachExam(ex => { if (getExamType(ex) === name) { delete ex.type; n++; } });
    this._retargetGradeWeights(name, null, 'Exam');
    return n;
  }

  countAssignmentsOfType(type) {
    let n = 0;
    this._forEachAssignment(a => { if (a.type === type) n++; });
    return n;
  }

  // Renames the type and every assignment using it. Returns the count changed.
  renameCustomType(oldName, newName) {
    const list = getCustomTypes(this);
    const i = list.indexOf(oldName);
    if (i === -1) return 0;
    list[i] = newName;
    this.data.settings.customTypes = list;
    const icons = this.data.settings.customTypeIcons;
    if (icons && icons[oldName]) { icons[newName] = icons[oldName]; delete icons[oldName]; }
    let n = 0;
    this._forEachAssignment(a => { if (a.type === oldName) { a.type = newName; n++; } });
    this._forEachSeries(s => { if (s.type === oldName) s.type = newName; }); // 1.16.0
    this._retargetTypeFilters(oldName, newName);
    this._retargetGradeWeights(oldName, newName);
    return n;
  }

  // Removes the type; assignments using it become Other. Returns the count.
  deleteCustomType(name) {
    this.data.settings.customTypes = getCustomTypes(this).filter(t => t !== name);
    if (this.data.settings.customTypeIcons) delete this.data.settings.customTypeIcons[name];
    let n = 0;
    this._forEachAssignment(a => { if (a.type === name) { a.type = 'Other'; n++; } });
    this._forEachSeries(s => { if (s.type === name) s.type = 'Other'; }); // 1.16.0
    this._retargetTypeFilters(name, null);
    this._retargetGradeWeights(name, null);
    return n;
  }

  // #67: a class's weight follows its type through a rename. When the type
  // is deleted its items become Other, so its weight is added to Other's and
  // the total stays the same.
  // Classes that give a type a weight (for the Delete type dialog).
  countClassesWeightingType(type) {
    let n = 0;
    for (const sem of (this.data.semesters || [])) {
      for (const cls of (sem.classes || [])) {
        const w = cls.gradeWeights;
        if (w && typeof w === 'object' && Number(w[type]) > 0) n++;
      }
    }
    return n;
  }

  _retargetGradeWeights(oldName, newName, mergeInto = 'Other') {
    for (const sem of (this.data.semesters || [])) {
      for (const cls of (sem.classes || [])) {
        const w = cls.gradeWeights;
        if (!w || typeof w !== 'object' || !(oldName in w)) continue;
        if (newName) w[newName] = w[oldName];
        else {
          const add = Number(w[oldName]) > 0 ? Number(w[oldName]) : 0;
          if (add) w[mergeInto] = (Number(w[mergeInto]) > 0 ? Number(w[mergeInto]) : 0) + add;
        }
        delete w[oldName];
        if (!Object.keys(w).length) delete cls.gradeWeights;
      }
    }
  }

  // Open views keep a type filter in memory; point it at the new name, or
  // clear it when the type is gone.
  _retargetTypeFilters(oldName, newName) {
    const leaves = (this.app && this.app.workspace) ? this.app.workspace.getLeavesOfType(VIEW_TYPE) : [];
    for (const leaf of leaves) {
      const v = leaf.view;
      if (!v) continue;
      for (const key of ['globalAssignFilterType', 'classAssignFilterType', 'calFilterType']) {
        if (v[key] === oldName) v[key] = newName;
      }
    }
  }

  copyClass(sourceSemesterId, targetSemesterId, classId, opts = {}) {
    const source = (this.data.semesters || []).find(s => s.id === sourceSemesterId);
    const target = (this.data.semesters || []).find(s => s.id === targetSemesterId);
    if (!source || !target || isSemesterRemoved(target)) return null;
    const orig = (source.classes || []).find(c => c.id === classId);
    if (!orig) return null;

    const mode = opts.dateMode || 'keep';
    if (mode === 'shift' && (!orig.startDate || !opts.newStartDate)) return null;
    const keepNotes = opts.keepNotes !== false;
    const shift = mode === 'shift' ? copyShiftDays(orig.startDate, opts.newStartDate) : 0;
    const moveDate = (d) => {
      if (!d) return d;
      if (mode === 'clear') return '';
      return shift ? addDaysISO(d, shift) : d;
    };

    // Plain data all the way down, so a JSON round-trip is a full deep copy.
    const cls = JSON.parse(JSON.stringify(orig));
    cls.id = generateId();
    delete cls.status; // completed/dropped → active ("Not set")
    // #67: weights, scale, credits, and target are setup and come along; the
    // final grade is a result, reset like item grades.
    delete cls.finalGrade;
    // #72: the setting and minimum come along; the marks are results.
    delete cls.attendance;
    if (sourceSemesterId === targetSemesterId) {
      // A code-less class marks its name instead, so the copy isn't " (copy)".
      if (String(cls.code || '').trim()) cls.code = `${cls.code} (copy)`;
      else cls.name = `${cls.name || 'Untitled class'} (copy)`;
    }
    if (!cls.colorPicked) cls.colorIndex = firstFreeColorIndex(target.classes);

    if (mode === 'shift') {
      cls.startDate = opts.newStartDate;
      cls.endDate = moveDate(cls.endDate);
    } else if (mode === 'clear') {
      cls.startDate = '';
      cls.endDate = '';
    }

    const resetAssignment = (a) => {
      a.id = generateId();
      a.status = 'not-started';
      a.grade = '';
      a.dueDate = moveDate(a.dueDate);
      if (a.readingPace) {
        a.readingPace.pagesRead = 0;
        // #63: word readings start over too.
        delete a.readingPace.wordMark;
        delete a.readingPace.wordsRead;
        if (a.readingPace.targetDateOverride) {
          const t = moveDate(a.readingPace.targetDateOverride);
          if (t) a.readingPace.targetDateOverride = t;
          else delete a.readingPace.targetDateOverride;
        }
      }
      // #20: the goal is setup, so it comes along; its date moves with the rest.
      if (a.writingGoal && a.writingGoal.targetDateOverride) {
        const t = moveDate(a.writingGoal.targetDateOverride);
        if (t) a.writingGoal.targetDateOverride = t;
        else delete a.writingGoal.targetDateOverride;
      }
      if (!keepNotes) { a.notes = ''; a.linkedNote = ''; }
    };
    for (const lec of (cls.lectures || [])) {
      lec.id = generateId();
      lec.status = 'not-started';
      lec.date = moveDate(lec.date);
      if (!keepNotes) { lec.notes = ''; lec.vaultLink = ''; delete lec.vaultLink2; delete lec.vaultLink3; }
      for (const a of (lec.assignments || [])) resetAssignment(a);
    }
    for (const a of (cls.assignments || [])) resetAssignment(a);
    for (const ex of (cls.exams || [])) {
      ex.id = generateId();
      ex.status = 'not-started';
      ex.grade = '';
      ex.dueDate = moveDate(ex.dueDate);
      if (!keepNotes) ex.notes = '';
    }
    // 1.16.0: a series' dates move with its occurrences; Clear empties them.
    for (const s of (cls.series || [])) {
      if (mode === 'clear') { s.startDate = ''; delete s.endDate; delete s.skipped; continue; }
      s.startDate = moveDate(s.startDate);
      if (s.endDate) s.endDate = moveDate(s.endDate);
      if (s.skipped) s.skipped = s.skipped.map(moveDate);
    }

    // Library: the books the class depends on, tagged or only linked — same
    // set moveClass() uses. Same semester: tag the existing records to the
    // copy too, so the Library doesn't list every book twice. Other semester:
    // new records (new ids, Unread), and the copy's links point at them.
    const linked = new Set(this._allClassAssignments(orig).map(a => a.linkedBook).filter(Boolean));
    const relevant = (source.resources || []).filter(
      r => (r.classIds || []).includes(orig.id) || linked.has(r.id)
    );
    if (sourceSemesterId === targetSemesterId) {
      for (const r of relevant) {
        if (!(r.classIds || []).includes(cls.id)) r.classIds = [...(r.classIds || []), cls.id];
      }
    } else {
      if (!target.resources) target.resources = [];
      const idMap = new Map();
      for (const r of relevant) {
        const copy = { ...r, id: generateId(), classIds: [cls.id], status: 'unread' };
        // 2026-10-29: a reminder ("find a copy") belongs to one term; My copy
        // is kept, since you usually still have the book.
        delete copy.reminder;
        if (!keepNotes) { copy.vaultLink = ''; copy.notes = ''; }
        target.resources.push(copy);
        idMap.set(r.id, copy.id);
      }
      for (const a of this._allClassAssignments(cls)) {
        if (a.linkedBook) a.linkedBook = idMap.get(a.linkedBook) || '';
      }
      for (const s of (cls.series || [])) {
        if (s.linkedBook) s.linkedBook = idMap.get(s.linkedBook) || '';
        if (!s.linkedBook) delete s.linkedBook;
      }
    }

    if (!target.classes) target.classes = [];
    target.classes.push(cls);
    return cls;
  }

  // ─── Lecture helpers ───────────────────────────────────────────────────────

  addLecture(semesterId, classId, lectureData) {
    const cls = this.findClass(semesterId, classId);
    if (!cls) return null;
    const lec = {
      id: generateId(),
      title: lectureData.title.trim(),
      date: lectureData.date || '',
      status: 'not-started',
      notes: '',
      vaultLink: '',
      assignments: [],
    };
    cls.lectures.push(lec);
    return lec;
  }

  updateLecture(semesterId, classId, lectureId, updates) {
    const lec = this.findLecture(semesterId, classId, lectureId);
    if (lec) Object.assign(lec, updates);
  }

  deleteLecture(semesterId, classId, lectureId) {
    const cls = this.findClass(semesterId, classId);
    if (cls) cls.lectures = cls.lectures.filter(l => l.id !== lectureId);
  }

  findLecture(semesterId, classId, lectureId) {
    const cls = this.findClass(semesterId, classId);
    return cls ? cls.lectures.find(l => l.id === lectureId) : null;
  }

  // ─── Assignment helpers ────────────────────────────────────────────────────

  addAssignment(semesterId, classId, lectureId, data) {
    const cls = this.findClass(semesterId, classId);
    if (!cls) return null;
    const assign = {
      id: generateId(),
      title: data.title.trim(),
      type: data.type || 'Other',
      dueDate: data.dueDate || '',
      status: 'not-started',
      notes: '',
      grade: '',
      linkedBook: '',
      linkedNote: '',
    };
    if (data.dueTime) assign.dueTime = data.dueTime; // 1.14.0
    if (lectureId) {
      const lec = (cls.lectures || []).find(l => l.id === lectureId);
      if (lec) { lec.assignments.push(assign); return assign; }
    }
    cls.assignments.push(assign);
    return assign;
  }

  updateAssignment(semesterId, classId, assignmentId, updates) {
    const result = this.findAssignment(semesterId, classId, assignmentId);
    if (!result) return;
    Object.assign(result.assignment, updates);
    if ('dueTime' in updates && !updates.dueTime) delete result.assignment.dueTime;
  }

  deleteAssignment(semesterId, classId, assignmentId) {
    const cls = this.findClass(semesterId, classId);
    if (!cls) return;
    const clsIdx = (cls.assignments || []).findIndex(a => a.id === assignmentId);
    if (clsIdx !== -1) { cls.assignments.splice(clsIdx, 1); return; }
    for (const lec of (cls.lectures || [])) {
      const lecIdx = (lec.assignments || []).findIndex(a => a.id === assignmentId);
      if (lecIdx !== -1) { lec.assignments.splice(lecIdx, 1); return; }
    }
  }

  // ─── Recurring assignments (1.16.0) ────────────────────────────────────────
  // Saves a series from a plan (planSeries): the record is added, or replaced
  // in place when one with its id exists; untouched occurrences in plan.remove
  // go; every row not skipped becomes an ordinary assignment, on the lecture
  // of the same date when there is one. Returns the number created.
  saveSeries(semesterId, classId, series, plan) {
    const cls = this.findClass(semesterId, classId);
    if (!cls) return 0;
    if (!cls.series) cls.series = [];
    const existing = findSeries(cls, series.id);
    if (existing) {
      for (const k of Object.keys(existing)) delete existing[k];
      Object.assign(existing, series);
    } else {
      cls.series.push(series);
    }
    for (const o of plan.remove) this.deleteAssignment(semesterId, classId, o.assignment.id);
    let created = 0;
    for (const row of plan.rows) {
      if (row.skipped || !row.fields) continue;
      const f = row.fields;
      const a = this.addAssignment(semesterId, classId, row.lecture ? row.lecture.id : null, f);
      if (!a) continue;
      a.seriesId = series.id;
      a.seriesN = f.seriesN;
      if (f.linkedBook) a.linkedBook = f.linkedBook;
      created++;
    }
    this._pruneSeries(cls);
    return created;
  }

  // A series with no occurrences left is dropped; no list left, no key.
  _pruneSeries(cls) {
    if (!cls || !cls.series) return;
    const used = new Set();
    forEachClassAssignment(cls, a => { if (a.seriesId) used.add(a.seriesId); });
    cls.series = cls.series.filter(s => used.has(s.id));
    if (!cls.series.length) delete cls.series;
  }

  // Untouched occurrences of a series due after dateISO.
  _seriesUntouchedAfter(cls, seriesId, dateISO) {
    return seriesOccurrences(cls, seriesId)
      .filter(o => o.assignment.dueDate && o.assignment.dueDate > dateISO && isOccurrenceUntouched(o.assignment));
  }

  countSeriesUntouchedAfter(semesterId, classId, seriesId, dateISO) {
    const cls = this.findClass(semesterId, classId);
    return cls ? this._seriesUntouchedAfter(cls, seriesId, dateISO).length : 0;
  }

  // End series: it ends today; untouched occurrences after today go.
  // Returns the number removed.
  endSeries(semesterId, classId, seriesId, todayISO) {
    const cls = this.findClass(semesterId, classId);
    const series = findSeries(cls, seriesId);
    if (!series) return 0;
    const gone = this._seriesUntouchedAfter(cls, seriesId, todayISO);
    for (const o of gone) this.deleteAssignment(semesterId, classId, o.assignment.id);
    series.endDate = todayISO;
    delete series.count;
    this._pruneSeries(cls);
    return gone.length;
  }

  // Delete one occurrence ('one'), or it and the untouched ones after it
  // ('later'). 'one' remembers the date as skipped (and a count series counts
  // one less), so Edit series doesn't bring it back; 'later' ends the series
  // the day before. Returns the number deleted.
  deleteSeriesOccurrence(semesterId, classId, assignment, mode) {
    const cls = this.findClass(semesterId, classId);
    if (!cls) return 0;
    const series = findSeries(cls, assignment.seriesId);
    let n = 0;
    if (series && mode === 'later' && assignment.dueDate) {
      for (const o of this._seriesUntouchedAfter(cls, series.id, assignment.dueDate)) {
        this.deleteAssignment(semesterId, classId, o.assignment.id);
        n++;
      }
      series.endDate = addDaysISO(assignment.dueDate, -1);
      delete series.count;
    } else if (series && assignment.dueDate) {
      const skipped = new Set(series.skipped || []);
      skipped.add(assignment.dueDate);
      series.skipped = [...skipped].sort();
      if (series.count > 1) series.count--;
    }
    this.deleteAssignment(semesterId, classId, assignment.id);
    this._pruneSeries(cls);
    return n + 1;
  }

  // Every class's series, for type renames: fn(series, cls).
  _forEachSeries(fn) {
    for (const sem of (this.data.semesters || [])) {
      for (const cls of (sem.classes || [])) {
        for (const s of (cls.series || [])) fn(s, cls);
      }
    }
  }

  findAssignment(semesterId, classId, assignmentId) {
    const cls = this.findClass(semesterId, classId);
    if (!cls) return null;
    const classLevel = (cls.assignments || []).find(a => a.id === assignmentId);
    if (classLevel) return { assignment: classLevel, lectureId: null };
    for (const lec of (cls.lectures || [])) {
      const found = (lec.assignments || []).find(a => a.id === assignmentId);
      if (found) return { assignment: found, lectureId: lec.id };
    }
    return null;
  }

  moveAssignment(semesterId, classId, assignmentId, newLectureId) {
    const cls = this.findClass(semesterId, classId);
    if (!cls) return;

    // Find and remove from current location
    let assignment = null;
    const clsIdx = (cls.assignments || []).findIndex(a => a.id === assignmentId);
    if (clsIdx !== -1) {
      assignment = cls.assignments.splice(clsIdx, 1)[0];
    } else {
      for (const lec of (cls.lectures || [])) {
        const lecIdx = (lec.assignments || []).findIndex(a => a.id === assignmentId);
        if (lecIdx !== -1) {
          assignment = lec.assignments.splice(lecIdx, 1)[0];
          break;
        }
      }
    }

    if (!assignment) return;

    // Place in new location
    if (newLectureId) {
      const targetLec = (cls.lectures || []).find(l => l.id === newLectureId);
      if (targetLec) { targetLec.assignments.push(assignment); return; }
    }
    cls.assignments.push(assignment);
  }

  // ─── Exam helpers ──────────────────────────────────────────────────────────

  addExam(semesterId, classId, data) {
    const cls = this.findClass(semesterId, classId);
    if (!cls) return null;
    if (!cls.exams) cls.exams = [];
    const exam = {
      id: generateId(),
      title: data.title.trim(),
      dueDate: data.dueDate || '',
      notes: '',
      grade: '',
      status: 'not-started',
    };
    if (data.type && data.type !== 'Exam') exam.type = data.type;
    if (data.startTime) exam.startTime = data.startTime; // 1.14.0
    if (data.startTime && data.endTime) exam.endTime = data.endTime;
    cls.exams.push(exam);
    return exam;
  }

  updateExam(semesterId, classId, examId, updates) {
    const exam = this.findExam(semesterId, classId, examId);
    if (!exam) return;
    Object.assign(exam, updates);
    if ('type' in updates && (!updates.type || updates.type === 'Exam')) delete exam.type;
    if ('startTime' in updates && !updates.startTime) delete exam.startTime;
    if (!exam.startTime || ('endTime' in updates && !updates.endTime)) delete exam.endTime;
  }

  deleteExam(semesterId, classId, examId) {
    const cls = this.findClass(semesterId, classId);
    if (cls) cls.exams = (cls.exams || []).filter(e => e.id !== examId);
  }

  findExam(semesterId, classId, examId) {
    const cls = this.findClass(semesterId, classId);
    return cls ? (cls.exams || []).find(e => e.id === examId) : null;
  }

  // ─── Resource helpers ──────────────────────────────────────────────────────

  addResource(semesterId, data) {
    const sem = this.data.semesters.find(s => s.id === semesterId);
    if (!sem) return null;
    if (!sem.resources) sem.resources = [];
    const resource = {
      id: generateId(),
      title: data.title.trim(),
      author: (data.author || '').trim(),
      type: (data.type || '').trim(),
      classIds: data.classIds || [],
      status: data.status || 'unread',
      vaultLink: (data.vaultLink || '').trim(),
      url: (data.url || '').trim(),
      notes: '',
    };
    if (RESOURCE_ROLES[data.role]) resource.role = data.role; // #44 C
    // 2026-10-29: presence-only, like role.
    for (const k of ['reminder', 'myCopy']) {
      const v = (data[k] || '').trim();
      if (v) resource[k] = v;
    }
    sem.resources.push(resource);
    return resource;
  }

  updateResource(semesterId, resourceId, updates) {
    const resource = this.findResource(semesterId, resourceId);
    if (!resource) return;
    Object.assign(resource, updates);
    // #44 C: presence-based — a blank role removes the key.
    if ('role' in updates && !RESOURCE_ROLES[updates.role]) delete resource.role;
    // 2026-10-29: same for reminder and My copy.
    for (const k of ['reminder', 'myCopy']) {
      if (!(k in updates)) continue;
      const v = (updates[k] || '').trim();
      if (v) resource[k] = v; else delete resource[k];
    }
  }

  // #51: every assignment in the semester that links this resource as its
  // book — class-level and lecture-nested, across all classes. One source
  // for both the delete dialog's count and deleteResource()'s cleanup, same
  // principle as _classResourcePlan() (#48): what the dialog says is what
  // happens. (2026-10-06)
  _resourceBookRefs(semesterId, resourceId) {
    const sem = (this.data.semesters || []).find(s => s.id === semesterId);
    if (!sem || !resourceId) return [];
    const refs = [];
    for (const c of (sem.classes || [])) {
      for (const a of this._allClassAssignments(c)) {
        if (a.linkedBook === resourceId) refs.push(a);
      }
    }
    return refs;
  }

  // #51: deleting a resource used to leave every reading that linked it
  // pointing at a missing id ("Book missing from Library"). Now clears those
  // links; the readings themselves are untouched.
  deleteResource(semesterId, resourceId) {
    const sem = this.data.semesters.find(s => s.id === semesterId);
    if (!sem) return;
    for (const a of this._resourceBookRefs(semesterId, resourceId)) a.linkedBook = '';
    sem.resources = (sem.resources || []).filter(r => r.id !== resourceId);
  }

  findResource(semesterId, resourceId) {
    const sem = this.data.semesters.find(s => s.id === semesterId);
    return sem ? (sem.resources || []).find(r => r.id === resourceId) : null;
  }
}

// ─── Settings ─────────────────────────────────────────────────────────────────

class HoldCourseSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  hide() {
    this._shown = false;
    if (super.hide) super.hide();
  }

  // 1.14.0: four tabs, since Notes and Export made one page too long. The
  // open tab is kept on the plugin (not saved), so it survives closing and
  // reopening Settings and every this.display() redraw in this session.
  display() {
    const { containerEl } = this;
    this._shown = true; // 1.17.1: see _settingsShown
    containerEl.empty();

    const tabs = {
      Display: el => this._renderDisplay(el),
      Coursework: el => {
        this._renderReadingPace(el);
        this._renderGrades(el);
        this._renderAssignmentTypes(el);
        this._renderExamTypes(el);
        this._renderHeavyWeeks(el);
      },
      Notes: el => {
        this._renderNotes(el);
        this._renderSyllabus(el);
      },
      Reminders: el => this._renderReminders(el),
      Export: el => this._renderExport(el),
      Import: el => this._renderVaultImport(el), // 1.17.0
    };
    if (!tabs[this.plugin._settingsTab]) this.plugin._settingsTab = 'Display';

    const tabRow = containerEl.createDiv('hc-tab-row hc-settings-tabs');
    for (const name of Object.keys(tabs)) {
      const btn = tabRow.createEl('button', { cls: 'hc-tab', text: name });
      if (name === this.plugin._settingsTab) btn.addClass('hc-tab--active');
      btn.addEventListener('click', () => {
        if (name === this.plugin._settingsTab) return;
        this.plugin._settingsTab = name;
        this.display();
      });
    }
    tabs[this.plugin._settingsTab](containerEl);
  }

  _renderDisplay(containerEl) {
    new Setting(containerEl)
      .setName('Grayscale display mode')
      .setDesc('Increases text contrast and size for e-ink displays (e.g. Boox tablets) or a phone/tablet set to grayscale — both wash out low-contrast text the same way.')
      .addToggle((toggle) => toggle
        .setValue(this.plugin.isEinkMode())
        .onChange(async (value) => {
          this.plugin.setEinkMode(value);
          this.plugin.applyEinkClass();
          // #68: colors set inline are picked at render time; repaint both views.
          this.plugin.refreshTodayView();
          this.plugin.refreshMainView();
        }));

    // #13: replaces the flat 1.1em guess from #4 with an actual adjustable
    // range — that flat bump was hard to judge by eye, either barely
    // noticeable or too much, with no room to tune it. Chromium-only (zoom):
    // works on desktop and Android, no effect on iOS/WebKit — noted in the
    // description rather than hidden, since silently doing nothing without
    // explanation reads as broken.
    new Setting(containerEl)
      .setName('Interface scale')
      .setDesc('Scales the whole interface together — text, icons, and spacing — rather than just the text. Useful on e-ink/mobile displays or a narrow desktop pane. Desktop and mobile each keep their own scale. Works on desktop and Android; has no effect on iOS, which doesn\'t support the underlying CSS property.')
      .addSlider((slider) => slider
        .setLimits(90, 150, 10)
        .setValue(uiScaleFor(this.plugin.data.settings, !!Platform.isMobile))
        .setDynamicTooltip()
        .onChange(async (value) => {
          setUiScaleFor(this.plugin.data.settings, value, !!Platform.isMobile);
          this.plugin.applyUiScale();
          await this.plugin.save();
        }));

    new Setting(containerEl)
      .setName('Status symbols')
      .setDesc('Show a symbol next to due-date notes and in the Today overview rows: clock with an exclamation mark for overdue, alarm clock for due today, clock for coming up. Works without color, so it helps on e-ink and grayscale screens. Independent of Grayscale display mode.')
      .addToggle((toggle) => toggle
        .setValue(!!this.plugin.data.settings.statusSymbols)
        .onChange(async (value) => {
          // Presence-only: absent means off.
          if (value) this.plugin.data.settings.statusSymbols = true;
          else delete this.plugin.data.settings.statusSymbols;
          this.plugin.applyEinkClass();
          await this.plugin.save();
          this.plugin.refreshMainView();
        }));

    // Presence-only: absent means on, and turning it off stores false.
    new Setting(containerEl)
      .setName('Dim finished classes and groups')
      .setDesc('Fades the Overview cards of completed or dropped classes and ended groups. Their status tag shows either way.')
      .addToggle(tg => tg
        .setValue(this.plugin.data.settings.dimFinished !== false)
        .onChange(async (on) => {
          if (on) delete this.plugin.data.settings.dimFinished;
          else this.plugin.data.settings.dimFinished = false;
          await this.plugin.save();
          this.plugin.refreshMainView();
        }));

    new Setting(containerEl)
      .setName('Due today in orange')
      .setDesc('Shows items due today in orange instead of red, so they stand apart from overdue ones. Off by default.')
      .addToggle((toggle) => toggle
        .setValue(!!this.plugin.data.settings.dueTodayOrange)
        .onChange(async (value) => {
          // Presence-only: absent means off.
          if (value) this.plugin.data.settings.dueTodayOrange = true;
          else delete this.plugin.data.settings.dueTodayOrange;
          this.plugin.applyEinkClass();
          await this.plugin.save();
          this.plugin.refreshMainView();
        }));

    // 2026-12-06 (Discussion #20): absent means Auto. Repaints both views,
    // since times show on nearly every screen.
    new Setting(containerEl)
      .setName('Time format')
      .setDesc('How times are shown and picked. Auto follows your system\'s region settings.')
      .addDropdown(dd => dd
        .addOption('auto', 'Auto')
        .addOption('12h', '12-hour (2:30 PM)')
        .addOption('24h', '24-hour (14:30)')
        .setValue(timeFormatSetting())
        .onChange(async v => {
          if (v === 'auto') delete this.plugin.data.settings.timeFormat;
          else this.plugin.data.settings.timeFormat = v;
          await this.plugin.save();
          this.plugin.refreshMainView();
        }));

    new Setting(containerEl)
      .setName('Show icons on assignment types')
      .setDesc('Shows an icon instead of the type name on assignment pills, and icons for lectures, exams and meetings where a kind word is shown. Your own types get a tag icon; pick another per type under Assignment types. Off by default.')
      .addToggle((toggle) => toggle
        .setValue(!!this.plugin.data.settings.showTypeIcons)
        .onChange(async (value) => {
          // Presence-only: absent means off.
          if (value) this.plugin.data.settings.showTypeIcons = true;
          else delete this.plugin.data.settings.showTypeIcons;
          await this.plugin.save();
          this.plugin.refreshMainView();
        }));

    new Setting(containerEl)
      .setName('Open Today when Obsidian starts')
      .setDesc('Opens Today in the right sidebar at startup. When off, open it from the ribbon icon or the command.')
      .addToggle(tg => tg
        .setValue(!this.plugin.data.settings.skipTodayOnStartup)
        .onChange(async on => {
          if (on) delete this.plugin.data.settings.skipTodayOnStartup;
          else this.plugin.data.settings.skipTodayOnStartup = true;
          await this.plugin.save();
        }));
  }

  // 1.14.0: calendar file, CSV, and backup. Keys are removed when back at
  // their default: exportFolder (root), calendarSkip (include everything),
  // calendarAutoUpdate (off).
  _renderExport(containerEl) {
    const settings = this.plugin.data.settings;
    // No "Export" heading: the tab already says it.
    new Setting(containerEl)
      .setName('Export folder')
      .setDesc('Where the calendar file, CSV files, and backups are saved. Leave blank for the top of the vault. Obsidian hides .ics, .csv, and .json files unless Settings → Files and links → Detect all file extensions is on.')
      .addText(t => {
        t.setPlaceholder('Vault root');
        t.setValue(settings.exportFolder || '');
        t.onChange(async v => {
          if (v.trim()) settings.exportFolder = v.trim();
          else delete settings.exportFolder;
          await this.plugin.save();
        });
      });

    const skip = new Set(settings.calendarSkip || []);
    const include = (name, key) => new Setting(containerEl)
      .setName(name)
      .addToggle(tg => tg.setValue(!skip.has(key)).onChange(async on => {
        if (on) skip.delete(key); else skip.add(key);
        if (skip.size) settings.calendarSkip = [...skip]; else delete settings.calendarSkip;
        await this.plugin.save();
      }));
    new Setting(containerEl)
      .setName('Calendar file')
      .setDesc('Writes "Hold Course.ics" for the current semester, to import into Google Calendar, Apple Calendar, or Outlook. Importing it again updates the same events instead of adding copies. Lectures are timed when their class has meeting days and times; items without a time are all-day. Done items are marked ✓.')
      .addButton(b => b.setButtonText('Export calendar').setCta().onClick(() => this.plugin.writeCalendar(false)));
    include('Include lectures', 'lectures');
    include('Include assignments', 'assignments');
    include('Include exams', 'exams');
    // Only once there's a group, like the calendar's Show menu (#75).
    if ((this.plugin.data.groups || []).length) {
      include('Include meetings', 'meetings')
        .setDesc('Group meetings from the semester\'s start (or today, if that\'s earlier) through its end or the next 6 months, whichever is later.')
        .setClass('hc-setting-wide-desc');
    }
    new Setting(containerEl)
      .setName('Keep the calendar file up to date')
      .setDesc('Rewrites the calendar file after every change. To subscribe instead of importing, put the export folder in a cloud drive that gives the file a public link, and subscribe to that link in your calendar app.')
      .addToggle(tg => tg.setValue(!!settings.calendarAutoUpdate).onChange(async on => {
        if (on) settings.calendarAutoUpdate = true; else delete settings.calendarAutoUpdate;
        await this.plugin.save();
        if (on) this.plugin.writeCalendar(false);
      }));

    new Setting(containerEl)
      .setName('CSV')
      .setDesc('Every lecture, assignment, and exam in all semesters, plus group meetings with a note or topic, one row each, for a spreadsheet.')
      .addButton(b => b.setButtonText('Export CSV').onClick(() => this.plugin.exportCsv()));
    new Setting(containerEl)
      .setName('Backup')
      .setDesc('All of Hold Course\'s data in one JSON file. Keep it somewhere safe. Restore replaces everything, settings included, with a backup in this vault; your current data is saved as a backup first.')
      .addButton(b => b.setButtonText('Export backup').onClick(() => this.plugin.exportBackup()))
      .addButton(b => b.setButtonText('Restore…').onClick(() => this.plugin.startRestore(() => this.display())));
    this._renderTaskSync(containerEl);
  }
  // #73 (1.16.0): the tasks note. Its options show once it's on (Principle 5).
  // Name and folder are saved when the box is left, not per keystroke, since
  // a change moves the note.
  _renderTaskSync(containerEl) {
    const settings = this.plugin.data.settings;
    new Setting(containerEl).setName('Tasks note').setHeading();
    new Setting(containerEl)
      .setName('Sync tasks to a note')
      .setDesc('Keeps a note with a checkbox for each assignment, reading, and exam in the current semester that isn\'t done. Tick one in the note and it\'s done in Hold Course, and the other way round. Items ticked today stay until tomorrow, so a mistake can be unticked. Works with the Tasks or Dataview plugin, or neither.')
      .addToggle(tg => tg.setValue(!!settings.taskSync).onChange(async on => {
        if (on) {
          await this.plugin.startTaskSync();
          this.display();
        } else {
          await this.plugin.turnOffTaskSync(() => this.display());
        }
      }));
    if (!settings.taskSync) return;

    const onLeave = (t, apply) => t.inputEl.addEventListener('change', async () => {
      await apply(t.getValue());
      this.display();
    });
    new Setting(containerEl)
      .setName('Note name')
      .setDesc('Changing it renames the note.')
      .addText(t => {
        t.setPlaceholder(TASK_SYNC_NAME_DEFAULT);
        t.setValue(settings.taskSyncName || '');
        onLeave(t, v => this.plugin.setTaskSyncLocation(v, settings.taskSyncFolder || ''));
      });
    new Setting(containerEl)
      .setName('Note folder')
      .setDesc('Leave blank for the top of the vault. Changing it moves the note.')
      .addText(t => {
        t.setPlaceholder('Vault root');
        t.setValue(settings.taskSyncFolder || '');
        onLeave(t, v => this.plugin.setTaskSyncLocation(settings.taskSyncName || '', v));
      });
    const choice = (name, desc, key, options, def) => new Setting(containerEl)
      .setName(name).setDesc(desc)
      .addDropdown(dd => {
        for (const [value, label] of Object.entries(options)) dd.addOption(value, label);
        dd.setValue(settings[key] || def);
        dd.onChange(async v => {
          if (v === def) delete settings[key]; else settings[key] = v;
          await this.plugin.save();
          this.plugin.syncTasks();
        });
      });
    choice('Group tasks by', 'Due date: Overdue, Today, Next 7 days, Later, No due date. Class: a heading for each class.', 'taskSyncGroupBy', TASK_GROUP_BY, 'due');
    choice('Task format', 'How due dates are written. Tasks: 📅 2026-11-20, which the Tasks plugin reads (and is readable without it). Dataview: [due:: 2026-11-20]. Plain: due 2026-11-20. Every format syncs the same way.', 'taskSyncFormat', TASK_FORMATS, 'tasks');
  }

  // 1.17.0: tasks from notes. Folders and tags are saved when the box is
  // left. The button and the remembered classes show once something is listed.
  _renderVaultImport(containerEl) {
    const settings = this.plugin.data.settings;
    new Setting(containerEl).setName('Tasks from notes').setHeading();
    containerEl.createEl('p', {
      cls: 'setting-item-description',
      text: 'Brings checkbox tasks from your own notes into Hold Course as assignments (type Other), with their due dates. Reads plain checkboxes and the Tasks, Dataview, and Operon formats. Each import shows a preview first, and importing again updates what came in before instead of adding copies. Your notes aren\'t changed unless you turn on ticking them below.',
    });
    const list = (name, desc, key, isTags, placeholder, multi) => new Setting(containerEl)
      .setName(name).setDesc(desc)
      .addTextArea(t => {
        t.setPlaceholder(placeholder);
        t.setValue((settings[key] || []).map(v => (isTags ? '#' + v : v)).join(multi ? '\n' : ' '));
        t.inputEl.addEventListener('change', async () => {
          const v = vaultTaskList(t.getValue(), isTags);
          if (v.length) settings[key] = v; else delete settings[key];
          await this.plugin.save();
          this.display();
        });
      });
    list('Folders', 'One per line. Every task in a note in these folders (and their subfolders) is read.', 'vaultTaskFolders', false, 'Courses/BIB 212', true);
    list('Tags', 'A task with one of these tags, or in a note with one, is read. #hc also covers #hc/bib212.', 'vaultTaskTags', true, '#hc', false);
    if (!vaultTaskOn(settings)) return;

    new Setting(containerEl)
      .setName('Import tasks')
      .setDesc('A task goes to the class whose code is on its line (#BIB212, or "BIB 212" in the text), or whose notes folder holds the note. Otherwise the preview asks, and remembers the class for that note. Current semester only.')
      .addButton(b => b.setButtonText('Import tasks…').setCta().onClick(() => this.plugin.startVaultImport(() => this.display())));
    new Setting(containerEl)
      .setName('Tick tasks in your notes too')
      .setDesc('When an imported task is marked done (or not done) in Hold Course, its checkbox in your note follows, with a done date in the line\'s own format. With the Tasks plugin on, Tasks does the ticking, so repeating tasks make their next one. A line with no ID of its own gets a ^block-id the first time, so it can always be found. A line that changed since the last import is left alone, and so is a repeating Operon task: tick that one in Operon.')
      .addToggle(tg => tg.setValue(!!settings.vaultTaskWriteBack).onChange(async on => {
        if (on) settings.vaultTaskWriteBack = true; else delete settings.vaultTaskWriteBack;
        await this.plugin.save();
      }));
    const remembered = Object.keys(settings.vaultTaskClassByNote || {}).length;
    if (remembered) {
      new Setting(containerEl)
        .setName('Remembered classes')
        .setDesc(`The class picked in the preview is remembered for ${remembered === 1 ? '1 note' : remembered + ' notes'}. Forget them to be asked again.`)
        .addButton(b => b.setButtonText('Forget').onClick(async () => {
          delete settings.vaultTaskClassByNote;
          await this.plugin.save();
          this.display();
        }));
    }
  }

  // 1.16.0: the heavy-week warning. On by default; options show while it's on.
  _renderHeavyWeeks(containerEl) {
    const settings = this.plugin.data.settings;
    const plugin = this.plugin;
    const saved = async () => { await plugin.save(); plugin.refreshMainView(); };
    new Setting(containerEl).setName('Heavy weeks').setHeading();
    new Setting(containerEl)
      .setName('Warn about heavy weeks')
      .setDesc('Looks three weeks ahead. A heavy week shows on the Overview and in the Calendar, and in the daily summary when reminders are on. Each assignment due counts 1 point and each exam more; only what isn\'t done counts.')
      .addToggle(tg => tg.setValue(heavyWeekOn(settings)).onChange(async on => {
        if (on) delete settings.heavyWeek; else settings.heavyWeek = false;
        await saved();
        this.display();
      }));
    if (!heavyWeekOn(settings)) return;
    new Setting(containerEl)
      .setName('A heavy week is')
      .setDesc('Automatic: half again your usual week this semester, and at least 5 points. Fixed: a number you choose.')
      .addDropdown(dd => {
        dd.addOption('auto', 'Automatic');
        dd.addOption('fixed', 'A fixed number');
        dd.setValue(settings.heavyWeekMode === 'fixed' ? 'fixed' : 'auto');
        dd.onChange(async v => {
          if (v === 'fixed') settings.heavyWeekMode = 'fixed'; else { delete settings.heavyWeekMode; delete settings.heavyWeekThreshold; }
          await saved();
          this.display();
        });
      });
    if (settings.heavyWeekMode === 'fixed') {
      new Setting(containerEl)
        .setName('Points for a heavy week')
        .setDesc(`A week with this many points or more is heavy. Default ${HEAVY_FIXED_DEFAULT}.`)
        .addText(t => {
          t.inputEl.type = 'number';
          t.inputEl.min = '1';
          t.setPlaceholder(String(HEAVY_FIXED_DEFAULT));
          t.setValue(settings.heavyWeekThreshold ? String(settings.heavyWeekThreshold) : '');
          t.inputEl.addEventListener('change', async () => {
            const n = parseInt(t.getValue(), 10);
            if (n > 0 && n !== HEAVY_FIXED_DEFAULT) settings.heavyWeekThreshold = n; else delete settings.heavyWeekThreshold;
            await saved();
          });
        });
    }
    new Setting(containerEl)
      .setName('An exam counts as')
      .addDropdown(dd => {
        for (const n of [1, 2, 3]) dd.addOption(String(n), `${n} point${n === 1 ? '' : 's'}`);
        dd.setValue(String(heavyExamPoints(settings)));
        dd.onChange(async v => {
          if (Number(v) === HEAVY_EXAM_DEFAULT) delete settings.heavyExamPoints; else settings.heavyExamPoints = Number(v);
          await saved();
        });
      });
  }

  // 1.16.0: reminders. Options show once it's on (Principle 5); defaults are
  // stored as absent.
  _renderReminders(containerEl) {
    const settings = this.plugin.data.settings;
    const plugin = this.plugin;
    const onOff = (name, desc, key, flip) => new Setting(containerEl)
      .setName(name).setDesc(desc)
      .addToggle(tg => tg.setValue(flip ? settings[key] !== false : !!settings[key]).onChange(async on => {
        if (flip) { if (on) delete settings[key]; else settings[key] = false; }
        else { if (on) settings[key] = true; else delete settings[key]; }
        await plugin.save();
        if (on) plugin._reminderCheck();
        this.display();
      }));
    new Setting(containerEl).setName('Reminders').setHeading();
    onOff('Show reminders', 'Obsidian notices for what\'s coming up. They show only while Obsidian is open, and on a phone only while it\'s in front. Each one shows once on each device.', 'reminders', false);
    if (!settings.reminders) return;

    onOff('Daily summary', 'Once a day, the first time Obsidian is open after the time below: what\'s on today and tomorrow, and how many assignments are overdue.', 'reminderSummary', true);
    if (reminderSummaryOn(settings)) {
      new Setting(containerEl)
        .setName('Summary time')
        .addText(t => {
          t.inputEl.type = 'time';
          t.setValue(reminderSummaryTime(settings));
          t.inputEl.addEventListener('change', async () => {
            const v = t.getValue();
            if (!/^\d{2}:\d{2}$/.test(v) || v === REMINDER_SUMMARY_DEFAULT) delete settings.reminderSummaryTime;
            else settings.reminderSummaryTime = v;
            await plugin.save();
          });
        });
    }

    onOff('Coming up', 'A notice a set time before a class, meeting, due time, or exam. It stays until you click it. Only items with a time get one; a class has a time on days with a lecture. The daily summary covers the rest.', 'reminderUpcoming', true);
    if (reminderUpcomingOn(settings)) {
      const lead = (name, group) => {
        const g = REMINDER_LEADS[group];
        new Setting(containerEl).setName(name).addDropdown(dd => {
          for (const m of g.options) dd.addOption(String(m), formatLeadMinutes(m));
          dd.setValue(String(reminderLead(settings, group)));
          dd.onChange(async v => {
            if (Number(v) === g.def) delete settings[g.key]; else settings[g.key] = Number(v);
            await plugin.save();
            plugin._reminderCheck();
          });
        });
      };
      lead('Before classes and meetings', 'class');
      lead('Before due times', 'due');
      lead('Before exams', 'exam');
      new Setting(containerEl)
        .setName('Play a sound')
        .setDesc('A short chime with each coming-up notice, at your device\'s volume. Not with the daily summary.')
        .addButton(b => b.setButtonText('Try it').onClick(() => plugin._playReminderSound()))
        .addToggle(tg => tg.setValue(!!settings.reminderSound).onChange(async on => {
          if (on) settings.reminderSound = true; else delete settings.reminderSound;
          await plugin.save();
        }));
    }

    new Setting(containerEl).setName('Remind me about').setHeading();
    const skip = new Set(settings.reminderSkip || []);
    const kind = (name, key) => new Setting(containerEl)
      .setName(name)
      .addToggle(tg => tg.setValue(!skip.has(key)).onChange(async on => {
        if (on) skip.delete(key); else skip.add(key);
        if (skip.size) settings.reminderSkip = [...skip]; else delete settings.reminderSkip;
        await plugin.save();
      }));
    kind('Classes', 'lectures');
    kind('Assignments', 'assignments');
    kind('Exams', 'exams');
    if ((plugin.data.groups || []).length) kind('Group meetings', 'meetings');
  }

  // 1.14.0 (#74): where Create note puts notes, their names, and their
  // templates. Blank settings are removed (defaults apply). The meeting
  // settings show once there's a group (#75).
  _renderNotes(containerEl) {
    const settings = this.plugin.data.settings;
    const text = (name, desc, key, placeholder) => new Setting(containerEl)
      .setName(name).setDesc(desc)
      .addText(t => {
        t.setPlaceholder(placeholder);
        t.setValue(settings[key] || '');
        t.onChange(async v => {
          if (v.trim()) settings[key] = v.trim();
          else delete settings[key];
          await this.plugin.save();
        });
      });
    const template = (name, desc, key) => {
      const s = text(name, desc, key, 'Built-in default');
      s.addButton(b => b.setButtonText('Browse').onClick(() => {
        new VaultLinkSuggestModal(this.app, async p => {
          settings[key] = p;
          await this.plugin.save();
          this.display();
        }).open();
      }));
    };
    new Setting(containerEl).setName('Notes').setHeading();
    text('Notes folder', 'Where Create note saves new notes, in a subfolder for each class or group. Leave blank for the top of the vault.', 'notesFolder', 'Vault root');
    text('Lecture note name', 'Fill-ins: {code}, {class}, {n} (lecture number), {title}, {date}.', 'lectureNoteName', NOTE_NAME_DEFAULTS.lecture);
    text('Assignment note name', 'Same fill-ins. {n} is the number of the assignment\'s lecture, if it has one.', 'assignmentNoteName', NOTE_NAME_DEFAULTS.assignment);
    template('Lecture template', 'A note to copy for new lecture notes. Hold Course fills in {{title}}, {{code}}, {{class}}, {{n}}, {{date}}, and {{professor}}, and leaves everything else, such as Templater code, as written. Leave blank for a short default with course, lecture, date, and type properties.', 'lectureTemplate');
    template('Assignment template', 'The same, for new assignment notes.', 'assignmentTemplate');
    if ((this.plugin.data.groups || []).length) {
      text('Meeting notes folder', 'Where Create note saves meeting notes, in a subfolder for each group. Leave blank to use the Notes folder.', 'meetingNotesFolder', 'Notes folder');
      text('Meeting note name', 'Fill-ins: {group}, {date}, {topic}, {class}.', 'meetingNoteName', MEETING_NOTE_NAME_DEFAULT);
      template('Meeting template', 'A note to copy for new meeting notes. Hold Course fills in {{group}}, {{date}}, {{time}}, {{where}}, {{topic}}, and {{class}}, and leaves everything else as written. Leave blank for a short default with group, date, and type properties and Agenda, Notes, and Action items headings.', 'meetingTemplate');
    }
  }

  // #44: where exported syllabi go. Absent means the vault root.
  _renderSyllabus(containerEl) {
    new Setting(containerEl).setName('Syllabus').setHeading();
    new Setting(containerEl)
      .setName('Syllabus folder')
      .setDesc('Where exported syllabi and new syllabus notes are saved. Leave blank for the top of the vault. The folder is created if it doesn\'t exist.')
      .addText(text => {
        text.setPlaceholder('Vault root');
        text.setValue(this.plugin.data.settings.syllabusFolder || '');
        text.onChange(async v => {
          if (v.trim()) this.plugin.data.settings.syllabusFolder = v.trim();
          else delete this.plugin.data.settings.syllabusFolder;
          await this.plugin.save();
        });
      });
  }

  // #67: the grading scale every class uses unless it has its own. Absent
  // means the built-in scale; Reset removes the key.
  _renderGrades(containerEl) {
    const settings = this.plugin.data.settings;
    const custom = !!normalizeGradeScale(settings.gradeScale);
    const head = new Setting(containerEl)
      .setName('Grades')
      .setDesc('The grading scale every class uses, unless a class has its own (set in its Grades tab). A letter typed as a grade counts as the middle of its range.')
      .setHeading();
    if (custom) {
      head.addButton(b => b.setButtonText('Reset to default').onClick(async () => {
        delete settings.gradeScale;
        await this.plugin.save();
        this.plugin.refreshMainView();
        this.display();
      }));
    }
    const box = containerEl.createDiv('hc-settings-scale');
    renderGradeScaleEditor(box, getGradeScale(this.plugin, null), async rows => {
      settings.gradeScale = rows;
      await this.plugin.save();
      this.plugin.refreshMainView();
      // Redraw after focus settles, then put focus back on the same field.
      setTimeout(() => {
        const ae = (containerEl.ownerDocument || document).activeElement; // 1.17.1: Settings may have its own document
        const key = ae && ae.dataset ? ae.dataset.hcFocus : null;
        this.display();
        if (key) { const el = containerEl.querySelector(`[data-hc-focus="${key}"]`); if (el) el.focus(); }
      }, 0);
    });
  }

  // #63: words per minute turns word counts into minutes for readings
  // measured in words. Absent means the default; clearing the box restores it.
  _renderReadingPace(containerEl) {
    new Setting(containerEl).setName('Reading pace').setHeading();
    new Setting(containerEl)
      .setName('Words per minute')
      .setDesc(`Used to turn word counts into minutes for readings measured in words. The default is ${DEFAULT_WORDS_PER_MINUTE}; use a lower number for dense or technical reading.`)
      .addText(text => {
        text.inputEl.type = 'number';
        text.inputEl.min = '1';
        text.setPlaceholder(String(DEFAULT_WORDS_PER_MINUTE));
        const cur = this.plugin.data.settings.wordsPerMinute;
        text.setValue(cur ? String(cur) : '');
        text.onChange(async (v) => {
          const n = parseInt(v, 10);
          if (v.trim() === '') delete this.plugin.data.settings.wordsPerMinute;
          else if (n > 0) this.plugin.data.settings.wordsPerMinute = n;
          else return;
          await this.plugin.save();
          this.plugin.refreshMainView();
        });
      });
  }

  // #62: rename/delete custom types. New ones are added from the Type menu.
  _renderAssignmentTypes(containerEl) {
    const plugin = this.plugin;
    const custom = getAssignmentTypes(plugin).filter(t => getCustomTypes(plugin).includes(t));
    new Setting(containerEl)
      .setName('Assignment types')
      .setDesc(custom.length
        ? 'Your own types. Renaming one updates every assignment that uses it.'
        : 'No custom types yet. Add one with New type… in the Type menu when adding or editing an assignment.')
      .setHeading();

    for (const type of custom) {
      const n = plugin.countAssignmentsOfType(type);
      new Setting(containerEl)
        .setName(type)
        .setDesc(`${n} assignment${n === 1 ? '' : 's'}`)
        .addText(t => {
          // Lucide icon name (lucide.dev), shown when icons are on. Empty = default.
          t.setPlaceholder(typeIconName(type, null)).setValue((plugin.data.settings.customTypeIcons || {})[type] || '');
          t.inputEl.style.width = '130px';
          t.inputEl.setAttribute('aria-label', 'Icon name (Lucide)');
          t.onChange(async (v) => {
            v = v.trim();
            const ok = !v || getIconIds().includes(v) || getIconIds().includes('lucide-' + v);
            t.inputEl.style.borderColor = ok ? '' : 'var(--text-error)';
            if (!ok) return;
            const icons = plugin.data.settings.customTypeIcons || (plugin.data.settings.customTypeIcons = {});
            if (v) icons[type] = v.replace(/^lucide-/, ''); else delete icons[type];
            await plugin.save();
            plugin.refreshMainView();
          });
        })
        .addExtraButton(b => b.setIcon('pencil').setTooltip('Rename').onClick(() => {
          new AssignmentTypeNameModal(this.app, {
            title: 'Rename type',
            value: type,
            button: 'Rename',
            onSubmit: (raw) => {
              const r = checkTypeName(plugin, raw, type);
              if (r.error) { new Notice(r.error); return false; }
              if (r.existing) { new Notice(`There's already a type called ${r.existing}.`); return false; }
              if (r.name !== type) {
                plugin.renameCustomType(type, r.name);
                plugin.save();
                plugin.refreshMainView();
              }
              this.display();
              return true;
            },
          }).open();
        }))
        .addExtraButton(b => b.setIcon('trash').setTooltip('Delete').onClick(() => {
          new DeleteAssignmentTypeModal(this.app, plugin, type, () => {
            plugin.refreshMainView();
            this.display();
          }).open();
        }));
    }
  }

  // Exam types: built-ins are named in the description; custom ones can be
  // renamed or deleted, like assignment types. New ones come from the Type
  // menu in Add/Edit exam.
  _renderExamTypes(containerEl) {
    const plugin = this.plugin;
    const custom = getExamTypes(plugin).filter(t => getCustomExamTypes(plugin).includes(t));
    new Setting(containerEl)
      .setName('Exam types')
      .setDesc('Built in: ' + EXAM_TYPES.join(', ') + ". Each type gets its own weight in a class's Grades tab. " + (custom.length
        ? 'Your own types are below. Renaming one updates every exam that uses it.'
        : 'Add your own with New type… in the Type menu when adding or editing an exam.'))
      .setHeading();

    for (const type of custom) {
      const n = plugin.countExamsOfType(type);
      new Setting(containerEl)
        .setName(type)
        .setDesc(`${n} exam${n === 1 ? '' : 's'}`)
        .addExtraButton(b => b.setIcon('pencil').setTooltip('Rename').onClick(() => {
          new AssignmentTypeNameModal(this.app, {
            title: 'Rename type',
            value: type,
            button: 'Rename',
            placeholder: TYPE_KINDS.exam.placeholder,
            onSubmit: (raw) => {
              const r = checkExamTypeName(plugin, raw, type);
              if (r.error) { new Notice(r.error); return false; }
              if (r.existing) { new Notice(`There's already a type called ${r.existing}.`); return false; }
              if (r.name !== type) {
                plugin.renameCustomExamType(type, r.name);
                plugin.save();
                plugin.refreshMainView();
              }
              this.display();
              return true;
            },
          }).open();
        }))
        .addExtraButton(b => b.setIcon('trash').setTooltip('Delete').onClick(() => {
          new DeleteAssignmentTypeModal(this.app, plugin, type, () => {
            plugin.refreshMainView();
            this.display();
          }, 'exam').open();
        }));
    }
  }
}

// #62: one small modal for naming a type, used by New type… and Rename.
// onSubmit(raw) returns true to close.
class AssignmentTypeNameModal extends Modal {
  constructor(app, { title, value, button, onSubmit, placeholder }) {
    super(app);
    this.opts = { title, value, button, onSubmit, placeholder: placeholder || TYPE_KINDS.assignment.placeholder };
    this.value = value || '';
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: this.opts.title });
    const submit = () => { if (this.opts.onSubmit(this.value)) this.close(); };
    new Setting(contentEl).setName('Name').addText(text => {
      text.setPlaceholder(this.opts.placeholder).setValue(this.value).onChange(v => this.value = v);
      text.inputEl.maxLength = MAX_TYPE_NAME;
      text.inputEl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
      setTimeout(() => { text.inputEl.focus(); text.inputEl.select(); }, 0);
    });
    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const okBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: this.opts.button });
    okBtn.addEventListener('click', submit);
  }

  onClose() { this.contentEl.empty(); }
}

class DeleteAssignmentTypeModal extends Modal {
  // kind 'exam': exams fall back to Exam and its weight goes to Exam's.
  constructor(app, plugin, type, onDelete, kind = 'assignment') {
    super(app);
    this.plugin = plugin;
    this.type = type;
    this.onDelete = onDelete;
    this.kind = kind;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Delete type' });
    const exam = this.kind === 'exam';
    const noun = exam ? 'exam' : 'assignment';
    const fallback = exam ? 'Exam' : 'Other';
    const n = exam ? this.plugin.countExamsOfType(this.type) : this.plugin.countAssignmentsOfType(this.type);
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: n
        ? `${n} ${noun}${n === 1 ? ' uses' : 's use'} ${this.type}. ${n === 1 ? 'It' : 'They'}'ll become ${fallback}.`
        : `No ${noun}s use ${this.type}.`,
    });
    // #67
    const wc = this.plugin.countClassesWeightingType(this.type);
    if (wc) {
      contentEl.createEl('p', {
        cls: 'hc-modal-body',
        text: wc === 1
          ? `One class gives ${this.type} a weight. It'll be added to that class's ${fallback} weight.`
          : `${wc} classes give ${this.type} a weight. In each, it'll be added to the ${fallback} weight.`,
      });
    }
    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const deleteBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: 'Delete type' });
    deleteBtn.addEventListener('click', async () => {
      if (exam) this.plugin.deleteCustomExamType(this.type);
      else this.plugin.deleteCustomType(this.type);
      await this.plugin.save();
      this.onDelete();
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// ─── View ─────────────────────────────────────────────────────────────────────

class HoldCourseView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    // Lets Obsidian's back/forward arrows and hotkeys move through screens.
    this.navigation = true;
    this.screen = 'dashboard';
    this.currentClassId = null;
    this.currentLectureId = null;
    this.currentAssignmentId = null;
    this.currentExamId = null;
    this.currentResourceId = null;
    this.currentGroupId = null; // #75
    this.groupOrigin = null;    // #75: 'courses' when opened from Courses
    // Which semester the current detail screens resolve against. Transient view
    // state, NOT plugin.data.currentSemesterId — deliberately a different name so
    // the two can never be confused. null = fall back to the current semester.
    this.viewedSemesterId = null;
    this.currentTab = 'Lectures';
    this.dashboardTab = 'Classes'; // #75: Overview's Classes / Groups tabs
    this.coursesTab = 'Classes';   // #75: the same tabs on Courses
    this.previousScreen = null;
    this.assignmentOrigin = null; // #56
    // #144: prev/next follow the list the detail screen was opened from.
    // _shownSeq = what the screen on display lists, in display order (set by
    // the list renderers, cleared on every render). listSeq = the sequence
    // the current detail screen steps through, adopted in navigate().
    this.listSeq = null;
    this._shownSeq = null;
    this._keepSeq = null;
    this.globalAssignFilterClassId = null;
    this.globalAssignFilterType = null;
    this.classAssignFilterType = null;
    this.libraryFilterClassId = null;
    this.coursesFilterYear = null;
    this.coursesFilterTerm = null;
    this.coursesSortKey = 'semester';
    this.coursesSortDir = 'desc';
    // Calendar session state
    this.calView = 'month';
    this.calYear = null;
    this.calMonth = null;
    this.calWeekStart = null;
    this.calFilterClassId = null;
    this.calFilterKind = null; // null='All' | 'lecture' | 'assignment' | 'exam'
    this.calFilterType = null; // ASSIGNMENT_TYPES value; only meaningful when calFilterKind === 'assignment'
    // Track open dropdown cleanup
    this._semDropEl = null;
    this._semCloseHandler = null;
    this._calPopoverEl = null;
    this._calPopoverCloseHandler = null;
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return 'Hold Course'; }
  getIcon() { return 'graduation-cap'; }

  async onOpen() {
    this.render();
    // #39: the cap in styles.css relies on measured offsets, but render()
    // only runs on navigation, so a rotation would leave portrait values in
    // place while innerHeight changed. Debounced because resize also fires
    // repeatedly during keyboard animation. Writes only the custom
    // properties and never touches .hc-root, which #34 depends on.
    // A screen shows Open note only while the note exists. Only a note on this
    // screen redraws it, so an unrelated delete can't interrupt typing.
    // Bug #3 (1.16.0): the same for a note that appears, such as one arriving
    // by sync after its link: the screen said "Note missing" until something
    // else redrew it. Renames are handled in _onVaultRename.
    this.registerEvent(this.app.vault.on('delete', (file) => {
      if (this._showsNote(file.path)) this.render(true);
    }));
    this.registerEvent(this.app.vault.on('create', (file) => {
      if (this._showsNote(file.path)) this.render(true);
    }));
    this.registerDomEvent(window, 'resize', () => {
      window.clearTimeout(this._capResizeTimer);
      this._capResizeTimer = window.setTimeout(() => this._updateContentCap(), 100);
    });
  }
  async onClose() {
    window.clearTimeout(this._capResizeTimer);
    this._closeSemDrop();
    this._closeCalPopover();
    if (this._filterDropdown) this._filterDropdown.close();
  }

  // After a backup restore the old ids may be gone: back to the Overview,
  // with nothing pointing into the old data. (1.16.0)
  resetToOverview() {
    this.screen = 'dashboard';
    this.currentClassId = this.currentLectureId = this.currentAssignmentId = null;
    this.currentExamId = this.currentResourceId = this.currentGroupId = null;
    this.viewedSemesterId = this.previousScreen = this.groupOrigin = this.assignmentOrigin = this.listSeq = null;
    this.globalAssignFilterClassId = this.libraryFilterClassId = this.calFilterClassId = null;
  }

  // ─── Obsidian view history ─────────────────────────────────────────────────

  _snapshot() {
    return {
      screen: this.screen, classId: this.currentClassId, lectureId: this.currentLectureId,
      assignmentId: this.currentAssignmentId, examId: this.currentExamId,
      resourceId: this.currentResourceId, groupId: this.currentGroupId,
      tab: this.currentTab, viewedSemesterId: this.viewedSemesterId,
      assignmentOrigin: this.assignmentOrigin, groupOrigin: this.groupOrigin, listSeq: this.listSeq,
    };
  }

  getState() { return this._snapshot(); }

  // Back/forward and restart. Applies the state without navigate(), which
  // would record a new entry and drop the forward history.
  async setState(state) {
    if (!state || !state.screen) return;
    // Notes save on blur, and a hotkey or swipe doesn't move focus first.
    const focused = (this.contentEl.ownerDocument || document).activeElement;
    if (focused && this.contentEl.contains(focused)) focused.blur();
    if (state.classId !== this.currentClassId) this.libraryFilterClassId = this.classAssignFilterType = null;
    this.screen = state.screen;
    this.currentClassId = state.classId;
    this.currentLectureId = state.lectureId;
    this.currentAssignmentId = state.assignmentId;
    this.currentExamId = state.examId;
    this.currentResourceId = state.resourceId;
    this.currentGroupId = state.groupId;
    this.currentTab = state.tab;
    this.viewedSemesterId = state.viewedSemesterId;
    this.assignmentOrigin = state.assignmentOrigin;
    this.groupOrigin = state.groupOrigin;
    this.listSeq = state.listSeq;
    this.render();
  }

  // Scroll position: Obsidian restores this after setState().
  getEphemeralState() {
    const el = this.contentEl.querySelector('.hc-content');
    return { scrollTop: el ? el.scrollTop : 0 };
  }

  setEphemeralState(state) {
    const el = this.contentEl.querySelector('.hc-content');
    if (el && state && typeof state.scrollTop === 'number') el.scrollTop = state.scrollTop;
  }

  // recordHistory, getHistoryState and history.backHistory are not in
  // obsidian.d.ts, so both users of them feature-detect.
  _recordHistory() {
    const leaf = this.leaf;
    if (leaf && typeof leaf.recordHistory === 'function' && typeof leaf.getHistoryState === 'function') {
      leaf.recordHistory(leaf.getHistoryState());
    }
  }

  // A detail screen's back button: goes back in history when there is an
  // entry, labelled with where that lands; otherwise the old fixed target.
  // Only a Hold Course entry counts: a note shown earlier in this tab would
  // take the button out of Hold Course (LiveAQuietLife, 2026-12-22).
  _bindBack(btn, label, fallback) {
    const h = this.leaf && this.leaf.history;
    const top = h && typeof h.back === 'function' && h.backHistory && h.backHistory[h.backHistory.length - 1];
    const entry = top && top.state && top.state.type === VIEW_TYPE && top.state.state && top.state.state.screen ? top : null;
    const state = entry && entry.state && entry.state.state;
    btn.createSpan({ text: (state && this._screenLabel(state)) || label });
    btn.addEventListener('click', () => (entry ? h.back() : fallback()));
  }

  _screenLabel(state) {
    const names = { dashboard: 'Overview', assignments: 'All Assignments', calendar: 'Calendar', courses: 'Courses' };
    if (names[state.screen]) return names[state.screen];
    const sems = this.plugin.data.semesters || [];
    const sem = sems.find(s => s.id === state.viewedSemesterId) || this.plugin.getCurrentSemester();
    const cls = sem && sem.classes.find(c => c.id === state.classId);
    if (!cls) return 'Back';
    if (state.screen === 'class') return classLabel(cls);
    if (state.screen === 'lecture') {
      const num = getLecturesSorted(cls).findIndex(l => l.id === state.lectureId) + 1;
      return num ? `Lecture ${num}` : classLabel(cls);
    }
    return 'Back';
  }

  // Stepping with prev/next replaces the current screen: no history entry.
  _step(...args) {
    this._noRecord = true;
    this.navigate(...args);
  }

  navigate(screen, classId = null, lectureId = null, assignmentId = null, examId = null, resourceId = null, semesterId = null, tab = null, groupId = null) {
    // Recorded before anything changes: the entry is the screen being left.
    // Not for a redirect from inside render() (that screen was never seen).
    const moves = screen !== this.screen || classId !== this.currentClassId || lectureId !== this.currentLectureId
      || assignmentId !== this.currentAssignmentId || examId !== this.currentExamId
      || resourceId !== this.currentResourceId || groupId !== this.currentGroupId;
    if (moves && !this._noRecord && !this._inRender) this._recordHistory();
    this._noRecord = false;
    // #144: stepping with prev/next keeps the sequence; opening a row adopts
    // the list on display if it holds this kind of item; anything else
    // (calendar, Today, back buttons, links) starts without one.
    if (this._keepSeq) {
      this.listSeq = this._keepSeq;
    } else if (this._shownSeq && this._shownSeq.kind === screen) {
      this.listSeq = this._shownSeq;
    } else {
      this.listSeq = null;
    }
    this._keepSeq = null;
    // Which semester the detail screens resolve against. Deliberately gated on
    // classId alone, NOT on screen === 'class': the calendar and the Today
    // sidebar navigate straight to 'lecture'/'assignment' without ever passing
    // through a class screen, so a screen-gated reset would let a stale id from
    // an earlier Courses click survive and resolve the wrong semester.
    // Same class = staying inside one class's subtree (back, prev/next, tabs),
    // where call sites pass cls.id straight back in and never carry the
    // semester — so the value must persist untouched. Different class = a real
    // context change; take whatever was passed, or null to fall back.
    if (classId !== this.currentClassId) {
      this.viewedSemesterId = semesterId;
    }
    // Reset tab and library filter when moving to a different class.
    // #22: a caller can request a specific landing tab (e.g. the class
    // card's "Next assignment due" block landing on Assignments/Readings
    // instead of the Lectures default) via the trailing `tab` param — this
    // only applies on the actual different-class reset branch, so callers
    // that stay within the same class and never pass `tab` are unaffected.
    if (screen === 'class' && classId !== this.currentClassId) {
      this.currentTab = tab || 'Lectures';
      this.libraryFilterClassId = null;
      this.classAssignFilterType = null;
    }
    // #56: where the assignment detail screen was opened from, captured on
    // entry and kept through prev/next. previousScreen alone can't do this:
    // stepping assignment → assignment overwrote it with 'assignment', and
    // currentLectureId changed to the new item's lecture, so Back fell
    // through to the class. A jump to another class's assignment (Today
    // sidebar) starts fresh, since the old origin belongs to the other class.
    if (screen === 'assignment') {
      const stepping = this.screen === 'assignment' && classId === this.currentClassId;
      if (!stepping) {
        this.assignmentOrigin = {
          screen: this.screen === 'assignment' ? null : this.screen,
          lectureId: this.screen === 'lecture' ? this.currentLectureId : null,
        };
      }
    }
    this.previousScreen = this.screen;
    this.screen = screen;
    this.currentClassId = classId;
    this.currentLectureId = lectureId;
    this.currentAssignmentId = assignmentId;
    this.currentExamId = examId;
    this.currentResourceId = resourceId;
    this.currentGroupId = groupId;
    this.render();
  }

  // #32: Obsidian saves a tab's getState() only on layout changes, and moving
  // between screens or tabs isn't one, so a restart reopened the screen the
  // tab started on. render() asks for a save; Obsidian debounces it.
  // (LiveAQuietLife, 2026-12-22)
  _saveLayoutSoon() {
    const ws = this.app && this.app.workspace;
    if (ws && typeof ws.requestSaveLayout === 'function') ws.requestSaveLayout();
  }

  // #144: the list on display, for rows opened from it. items are
  // { classId, lectureId, id } in display order.
  _showSeq(kind, items) {
    this._shownSeq = { kind, items };
  }

  // Neighbours of the current item in the list it was opened from, or null
  // (caller falls back to the old class-wide order).
  _seqNeighbours(kind, id) {
    const seq = this.listSeq;
    if (!seq || seq.kind !== kind) return null;
    const index = seq.items.findIndex(it => it.id === id);
    if (index === -1) return null;
    return { seq, index, total: seq.items.length, prev: seq.items[index - 1] || null, next: seq.items[index + 1] || null };
  }

  // prev/next click: same sequence, different item.
  _stepInSeq(seq, screen, item) {
    this._keepSeq = seq;
    this._noRecord = true;
    if (screen === 'lecture') this.navigate('lecture', item.classId, item.id);
    else if (screen === 'exam') this.navigate('exam', item.classId, null, null, item.id);
    else this.navigate('assignment', item.classId, item.lectureId || null, item.id);
  }

  // #75: groups live outside semesters, so the group page passes no class and
  // no semester, and the class reset above clears any Courses context.
  navigateToGroup(groupId, origin = null) {
    this.groupOrigin = origin;
    this.navigate('group', null, null, null, null, null, null, null, groupId);
  }

  // The semester the detail screens resolve against. Falls back to the current
  // semester whenever no transient id is set, which is every route except a
  // click through from Courses. Detail renderers use this; genuinely
  // current-semester surfaces (dashboard, assignments, calendar, Today) call
  // plugin.getCurrentSemester() directly and should keep doing so.
  _getViewedSemester() {
    if (this.viewedSemesterId) {
      const sem = (this.plugin.data.semesters || []).find(s => s.id === this.viewedSemesterId);
      if (sem) return sem;
    }
    return this.plugin.getCurrentSemester();
  }

  // Whether the current screen shows a link to this path.
  _showsNote(path) {
    if (this.screen === 'group') {
      const group = this.plugin.findGroup(this.currentGroupId);
      let shown = false;
      forEachGroupMeeting(group, m => { if (m.note === path) shown = true; });
      return shown;
    }
    const sem = this._getViewedSemester();
    if (!sem) return false;
    if (this.screen === 'resource') {
      return (sem.resources || []).some(r => r.id === this.currentResourceId && r.vaultLink === path);
    }
    if (!['class', 'lecture', 'assignment'].includes(this.screen)) return false;
    const cls = (sem.classes || []).find(c => c.id === this.currentClassId);
    if (!cls) return false;
    return (cls.lectures || []).some(l => lectureNotePaths(l).includes(path))
      || this.plugin._allClassAssignments(cls).some(a => a.linkedNote === path);
  }

  // The note field on the lecture and assignment screens. opts: getPath,
  // setPath(p), placeholder, create(onLinked), onChange (optional).
  // #8: once a note is linked, the filename shows as read-only text, not an
  // input: an unrelated edit there would silently save a folder-less path over
  // the real one. Browse, Create note, and Remove are the only ways to change it.
  _renderNoteField(section, opts) {
    const draw = () => {
      section.empty();
      const path = opts.getPath() || '';
      const missing = this.plugin.noteIsMissing(path);
      const set = (p) => {
        opts.setPath(p);
        this.plugin.save();
        draw();
        if (opts.onChange) opts.onChange();
      };

      const row = section.createDiv('hc-assign-note-row');
      const textWrap = row.createDiv('hc-assign-note-input-wrap');
      if (missing) {
        textWrap.createDiv({ cls: 'hc-assign-link-display hc-note-missing', text: missingNoteText(path) });
      } else if (path) {
        textWrap.createDiv({ cls: 'hc-assign-link-display', text: path.split('/').pop() });
      } else {
        const input = textWrap.createEl('input', { cls: 'hc-assign-link-input', type: 'text' });
        input.placeholder = opts.placeholder;
        input.value = path;
        // Bug #1 (1.15.0 review): leaving the box unchanged must not redraw.
        // blur fires on mousedown, so a redraw here replaced Browse or Create
        // note under the pointer and that first click was lost.
        input.addEventListener('blur', () => {
          const typed = input.value.trim();
          if (typed === path) return;
          set(typed);
        });
      }

      const browseBtn = row.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Browse' });
      browseBtn.addEventListener('click', () => {
        new VaultLinkSuggestModal(this.app, (selectedPath) => set(selectedPath)).open();
      });

      if (path && !missing) {
        const openBtn = row.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Open note' });
        openBtn.addEventListener('click', () => {
          const file = this.app.vault.getAbstractFileByPath(path);
          if (file) this.plugin.openNoteLink(path);
          else { new Notice('Note not found in vault.'); draw(); }
        });
      }
      if (!path || missing) {
        const createBtn = row.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Create note' });
        createBtn.addEventListener('click', () => {
          opts.create(async (p) => {
            opts.setPath(p);
            await this.plugin.save();
            draw();
            if (opts.onChange) opts.onChange();
          });
        });
      }
      if (path) {
        const removeBtn = row.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Remove' });
        removeBtn.addEventListener('click', () => set(''));
      }
    };
    draw();
  }

  navigateTab(tab) {
    this.currentTab = tab;
    this.render();
  }

  // #37: contentEl.empty() below rebuilds .hc-content as a new DOM node,
  // which starts at scrollTop 0 — so any plain render() reset a long list
  // to the top even when one row changed. preserveScroll captures the old
  // node's position and reapplies it. Off by default: navigation is a real
  // screen change where landing at the top is correct. In-place refreshes
  // (status/sort/hide-done toggles) opt in. Filter changes deliberately do
  // not — a different set of items reads correctly from the top.
  render(preserveScroll = false) {
    const outer = this._inRender;
    this._inRender = true;
    try { this._renderScreen(preserveScroll); } finally { this._inRender = outer; }
    // Every redraw, so class-page tab switches and filters reach a restart too.
    if (!outer) this._saveLayoutSoon();
  }

  _renderScreen(preserveScroll) {
    const oldContent = preserveScroll ? this.contentEl.querySelector('.hc-content') : null;
    const savedScroll = oldContent ? oldContent.scrollTop : 0;

    this._closeSemDrop();
    this._closeCalPopover();
    if (this._filterDropdown) this._filterDropdown.close();

    this._shownSeq = null;
    this.contentEl.empty();
    // #40: contentEl (view-content) can carry leftover scrollTop from
    // whatever was scrolled previously — it has no intentional scroll state
    // of its own; only .hc-content's scroll is ever preserved (see
    // preserveScroll above). Left uncorrected, that offset shifts
    // .hc-root's measured top and intermittently masks #39.
    this.contentEl.scrollTop = 0;
    const root = this.contentEl.createDiv('hc-root');

    this._renderToolbar(root);

    const content = root.createDiv('hc-content');

    switch (this.screen) {
      case 'dashboard':    this._renderDashboard(content); break;
      case 'class':        this._renderClassView(content); break;
      case 'lecture':      this._renderLectureDetail(content); break;
      case 'assignment':   this._renderAssignmentDetail(content); break;
      case 'exam':         this._renderExamDetail(content); break;
      case 'resource':     this._renderResourceDetail(content); break;
      case 'group':        this._renderGroupPage(content); break;
      case 'assignments':  this._renderAssignmentsView(content); break;
      case 'calendar':     this._renderCalendarView(content); break;
      case 'courses':      this._renderCoursesView(content); break;
      default:             this._renderDashboard(content);
    }

    if (preserveScroll) content.scrollTop = savedScroll;
    this._updateContentCap();
  }

  // #39: .hc-root keeps height:100dvh but starts below Obsidian's view
  // header, so its bottom lands ~101px past the fold and .hc-content
  // inherits that. Scroll range is not the problem — the container is
  // already at its scroll maximum with content still off-screen. The cap
  // in styles.css fixes it; these offsets vary (the toolbar wraps to
  // different heights), so they are measured rather than hardcoded.
  // Applied to .hc-content ONLY. An earlier attempt put a measured calc on
  // .hc-root's height and broke #34, which needs that rule to stay exactly
  // height:100dvh. Do not move this onto .hc-root.
  _updateContentCap() {
    const root = this.contentEl.querySelector('.hc-root');
    if (!root) return;
    const toolbar = root.querySelector('.hc-toolbar');
    const rootTop = Math.max(0, Math.round(root.getBoundingClientRect().top));
    const toolbarH = toolbar ? Math.round(toolbar.getBoundingClientRect().height) : 0;
    document.body.style.setProperty('--hc-root-top', `${rootTop}px`);
    document.body.style.setProperty('--hc-toolbar-h', `${toolbarH}px`);

    // Obsidian's mobile navbar is position: fixed, so it is outside normal
    // flow and 100dvh counts the band it covers as usable space - content
    // scrolled into it is drawn underneath and unreachable. Measure from
    // the navbar's top to the bottom of the viewport rather than using its
    // height: it floats above the device gesture area, so the dead strip is
    // taller than the bar itself (measured 98px against a 52px bar).
    const navbar = document.querySelector('.mobile-navbar');
    let navH = 0;
    if (navbar) {
      const nr = navbar.getBoundingClientRect();
      if (nr.height > 0) navH = Math.max(0, Math.round(window.innerHeight - nr.top));
    }
    document.body.style.setProperty('--hc-navbar-h', `${navH}px`);
  }

  // ─── Toolbar ──────────────────────────────────────────────────────────────

  _renderToolbar(root) {
    const toolbar = root.createDiv('hc-toolbar');

    // Logo
    const logo = toolbar.createDiv('hc-logo');
    logo.createSpan({ text: 'Hold' });
    logo.createSpan({ cls: 'hc-logo-accent', text: 'Course' });

    // Breadcrumb
    const bc = toolbar.createDiv('hc-breadcrumb');
    this._renderBreadcrumb(bc);

    // Nav buttons
    const nav = toolbar.createDiv('hc-nav');
    const navItems = [
      { screen: 'dashboard',   icon: 'layout-grid', label: 'Overview' },
      { screen: 'assignments', icon: 'list',         label: 'Assignments' },
      { screen: 'calendar',    icon: 'calendar',     label: 'Calendar' },
      { screen: 'courses',     icon: 'graduation-cap', label: 'Courses' },
    ];

    for (const item of navItems) {
      const btn = nav.createEl('button', { cls: 'hc-nav-btn' });
      if (this.screen === item.screen) btn.addClass('hc-nav-btn--active');
      const iconSpan = btn.createSpan({ cls: 'hc-nav-icon' });
      setIcon(iconSpan, item.icon);
      btn.createSpan({ text: item.label });
      btn.addEventListener('click', () => this.navigate(item.screen));
    }

    // 1.18.0: a small search box, last so Overview stays first; opens the
    // Search dialog.
    const search = nav.createEl('button', { cls: 'hc-search-box' });
    search.setAttribute('aria-label', 'Search');
    setIcon(search.createSpan({ cls: 'hc-nav-icon' }), 'search');
    search.createSpan({ cls: 'hc-search-box-text', text: 'Search' });
    search.addEventListener('click', () => this.plugin.openSearch());
  }

  _renderBreadcrumb(bc) {
    // #75: Overview › Group name. No semester segment: a group isn't in one.
    if (this.screen === 'group') {
      const group = this.plugin.findGroup(this.currentGroupId);
      if (!group) return;
      const fromCourses = this.groupOrigin === 'courses';
      const root = bc.createEl('button', { cls: 'hc-bc-link', text: fromCourses ? 'Courses' : 'Overview' });
      root.addEventListener('click', () => this.navigate(fromCourses ? 'courses' : 'dashboard'));
      bc.createSpan({ cls: 'hc-bc-sep', text: '›' });
      const span = bc.createSpan({ cls: 'hc-bc-current', text: group.name });
      span.style.color = accentText(getColor(group.colorIndex));
      span.style.fontWeight = '500';
      span.style.fontSize = '12px';
      return;
    }

    const sem = this._getViewedSemester();
    if (!sem || ['dashboard', 'assignments', 'calendar', 'courses'].includes(this.screen)) return;

    // The root names the route you actually took. viewedSemesterId is set only by
    // a click through from Courses, so its presence *is* "you came from Courses" —
    // read as state, not history, which is why it survives drilling down and does
    // not need a second field to track it.
    const fromCourses = !!this.viewedSemesterId;
    const rootLabel = fromCourses ? 'Courses' : 'Overview';
    const ovBtn = bc.createEl('button', { cls: 'hc-bc-link', text: rootLabel });
    ovBtn.addEventListener('click', () => this.navigate(fromCourses ? 'courses' : 'dashboard'));

    // Semester, always — never conditionally. The switcher is drawn only on the
    // dashboard, so on a detail screen this is the one place the term appears. A
    // segment that came and went would mean "whatever the switcher said last time
    // you were on Overview", which is a memory task rather than a reading task.
    // Plain text: there is nowhere sensible for it to navigate.
    bc.createSpan({ cls: 'hc-bc-sep', text: '›' });
    bc.createSpan({ cls: 'hc-bc-sem', text: sem.name });

    if (this.screen === 'class' && this.currentClassId) {
      const cls = sem.classes.find(c => c.id === this.currentClassId);
      if (cls) {
        bc.createSpan({ cls: 'hc-bc-sep', text: '›' });
        const span = bc.createSpan({ cls: 'hc-bc-current', text: classLabel(cls) });
        span.style.color = accentText(getColor(cls.colorIndex));
        span.style.fontWeight = '500';
        span.style.fontSize = '12px';
      }
    }

    if (this.screen === 'lecture' && this.currentClassId && this.currentLectureId) {
      const cls = sem.classes.find(c => c.id === this.currentClassId);
      if (cls) {
        bc.createSpan({ cls: 'hc-bc-sep', text: '›' });
        const clsBtn = bc.createEl('button', { cls: 'hc-bc-link', text: classLabel(cls) });
        clsBtn.style.color = accentText(getColor(cls.colorIndex));
        clsBtn.style.fontWeight = '500';
        clsBtn.addEventListener('click', () => this.navigate('class', cls.id));

        const sorted = getLecturesSorted(cls);
        const idx = sorted.findIndex(l => l.id === this.currentLectureId);
        if (idx !== -1) {
          bc.createSpan({ cls: 'hc-bc-sep', text: '›' });
          bc.createSpan({ cls: 'hc-bc-link', text: `Lecture ${idx + 1}` });
        }
      }
    }

    if (this.screen === 'assignment' && this.currentClassId && this.currentAssignmentId) {
      const cls = sem.classes.find(c => c.id === this.currentClassId);
      if (cls) {
        // #9: land back on Readings, not Assignments, for a Reading item —
        // it doesn't live in the Assignments list anymore.
        const bcResult = this.plugin.findAssignment(sem.id, cls.id, this.currentAssignmentId);
        const bcIsReading = !!(bcResult && bcResult.assignment && bcResult.assignment.type === 'Reading');
        bc.createSpan({ cls: 'hc-bc-sep', text: '›' });
        const clsBtn = bc.createEl('button', { cls: 'hc-bc-link', text: classLabel(cls) });
        clsBtn.style.color = accentText(getColor(cls.colorIndex));
        clsBtn.style.fontWeight = '500';
        clsBtn.addEventListener('click', () => {
          this.currentTab = bcIsReading ? 'Readings' : 'Assignments';
          this.navigate('class', cls.id);
        });
        bc.createSpan({ cls: 'hc-bc-sep', text: '›' });
        bc.createSpan({ cls: 'hc-bc-link', text: 'Assignment' });
      }
    }

    if (this.screen === 'exam' && this.currentClassId && this.currentExamId) {
      const cls = sem.classes.find(c => c.id === this.currentClassId);
      if (cls) {
        bc.createSpan({ cls: 'hc-bc-sep', text: '›' });
        const clsBtn = bc.createEl('button', { cls: 'hc-bc-link', text: classLabel(cls) });
        clsBtn.style.color = accentText(getColor(cls.colorIndex));
        clsBtn.style.fontWeight = '500';
        clsBtn.addEventListener('click', () => {
          this.currentTab = 'Exams';
          this.navigate('class', cls.id);
        });
        bc.createSpan({ cls: 'hc-bc-sep', text: '›' });
        bc.createSpan({ cls: 'hc-bc-link', text: 'Exam' });
      }
    }

    if (this.screen === 'resource' && this.currentClassId && this.currentResourceId) {
      const cls = sem.classes.find(c => c.id === this.currentClassId);
      if (cls) {
        bc.createSpan({ cls: 'hc-bc-sep', text: '›' });
        const clsBtn = bc.createEl('button', { cls: 'hc-bc-link', text: classLabel(cls) });
        clsBtn.style.color = accentText(getColor(cls.colorIndex));
        clsBtn.style.fontWeight = '500';
        clsBtn.addEventListener('click', () => {
          this.currentTab = 'Library';
          this.navigate('class', cls.id);
        });
        bc.createSpan({ cls: 'hc-bc-sep', text: '›' });
        bc.createSpan({ cls: 'hc-bc-link', text: 'Resource' });
      }
    }
  }

  // ─── Dashboard ────────────────────────────────────────────────────────────

  _renderDashboard(content) {
    const sem = this.plugin.getCurrentSemester();

    // Header row
    const header = content.createDiv('hc-dash-header');
    const titleWrap = header.createDiv('hc-dash-title-wrap');

    // Semester switcher
    const semWrap = titleWrap.createDiv('hc-sem-wrap');
    const semBtn = semWrap.createEl('button', { cls: 'hc-sem-btn' });
    semBtn.createSpan({ cls: 'hc-sem-btn-text', text: sem ? sem.name : 'No semester' });
    const chevronSpan = semBtn.createSpan({ cls: 'hc-sem-chevron' });
    setIcon(chevronSpan, 'chevron-down');

    // Stats subtitle
    if (sem) {
      const cls = sem.classes;
      const parts = [`${cls.length} ${cls.length === 1 ? 'class' : 'classes'}`];
      titleWrap.createDiv({ cls: 'hc-dash-subtitle', text: parts.join(' · ') });
    }

    // Semester dropdown logic
    semBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this._semDropEl) { this._closeSemDrop(); return; }

      const drop = semWrap.createDiv('hc-sem-drop');
      this._semDropEl = drop;

      // Chronological, oldest at top — you read down through time. Previously
      // this was creation order, which put a semester wherever you happened to
      // add it. Undated semesters fall to the bottom.
      const switcherSems = [...this.plugin.visibleSemesters()]
        .sort((a, b) => compareSemestersByTimeline(a, b, 1));
      for (const s of switcherSems) {
        const item = drop.createDiv('hc-sem-drop-item');
        if (s.id === sem?.id) item.addClass('hc-sem-drop-item--active');
        const iconSpan = item.createSpan({ cls: 'hc-sem-drop-icon' });
        if (s.id === sem?.id) setIcon(iconSpan, 'check');
        item.createSpan({ text: s.name });
        item.addEventListener('click', () => {
          this.plugin.setCurrentSemester(s.id);
          this.plugin.save();
          this._closeSemDrop();
          this.render();
        });
      }

      drop.createDiv('hc-sem-drop-divider');

      const newItem = drop.createDiv('hc-sem-drop-item');
      const plusSpan = newItem.createSpan({ cls: 'hc-sem-drop-icon' });
      setIcon(plusSpan, 'plus');
      newItem.createSpan({ text: 'New semester' });
      newItem.addEventListener('click', () => {
        this._closeSemDrop();
        new AddSemesterModal(this.app, this.plugin, () => {
          this.plugin.save();
          this.render();
        }).open();
      });

      // Appears only when there is something to show. A permanent entry here would
      // advertise a state you are not in.
      const removedCount = this.plugin.removedSemesters().length;
      if (removedCount > 0) {
        const showRemovedItem = drop.createDiv('hc-sem-drop-item');
        const eyeSpan = showRemovedItem.createSpan({ cls: 'hc-sem-drop-icon' });
        setIcon(eyeSpan, 'eye');
        showRemovedItem.createSpan({ text: 'Show removed semesters' });
        showRemovedItem.addEventListener('click', () => {
          this._closeSemDrop();
          new RemovedSemestersModal(this.app, this.plugin, () => {
            this.plugin.save();
            this.render();
          }).open();
        });
      }

      if (sem) {
        drop.createDiv('hc-sem-drop-divider');

        const renameItem = drop.createDiv('hc-sem-drop-item');
        const renameIcon = renameItem.createSpan({ cls: 'hc-sem-drop-icon' });
        setIcon(renameIcon, 'pencil');
        renameItem.createSpan({ text: 'Edit semester' });
        renameItem.addEventListener('click', () => {
          this._closeSemDrop();
          new EditSemesterModal(this.app, this.plugin, sem, () => {
            this.plugin.save();
            this.render();
          }).open();
        });

        // Only when there is somewhere to land. Hiding the last visible semester
        // would leave the switcher naming nothing.
        if (this.plugin.visibleSemesters().length > 1) {
          const removeItem = drop.createDiv('hc-sem-drop-item');
          const removeIcon = removeItem.createSpan({ cls: 'hc-sem-drop-icon' });
          setIcon(removeIcon, 'eye-off');
          removeItem.createSpan({ text: 'Remove from list' });
          removeItem.addEventListener('click', () => {
            this._closeSemDrop();
            const commit = () => {
              const name = sem.name;
              if (this.plugin.removeSemesterFromList(sem.id)) {
                this.plugin.save();
                this.render();
                new Notice(`"${name}" removed from the switcher. Its classes are still in Courses.`);
              }
            };
            // Light explainer, once. It is reversible, so it does not need to
            // frighten anyone — after the first time the action just happens.
            if (this.plugin.data.seenRemoveExplainer) {
              commit();
            } else {
              new RemoveSemesterModal(this.app, this.plugin, sem, () => {
                this.plugin.data.seenRemoveExplainer = true;
                commit();
              }).open();
            }
          });
        }

        const deleteItem = drop.createDiv('hc-sem-drop-item hc-sem-drop-item--danger');
        const deleteIcon = deleteItem.createSpan({ cls: 'hc-sem-drop-icon' });
        setIcon(deleteIcon, 'trash-2');
        deleteItem.createSpan({ text: 'Delete semester' });
        deleteItem.addEventListener('click', () => {
          this._closeSemDrop();
          new DeleteSemesterModal(this.app, this.plugin, sem, () => {
            this.plugin.save();
            this.render();
          }).open();
        });
      }

      this._semCloseHandler = (ev) => {
        if (!semWrap.contains(ev.target)) this._closeSemDrop();
      };
      setTimeout(() => document.addEventListener('click', this._semCloseHandler, true), 0);
    });

    // Add class and Add group (#75). The pair wraps on a phone.
    const actions = header.createDiv('hc-dash-actions');
    const addBtn = actions.createEl('button', { cls: 'hc-btn' });
    const addIcon = addBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(addIcon, 'plus');
    addBtn.createSpan({ text: 'Add class' });
    addBtn.addEventListener('click', () => {
      this.plugin.withSemester(NO_SEMESTER_CLASS_INTRO, (s) => {
        new AddClassModal(this.app, this.plugin, s.id, () => {
          this.dashboardTab = 'Classes';
          this.plugin.save();
          this.render();
        }).open();
      });
    });
    const groupBtn = actions.createEl('button', { cls: 'hc-btn' });
    setIcon(groupBtn.createSpan({ cls: 'hc-btn-icon' }), 'users');
    groupBtn.createSpan({ text: 'Add group' });
    groupBtn.addEventListener('click', () => {
      this.plugin.withSemester(NO_SEMESTER_GROUP_INTRO, (s) => {
        new GroupModal(this.app, this.plugin, s, null, (group) => {
          this.plugin.save();
          this._showAddedGroup(group, s);
        }).open();
      });
    });

    // Empty state — no semester
    if (!sem) {
      this._renderCreateSemester(content);
      return;
    }

    // 1.16.0: the next heavy week, above the Today strip
    if (sem === this.plugin.getCurrentSemester()) this._renderHeavyBanner(content);

    // Today strip
    this._renderTodayStrip(content, sem);

    // #75: Classes and Groups are tabs, and the tabs appear only once there's a
    // group to show (Principle 5). A semester with no groups shows Classes under
    // its plain label, as it always did. dashboardTab stays as chosen, so a
    // semester without groups doesn't lose the choice for the next one.
    const today = getTodayISO();
    const groups = groupsForSemester(this.plugin.data.groups, sem, today);
    if (groups.length) {
      const tab = this.dashboardTab === 'Groups' ? 'Groups' : 'Classes';
      this._renderClassGroupTabs(content, tab, (name) => { this.dashboardTab = name; });
      if (tab === 'Groups') {
        this._renderGroupGrid(content, groups, today);
        return;
      }
    }

    // Classes section
    const section = content.createDiv('hc-section');
    if (!groups.length) section.createDiv({ cls: 'hc-section-label', text: 'Classes' });

    if (sem.classes.length === 0) {
      const empty = section.createDiv('hc-empty');
      empty.createDiv({ cls: 'hc-empty-text', text: 'No classes yet. Add your first class above.' });
    } else {
      const grid = section.createDiv('hc-class-grid');
      for (const cls of sem.classes) {
        this._renderClassCard(grid, cls, sem.id);
      }
    }
  }

  // The empty state of every screen that can't draw without a semester.
  _renderCreateSemester(content) {
    const empty = content.createDiv('hc-empty');
    empty.createDiv({ cls: 'hc-empty-text', text: 'Create a semester to get started.' });
    const btn = empty.createEl('button', { cls: 'hc-btn', text: 'Create semester' });
    btn.addEventListener('click', () => {
      new AddSemesterModal(this.app, this.plugin, () => {
        this.plugin.save();
        this.render();
      }).open();
    });
  }

  // #75: after Add group, land on the tab that shows it. A group that has
  // already ended, outside this semester's dates, wouldn't show there, so open
  // its page instead.
  _showAddedGroup(group, sem) {
    this.dashboardTab = 'Groups';
    if (groupsForSemester([group], sem, getTodayISO()).length) this.render();
    else this.navigateToGroup(group.id);
  }

  // #75: the Classes | Groups tabs, on the Overview and Courses.
  _renderClassGroupTabs(content, tab, onPick) {
    const tabRow = content.createDiv('hc-tab-row hc-dash-tabs');
    for (const name of ['Classes', 'Groups']) {
      const btn = tabRow.createEl('button', { cls: 'hc-tab', text: name });
      if (name === tab) btn.addClass('hc-tab--active');
      btn.addEventListener('click', () => {
        if (name === tab) return;
        onPick(name);
        this.render(true);
      });
    }
  }

  // #75: the Groups tab. Running groups first; an ended one stays visible
  // during its term.
  _renderGroupGrid(content, groups, today) {
    const section = content.createDiv('hc-section');
    // A list under a semester's name that isn't that semester's needs saying.
    const info = section.createDiv('hc-groups-info');
    setIcon(info.createSpan({ cls: 'hc-inline-icon' }), 'info');
    info.createSpan({ text: "Groups aren't part of a semester. This list shows every group that hasn't ended, plus ended groups that ran during this term. All groups are on Courses." });
    const grid = section.createDiv('hc-class-grid');
    const ordered = [...groups].sort((a, b) => Number(isGroupEnded(a, today)) - Number(isGroupEnded(b, today)));
    for (const group of ordered) this._renderGroupCard(grid, group, today);
  }

  _renderGroupCard(container, group, today) {
    const color = getColor(group.colorIndex);
    const ended = isGroupEnded(group, today);
    const card = container.createDiv('hc-class-card hc-group-card');
    if (ended && this.plugin.data.settings.dimFinished !== false) card.addClass('hc-class-card--finished');
    card.createDiv('hc-class-bar').style.background = accentFill(color);
    const body = card.createDiv('hc-class-body');

    const nameRow = body.createDiv('hc-class-name-row');
    nameRow.createSpan({ cls: 'hc-class-name', text: group.name });
    const endTag = groupEndTag(group, today);
    if (endTag) nameRow.createSpan({ cls: 'hc-class-status-tag', text: endTag });

    const schedule = groupScheduleLine(group);
    const linked = this.plugin.findClassAnywhere(group.classId);
    if (schedule || linked) {
      const days = body.createDiv('hc-class-days');
      if (schedule) days.createSpan({ cls: 'hc-group-schedule', text: schedule });
      if (linked) days.createSpan({ cls: 'hc-day-chip', text: classLabel(linked.cls) }).style.color = accentText(getColor(linked.cls.colorIndex));
    }

    // How long it runs, so a card answers that without opening the group.
    const run = groupRunLabel(group);
    if (group.where || run) {
      const scheduleRow = body.createDiv('hc-class-schedule-row');
      if (group.where) this._renderGroupWhere(scheduleRow, group, 'hc-class-schedule-item');
      if (run) {
        const runItem = scheduleRow.createDiv('hc-class-schedule-item');
        setIcon(runItem.createSpan({ cls: 'hc-inline-icon' }), 'calendar');
        runItem.createSpan({ cls: 'hc-group-run', text: run });
      }
    }

    body.createDiv('hc-class-divider');
    const next = ended ? null : getNextGroupMeeting(group, today);
    body.createDiv({ cls: 'hc-class-next-label', text: next ? 'Next meeting' : 'No meetings coming up' });
    body.createDiv({ cls: 'hc-class-next-title', text: next ? groupMeetingWhen(next) : '—' });
    if (next && next.topic) body.createDiv({ cls: 'hc-class-next-due hc-group-topic', text: next.topic });

    card.addEventListener('click', () => this.navigateToGroup(group.id));
  }

  // Where, on a card or the page header. The link doesn't trigger the card.
  _renderGroupWhere(container, group, itemCls) {
    const { text, url } = parseGroupWhere(group.where);
    if (text) {
      const item = container.createDiv(itemCls);
      setIcon(item.createSpan({ cls: 'hc-inline-icon' }), 'map-pin');
      item.createSpan({ text });
    }
    if (url) {
      const item = container.createDiv(itemCls);
      setIcon(item.createSpan({ cls: 'hc-inline-icon' }), 'video');
      const link = item.createEl('a', { text: 'Meeting link', href: url });
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      link.addEventListener('click', e => e.stopPropagation());
    }
  }

  // A class page's header: one line per group that points at the class.
  _renderStudyGroupLines(meta, cls, color) {
    const today = getTodayISO();
    for (const group of (this.plugin.data.groups || []).filter(g => g.classId === cls.id)) {
      const item = meta.createDiv('hc-class-meta-item');
      const icon = item.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'users');
      icon.style.color = accentText(color);
      const link = item.createEl('button', { cls: 'hc-group-class-link', text: studyGroupLine(group, today) });
      link.style.color = accentText(color);
      link.addEventListener('click', () => this.navigateToGroup(group.id));
    }
  }

  // ─── Group page (#75) ─────────────────────────────────────────────────────

  _renderGroupPage(content) {
    const group = this.plugin.findGroup(this.currentGroupId);
    if (!group) { this.navigate('dashboard'); return; }
    const today = getTodayISO();
    const color = getColor(group.colorIndex);

    const header = content.createDiv('hc-class-header');
    const topRow = header.createDiv('hc-class-header-code-row');
    topRow.createDiv('hc-class-header-accent').style.background = accentFill(color);
    topRow.createSpan({ cls: 'hc-class-header-code', text: 'Group' }).style.color = accentText(color);

    const actions = topRow.createDiv('hc-group-actions');
    const addBtn = actions.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    setIcon(addBtn.createSpan({ cls: 'hc-btn-icon' }), 'plus');
    addBtn.createSpan({ text: 'Add meeting' });
    addBtn.addEventListener('click', () => {
      new GroupMeetingModal(this.app, group, null, '', (date, topic) => {
        addGroupMeeting(group, date, topic);
        this._saveAndRefresh();
      }).open();
    });
    const editBtn = actions.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    setIcon(editBtn.createSpan({ cls: 'hc-btn-icon' }), 'pencil');
    editBtn.createSpan({ text: 'Edit group' });
    editBtn.addEventListener('click', () => {
      new GroupModal(this.app, this.plugin, this.plugin.getCurrentSemester(), group, () => this._saveAndRefresh()).open();
    });
    const moreBtn = actions.createEl('button', { cls: 'hc-btn hc-btn--sm hc-group-more', attr: { 'aria-label': 'More group actions' } });
    setIcon(moreBtn, 'more-horizontal');
    moreBtn.addEventListener('click', (e) => this._openGroupMenu(e, group));

    const nameRow = header.createDiv('hc-class-header-name');
    nameRow.createSpan({ cls: 'hc-class-header-name-text', text: group.name });
    const endTag = groupEndTag(group, today);
    if (endTag) nameRow.createSpan({ cls: 'hc-class-status-tag', text: endTag });

    const meta = header.createDiv('hc-class-header-meta hc-group-meta');
    const metaItem = (icon, text) => {
      const item = meta.createDiv('hc-class-meta-item');
      setIcon(item.createSpan({ cls: 'hc-inline-icon' }), icon);
      if (text) item.createSpan({ text });
      return item;
    };
    const schedule = groupScheduleLine(group);
    if (schedule) metaItem('clock', schedule);
    if (group.where) this._renderGroupWhere(meta, group, 'hc-class-meta-item');
    const run = groupRunLabel(group);
    if (run) metaItem('calendar', run);
    const linked = this.plugin.findClassAnywhere(group.classId);
    if (linked) {
      const chip = metaItem('graduation-cap').createEl('button', { cls: 'hc-group-class-link', text: classFullName(linked.cls) });
      chip.style.color = accentText(getColor(linked.cls.colorIndex));
      // A class in another semester resolves through the view's semester.
      const elsewhere = linked.sem.id !== (this.plugin.getCurrentSemester() || {}).id;
      chip.addEventListener('click', () => this.navigate('class', linked.cls.id, null, null, null, null, elsewhere ? linked.sem.id : null));
    }

    const { upcoming, past } = groupMeetingLists(group, today);
    content.createDiv({ cls: 'hc-lecture-section-label', text: 'Upcoming' });
    this._renderGroupMeetingList(content, group, upcoming, 'No meetings coming up.');
    content.createDiv({ cls: 'hc-lecture-section-label', text: 'Past' });
    this._renderGroupMeetingList(content, group, past, 'No past meetings yet.');
  }

  _saveAndRefresh() {
    this.plugin.save();
    this.render(true);
  }

  // Today is read when the menu opens and again on the click, not taken from
  // the page: a page left open overnight would otherwise end the group on the
  // day it was drawn (1.16.0). If midnight passes while the menu is open and
  // the group's end date has now arrived, there is nothing to end: redraw.
  _openGroupMenu(e, group) {
    const menu = new Menu();
    if (canEndGroup(group, getTodayISO())) {
      menu.addItem(item => item.setTitle('End group').setIcon('flag').onClick(() => {
        const today = getTodayISO();
        if (!canEndGroup(group, today)) { this.render(true); return; }
        this.plugin.endGroup(group.id, today);
        this._saveAndRefresh();
        new Notice(`${group.name} ends today. To undo this, use Edit group and change Runs until.`);
      }));
      menu.addSeparator();
    }
    menu.addItem(item => item.setTitle('Delete group').setIcon('trash-2').onClick(() => {
      new DeleteGroupModal(this.app, this.plugin, group, () => {
        this.plugin.save();
        // No history entry: the screen being left no longer exists (#32).
        this._step(this.groupOrigin === 'courses' ? 'courses' : 'dashboard');
      }).open();
    }));
    menu.showAtMouseEvent(e);
  }

  _renderGroupMeetingList(content, group, meetings, emptyText) {
    const list = content.createDiv('hc-lecture-assign-list');
    if (!meetings.length) {
      list.createDiv({ cls: 'hc-lecture-assign-empty hc-empty-text', text: emptyText });
      return;
    }
    for (const m of meetings) this._renderGroupMeetingRow(list, group, m);
  }

  _renderGroupMeetingRow(list, group, meeting) {
    // A missing note shows as missing and the row offers a new one. The rest of
    // the row treats it as having no note (so the date can be skipped or removed).
    const deadLink = this.plugin.noteIsMissing(meeting.note);
    const m = deadLink ? { ...meeting, note: '' } : meeting;
    const row = list.createDiv('hc-group-meeting');
    if (m.skipped) row.addClass('hc-group-meeting--skipped');

    const main = row.createDiv('hc-group-meeting-main');
    const when = m.start && m.end ? `${formatDateWithDay(m.date)} · ${formatTimeRange(m.start, m.end)}` : formatDateWithDay(m.date);
    main.createDiv({ cls: 'hc-group-meeting-when', text: when });
    if (m.topic) main.createDiv({ cls: 'hc-group-meeting-topic', text: m.topic });
    if (deadLink) main.createDiv({ cls: 'hc-group-meeting-topic hc-note-missing', text: missingNoteText(meeting.note) });

    const right = row.createDiv('hc-group-meeting-right');
    if (m.skipped) {
      right.createSpan({ cls: 'hc-class-status-tag', text: 'SKIPPED' });
    } else if (m.note) {
      const openBtn = right.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Open note' });
      openBtn.addEventListener('click', () => {
        const file = this.app.vault.getAbstractFileByPath(m.note);
        if (file) this.plugin.openNoteLink(m.note);
        else { new Notice('Note not found in vault.'); this.render(true); }
      });
    } else {
      const createBtn = right.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Create note' });
      createBtn.addEventListener('click', () => {
        this.plugin.createAndLinkMeetingNote(group, m, async (path) => {
          setGroupMeetingField(group, m.date, 'note', path);
          await this.plugin.save();
          this.render(true);
        });
      });
    }

    const moreBtn = right.createEl('button', { cls: 'hc-btn hc-btn--sm hc-group-more', attr: { 'aria-label': 'More meeting actions' } });
    setIcon(moreBtn, 'more-horizontal');
    moreBtn.addEventListener('click', (e) => this._openMeetingMenu(e, group, m, deadLink));
  }

  _openMeetingMenu(e, group, m, deadLink) {
    const menu = new Menu();
    // Skipping or removing a date also drops a dead note link, which would
    // otherwise keep the date listed.
    const change = (fn) => () => {
      if (deadLink) setGroupMeetingField(group, m.date, 'note', '');
      fn();
      this._saveAndRefresh();
    };
    if (m.skipped) {
      menu.addItem(item => item.setTitle('Undo skip').setIcon('undo-2').onClick(change(() => setGroupMeetingField(group, m.date, 'skipped', false))));
    } else if (!m.note) {
      // A date you added has no schedule to fall back on, so it comes off the
      // list. A date with a note can't be skipped (getGroupMeetings keeps it).
      if (m.extra || m.offSchedule) {
        menu.addItem(item => item.setTitle('Remove this date').setIcon('x').onClick(change(() => removeGroupMeeting(group, m.date))));
      } else {
        menu.addItem(item => item.setTitle('Skip this date').setIcon('calendar-x').onClick(change(() => setGroupMeetingField(group, m.date, 'skipped', true))));
      }
    }
    menu.addItem(item => item.setTitle(m.topic ? 'Edit topic' : 'Add topic').setIcon('pencil').onClick(() => {
      new GroupMeetingModal(this.app, group, m.date, m.topic, (date, topic) => {
        setGroupMeetingField(group, date, 'topic', topic);
        this._saveAndRefresh();
      }).open();
    }));
    if (m.note || deadLink) {
      menu.addItem(item => item.setTitle('Remove note link').setIcon('unlink').onClick(change(() => setGroupMeetingField(group, m.date, 'note', ''))));
    }
    menu.showAtMouseEvent(e);
  }

  // The soonest heavy week not dismissed, or nothing (Principle 5). Show
  // week opens it in the Calendar; Got it hides it on this device.
  _renderHeavyBanner(content) {
    const weeks = this.plugin.visibleHeavyWeeks();
    if (!weeks.length) return;
    const w = weeks[0];
    const today = getTodayISO();
    const banner = content.createDiv('hc-heavy-banner');
    const text = banner.createDiv('hc-heavy-banner-text');
    text.createDiv({ cls: 'hc-heavy-banner-title', text: heavyWeekTitle(w, today) });
    text.createDiv({ cls: 'hc-heavy-banner-detail', text: heavyWeekDetail(w) });
    if (weeks.length > 1) text.createDiv({ cls: 'hc-heavy-banner-more', text: `${weeks.length - 1} more heavy week${weeks.length === 2 ? '' : 's'} after it` });
    const btns = banner.createDiv('hc-heavy-banner-btns');
    btns.createEl('button', { cls: 'hc-btn', text: 'Show week' }).addEventListener('click', () => {
      this.calView = 'week';
      this.calWeekStart = w.week;
      this.navigate('calendar');
    });
    btns.createEl('button', { cls: 'hc-btn', text: 'Got it' }).addEventListener('click', () => {
      this.plugin.dismissHeavyWeek(w.week);
      this.render(true);
    });
  }

  _renderTodayStrip(content, sem) {
    const today = getTodayISO();

    // #55: completed/dropped classes stay out of the strip, as they already
    // do on Calendar and Today. A dropped class's unfinished work otherwise
    // sat in Overdue indefinitely.
    const active = getAllAssignments(sem, true);

    const dueToday = active
      .filter(a => !isDoneLike(a.status) && a.dueDate === today)
      .sort((a, b) => a.title.localeCompare(b.title));

    const comingUp = active
      .filter(a => !isDoneLike(a.status) && a.dueDate && a.dueDate > today)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 5);

    const overdue = active
      .filter(a => !isDoneLike(a.status) && a.dueDate && a.dueDate < today)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    const strip = content.createDiv('hc-today-strip');

    // Overdue — only rendered when something is actually overdue
    if (overdue.length) {
      const overdueCol = strip.createDiv('hc-today-col');
      addStatusIcon(overdueCol.createDiv({ cls: 'hc-today-label hc-today-label--overdue', text: 'Overdue' }), 'overdue');
      const shown = overdue.slice(0, 5);
      for (const a of shown) {
        const info = getDueInfo(a.dueDate);
        const row = overdueCol.createDiv('hc-today-row hc-today-row--clickable');
        row.addEventListener('click', () => this.navigate('assignment', a.classId, a.lectureId || null, a.id));
        addTodayMarker(row, info);
        row.createSpan({ cls: 'hc-today-title', text: a.title });
        const dateEl = row.createSpan({ cls: 'hc-today-date', text: formatDate(a.dueDate) });
        if (info) paintDue(dateEl, info);
      }
      if (overdue.length > shown.length) {
        const moreRow = overdueCol.createDiv('hc-today-row hc-today-empty');
        moreRow.createSpan({ text: `+${overdue.length - shown.length} more overdue` });
      }
    }

    // Left: Due today — always shown, empty state if nothing
    const leftCol = strip.createDiv('hc-today-col');
    leftCol.createDiv({ cls: 'hc-today-label', text: 'Due today' });
    if (dueToday.length) {
      for (const a of dueToday) {
        const info = getDueInfo(a.dueDate);
        const row = leftCol.createDiv('hc-today-row hc-today-row--clickable');
        row.addEventListener('click', () => this.navigate('assignment', a.classId, a.lectureId || null, a.id));
        addTodayMarker(row, info);
        row.createSpan({ cls: 'hc-today-title', text: a.title });
      }
    } else {
      const emptyRow = leftCol.createDiv('hc-today-row hc-today-empty');
      emptyRow.createSpan({ text: 'No assignments due today.' });
    }

    // Right: Coming up — always shown, empty state if nothing
    const rightCol = strip.createDiv('hc-today-col');
    rightCol.createDiv({ cls: 'hc-today-label', text: 'Coming up' });
    if (comingUp.length) {
      for (const a of comingUp) {
        const info = getDueInfo(a.dueDate);
        const row = rightCol.createDiv('hc-today-row hc-today-row--clickable');
        row.addEventListener('click', () => this.navigate('assignment', a.classId, a.lectureId || null, a.id));
        addTodayMarker(row, info);
        row.createSpan({ cls: 'hc-today-title', text: a.title });
        const dateEl = row.createSpan({ cls: 'hc-today-date', text: formatDate(a.dueDate) });
        if (info) paintDue(dateEl, info);
      }
    } else {
      const emptyRow = rightCol.createDiv('hc-today-row hc-today-empty');
      emptyRow.createSpan({ text: 'Nothing coming up.' });
    }

    // #75: meetings have their own column, since none of them are due. Only
    // when there's one this week (Principle 5).
    const meetings = getUpcomingMeetings(this.plugin.data.groups, today, 7, 4);
    if (meetings.length) {
      const col = strip.createDiv('hc-today-col');
      col.createDiv({ cls: 'hc-today-label', text: 'Meetings' });
      for (const { group, meeting } of meetings) {
        const row = col.createDiv('hc-today-row');
        row.createDiv('hc-today-dot').style.background = accentFill(getColor(group.colorIndex));
        row.createSpan({ cls: 'hc-today-title', text: group.name });
        row.createSpan({ cls: 'hc-today-date', text: stripMeetingWhen(meeting, today) });
      }
    }
  }

  _renderClassCard(container, cls, semesterId) {
    const color = getColor(cls.colorIndex);
    const next = getNextAssignmentDue(cls);

    const card = container.createDiv('hc-class-card');
    // Completed or dropped: dimmed, on top of the tag below (Settings → Display).
    if (isClassInactive(cls) && this.plugin.data.settings.dimFinished !== false) card.addClass('hc-class-card--finished');

    // Color bar
    const bar = card.createDiv('hc-class-bar');
    bar.style.background = accentFill(color);

    // Card body
    const body = card.createDiv('hc-class-body');

    // Code row with more button
    const codeRow = body.createDiv('hc-class-card-header');
    const codeEl = codeRow.createDiv({ cls: 'hc-class-code', text: cls.code });
    codeEl.style.color = accentText(color);

    const moreBtn = codeRow.createEl('button', { cls: 'hc-card-more-btn' });
    setIcon(moreBtn, 'more-horizontal');
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = new Menu();
      menu.addItem(item => item.setTitle('Edit class').setIcon('pencil').onClick(() => {
        new EditClassModal(this.app, this.plugin, semesterId, cls, () => {
          this.plugin.save();
          this.render();
        }).open();
      }));
      // Reversible, so it groups with Edit above the separator rather than with
      // Delete below it. Hidden when there is nowhere to move to.
      if (this.plugin.moveTargetsFor(semesterId).length) {
        menu.addItem(item => item.setTitle('Move to semester…').setIcon('arrow-right-left').onClick(() => {
          new MoveClassModal(this.app, this.plugin, semesterId, cls, () => {
            this.plugin.save();
            this.render();
          }).open();
        }));
      }
      // #64: always available — the class's own semester is a valid target.
      menu.addItem(item => item.setTitle('Copy to semester…').setIcon('copy').onClick(() => {
        new CopyClassModal(this.app, this.plugin, semesterId, cls, () => {
          this.plugin.save();
          this.render();
        }).open();
      }));
      // 2026-12-05: the card order, for the whole semester. Hidden with
      // fewer than two classes (nothing to arrange).
      const cardSem = (this.plugin.data.semesters || []).find(s => s.id === semesterId);
      if (cardSem && (cardSem.classes || []).length >= 2) {
        menu.addItem(item => item.setTitle('Arrange classes…').setIcon('arrow-up-down').onClick(() => {
          new ArrangeClassesModal(this.app, this.plugin, semesterId, () => this.render()).open();
        }));
      }
      menu.addSeparator();
      menu.addItem(item => item.setTitle('Delete class').setIcon('trash-2').onClick(() => {
        new DeleteClassModal(this.app, this.plugin, semesterId, cls, () => {
          this.plugin.save();
          // No history entry: the screen being left no longer exists (#32).
          this._step('dashboard');
        }).open();
      }));
      menu.showAtMouseEvent(e);
    });

    // Class name
    const nameRow = body.createDiv('hc-class-name-row');
    nameRow.createSpan({ cls: 'hc-class-name', text: cls.name });
    // #55: same tag the class page shows, so a dropped/completed class is
    // recognizable from the dashboard.
    const inactive = isClassInactive(cls);
    if (inactive) {
      nameRow.createSpan({ cls: 'hc-class-status-tag', text: classStatusLabel(cls.status).toUpperCase() });
    }
    if (cls.courseUrl) {
      const urlBtn = nameRow.createEl('a', { cls: 'hc-class-url-btn', href: cls.courseUrl });
      urlBtn.setAttribute('target', '_blank');
      urlBtn.setAttribute('rel', 'noopener noreferrer');
      const urlIcon = urlBtn.createSpan({ cls: 'hc-inline-icon' });
      setIcon(urlIcon, 'external-link');
      urlBtn.addEventListener('click', e => e.stopPropagation());
    }

    // Professor
    if (cls.professorName) {
      const prof = body.createDiv('hc-class-prof');
      const icon = prof.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'user');
      prof.createSpan({ text: cls.professorName });
    }

    // Meeting days (+ time, when set — same row, no extra height).
    // #25: an online class shows an Online tag in that spot instead.
    // 1.14.0: Audit / Self-paced chips end the same row (or make one).
    const online = isClassOnline(cls);
    const modes = classModeLabels(cls);
    let daysRow = null;
    if (online) {
      daysRow = body.createDiv('hc-class-days');
      daysRow.createSpan({ cls: 'hc-day-chip hc-online-chip', text: 'Online' });
    } else if (cls.meetingDays?.length) {
      daysRow = body.createDiv('hc-class-days');
      // 1.16.0: days that share a time, then that time; one group as before.
      const groups = classTimeGroups(cls);
      groups.forEach((g, i) => {
        if (i > 0) daysRow.createSpan({ cls: 'hc-class-days-sep', text: '·' });
        for (const day of g.days) daysRow.createSpan({ cls: 'hc-day-chip', text: day });
        const time = classTimeText(g.start, g.end);
        if (time) daysRow.createSpan({ cls: 'hc-class-days-time', text: time });
      });
    }
    if (modes.length) {
      if (!daysRow) daysRow = body.createDiv('hc-class-days');
      for (const label of modes) {
        daysRow.createSpan({ cls: 'hc-day-chip hc-online-chip hc-class-mode-chip', text: label });
      }
    }

    // Location + date range — only when at least one is set. Matters most
    // for partial-term classes and a mix of in-person/online classes, where
    // "is this the one I drive to, and is it even running right now" is a
    // daily-glance fact, not just term-level trivia.
    const cardLocation = online ? '' : cls.location;
    if (cardLocation || (cls.startDate && cls.endDate)) {
      const scheduleRow = body.createDiv('hc-class-schedule-row');
      if (cardLocation) {
        const loc = scheduleRow.createDiv('hc-class-schedule-item');
        const locIcon = loc.createSpan({ cls: 'hc-inline-icon' });
        setIcon(locIcon, 'map-pin');
        loc.createSpan({ text: cls.location });
      }
      if (cls.startDate && cls.endDate) {
        const dates = scheduleRow.createDiv('hc-class-schedule-item');
        const dateIcon = dates.createSpan({ cls: 'hc-inline-icon' });
        setIcon(dateIcon, 'calendar');
        dates.createSpan({ text: `${formatDate(cls.startDate)} – ${formatDate(cls.endDate)}` });
      }
    }

    // #72: only when near or below the minimum (Principle 5).
    if (!inactive) {
      const att = getAttendanceState(cls);
      if (att && (att.level === 'below' || att.level === 'near')) {
        body.createDiv({ cls: `hc-class-attendance hc-attendance--${att.level}`, text: attendanceSummaryText(att) });
      }
    }

    body.createDiv('hc-class-divider');

    // Next assignment
    // #55: nothing to chase in a completed/dropped class — no red due date,
    // no "next up". The lecture count below stays as the record.
    if (inactive) {
      body.createDiv({ cls: 'hc-class-next-label', text: `Class ${classStatusLabel(cls.status).toLowerCase()}` });
      body.createDiv({ cls: 'hc-class-next-title', text: '—' });
    } else if (next) {
      const info = getDueInfo(next.dueDate);
      // #22: this block deep-links to the assignment's own tab (Readings vs
      // Assignments, matching #9) instead of falling through to the card's
      // default Lectures click — clicking "Next assignment due" should land
      // on the assignment, not the lecture list.
      const nextBlock = body.createDiv('hc-class-next-block');
      nextBlock.createDiv({ cls: 'hc-class-next-label', text: 'Next assignment due' });
      const nextTitleRow = nextBlock.createDiv('hc-title-flag-row');
      nextTitleRow.createDiv({ cls: 'hc-class-next-title', text: next.title });
      renderTermWindowFlag(nextTitleRow, next.dueDate, cls, isDoneLike(next.status));
      if (info) {
        const dueEl = nextBlock.createDiv({ cls: 'hc-class-next-due', text: info.label });
        paintDue(dueEl, info);
      }
      nextBlock.addEventListener('click', (e) => {
        e.stopPropagation();
        // #22: passed through navigate()'s `tab` param, not set beforehand —
        // navigate() unconditionally resets currentTab to 'Lectures' when
        // classId differs from the currently-viewed class (true here, coming
        // from the dashboard), which silently overwrote a pre-set value.
        this.navigate('class', cls.id, null, null, null, null, null, next.type === 'Reading' ? 'Readings' : 'Assignments');
      });
    } else if (isSelfPacedClass(cls)) {
      // #26: self-paced classes have no due date to report against, so this
      // swaps to a sequential signal — the next not-done lecture, plus any
      // unread prep tied to it — instead of a permanently-empty due-date
      // slot.
      const nextUp = getNextUp(cls);
      body.createDiv({ cls: 'hc-class-next-label', text: 'Next up' });
      if (nextUp) {
        body.createDiv({ cls: 'hc-class-next-title', text: `Lecture ${nextUp.lectureNumber} — ${nextUp.lecture.title}` });
        if (nextUp.reading) {
          const readingRow = body.createDiv('hc-class-next-reading');
          const readIcon = readingRow.createSpan({ cls: 'hc-inline-icon' });
          setIcon(readIcon, 'book-open');
          readingRow.createSpan({ text: `Read first: ${nextUp.reading.title}` });
        }
      } else {
        body.createDiv({ cls: 'hc-class-next-title', text: 'All lectures done' });
      }
    } else {
      body.createDiv({ cls: 'hc-class-next-label', text: 'No assignments due' });
      body.createDiv({ cls: 'hc-class-next-title', text: '—' });
    }

    // Lecture progress — only shown once at least one lecture is marked done
    const totalLectures = (cls.lectures || []).length;
    const doneLectures  = (cls.lectures || []).filter(l => isDoneLike(l.status)).length;
    if (totalLectures > 0 && doneLectures > 0) {
      body.createDiv('hc-class-divider');
      const progRow = body.createDiv('hc-class-lec-progress');
      const icon = progRow.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'book-open');
      icon.style.color = accentText(color);
      progRow.createSpan({ cls: 'hc-class-lec-progress-text', text: `${doneLectures} / ${totalLectures} lectures` });
    }

    card.addEventListener('click', () => this.navigate('class', cls.id));
  }

  // ─── Class view ───────────────────────────────────────────────────────────

  _renderClassView(content) {
    const sem = this._getViewedSemester();
    if (!sem) { this.navigate('dashboard'); return; }
    const cls = sem.classes.find(c => c.id === this.currentClassId);
    if (!cls) { this.navigate('dashboard'); return; }

    const color = getColor(cls.colorIndex);

    // Prev/next class (2026-12-05), top right like the other detail screens.
    // Ongoing classes only; none on a completed or dropped class. Keeps the tab you're on and the semester you're viewing (a past one
    // from Courses stays put); filters reset as on any class change. A tab
    // the next class lacks (Grades) falls back to Lectures below.
    const clsNb = getClassNeighbours(sem, cls.id);
    if (clsNb) {
      const topbar = content.createDiv('hc-detail-topbar hc-class-topbar');
      const navEl = topbar.createDiv('hc-detail-nav');
      const go = (to) => {
        if (to) this._step('class', to.id, null, null, null, null, this.viewedSemesterId, this.currentTab);
      };
      const prevBtn = navEl.createEl('button', { cls: 'hc-detail-nav-btn' });
      setIcon(prevBtn, 'chevron-left');
      prevBtn.setAttribute('aria-label', clsNb.prev ? `Previous class: ${classLabel(clsNb.prev)}` : 'Previous class');
      prevBtn.disabled = !clsNb.prev;
      prevBtn.addEventListener('click', () => go(clsNb.prev));
      navEl.createSpan({ cls: 'hc-detail-nav-pos', text: `${clsNb.index + 1} / ${clsNb.total}` });
      const nextBtn = navEl.createEl('button', { cls: 'hc-detail-nav-btn' });
      setIcon(nextBtn, 'chevron-right');
      nextBtn.setAttribute('aria-label', clsNb.next ? `Next class: ${classLabel(clsNb.next)}` : 'Next class');
      nextBtn.disabled = !clsNb.next;
      nextBtn.addEventListener('click', () => go(clsNb.next));
    }

    // Class header
    const header = content.createDiv('hc-class-header');

    const codeRow = header.createDiv('hc-class-header-code-row');
    const accent = codeRow.createDiv('hc-class-header-accent');
    accent.style.background = accentFill(color);
    const codeEl = codeRow.createSpan({ cls: 'hc-class-header-code', text: cls.code });
    codeEl.style.color = accentText(color);

    const editBtn = codeRow.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const editIcon = editBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(editIcon, 'pencil');
    editBtn.createSpan({ text: 'Edit' });
    editBtn.addEventListener('click', () => {
      new EditClassModal(this.app, this.plugin, sem.id, cls, () => {
        this.plugin.save();
        this.render();
      }).open();
    });

    // #44: syllabus export (step 1: header and schedule).
    const sylBtn = codeRow.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const sylIcon = sylBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(sylIcon, 'file-output');
    sylBtn.createSpan({ text: 'Syllabus' });
    sylBtn.addEventListener('click', () => this.plugin.exportSyllabus(cls, sem));

    const nameRow = header.createDiv('hc-class-header-name');
    nameRow.createSpan({ cls: 'hc-class-header-name-text', text: cls.name });
    // Renders only for completed / dropped. Ongoing is the quiet common case;
    // unset has nothing to say.
    const clsStatus = cls.status || null;
    if (clsStatus === 'completed' || clsStatus === 'dropped') {
      nameRow.createSpan({
        cls: 'hc-class-status-tag',
        text: classStatusLabel(clsStatus).toUpperCase(),
      });
    }

    // Logistics row — when and how class happens
    const meta = header.createDiv('hc-class-header-meta');
    const online = isClassOnline(cls); // #25

    if (online) {
      const item = meta.createDiv('hc-class-meta-item');
      const icon = item.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'monitor');
      icon.style.color = accentText(color);
      item.createSpan({ text: 'Online' });
    }

    if (!online && cls.meetingDays?.length) {
      const item = meta.createDiv('hc-class-meta-item');
      const icon = item.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'clock');
      icon.style.color = accentText(color);
      item.createSpan({ text: classScheduleText(cls) }); // 1.16.0: per-day times
    }

    // 1.14.0: Audit / Self-paced, after when the class meets. Silent when absent.
    for (const label of classModeLabels(cls)) {
      const item = meta.createDiv('hc-class-meta-item hc-class-mode');
      const icon = item.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, CLASS_MODE_ICONS[label]);
      icon.style.color = accentText(color);
      item.createSpan({ text: label });
    }

    if (!online && cls.location) {
      const item = meta.createDiv('hc-class-meta-item');
      const icon = item.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'map-pin');
      icon.style.color = accentText(color);
      item.createSpan({ text: cls.location });
    }

    if (!online && cls.meetingLink) {
      const item = meta.createDiv('hc-class-meta-item');
      const icon = item.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'video');
      icon.style.color = accentText(color);
      const link = item.createEl('a', { text: 'Meeting link', href: cls.meetingLink });
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      link.style.color = accentText(color);
    }

    if (cls.courseUrl) {
      const item = meta.createDiv('hc-class-meta-item');
      const icon = item.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'external-link');
      icon.style.color = accentText(color);
      const link = item.createEl('a', { text: 'Course page', href: cls.courseUrl });
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      link.style.color = accentText(color);
    }

    this._renderStudyGroupLines(meta, cls, color);

    // #72: attendance, when on. Click for the meeting list.
    const att = getAttendanceState(cls);
    if (att) {
      const item = meta.createDiv('hc-class-meta-item hc-attendance-meta' + (att.level ? ` hc-attendance--${att.level}` : ''));
      const icon = item.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'user-check');
      item.createSpan({ text: attendanceSummaryText(att) });
      // A chevron, like lecture rows: reads as "tap to open" without hover.
      const chev = item.createSpan({ cls: 'hc-attendance-chevron' });
      setIcon(chev, 'chevron-right');
      item.setAttribute('role', 'button');
      item.setAttribute('tabindex', '0');
      item.setAttribute('aria-label', 'Open attendance');
      const open = () => new AttendanceModal(this.app, this.plugin, cls, () => this.render(true)).open();
      item.addEventListener('click', open);
      item.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    }

    if (!meta.hasChildNodes()) meta.remove();

    // People row — professor and TA, equal weight
    this._renderPeopleRow(header, cls, color);

    // Tab row — functional
    const tabRow = content.createDiv('hc-tab-row');
    // #9: Readings split out of Assignments — a reading is prep tied to a
    // lecture, not graded work, and mixing the two made the Assignments tab
    // read like a to-do list instead of "what's due and graded."
    const tabs = ['Lectures', 'Assignments', 'Readings', 'Exams', 'Library'];
    // #67: Grades only for graded classes (Principle 5: silent when absent).
    if (isClassGraded(cls)) tabs.push('Grades');
    else if (this.currentTab === 'Grades') this.currentTab = 'Lectures';
    for (const tab of tabs) {
      const btn = tabRow.createEl('button', { cls: 'hc-tab', text: tab });
      if (tab === this.currentTab) {
        btn.addClass('hc-tab--active');
        btn.style.color = accentText(color);
        btn.style.borderBottomColor = accentText(color);
      }
      btn.addEventListener('click', () => this.navigateTab(tab));
    }

    if (this.currentTab === 'Lectures') {
      this._renderLectureList(content, sem, cls, color);
    } else if (this.currentTab === 'Assignments') {
      this._renderAssignmentList(content, sem, cls, color);
    } else if (this.currentTab === 'Readings') {
      this._renderReadingsList(content, sem, cls, color);
    } else if (this.currentTab === 'Exams') {
      this._renderExamList(content, sem, cls, color);
    } else if (this.currentTab === 'Library') {
      this._renderLibraryList(content, sem, cls, color);
    } else if (this.currentTab === 'Grades') {
      this._renderGradesTab(content, sem, cls, color);
    }
  }

  _renderPeopleRow(header, cls, color) {
    const hasProf = !!(cls.professorName || cls.professorEmail || cls.officeHours);
    const hasTa = !!(cls.taName || cls.taEmail || cls.taOfficeHours);
    if (!hasProf && !hasTa) return;

    const row = header.createDiv('hc-class-people-row');
    if (hasProf) {
      this._renderPersonBlock(row, 'Professor', cls.professorName, cls.professorEmail, cls.officeHours, color);
    }
    if (hasTa) {
      this._renderPersonBlock(row, 'TA', cls.taName, cls.taEmail, cls.taOfficeHours, color);
    }
  }

  _renderPersonBlock(row, label, name, email, officeHours, color) {
    const block = row.createDiv('hc-class-person');
    block.createDiv({ cls: 'hc-class-person-label', text: label });
    const items = block.createDiv('hc-class-person-items');

    if (name) {
      const item = items.createDiv('hc-class-meta-item');
      const icon = item.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'user');
      icon.style.color = accentText(color);
      item.createSpan({ text: name });
    }

    if (email) {
      const item = items.createDiv('hc-class-meta-item');
      const icon = item.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'mail');
      icon.style.color = accentText(color);
      const link = item.createEl('a', { text: email, href: `mailto:${email}` });
      link.style.color = accentText(color);
    }

    if (officeHours) {
      const item = items.createDiv('hc-class-meta-item');
      const icon = item.createSpan({ cls: 'hc-inline-icon' });
      setIcon(icon, 'door-open');
      icon.style.color = accentText(color);
      item.createSpan({ text: officeHours });
    }
  }

  _renderLectureList(content, sem, cls, color) {
    if (cls.lectureShowDone === undefined) cls.lectureShowDone = true;
    const showDone = cls.lectureShowDone;
    const sortDesc = cls.lectureSort === 'desc';
    const sorted = getLecturesSorted(cls);
    const displayed = (sortDesc ? [...sorted].reverse() : sorted)
      .filter(lec => showDone || !isDoneLike(lec.status));

    const controlRow = content.createDiv('hc-lecture-controls');

    const leftControls = controlRow.createDiv('hc-lecture-left-controls');

    const sortBtn = leftControls.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const sortIcon = sortBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(sortIcon, sortDesc ? 'arrow-down-narrow-wide' : 'arrow-up-narrow-wide');
    sortBtn.createSpan({ text: sortDesc ? 'Newest first' : 'Oldest first' });
    sortBtn.addEventListener('click', () => {
      cls.lectureSort = sortDesc ? 'asc' : 'desc';
      this.plugin.save();
      this.render(true);
    });

    const doneToggle = leftControls.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const doneIcon = doneToggle.createSpan({ cls: 'hc-btn-icon' });
    setIcon(doneIcon, showDone ? 'eye-off' : 'eye');
    doneToggle.createSpan({ text: showDone ? 'Hide done' : 'Show done' });
    doneToggle.addEventListener('click', () => {
      cls.lectureShowDone = !cls.lectureShowDone;
      this.plugin.save();
      this.render(true);
    });

    const rightControls = controlRow.createDiv('hc-lecture-controls-right');

    // Edit lectures (2026-12-06, user): date or delete many at once.
    if ((cls.lectures || []).length) {
      const editAllBtn = rightControls.createEl('button', { cls: 'hc-btn' });
      const editAllIcon = editAllBtn.createSpan({ cls: 'hc-btn-icon' });
      setIcon(editAllIcon, 'list-checks');
      editAllBtn.createSpan({ text: 'Edit lectures' });
      editAllBtn.addEventListener('click', () => {
        new EditLecturesModal(this.app, this.plugin, sem.id, cls.id, () => this.render()).open();
      });
    }

    const bulkBtn = rightControls.createEl('button', { cls: 'hc-btn' });
    const bulkIcon = bulkBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(bulkIcon, 'list-plus');
    bulkBtn.createSpan({ text: 'Bulk add' });
    bulkBtn.addEventListener('click', () => {
      new BulkAddLecturesModal(this.app, this.plugin, sem.id, cls.id, () => {
        this.plugin.save();
        this.render();
      }).open();
    });

    const addBtn = rightControls.createEl('button', { cls: 'hc-btn' });
    const addIcon = addBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(addIcon, 'plus');
    addBtn.createSpan({ text: 'Add lecture' });
    addBtn.addEventListener('click', () => {
      new AddLectureModal(this.app, this.plugin, sem.id, cls.id, () => {
        this.plugin.save();
        this.render();
      }).open();
    });

    // Lecture list
    const list = content.createDiv('hc-lecture-list');

    if (sorted.length === 0) {
      const empty = list.createDiv('hc-empty');
      empty.createDiv({ cls: 'hc-empty-text', text: 'No lectures yet. Add your first one above.' });
    } else if (displayed.length === 0) {
      const empty = list.createDiv('hc-empty');
      empty.createDiv({ cls: 'hc-empty-text', text: 'All lectures marked done.' });
    } else {
      this._showSeq('lecture', displayed.map(l => ({ classId: cls.id, id: l.id })));
      for (const lec of displayed) {
        const chronNum = sorted.indexOf(lec) + 1;
        this._renderLectureRow(list, lec, chronNum, color, sem, cls);
      }
    }
  }

  _renderLectureRow(list, lec, num, color, sem, cls) {
    const row = list.createDiv('hc-lecture-row');
    if (isDoneLike(lec.status)) row.addClass('hc-lecture-row--done');

    // Number badge
    const badge = row.createDiv('hc-lecture-badge');
    badge.setText(String(num));
    badge.style.background = color.bg;
    badge.style.color = accentOnBg(color);

    // Title + date
    const info = row.createDiv('hc-lecture-info');
    info.createDiv({ cls: 'hc-lecture-title', text: lec.title });
    if (lec.date) {
      const dateEl = info.createDiv({ cls: 'hc-lecture-date', text: formatDateWithDay(lec.date) });
      this._renderLectureAttendance(dateEl, lec, cls);
    }

    // Status + chevron
    const right = row.createDiv('hc-lecture-right');

    // Linked-note flag. Silent when absent — no placeholder, no greyed state.
    // Reads lec.vaultLink (the Browse/Open note/Remove field on the lecture
    // detail), not lec.notes (the Key Concepts textarea).
    // 1.18.0: counts all three note fields; "Note missing" if any is gone.
    const lecNotes = lectureNotePaths(lec);
    if (lecNotes.some(p => this.plugin.noteIsMissing(p))) {
      right.createDiv({ cls: 'hc-lecture-note-flag hc-note-missing', text: 'Note missing' });
    } else if (lecNotes.length) {
      right.createDiv({ cls: 'hc-lecture-note-flag', text: lecNotes.length === 1 ? 'Linked note' : `${lecNotes.length} linked notes` });
    }

    // #9: broken out by Reading vs. everything else — "2 assignments" was
    // misleading when a lecture's items were actually readings; the Lectures
    // tab overview should match what the Readings/Assignments split means
    // everywhere else now.
    const lecItems = lec.assignments || [];
    const lecReadingCount = lecItems.filter(a => a.type === 'Reading').length;
    const lecOtherCount = lecItems.length - lecReadingCount;
    const countParts = [];
    if (lecReadingCount > 0) countParts.push(`${lecReadingCount} ${lecReadingCount === 1 ? 'reading' : 'readings'}`);
    if (lecOtherCount > 0) countParts.push(`${lecOtherCount} ${lecOtherCount === 1 ? 'assignment' : 'assignments'}`);
    if (countParts.length > 0) {
      const countEl = right.createDiv({ cls: 'hc-lecture-assign-count' });
      if (typeIconsOn(this.plugin.data.settings)) {
        // Icons on: icon + number per kind, e.g. book 3 · clipboard 2. The
        // second count holds every type but Reading, so it gets a neutral
        // icon, not Writing's pencil (LiveAQuietLife, 2026-12-22).
        const kinds = [
          [lecReadingCount, ASSIGNMENT_TYPE_ICONS.Reading, 'reading', 'readings'],
          [lecOtherCount, 'clipboard', 'assignment', 'assignments'],
        ].filter(k => k[0] > 0);
        kinds.forEach(([n, icon, one, many], idx) => {
          if (idx > 0) countEl.createSpan({ text: ' · ' });
          const part = countEl.createSpan({ cls: 'hc-lecture-count-part' });
          part.setAttribute('aria-label', `${n} ${n === 1 ? one : many}`);
          part.setAttribute('title', `${n} ${n === 1 ? one : many}`);
          setIcon(part.createSpan({ cls: 'hc-lecture-count-icon' }), icon);
          part.createSpan({ text: String(n) });
        });
      } else {
        countEl.setText(countParts.join(', '));
      }
    }

    const statusEl = right.createDiv({ cls: `hc-lecture-status hc-lecture-status--${lec.status} hc-status-clickable` });
    statusEl.setText(statusLabel(lec.status));
    statusEl.setAttribute('aria-label', 'Click to change status');
    statusEl.addEventListener('click', (e) => {
      e.stopPropagation();
      lec.status = cycleStatus(lec.status);
      this.plugin.save();
      this.render(true);
    });

    const chev = right.createDiv('hc-lecture-chevron');
    setIcon(chev, 'chevron-right');

    row.addEventListener('click', () => this.navigate('lecture', cls.id, lec.id));
  }

  // #72: the attendance mark on a lecture's date line, when its date is a
  // scheduled meeting, today or earlier. The mark is stored by date, so it's
  // the same mark the attendance list shows. Present is a faint check; the
  // others are words. Tap for a menu (a bottom sheet on mobile).
  _renderLectureAttendance(dateEl, lec, cls) {
    if (!isAttendanceTracked(cls) || !isMeetingDate(cls, lec.date) || lec.date > getTodayISO()) return;
    const status = getAttendanceMark(cls, lec.date);
    const mark = dateEl.createSpan({ cls: `hc-lecture-att hc-lecture-att--${status}` });
    if (status === 'present') {
      setIcon(mark, 'check');
    } else {
      mark.createSpan({ cls: 'hc-lecture-att-sep', text: '·' });
      mark.createSpan({ text: ATTENDANCE_LABELS[status] });
    }
    mark.setAttribute('role', 'button');
    mark.setAttribute('tabindex', '0');
    // Obsidian shows aria-label as the hover tooltip on desktop.
    mark.setAttribute('aria-label', `Attendance: ${ATTENDANCE_LABELS[status]}. Click to change.`);
    const openMenu = (e) => {
      e.stopPropagation();
      const menu = new Menu();
      for (const s of ATTENDANCE_STATUSES) {
        menu.addItem(item => {
          item.setTitle(ATTENDANCE_LABELS[s]);
          if (s === status) item.setIcon('check');
          item.onClick(async () => {
            if (s === status) return;
            setAttendanceMark(cls, lec.date, s);
            await this.plugin.save();
            this.render(true);
          });
        });
      }
      if (e instanceof MouseEvent) menu.showAtMouseEvent(e);
      else { const r = mark.getBoundingClientRect(); menu.showAtPosition({ x: r.left, y: r.bottom }); }
    };
    mark.addEventListener('click', openMenu);
    mark.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMenu(e); } });
  }

  // ─── Lecture detail ───────────────────────────────────────────────────────

  _renderLectureDetail(content) {
    const sem = this._getViewedSemester();
    if (!sem) { this.navigate('dashboard'); return; }
    const cls = sem.classes.find(c => c.id === this.currentClassId);
    if (!cls) { this.navigate('dashboard'); return; }
    const lec = cls.lectures.find(l => l.id === this.currentLectureId);
    if (!lec) { this.navigate('class', cls.id); return; }

    const color = getColor(cls.colorIndex);
    const sorted = getLecturesSorted(cls);
    const num = sorted.indexOf(lec) + 1;

    // Top bar: back button + prev/next nav
    const topbar = content.createDiv('hc-detail-topbar');
    const backBtn = topbar.createEl('button', { cls: 'hc-btn hc-lecture-back-btn' });
    const backIcon = backBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(backIcon, 'arrow-left');
    this._bindBack(backBtn, classLabel(cls), () => this.navigate('class', cls.id));

    const navEl = topbar.createDiv('hc-detail-nav');
    const lecNb = this._seqNeighbours('lecture', lec.id);
    const idx = lecNb ? lecNb.index : sorted.indexOf(lec);
    const lecTotal = lecNb ? lecNb.total : sorted.length;
    const prevLec = lecNb ? lecNb.prev : (sorted[idx - 1] || null);
    const nextLec = lecNb ? lecNb.next : (sorted[idx + 1] || null);
    const prevLecBtn = navEl.createEl('button', { cls: 'hc-detail-nav-btn' });
    setIcon(prevLecBtn, 'chevron-left');
    prevLecBtn.disabled = !prevLec;
    prevLecBtn.addEventListener('click', () => {
      if (prevLec) lecNb ? this._stepInSeq(lecNb.seq, 'lecture', prevLec) : this._step('lecture', cls.id, prevLec.id);
    });
    navEl.createSpan({ cls: 'hc-detail-nav-pos', text: `${idx + 1} / ${lecTotal}` });
    const nextLecBtn = navEl.createEl('button', { cls: 'hc-detail-nav-btn' });
    setIcon(nextLecBtn, 'chevron-right');
    nextLecBtn.disabled = !nextLec;
    nextLecBtn.addEventListener('click', () => {
      if (nextLec) lecNb ? this._stepInSeq(lecNb.seq, 'lecture', nextLec) : this._step('lecture', cls.id, nextLec.id);
    });

    // Lecture label
    const labelEl = content.createDiv('hc-lecture-detail-label');
    labelEl.setText(`Lecture ${num}`);
    labelEl.style.color = accentText(color);

    // Title
    content.createDiv({ cls: 'hc-lecture-detail-title', text: lec.title });

    // Date
    if (lec.date) {
      const dateEl = content.createDiv({ cls: 'hc-lecture-detail-date', text: formatDateLong(lec.date) });
      if (cls.courseUrl) dateEl.addClass('hc-lecture-detail-date--tight');
    }

    // Course page (2026-12-09): the class's website, as on the class page, so a
    // lecture opened from the Calendar reaches the course in one click.
    if (cls.courseUrl) {
      const courseEl = content.createDiv('hc-lecture-detail-course');
      const courseIcon = courseEl.createSpan({ cls: 'hc-inline-icon' });
      setIcon(courseIcon, 'external-link');
      courseIcon.style.color = accentText(color);
      const courseLink = courseEl.createEl('a', { text: 'Course page', href: cls.courseUrl });
      courseLink.setAttribute('target', '_blank');
      courseLink.setAttribute('rel', 'noopener noreferrer');
      courseLink.style.color = accentText(color);
    }

    // Status + actions row
    const actionsRow = content.createDiv('hc-lecture-detail-actions');

    const statusBtn = actionsRow.createEl('button', { cls: `hc-lecture-status-btn hc-lecture-status-btn--${lec.status}` });
    statusBtn.setText(statusLabel(lec.status));
    statusBtn.addEventListener('click', () => {
      lec.status = cycleStatus(lec.status);
      this.plugin.save();
      this.render();
    });

    const editBtn = actionsRow.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const editIcon = editBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(editIcon, 'pencil');
    editBtn.createSpan({ text: 'Edit' });
    editBtn.addEventListener('click', () => {
      new EditLectureModal(this.app, this.plugin, sem.id, cls.id, lec, () => {
        this.plugin.save();
        this.render();
      }).open();
    });

    const deleteBtn = actionsRow.createEl('button', { cls: 'hc-btn hc-btn--sm hc-btn--danger' });
    const deleteIcon = deleteBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(deleteIcon, 'trash-2');
    deleteBtn.createSpan({ text: 'Delete' });
    deleteBtn.addEventListener('click', () => {
      new DeleteLectureModal(this.app, this.plugin, sem.id, cls.id, lec, () => {
        this.plugin.save();
        // No history entry: the screen being left no longer exists (#32).
        this._step('class', cls.id);
      }).open();
    });

    // Notes section
    content.createDiv({ cls: 'hc-lecture-section-label', text: 'Key Concepts & Lesson Goal' });
    const textarea = content.createEl('textarea', { cls: 'hc-lecture-notes' });
    textarea.value = lec.notes || '';
    textarea.placeholder = 'Add notes, key concepts, or lesson goals…';
    textarea.addEventListener('blur', () => {
      lec.notes = textarea.value;
      this.plugin.save();
    });

    // Vault link section
    content.createDiv({ cls: 'hc-lecture-section-label', text: 'Lecture Notes' });
    // hc-lecture-main-note: the extra notes always follow, so this field sits
    // close above them (a class, not :has(), per the Obsidian review lint).
    const vaultLinkSection = content.createDiv('hc-assign-note-section hc-lecture-main-note');

    // 1.14.0: Create note makes one from the lecture template, linked and opened.
    const createLectureNote = (onLinked) => this.plugin.createAndLinkNote('lecture', cls, lec, num, onLinked);
    this._renderNoteField(vaultLinkSection, {
      getPath: () => lec.vaultLink,
      setPath: (p) => { lec.vaultLink = p; },
      placeholder: 'path/to/notes.md',
      create: createLectureNote,
    });

    // 1.18.0 (user): up to two more notes under the same heading. A field
    // shows only when it holds a note or was just added with "+ Add note";
    // Remove empties it and hides it again. An empty field is deleted from
    // the lecture, not kept as '', so old data stays as it was.
    const extraKeys = LECTURE_NOTE_KEYS.slice(1);
    const shownExtra = new Set(extraKeys.filter(k => String(lec[k] || '').trim()));
    const extrasWrap = content.createDiv('hc-lecture-extra-notes');
    const drawExtras = () => {
      extrasWrap.empty();
      for (const key of extraKeys) {
        if (!shownExtra.has(key)) continue;
        const field = extrasWrap.createDiv('hc-assign-note-section hc-lecture-extra-note');
        this._renderNoteField(field, {
          getPath: () => lec[key],
          setPath: (p) => { if (p) lec[key] = p; else delete lec[key]; },
          placeholder: 'path/to/another-note.md',
          create: createLectureNote,
          onChange: () => { if (!lec[key]) { shownExtra.delete(key); drawExtras(); } },
        });
      }
      const free = extraKeys.find(k => !shownExtra.has(k));
      if (free) {
        const addBtn = extrasWrap.createEl('button', { cls: 'hc-btn hc-btn--sm hc-lecture-add-note', text: '+ Add note' });
        addBtn.addEventListener('click', () => { shownExtra.add(free); drawExtras(); });
      }
    };
    drawExtras();

    // #9: split into Readings and Assignments, mirroring the class-level
    // tabs — "Assignments" here used to mean "everything for this lecture,"
    // which no longer matches what "Assignments" means on the class tab
    // (not readings). Both groups render with the same row treatment as
    // before; only the grouping and labels changed. Both show an explicit
    // empty state rather than disappearing, so the structure is visible
    // even before anything's been added.
    const lecAssignments = lec.assignments || [];
    this._showSeq('assignment', [
      ...lecAssignments.filter(a => a.type === 'Reading'),
      ...lecAssignments.filter(a => a.type !== 'Reading'),
    ].map(a => ({ classId: cls.id, lectureId: lec.id, id: a.id })));

    content.createDiv({ cls: 'hc-lecture-section-label', text: 'Readings' });
    const readingTime = getLectureReadingTimeLine(lec);
    if (readingTime) {
      const rtEl = content.createDiv({ cls: 'hc-lecture-reading-time', text: readingTime.text });
      if (readingTime.tooltip) rtEl.setAttribute('title', readingTime.tooltip);
    }
    const readingList = content.createDiv('hc-lecture-assign-list');
    this._renderLectureAssignRows(
      readingList,
      lecAssignments.filter(a => a.type === 'Reading'),
      cls, lec,
      'No readings for this lecture.'
    );

    // Assignments section
    content.createDiv({ cls: 'hc-lecture-section-label', text: 'Assignments' });
    const assignList = content.createDiv('hc-lecture-assign-list');
    this._renderLectureAssignRows(
      assignList,
      lecAssignments.filter(a => a.type !== 'Reading'),
      cls, lec,
      'No assignments for this lecture.'
    );

    const assignActions = content.createDiv('hc-lecture-assign-actions');

    const addAssignBtn = assignActions.createEl('button', { cls: 'hc-btn' });
    const addAssignIcon = addAssignBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(addAssignIcon, 'plus');
    addAssignBtn.createSpan({ text: 'Add assignment' });
    addAssignBtn.addEventListener('click', () => {
      new AddAssignmentModal(this.app, this.plugin, sem.id, cls, () => {
        this.plugin.save();
        this.render();
      }, lec.id).open();
    });

    const bulkAssignBtn = assignActions.createEl('button', { cls: 'hc-btn' });
    const bulkAssignIcon = bulkAssignBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(bulkAssignIcon, 'list-plus');
    bulkAssignBtn.createSpan({ text: 'Bulk add' });
    bulkAssignBtn.addEventListener('click', () => {
      new BulkAddAssignmentsModal(this.app, this.plugin, sem.id, cls.id, lec.id, () => {
        this.plugin.save();
        this.render();
      }).open();
    });
  }

  // Row rendering for one of the two lecture-detail groups (Readings /
  // Assignments) — pulled out of _renderLectureDetail so both groups share
  // exactly the same row markup and empty-state handling. #9
  _renderLectureAssignRows(container, items, cls, lec, emptyText) {
    if (items.length === 0) {
      container.createDiv({ cls: 'hc-empty-text hc-lecture-assign-empty', text: emptyText });
      return;
    }
    for (const a of items) {
      const aRow = container.createDiv('hc-lecture-assign-row hc-lecture-assign-row--clickable');
      aRow.addEventListener('click', () => this.navigate('assignment', cls.id, lec.id, a.id));
      if (a.type) {
        fillTypePill(aRow.createSpan({ cls: 'hc-assign-type-pill' }), a.type, this.plugin.data.settings);
      }
      const aInfo = aRow.createDiv('hc-lecture-assign-info');
      const aTitleRow = aInfo.createDiv('hc-title-flag-row');
      aTitleRow.createDiv({ cls: 'hc-lecture-assign-title', text: a.title });
      renderTermWindowFlag(aTitleRow, a.dueDate, cls, isDoneLike(a.status));
      if (a.status) aInfo.createDiv({ cls: 'hc-lecture-assign-status', text: a.status });
      if (a.dueDate) {
        const info = getDueInfo(a.dueDate);
        const dueEl = aRow.createDiv('hc-lecture-assign-due');
        dueEl.createDiv({ cls: 'hc-lecture-assign-due-label', text: 'Due' });
        const dueDate = dueEl.createDiv({ cls: 'hc-lecture-assign-due-date', text: formatDate(a.dueDate) });
        if ((info?.urgency === 'overdue' || info?.urgency === 'today') && !isDoneLike(a.status)) {
          paintDue(dueDate, info);
          if (info.urgency === 'overdue') {
            addStatusIcon(dueEl.createDiv({ cls: 'hc-lecture-assign-overdue', text: 'Overdue' }), 'overdue');
          }
        }
        // Today/soon have no text label here, so the shape goes on the date itself.
        if ((info?.urgency === 'today' || info?.urgency === 'soon') && !isDoneLike(a.status)) addStatusIcon(dueDate, info.urgency);
      }
    }
  }

  // ─── Assignment list ──────────────────────────────────────────────────────

  _renderAssignmentList(content, sem, cls, color) {
    if (cls.assignShowDone === undefined) cls.assignShowDone = true;
    const showDone = cls.assignShowDone;

    // Collect all assignments with lecture context.
    // #9: Reading-type items are excluded here — they live in the Readings
    // tab now, not mixed in with graded/deadline work.
    const items = [];
    for (const a of (cls.assignments || [])) {
      if (a.type === 'Reading') continue;
      items.push({ assignment: a, lectureLabel: null });
    }
    const sorted = getLecturesSorted(cls);
    sorted.forEach((lec, i) => {
      for (const a of (lec.assignments || [])) {
        if (a.type === 'Reading') continue;
        items.push({ assignment: a, lectureLabel: `L${i + 1} — ${lec.title}` });
      }
    });

    // Sort by due date
    items.sort((a, b) => {
      if (!a.assignment.dueDate && !b.assignment.dueDate) return 0;
      if (!a.assignment.dueDate) return 1;
      if (!b.assignment.dueDate) return -1;
      return a.assignment.dueDate.localeCompare(b.assignment.dueDate);
    });

    // Type list for the filter dropdown, custom types included (#62).
    // #9: Reading dropped — nothing in this list is ever type Reading anymore.
    const presentTypes = getAssignmentTypes(this.plugin).filter(t => t !== 'Reading');

    // Apply filters
    let displayed = showDone ? items : items.filter(i => !isDoneLike(i.assignment.status));
    if (this.classAssignFilterType) {
      displayed = displayed.filter(i => (i.assignment.type || 'Other') === this.classAssignFilterType);
    }

    const controlRow = content.createDiv('hc-assign-controls');

    // Hide done toggle
    const doneToggle = controlRow.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const doneIcon = doneToggle.createSpan({ cls: 'hc-btn-icon' });
    setIcon(doneIcon, showDone ? 'eye-off' : 'eye');
    doneToggle.createSpan({ text: showDone ? 'Hide done' : 'Show done' });
    doneToggle.addEventListener('click', () => {
      cls.assignShowDone = !cls.assignShowDone;
      this.plugin.save();
      this.render(true);
    });

    // Type filter dropdown
    const typeFilterWrap = controlRow.createDiv('hc-cal-filter-wrap');
    const typeFilterBtn = typeFilterWrap.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const typeFilterIcon = typeFilterBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(typeFilterIcon, 'filter');
    typeFilterBtn.createSpan({ cls: 'hc-global-filter-label', text: this.classAssignFilterType || 'All types' });
    const typeChevron = typeFilterBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(typeChevron, 'chevron-down');

    typeFilterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const close = this._openFilterDropdown(typeFilterBtn, (dropEl) => {
        const allItem = dropEl.createDiv('hc-sem-drop-item');
        if (!this.classAssignFilterType) allItem.addClass('hc-sem-drop-item--active');
        const allIcon = allItem.createSpan({ cls: 'hc-sem-drop-icon' });
        if (!this.classAssignFilterType) setIcon(allIcon, 'check');
        allItem.createSpan({ text: 'All types' });
        allItem.addEventListener('click', () => { this.classAssignFilterType = null; close(); this.render(); });

        dropEl.createDiv('hc-sem-drop-divider');

        for (const type of presentTypes) {
          const item = dropEl.createDiv('hc-sem-drop-item');
          if (type === this.classAssignFilterType) item.addClass('hc-sem-drop-item--active');
          const icon = item.createSpan({ cls: 'hc-sem-drop-icon' });
          if (type === this.classAssignFilterType) setIcon(icon, 'check');
          const style = getTypeStyle(type);
          const lbl = item.createSpan({ text: type });
          lbl.style.color = typeText(style);
          item.addEventListener('click', () => { this.classAssignFilterType = type; close(); this.render(); });
        }
      });
    });

    // Add assignment button
    const addBtn = controlRow.createEl('button', { cls: 'hc-btn' });
    const addIcon = addBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(addIcon, 'plus');
    addBtn.createSpan({ text: 'Add assignment' });
    addBtn.addEventListener('click', () => {
      // #9: Reading dropped from the Type choices here — this button is
      // scoped to the Assignments tab, and Reading has its own tab and its
      // own button now.
      new AddAssignmentModal(this.app, this.plugin, sem.id, cls, () => {
        this.plugin.save();
        this.render();
      }, null, 'Writing', null, ['Reading']).open();
    });

    // 1.16.0: recurring assignments.
    const repeatBtn = controlRow.createEl('button', { cls: 'hc-btn' });
    setIcon(repeatBtn.createSpan({ cls: 'hc-btn-icon' }), 'repeat');
    repeatBtn.createSpan({ text: 'Repeat…' });
    repeatBtn.addEventListener('click', () => {
      new RecurringAssignmentModal(this.app, this.plugin, sem.id, cls, null, { defaultType: 'Writing', excludeTypes: ['Reading'] }, () => {
        this.plugin.save();
        this.render();
      }).open();
    });

    const list = content.createDiv('hc-assign-list');

    if (items.length === 0) {
      const empty = list.createDiv('hc-empty');
      empty.createDiv({ cls: 'hc-empty-text', text: 'No assignments yet.' });
    } else if (displayed.length === 0) {
      const empty = list.createDiv('hc-empty');
      empty.createDiv({ cls: 'hc-empty-text', text: this.classAssignFilterType ? `No ${this.classAssignFilterType} assignments.` : 'All assignments done.' });
    } else {
      this._showSeq('assignment', displayed.map(i => ({ classId: cls.id, id: i.assignment.id })));
      for (const { assignment, lectureLabel } of displayed) {
        this._renderAssignmentRow(list, assignment, lectureLabel, sem, cls);
      }
    }
  }

  _renderAssignmentRow(container, assignment, lectureLabel, sem, cls) {
    const typeStyle = getTypeStyle(assignment.type);
    const info = assignment.dueDate ? getDueInfo(assignment.dueDate) : null;

    const row = container.createDiv('hc-assign-row');
    if (isDoneLike(assignment.status)) row.addClass('hc-assign-row--done');
    if (assignment.type === 'Writing') row.addClass('hc-assign-row--writing');

    // Left: type pill
    const pill = row.createSpan({ cls: 'hc-assign-pill' });
    fillTypePill(pill, assignment.type || 'Other', this.plugin.data.settings);
    pill.style.color = pillText(typeStyle);
    pill.style.background = typeStyle.bg;

    // Middle: title, lecture, grade (once done)
    const mid = row.createDiv('hc-assign-mid');
    const titleRow = mid.createDiv('hc-title-flag-row');
    renderSeriesIcon(titleRow, cls, assignment); // 1.16.0
    titleRow.createDiv({ cls: 'hc-assign-title', text: assignment.title });
    renderTermWindowFlag(titleRow, assignment.dueDate, cls, isDoneLike(assignment.status));
    mid.createDiv({
      cls: 'hc-assign-lecture',
      text: lectureLabel ? lectureLabel : 'Class-level',
    });
    if (isDoneLike(assignment.status) && (assignment.grade || '').trim() && isClassGraded(cls)) {
      mid.createSpan({ cls: 'hc-grade-chip', text: assignment.grade.trim() });
    }

    // #20: word goal line, labelled like the Readings list's Pace: line.
    // Click opens the goal dialog; the row's own click stays navigation.
    const goalLine = getWritingGoalLine(assignment);
    if (goalLine) {
      const goalRow = mid.createDiv('hc-reading-pace-row');
      goalRow.createSpan({ cls: 'hc-reading-ref-label', text: 'Goal:' });
      const goalEl = goalRow.createSpan({ cls: 'hc-reading-pace-line', text: goalLine.text });
      goalEl.addEventListener('click', (e) => {
        e.stopPropagation();
        new WritingGoalModal(this.app, assignment, () => {
          this.plugin.save();
          this.render(true);
        }).open();
      });
      if (goalLine.tooltip) {
        const infoIcon = goalRow.createSpan({ cls: 'hc-reading-pace-info' });
        setIcon(infoIcon, 'info');
        infoIcon.setAttribute('aria-label', goalLine.tooltip);
        infoIcon.addEventListener('click', (e) => {
          e.stopPropagation();
          new Notice(goalLine.tooltip, 6000);
        });
      }
    }

    // Right: status (matches the lecture/exam position), then due date
    const right = row.createDiv('hc-assign-due');
    const isDone = isDoneLike(assignment.status);

    const statusEl = right.createDiv({ cls: `hc-assign-status hc-assign-status--${assignment.status} hc-status-clickable` });
    statusEl.setText(statusLabel(assignment.status));
    statusEl.setAttribute('aria-label', 'Click to change status');
    statusEl.addEventListener('click', (e) => {
      e.stopPropagation();
      assignment.status = cycleStatus(assignment.status);
      this.plugin.save();
      this.render(true);
    });

    if (info) {
      right.createDiv({ cls: 'hc-assign-due-label', text: 'Due' });
      const dateEl = right.createDiv({ cls: 'hc-assign-due-date', text: formatDate(assignment.dueDate) });
      if (!isDone) {
        paintDue(dateEl, info);
        if (info.urgency === 'overdue') {
          const n = right.createDiv({ cls: 'hc-assign-due-note', text: 'Overdue' });
          paintDue(n, info);
          addStatusIcon(n, info.urgency);
        } else if (info.urgency !== 'upcoming') {
          const n = right.createDiv({ cls: 'hc-assign-due-note', text: info.note });
          paintDue(n, info);
          addStatusIcon(n, info.urgency);
        } else {
          right.createDiv({ cls: 'hc-assign-due-note', text: info.note });
        }
      }
    }

    row.addEventListener('click', () => this.navigate('assignment', cls.id, null, assignment.id));
  }

  // ─── Readings list ───────────────────────────────────────────────────────
  // #9: split out of Assignments — a reading is prep tied to a lecture
  // ("have it done before Thursday"), not graded/deadline work, and the two
  // don't read as the same kind of item in one list. Same underlying
  // assignment records (type: 'Reading'), just a dedicated view. Grade never
  // applied here, so no field for it to begin with.

  _renderReadingsList(content, sem, cls, color) {
    if (cls.readingsShowDone === undefined) cls.readingsShowDone = true;
    const showDone = cls.readingsShowDone;

    const items = [];
    for (const a of (cls.assignments || [])) {
      if (a.type !== 'Reading') continue;
      items.push({ assignment: a, lectureLabel: null });
    }
    const sorted = getLecturesSorted(cls);
    sorted.forEach((lec, i) => {
      for (const a of (lec.assignments || [])) {
        if (a.type !== 'Reading') continue;
        items.push({ assignment: a, lectureLabel: `Before Lecture ${i + 1} — ${lec.title}` });
      }
    });

    // Sort by due date — same ordering as the Assignments list, so a
    // reading's place in the list still tracks when it's actually due.
    items.sort((a, b) => {
      if (!a.assignment.dueDate && !b.assignment.dueDate) return 0;
      if (!a.assignment.dueDate) return 1;
      if (!b.assignment.dueDate) return -1;
      return a.assignment.dueDate.localeCompare(b.assignment.dueDate);
    });

    const displayed = showDone ? items : items.filter(i => !isDoneLike(i.assignment.status));

    const controlRow = content.createDiv('hc-assign-controls');

    const doneToggle = controlRow.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const doneIcon = doneToggle.createSpan({ cls: 'hc-btn-icon' });
    setIcon(doneIcon, showDone ? 'eye-off' : 'eye');
    doneToggle.createSpan({ text: showDone ? 'Hide done' : 'Show done' });
    doneToggle.addEventListener('click', () => {
      cls.readingsShowDone = !cls.readingsShowDone;
      this.plugin.save();
      this.render(true);
    });

    const addBtn = controlRow.createEl('button', { cls: 'hc-btn' });
    const addIcon = addBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(addIcon, 'plus');
    addBtn.createSpan({ text: 'Add reading' });
    addBtn.addEventListener('click', () => {
      // #9: locked to Reading — this button is scoped to the Readings tab,
      // so there's no Type choice to offer.
      new AddAssignmentModal(this.app, this.plugin, sem.id, cls, () => {
        this.plugin.save();
        this.render();
      }, null, 'Reading', 'Reading').open();
    });

    // 1.16.0: recurring assignments.
    const repeatBtn = controlRow.createEl('button', { cls: 'hc-btn' });
    setIcon(repeatBtn.createSpan({ cls: 'hc-btn-icon' }), 'repeat');
    repeatBtn.createSpan({ text: 'Repeat…' });
    repeatBtn.addEventListener('click', () => {
      new RecurringAssignmentModal(this.app, this.plugin, sem.id, cls, null, { lockedType: 'Reading' }, () => {
        this.plugin.save();
        this.render();
      }).open();
    });

    const list = content.createDiv('hc-reading-list');

    if (items.length === 0) {
      const empty = list.createDiv('hc-empty');
      empty.createDiv({ cls: 'hc-empty-text', text: 'No readings yet.' });
    } else if (displayed.length === 0) {
      const empty = list.createDiv('hc-empty');
      empty.createDiv({ cls: 'hc-empty-text', text: 'All readings done.' });
    } else {
      this._showSeq('assignment', displayed.map(i => ({ classId: cls.id, id: i.assignment.id })));
      for (const { assignment, lectureLabel } of displayed) {
        this._renderReadingRow(list, assignment, lectureLabel, sem, cls);
      }
    }
  }

  _renderReadingRow(container, assignment, lectureLabel, sem, cls) {
    const info = assignment.dueDate ? getDueInfo(assignment.dueDate) : null;
    const linkedResource = assignment.linkedBook
      ? (sem.resources || []).find(r => r.id === assignment.linkedBook)
      : null;

    const row = container.createDiv('hc-reading-row');
    if (isDoneLike(assignment.status)) row.addClass('hc-reading-row--done');

    const iconWrap = row.createDiv('hc-reading-icon');
    setIcon(iconWrap, 'book-open');

    const mid = row.createDiv('hc-reading-mid');
    const titleRow = mid.createDiv('hc-title-flag-row');
    renderSeriesIcon(titleRow, cls, assignment); // 1.16.0
    titleRow.createDiv({ cls: 'hc-reading-title', text: assignment.title });
    renderTermWindowFlag(titleRow, assignment.dueDate, cls, isDoneLike(assignment.status));
    mid.createDiv({ cls: 'hc-reading-context', text: lectureLabel || 'Class-level' });

    // #19: both lines are "what this reading points to", so both get a label
    // and read as one category. Absent-book renders nothing at all rather than
    // "No linked book" — silence matches the note line's own silent-when-absent
    // behaviour, so the two mean the same thing by being missing. A book that
    // was linked and has since vanished is a broken reference, not an absence,
    // so it stays visible and unlabelled.
    if (linkedResource) {
      const bookLine = mid.createDiv('hc-reading-book');
      bookLine.createSpan({ cls: 'hc-reading-ref-label', text: 'Book:' });
      bookLine.createSpan({
        cls: 'hc-reading-ref-value',
        text: linkedResource.author ? `${linkedResource.title} — ${linkedResource.author}` : linkedResource.title,
      });
    } else if (assignment.linkedBook) {
      const bookLine = mid.createDiv('hc-reading-book');
      bookLine.addClass('hc-reading-book--orphan');
      bookLine.setText('Book missing from Library');
    }

    // Note line. Was a bare "Linked note" flag reusing .hc-lecture-note-flag;
    // now carries the filename and matches the book line above it. Own class
    // rather than the shared flag one, so the Lectures tab's flag is untouched.
    const notePath = (assignment.linkedNote || '').trim();
    if (notePath) {
      const noteLine = mid.createDiv('hc-reading-note');
      const noteGone = this.plugin.noteIsMissing(notePath);
      if (noteGone) noteLine.addClass('hc-note-missing');
      noteLine.createSpan({ cls: 'hc-reading-ref-label', text: noteGone ? 'Note missing:' : 'Note:' });
      noteLine.createSpan({ cls: 'hc-reading-ref-value', text: notePath.split('/').pop() });
    }

    // #30: compact reading-pace line — same silent-when-absent treatment as
    // the linked-note flag above it. Click opens the log-progress modal
    // directly; stopPropagation keeps the row's own click (navigate to
    // detail) from also firing. The info icon exists alongside the hover
    // tooltip, not instead of it — Hold Course is isDesktopOnly: false, and
    // a hover-only explanation is simply unreachable on mobile, not just
    // less discoverable. Tapping the icon shows the same text via Notice,
    // which works identically on both platforms.
    const paceLine = getReadingPaceLine(assignment);
    if (paceLine) {
      const paceRow = mid.createDiv('hc-reading-pace-row');
      // #19: labelled to match the Book:/Note: lines above it. Without a label
      // it reads as belonging to whichever reference line sits nearest, when
      // it's actually about the assignment itself — totalPages is user-entered
      // and independent of both the linked book and the linked note. "Pace"
      // rather than "Book pace" or similar deliberately: the number covers
      // however much reading this assignment involves, from whatever sources,
      // which is the one thing true under every workflow.
      paceRow.createSpan({ cls: 'hc-reading-ref-label', text: 'Pace:' });
      const paceEl = paceRow.createSpan({ cls: 'hc-reading-pace-line', text: paceLine.text });
      paceEl.addEventListener('click', (e) => {
        e.stopPropagation();
        new ReadingPaceLogModal(this.app, assignment, () => {
          this.plugin.save();
          this.render();
        }).open();
      });
      if (paceLine.tooltip) {
        // #30 follow-up: the tooltip lives on the icon only, not also on the
        // line. Both carried it originally, which fired the same text twice —
        // once hovering the text, again hovering the icon inside it. The
        // icon's job is to advertise that an explanation exists; it doesn't
        // need to be a second copy of it.
        const infoIcon = paceRow.createSpan({ cls: 'hc-reading-pace-info' });
        setIcon(infoIcon, 'info');
        infoIcon.setAttribute('aria-label', paceLine.tooltip);
        infoIcon.addEventListener('click', (e) => {
          e.stopPropagation();
          new Notice(paceLine.tooltip, 6000);
        });
      }
    }

    // Right: status + due date — identical pattern to the Assignments row,
    // just without the type pill or grade chip (neither applies to Reading).
    const right = row.createDiv('hc-assign-due');
    const isDone = isDoneLike(assignment.status);

    const statusEl = right.createDiv({ cls: `hc-assign-status hc-assign-status--${assignment.status} hc-status-clickable` });
    statusEl.setText(statusLabel(assignment.status));
    statusEl.setAttribute('aria-label', 'Click to change status');
    statusEl.addEventListener('click', (e) => {
      e.stopPropagation();
      assignment.status = cycleStatus(assignment.status);
      this.plugin.save();
      this.render(true);
    });

    if (info) {
      right.createDiv({ cls: 'hc-assign-due-label', text: 'Due' });
      const dateEl = right.createDiv({ cls: 'hc-assign-due-date', text: formatDate(assignment.dueDate) });
      if (!isDone) {
        paintDue(dateEl, info);
        if (info.urgency === 'overdue') {
          const n = right.createDiv({ cls: 'hc-assign-due-note', text: 'Overdue' });
          paintDue(n, info);
          addStatusIcon(n, info.urgency);
        } else if (info.urgency !== 'upcoming') {
          const n = right.createDiv({ cls: 'hc-assign-due-note', text: info.note });
          paintDue(n, info);
          addStatusIcon(n, info.urgency);
        } else {
          right.createDiv({ cls: 'hc-assign-due-note', text: info.note });
        }
      }
    }

    row.addEventListener('click', () => this.navigate('assignment', cls.id, null, assignment.id));
  }

  // ─── Assignment detail ────────────────────────────────────────────────────

  _renderAssignmentDetail(content) {
    const sem = this._getViewedSemester();
    if (!sem) { this.navigate('dashboard'); return; }
    const cls = sem.classes.find(c => c.id === this.currentClassId);
    if (!cls) { this.navigate('dashboard'); return; }
    const result = this.plugin.findAssignment(sem.id, cls.id, this.currentAssignmentId);
    if (!result) { this.currentTab = 'Assignments'; this.navigate('class', cls.id); return; }

    const { assignment, lectureId } = result;
    const color = getColor(cls.colorIndex);
    const typeStyle = getTypeStyle(assignment.type);

    // Top bar: back button + prev/next nav
    // #57: step within the item's own tab — Readings among Readings, the rest
    // among the rest — since #9 split them. The counter follows suit.
    const isReading = assignment.type === 'Reading';
    const assignSorted = getAssignmentsSorted(cls)
      .filter(item => (item.assignment.type === 'Reading') === isReading);
    const aNb = this._seqNeighbours('assignment', assignment.id);
    const assignIdx = aNb ? aNb.index : assignSorted.findIndex(item => item.assignment.id === assignment.id);
    const assignTotal = aNb ? aNb.total : assignSorted.length;
    const prevAssign = aNb ? aNb.prev : (assignIdx > 0 ? assignSorted[assignIdx - 1] : null);
    const nextAssign = aNb ? aNb.next : (assignIdx < assignSorted.length - 1 ? assignSorted[assignIdx + 1] : null);

    const topbar = content.createDiv('hc-detail-topbar');
    const backBtn = topbar.createEl('button', { cls: 'hc-btn hc-lecture-back-btn' });
    const backIcon = backBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(backIcon, 'arrow-left');
    // #56: read the origin captured on entry, not previousScreen.
    const origin = this.assignmentOrigin || {};
    const srcLecId = origin.lectureId;
    const fromGlobal = origin.screen === 'assignments';
    const fromLecture = origin.screen === 'lecture' && !!srcLecId && cls.lectures.some(l => l.id === srcLecId);
    let backLabel = classLabel(cls);
    if (fromGlobal) backLabel = 'All Assignments';
    else if (fromLecture) backLabel = `Lecture ${getLecturesSorted(cls).findIndex(l => l.id === srcLecId) + 1}`;
    this._bindBack(backBtn, backLabel, () => {
      if (fromGlobal) {
        this.navigate('assignments');
      } else if (fromLecture) {
        this.navigate('lecture', cls.id, srcLecId);
      } else {
        // #9: back to Readings for a Reading item, Assignments otherwise.
        this.currentTab = assignment.type === 'Reading' ? 'Readings' : 'Assignments';
        this.navigate('class', cls.id);
      }
    });

    const assignNavEl = topbar.createDiv('hc-detail-nav');
    const prevAssignBtn = assignNavEl.createEl('button', { cls: 'hc-detail-nav-btn' });
    setIcon(prevAssignBtn, 'chevron-left');
    prevAssignBtn.disabled = !prevAssign;
    prevAssignBtn.addEventListener('click', () => {
      if (!prevAssign) return;
      if (aNb) this._stepInSeq(aNb.seq, 'assignment', prevAssign);
      else this._step('assignment', cls.id, prevAssign.lectureId, prevAssign.assignment.id);
    });
    assignNavEl.createSpan({ cls: 'hc-detail-nav-pos', text: assignIdx >= 0 ? `${assignIdx + 1} / ${assignTotal}` : '' });
    const nextAssignBtn = assignNavEl.createEl('button', { cls: 'hc-detail-nav-btn' });
    setIcon(nextAssignBtn, 'chevron-right');
    nextAssignBtn.disabled = !nextAssign;
    nextAssignBtn.addEventListener('click', () => {
      if (!nextAssign) return;
      if (aNb) this._stepInSeq(aNb.seq, 'assignment', nextAssign);
      else this._step('assignment', cls.id, nextAssign.lectureId, nextAssign.assignment.id);
    });

    // Type pill + title
    const titleRow = content.createDiv('hc-assign-detail-title-row');
    const pill = titleRow.createSpan({ cls: 'hc-assign-pill hc-assign-pill--lg' });
    fillTypePill(pill, assignment.type || 'Other', this.plugin.data.settings);
    pill.style.color = pillText(typeStyle);
    pill.style.background = typeStyle.bg;

    const assignTitleFlagRow = content.createDiv('hc-title-flag-row');
    assignTitleFlagRow.createDiv({ cls: 'hc-lecture-detail-title', text: assignment.title });
    renderTermWindowFlag(assignTitleFlagRow, assignment.dueDate, cls, isDoneLike(assignment.status));

    // Lecture context
    let lecTitle = 'Class-level';
    if (lectureId) {
      const lec = cls.lectures.find(l => l.id === lectureId);
      if (lec) {
        const sorted = getLecturesSorted(cls);
        const num = sorted.indexOf(lec) + 1;
        lecTitle = `Lecture ${num} — ${lec.title}`;
      }
    }
    content.createDiv({ cls: 'hc-assign-detail-lecture', text: lecTitle });

    // Due date
    if (assignment.dueDate) {
      const info = getDueInfo(assignment.dueDate);
      const dueRow = content.createDiv('hc-assign-detail-due');
      const dueAt = assignment.dueTime ? ` at ${formatTimeShort(assignment.dueTime)}` : '';
      dueRow.createSpan({ text: `Due ${formatDateLong(assignment.dueDate)}${dueAt}` });
      if (info && info.urgency !== 'upcoming' && !isDoneLike(assignment.status)) {
        const chip = dueRow.createSpan({ cls: 'hc-assign-detail-due-chip', text: info.note });
        paintDue(chip, info);
        addStatusIcon(chip, info.urgency);
      }
    }

    // 1.16.0: part of a series.
    const series = assignment.seriesId ? findSeries(cls, assignment.seriesId) : null;
    if (series) {
      const occ = seriesOccurrences(cls, series.id);
      const seriesRow = content.createDiv('hc-assign-detail-series');
      setIcon(seriesRow.createSpan({ cls: 'hc-series-icon' }), 'repeat');
      seriesRow.createSpan({ text: `Part of a series: ${describeSeries(series)}, ${occ.findIndex(o => o.assignment === assignment) + 1} of ${occ.length}` });
      const btns = seriesRow.createDiv('hc-assign-detail-series-btns');
      const editSeries = btns.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Edit series' });
      editSeries.addEventListener('click', () => {
        const date = assignment.dueDate;
        const opts = series.type === 'Reading' ? { lockedType: 'Reading' } : { excludeTypes: ['Reading'] };
        new RecurringAssignmentModal(this.app, this.plugin, sem.id, cls, series, opts, () => {
          this.plugin.save();
          // An untouched occurrence is replaced: stay on the one for this date.
          if (!this.plugin.findAssignment(sem.id, cls.id, assignment.id)) {
            const o = seriesOccurrences(cls, series.id).find(x => x.assignment.dueDate === date);
            if (o) this.currentAssignmentId = o.assignment.id;
          }
          this.render();
        }).open();
      });
      const endSeries = btns.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'End series' });
      endSeries.addEventListener('click', () => {
        new EndSeriesModal(this.app, this.plugin, sem.id, cls, series, () => {
          this.plugin.save();
          this.render();
        }).open();
      });
    }

    // Actions row
    const actionsRow = content.createDiv('hc-lecture-detail-actions');

    const statusBtn = actionsRow.createEl('button', { cls: `hc-lecture-status-btn hc-lecture-status-btn--${assignment.status}` });
    statusBtn.setText(statusLabel(assignment.status));
    statusBtn.addEventListener('click', () => {
      assignment.status = cycleStatus(assignment.status);
      this.plugin.save();
      this.render();
    });

    const editBtn = actionsRow.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const editIcon = editBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(editIcon, 'pencil');
    editBtn.createSpan({ text: 'Edit' });
    editBtn.addEventListener('click', () => {
      new EditAssignmentModal(this.app, this.plugin, sem.id, cls, assignment, () => {
        this.plugin.save();
        this.render();
      }).open();
    });

    // #65: Move button removed; the lecture is changed in Edit now.

    const deleteBtn = actionsRow.createEl('button', { cls: 'hc-btn hc-btn--sm hc-btn--danger' });
    const deleteIcon = deleteBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(deleteIcon, 'trash-2');
    deleteBtn.createSpan({ text: 'Delete' });
    deleteBtn.addEventListener('click', () => {
      new DeleteAssignmentModal(this.app, this.plugin, sem.id, cls.id, assignment, () => {
        this.plugin.save();
        // #9: land on Readings after deleting a Reading item.
        this.currentTab = assignment.type === 'Reading' ? 'Readings' : 'Assignments';
        // No history entry: the screen being left no longer exists (#32).
        this._step('class', cls.id);
      }).open();
    });

    // Notes
    content.createDiv({ cls: 'hc-lecture-section-label', text: 'Notes' });
    const textarea = content.createEl('textarea', { cls: 'hc-lecture-notes' });
    textarea.value = assignment.notes || '';
    textarea.placeholder = 'Add notes…';
    textarea.addEventListener('blur', () => {
      assignment.notes = textarea.value;
      this.plugin.save();
    });

    // Grade (not Reading, and only if the class tracks grades — #9 gate
    // mirrors the Linked Book gate just below, opposite condition, same
    // mechanism; #12 gate hides Grade entirely for a self-study/audited
    // class. A reading is never graded, so the field never renders for
    // one; existing data in assignment.grade, if any, is left untouched,
    // just not shown.
    if (assignment.type !== 'Reading' && isClassGraded(cls)) {
      content.createDiv({ cls: 'hc-lecture-section-label', text: 'Grade' });
      const gradeInput = content.createEl('input', { cls: 'hc-assign-link-input', type: 'text' });
      gradeInput.placeholder = 'e.g. A, 92%, Pass';
      gradeInput.value = assignment.grade || '';
      gradeInput.addEventListener('blur', () => {
        assignment.grade = gradeInput.value;
        this.plugin.save();
      });
    }

    // Linked book (Reading only)
    if (assignment.type === 'Reading') {
      content.createDiv({ cls: 'hc-lecture-section-label', text: 'Linked Book' });
      const bookSection = content.createDiv('hc-assign-book-section');

      // #59: both read fresh on every redraw. Computed once per render, the
      // class list missed a book quick-added from this section, so a later
      // "Change" opened a picker without it; and the orphan note came back
      // after Remove on a reading that had opened with a missing book.
      let classResources = [];

      const renderBookSection = () => {
        bookSection.empty();
        classResources = (sem.resources || []).filter(r => (r.classIds || []).includes(cls.id));
        const res = assignment.linkedBook ? (sem.resources || []).find(r => r.id === assignment.linkedBook) : null;
        const isOrphaned = !!assignment.linkedBook && !res;

        if (res) {
          const bookRow = bookSection.createDiv('hc-assign-book-row');
          const bookLink = bookRow.createDiv('hc-assign-book-link');
          bookLink.createDiv({ cls: 'hc-assign-book-title', text: res.title });
          if (res.author) bookLink.createDiv({ cls: 'hc-assign-book-author', text: res.author });
          bookLink.addEventListener('click', () => this.navigate('resource', cls.id, null, null, null, res.id));

          const bookActions = bookRow.createDiv('hc-assign-book-actions');
          const changeBtn = bookActions.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Change' });
          changeBtn.addEventListener('click', () => {
            new ResourcePickSuggestModal(this.app, classResources, (resource) => {
              assignment.linkedBook = resource.id;
              this.plugin.save();
              renderBookSection();
            }, (titleHint) => {
              new QuickAddResourceModal(this.app, this.plugin, sem.id, cls.id, titleHint, (resource) => {
                assignment.linkedBook = resource.id;
                this.plugin.save();
                renderBookSection();
              }).open();
            }).open();
          });
          const removeBtn = bookActions.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Remove' });
          removeBtn.addEventListener('click', () => {
            assignment.linkedBook = '';
            this.plugin.save();
            renderBookSection();
          });
        } else {
          const emptyRow = bookSection.createDiv('hc-assign-book-empty');
          if (isOrphaned) emptyRow.createSpan({ cls: 'hc-assign-book-orphan', text: 'Book not found in Library. ' });
          const selectBtn = emptyRow.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Select from Library' });
          selectBtn.addEventListener('click', () => {
            new ResourcePickSuggestModal(this.app, classResources, (resource) => {
              assignment.linkedBook = resource.id;
              this.plugin.save();
              renderBookSection();
            }, (titleHint) => {
              new QuickAddResourceModal(this.app, this.plugin, sem.id, cls.id, titleHint, (resource) => {
                assignment.linkedBook = resource.id;
                this.plugin.save();
                renderBookSection();
              }).open();
            }).open();
          });
        }
      };
      renderBookSection();
    }

    // #20/#63: the pace and goal sections below read the linked note, so a
    // link change repaints them too. They assign this when they render.
    let refreshNoteDependents = () => {};

    // Linked note (all types)
    {
      content.createDiv({ cls: 'hc-lecture-section-label', text: 'Linked Note' });
      const noteSection = content.createDiv('hc-assign-note-section');

      // #74: Create note makes one from the assignment template, linked and opened.
      this._renderNoteField(noteSection, {
        getPath: () => assignment.linkedNote,
        setPath: (p) => { assignment.linkedNote = p; },
        placeholder: 'path/to/note.md',
        onChange: () => refreshNoteDependents(),
        create: (onLinked) => {
          const lecIdx = lectureId ? getLecturesSorted(cls).findIndex(l => l.id === lectureId) : -1;
          this.plugin.createAndLinkNote('assignment', cls, assignment, lecIdx >= 0 ? lecIdx + 1 : null, onLinked);
        },
      });
    }

    // #30: reading pace, Reading only. Presence-based: assignment.readingPace
    // absent means never tracked. The toggle purely controls readingPace.hidden
    // once the object exists — it never re-opens the setup modal on its own.
    // Editing setup (total pages / target date) lives inside the log-progress
    // modal instead of here, so it's reachable without a toggle-off/on cycle.
    if (assignment.type === 'Reading') {
      content.createDiv({ cls: 'hc-lecture-section-label', text: 'Reading Pace' });
      const paceSection = content.createDiv('hc-reading-pace-section');

      const renderPaceSection = () => {
        paceSection.empty();

        new Setting(paceSection).setName('Track pace for this reading').addToggle(toggle => {
          toggle.setValue(!!(assignment.readingPace && !assignment.readingPace.hidden));
          toggle.onChange(value => {
            if (value) {
              if (!assignment.readingPace) {
                new ReadingPaceSetupModal(this.app, assignment, () => {
                  this.plugin.save();
                  renderPaceSection();
                }).open();
                return;
              }
              assignment.readingPace.hidden = false;
            } else if (assignment.readingPace) {
              assignment.readingPace.hidden = true;
            }
            this.plugin.save();
            renderPaceSection();
          });
        });

        const paceLine = getReadingPaceLine(assignment);
        if (paceLine) {
          const paceRow = paceSection.createDiv('hc-reading-pace-row');
          const lineEl = paceRow.createSpan({ cls: 'hc-reading-pace-line', text: paceLine.text });
          lineEl.addEventListener('click', () => {
            new ReadingPaceLogModal(this.app, assignment, () => {
              this.plugin.save();
              renderPaceSection();
            }).open();
          });
          if (paceLine.tooltip) {
            // #30 follow-up: icon-only tooltip, same as the Readings row —
            // see that call site for the full reasoning.
            const infoIcon = paceRow.createSpan({ cls: 'hc-reading-pace-info' });
            setIcon(infoIcon, 'info');
            infoIcon.setAttribute('aria-label', paceLine.tooltip);
            infoIcon.addEventListener('click', (e) => {
              e.stopPropagation();
              new Notice(paceLine.tooltip, 6000);
            });
          }
        }
      };
      renderPaceSection();
      refreshNoteDependents = renderPaceSection;
    }

    // #20: word goal, Writing only. Same presence/hidden pattern as reading
    // pace. Progress comes from the linked draft note, so the line opens the
    // goal dialog (target words, by when) rather than a log.
    if (assignment.type === 'Writing') {
      content.createDiv({ cls: 'hc-lecture-section-label', text: 'Word Goal' });
      const goalSection = content.createDiv('hc-reading-pace-section');

      const renderGoalSection = () => {
        goalSection.empty();
        const reopen = () => { this.plugin.save(); renderGoalSection(); };

        new Setting(goalSection).setName('Track a word goal for this writing').addToggle(toggle => {
          toggle.setValue(!!(assignment.writingGoal && !assignment.writingGoal.hidden));
          toggle.onChange(value => {
            if (value) {
              if (!assignment.writingGoal) {
                if (!(HC.measure && HC.measure.isMarkdown(assignment.linkedNote))) {
                  new Notice('Link your draft (a Markdown note) in Linked Note first.');
                  renderGoalSection();
                  return;
                }
                new WritingGoalModal(this.app, assignment, reopen).open();
                return;
              }
              assignment.writingGoal.hidden = false;
            } else if (assignment.writingGoal) {
              assignment.writingGoal.hidden = true;
            }
            reopen();
          });
        });

        const goalLine = getWritingGoalLine(assignment);
        if (goalLine) {
          const row = goalSection.createDiv('hc-reading-pace-row');
          const lineEl = row.createSpan({ cls: 'hc-reading-pace-line', text: goalLine.text });
          lineEl.addEventListener('click', () => new WritingGoalModal(this.app, assignment, reopen).open());
          if (goalLine.tooltip) {
            const infoIcon = row.createSpan({ cls: 'hc-reading-pace-info' });
            setIcon(infoIcon, 'info');
            infoIcon.setAttribute('aria-label', goalLine.tooltip);
            infoIcon.addEventListener('click', (e) => {
              e.stopPropagation();
              new Notice(goalLine.tooltip, 6000);
            });
          }
        }
      };
      renderGoalSection();
      refreshNoteDependents = renderGoalSection;
    }
  }

  // ─── Exam list ────────────────────────────────────────────────────────────

  // ─── #67 Grades tab ────────────────────────────────────────────────────────
  // Current grade, target ("what do I need?"), weights by type, the scale, and
  // the graded work as read. Inputs save on change and redraw in place.
  _renderGradesTab(content, sem, cls, color) {
    // Redraw after focus settles, then put focus back on the same field, so
    // Tab from one weight to the next keeps working.
    const save = () => {
      this.plugin.save();
      setTimeout(() => {
        const ae = (this.contentEl.ownerDocument || document).activeElement; // 1.17.1
        const key = ae && ae.dataset ? ae.dataset.hcFocus : null;
        this.render(true);
        if (key) { const el = this.contentEl.querySelector(`[data-hc-focus="${key}"]`); if (el) el.focus(); }
      }, 0);
    };
    const g = computeClassGrade(this.plugin, cls);
    const wrap = content.createDiv('hc-grades');

    // Summary
    const summary = wrap.createDiv('hc-grades-summary');
    if (g.current === null) {
      summary.createDiv({ cls: 'hc-grades-current hc-grades-current--empty', text: 'No grades yet' });
      summary.createDiv({ cls: 'hc-grades-sub', text: 'Enter grades on assignments and exams, and they’ll be counted here.' });
    } else {
      const cur = summary.createDiv('hc-grades-current');
      cur.createSpan({ cls: 'hc-grades-letter', text: g.letter });
      cur.createSpan({ cls: 'hc-grades-pct', text: `${formatPercent(g.current)}%` });
      summary.createDiv({ cls: 'hc-grades-sub', text: 'Current grade, from graded work so far.' });
    }
    const facts = [];
    const credits = getClassCredits(cls);
    if (credits !== null) facts.push(`${credits} ${credits === 1 ? 'credit' : 'credits'}`);
    const typedFinal = (cls.finalGrade || '').trim();
    if (typedFinal) facts.push(`Final grade: ${typedFinal}`);
    if (facts.length) summary.createDiv({ cls: 'hc-grades-sub', text: facts.join(' · ') });

    // Target
    const tSec = wrap.createDiv('hc-grades-section');
    tSec.createDiv({ cls: 'hc-grades-heading', text: 'Target' });
    const tRow = tSec.createDiv('hc-grades-row');
    tRow.createSpan({ cls: 'hc-grades-label', text: 'Grade you’re aiming for' });
    const tInput = tRow.createEl('input', { cls: 'hc-grades-input', attr: { type: 'text', placeholder: 'B or 85', 'data-hc-focus': 'target' } });
    tInput.value = cls.targetGrade || '';
    tInput.addEventListener('change', () => {
      const v = tInput.value.trim();
      if (v) cls.targetGrade = v; else delete cls.targetGrade;
      save();
    });
    const tText = gradeTargetText(g, cls.targetGrade);
    if (tText) tSec.createDiv({ cls: 'hc-grades-result' + (tText.warn ? ' hc-grades-result--warn' : ''), text: tText.text });

    // Weights
    const wSec = wrap.createDiv('hc-grades-section');
    wSec.createDiv({ cls: 'hc-grades-heading', text: 'Weights' });
    wSec.createDiv({ cls: 'hc-grades-desc', text: 'Percent of the final grade for each type, from your syllabus. Leave them all blank to count every graded item equally.' });
    const counts = {};
    for (const { category } of getGradedItems(cls)) counts[category] = (counts[category] || 0) + 1;
    const types = [...getAssignmentTypes(this.plugin).filter(t => t !== 'Reading'), ...getExamTypes(this.plugin)];
    for (const k of Object.keys(cls.gradeWeights || {})) if (!types.includes(k)) types.push(k);
    for (const k of Object.keys(counts)) if (!types.includes(k)) types.push(k);
    for (const type of types) {
      const row = wSec.createDiv('hc-grades-row');
      const label = row.createSpan({ cls: 'hc-grades-label', text: type });
      label.createSpan({ cls: 'hc-grades-count', text: counts[type] ? ` (${counts[type]})` : ' (none yet)' });
      const input = row.createEl('input', { cls: 'hc-grades-input hc-grades-input--num', attr: { type: 'number', min: '0', step: 'any', placeholder: '—', 'data-hc-focus': `w:${type}` } });
      const cur = cls.gradeWeights && cls.gradeWeights[type];
      input.value = cur != null && cur !== '' ? String(cur) : '';
      row.createSpan({ cls: 'hc-grades-unit', text: '%' });
      input.addEventListener('change', () => {
        const n = Number(input.value);
        const w = { ...(cls.gradeWeights || {}) };
        if (input.value.trim() !== '' && Number.isFinite(n) && n > 0) w[type] = n; else delete w[type];
        if (Object.keys(w).length) cls.gradeWeights = w; else delete cls.gradeWeights;
        save();
      });
    }
    if (g.weightTotal !== null && Math.abs(g.weightTotal - 100) > 1e-9) {
      wSec.createDiv({ cls: 'hc-grades-note', text: `Weights add up to ${formatPercent(g.weightTotal)}%. Hold Course scales them to 100%.` });
    }

    // Left out of the calculation
    const notes = [];
    if (g.unweighted.length) {
      for (const [t, n] of Object.entries(g.unweightedCats)) notes.push(n === 1 ? `${t} has no weight, so its item isn’t counted.` : `${t} has no weight, so its ${n} items aren’t counted.`);
    }
    for (const it of g.unreadable) notes.push(`Couldn’t read the grade “${(it.grade || '').trim()}” on ${it.title || 'an item'}, so it isn’t counted.`);
    for (const n of notes) wrap.createDiv({ cls: 'hc-grades-note', text: n });

    // Scale
    const sSec = wrap.createDiv('hc-grades-section');
    sSec.createDiv({ cls: 'hc-grades-heading', text: 'Grading scale' });
    const own = !!normalizeGradeScale(cls.gradeScale);
    const tgl = sSec.createDiv('hc-grades-row');
    const cb = tgl.createEl('input', { attr: { type: 'checkbox', id: `hc-own-scale-${cls.id}` } });
    cb.checked = own;
    tgl.createEl('label', { cls: 'hc-grades-label', text: 'Use a different scale for this class', attr: { for: `hc-own-scale-${cls.id}` } });
    cb.addEventListener('change', () => {
      if (cb.checked) cls.gradeScale = getGradeScale(this.plugin, null);
      else delete cls.gradeScale;
      save();
    });
    if (own) {
      renderGradeScaleEditor(sSec, cls.gradeScale, rows => { cls.gradeScale = rows; save(); });
    } else {
      sSec.createDiv({ cls: 'hc-grades-desc', text: 'Using the scale from settings: ' + g.scale.map(r => `${r.letter} ${formatPercent(r.min)}`).join(' · ') });
    }

    // Graded work, as read
    const items = getGradedItems(cls);
    const iSec = wrap.createDiv('hc-grades-section');
    iSec.createDiv({ cls: 'hc-grades-heading', text: 'Graded work' });
    if (!items.length) {
      iSec.createDiv({ cls: 'hc-empty-text', text: 'No assignments or exams yet.' });
      return;
    }
    const table = iSec.createEl('table', { cls: 'hc-grades-table' });
    const head = table.createEl('tr');
    for (const h of ['Item', 'Type', 'Grade', 'Counts as']) head.createEl('th', { text: h });
    for (const { item, category } of items) {
      const tr = table.createEl('tr');
      tr.createEl('td', { text: item.title || '(untitled)' });
      tr.createEl('td', { text: category });
      const text = (item.grade || '').trim();
      tr.createEl('td', { text: text || '—' });
      const pct = text ? parseGrade(text, g.scale) : null;
      const left = g.weightTotal !== null && g.unweighted.includes(item);
      const shown = left ? 'not counted' : !text ? 'remaining' : pct === null ? 'not counted' : `${formatPercent(pct)}%`;
      tr.createEl('td', { cls: shown.startsWith('not') ? 'hc-grades-muted' : '', text: shown });
    }
  }

  _renderExamList(content, sem, cls, color) {
    if (cls.examShowDone === undefined) cls.examShowDone = true;
    const showDone = cls.examShowDone;

    const exams = [...(cls.exams || [])].sort((a, b) => {
      if (!a.dueDate && !b.dueDate) return 0;
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      return a.dueDate.localeCompare(b.dueDate);
    });

    const displayed = showDone ? exams : exams.filter(e => !isDoneLike(e.status));

    const controlRow = content.createDiv('hc-assign-controls');
    const doneToggle = controlRow.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const doneIcon = doneToggle.createSpan({ cls: 'hc-btn-icon' });
    setIcon(doneIcon, showDone ? 'eye-off' : 'eye');
    doneToggle.createSpan({ text: showDone ? 'Hide done' : 'Show done' });
    doneToggle.addEventListener('click', () => {
      cls.examShowDone = !cls.examShowDone;
      this.plugin.save();
      this.render(true); // #60: keep scroll, as #37 did for the other lists
    });

    const addBtn = controlRow.createEl('button', { cls: 'hc-btn' });
    const addIcon = addBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(addIcon, 'plus');
    addBtn.createSpan({ text: 'Add exam' });
    addBtn.addEventListener('click', () => {
      new AddExamModal(this.app, this.plugin, sem.id, cls, () => {
        this.plugin.save();
        this.render();
      }).open();
    });

    const list = content.createDiv('hc-exam-list');

    if (exams.length === 0) {
      const empty = list.createDiv('hc-empty');
      empty.createDiv({ cls: 'hc-empty-text', text: 'No exams yet.' });
    } else if (displayed.length === 0) {
      const empty = list.createDiv('hc-empty');
      empty.createDiv({ cls: 'hc-empty-text', text: 'All exams done.' });
    } else {
      this._showSeq('exam', displayed.map(e => ({ classId: cls.id, id: e.id })));
      for (const exam of displayed) {
        this._renderExamRow(list, exam, sem, cls);
      }
    }
  }

  _renderExamRow(container, exam, sem, cls) {
    const row = container.createDiv('hc-exam-row');

    // Stacked date block
    const dateBlock = row.createDiv('hc-exam-date-block');
    if (exam.dueDate) {
      const d = new Date(exam.dueDate + 'T12:00:00');
      dateBlock.createDiv({
        cls: 'hc-exam-month',
        text: d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
      });
      dateBlock.createDiv({ cls: 'hc-exam-day', text: String(d.getDate()) });
    } else {
      dateBlock.createDiv({ cls: 'hc-exam-month', text: '—' });
    }

    // Name + countdown
    const info = row.createDiv('hc-exam-info');
    const titleRow = info.createDiv('hc-title-flag-row');
    titleRow.createDiv({ cls: 'hc-exam-name', text: exam.title });
    renderTermWindowFlag(titleRow, exam.dueDate, cls, isDoneLike(exam.status));
    if (getExamType(exam) !== 'Exam') info.createDiv({ cls: 'hc-exam-type', text: getExamType(exam) });

    if (isDoneLike(exam.status)) {
      if ((exam.grade || '').trim() && isClassGraded(cls)) {
        info.createSpan({ cls: 'hc-grade-chip hc-grade-chip--exam', text: exam.grade.trim() });
      }
    } else if (exam.dueDate) {
      const diff = getDaysUntil(exam.dueDate);
      let countdownText = '';
      if (diff === 0) countdownText = 'Today';
      else if (diff === 1) countdownText = 'Tomorrow';
      else if (diff > 0) countdownText = `${diff} days away`;
      else countdownText = `${Math.abs(diff)} day${Math.abs(diff) === 1 ? '' : 's'} ago`;

      const chip = info.createSpan({ cls: 'hc-exam-countdown' });
      chip.setText(countdownText);
      if (diff !== null && diff <= 0) chip.addClass('hc-exam-countdown--past');
      else if (diff !== null && diff <= 7) chip.addClass('hc-exam-countdown--soon');
    }

    // Exams are two-state (matches the detail view's done toggle) — no 'in progress'
    const statusEl = row.createDiv({
      cls: `hc-assign-status hc-assign-status--${exam.status === 'done' ? 'done' : 'not-started'} hc-status-clickable hc-exam-status`,
    });
    statusEl.setText(exam.status === 'done' ? 'Done' : 'Mark done');
    statusEl.setAttribute('aria-label', 'Click to change status');
    statusEl.addEventListener('click', (e) => {
      e.stopPropagation();
      exam.status = exam.status === 'done' ? 'not-started' : 'done';
      this.plugin.save();
      this.render(true); // #60
    });

    row.addEventListener('click', () => this.navigate('exam', cls.id, null, null, exam.id));
  }

  // ─── Exam detail ──────────────────────────────────────────────────────────

  _renderExamDetail(content) {
    const sem = this._getViewedSemester();
    if (!sem) { this.navigate('dashboard'); return; }
    const cls = sem.classes.find(c => c.id === this.currentClassId);
    if (!cls) { this.navigate('dashboard'); return; }
    const exam = this.plugin.findExam(sem.id, cls.id, this.currentExamId);
    if (!exam) { this.currentTab = 'Exams'; this.navigate('class', cls.id); return; }

    const color = getColor(cls.colorIndex);

    // Top bar: back button + prev/next nav
    const examSorted = getExamsSorted(cls);
    const eNb = this._seqNeighbours('exam', exam.id);
    const examIdx = eNb ? eNb.index : examSorted.findIndex(e => e.id === exam.id);
    const examTotal = eNb ? eNb.total : examSorted.length;
    const prevExam = eNb ? eNb.prev : (examIdx > 0 ? examSorted[examIdx - 1] : null);
    const nextExam = eNb ? eNb.next : (examIdx < examSorted.length - 1 ? examSorted[examIdx + 1] : null);

    const topbar = content.createDiv('hc-detail-topbar');
    const backBtn = topbar.createEl('button', { cls: 'hc-btn hc-lecture-back-btn' });
    const backIcon = backBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(backIcon, 'arrow-left');
    this._bindBack(backBtn, classLabel(cls), () => {
      this.currentTab = 'Exams';
      this.navigate('class', cls.id);
    });

    const examNavEl = topbar.createDiv('hc-detail-nav');
    const prevExamBtn = examNavEl.createEl('button', { cls: 'hc-detail-nav-btn' });
    setIcon(prevExamBtn, 'chevron-left');
    prevExamBtn.disabled = !prevExam;
    prevExamBtn.addEventListener('click', () => {
      if (!prevExam) return;
      if (eNb) this._stepInSeq(eNb.seq, 'exam', prevExam);
      else this._step('exam', cls.id, null, null, prevExam.id);
    });
    examNavEl.createSpan({ cls: 'hc-detail-nav-pos', text: examIdx >= 0 ? `${examIdx + 1} / ${examTotal}` : '' });
    const nextExamBtn = examNavEl.createEl('button', { cls: 'hc-detail-nav-btn' });
    setIcon(nextExamBtn, 'chevron-right');
    nextExamBtn.disabled = !nextExam;
    nextExamBtn.addEventListener('click', () => {
      if (!nextExam) return;
      if (eNb) this._stepInSeq(eNb.seq, 'exam', nextExam);
      else this._step('exam', cls.id, null, null, nextExam.id);
    });

    // Title
    const titleRow = content.createDiv('hc-title-flag-row');
    titleRow.createDiv({ cls: 'hc-lecture-detail-title', text: exam.title });
    renderTermWindowFlag(titleRow, exam.dueDate, cls, isDoneLike(exam.status));

    // Type and due date
    const examTime = formatItemTime(itemTimes({ kind: 'exam', exam }));
    const examMeta = [getExamType(exam), exam.dueDate ? formatDateLong(exam.dueDate) : '', examTime].filter(Boolean).join(' · ');
    content.createDiv({ cls: 'hc-lecture-detail-date', text: examMeta });

    // Actions row
    const actionsRow = content.createDiv('hc-lecture-detail-actions');

    const doneBtn = actionsRow.createEl('button', {
      cls: `hc-lecture-status-btn hc-lecture-status-btn--${exam.status === 'done' ? 'done' : 'not-started'}`,
    });
    doneBtn.setText(exam.status === 'done' ? 'Done' : 'Mark done');
    doneBtn.addEventListener('click', () => {
      exam.status = exam.status === 'done' ? 'not-started' : 'done';
      this.plugin.save();
      this.render();
    });

    const editBtn = actionsRow.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const editIcon = editBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(editIcon, 'pencil');
    editBtn.createSpan({ text: 'Edit' });
    editBtn.addEventListener('click', () => {
      new EditExamModal(this.app, this.plugin, sem.id, cls.id, exam, () => {
        this.plugin.save();
        this.render();
      }).open();
    });

    const deleteBtn = actionsRow.createEl('button', { cls: 'hc-btn hc-btn--sm hc-btn--danger' });
    const deleteIcon = deleteBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(deleteIcon, 'trash-2');
    deleteBtn.createSpan({ text: 'Delete' });
    deleteBtn.addEventListener('click', () => {
      new DeleteExamModal(this.app, this.plugin, sem.id, cls.id, exam, () => {
        this.plugin.save();
        this.currentTab = 'Exams';
        // No history entry: the screen being left no longer exists (#32).
        this._step('class', cls.id);
      }).open();
    });

    // Notes
    content.createDiv({ cls: 'hc-lecture-section-label', text: 'Notes' });
    const textarea = content.createEl('textarea', { cls: 'hc-lecture-notes' });
    textarea.value = exam.notes || '';
    textarea.placeholder = 'Study scope, topics to review, location…';
    textarea.addEventListener('blur', () => {
      exam.notes = textarea.value;
      this.plugin.save();
    });

    // Grade — #12: hidden entirely for a self-study/audited class.
    if (isClassGraded(cls)) {
      content.createDiv({ cls: 'hc-lecture-section-label', text: 'Grade' });
      const gradeInput = content.createEl('input', { cls: 'hc-assign-link-input', type: 'text' });
      gradeInput.placeholder = 'e.g. A, 92%, Pass';
      gradeInput.value = exam.grade || '';
      gradeInput.addEventListener('blur', () => {
        exam.grade = gradeInput.value;
        this.plugin.save();
      });
    }
  }

  // ─── Library list ─────────────────────────────────────────────────────────

  _renderLibraryList(content, sem, cls, color) {
    // Migrate stale 'class' sort key
    if (sem.librarySort === 'class') sem.librarySort = 'alpha-asc';
    const sortKey = sem.librarySort || 'alpha-asc';
    const resources = getLibraryOrder(sem, this.libraryFilterClassId);

    const sortLabels = { 'alpha-asc': 'A–Z', 'alpha-desc': 'Z–A', 'status': 'By status' };
    const sortCycle  = { 'alpha-asc': 'alpha-desc', 'alpha-desc': 'status', 'status': 'alpha-asc' };
    const sortIcons  = { 'alpha-asc': 'arrow-up-narrow-wide', 'alpha-desc': 'arrow-down-narrow-wide', 'status': 'layers' };

    const controlRow = content.createDiv('hc-resource-controls');

    // Left: class filter
    const libFilterWrap = controlRow.createDiv('hc-global-filter-wrap');
    const libFilterBtn  = libFilterWrap.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const libFilterIcon = libFilterBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(libFilterIcon, 'filter');
    const libFilterLabel = this.libraryFilterClassId
      ? classLabel(sem.classes.find(c => c.id === this.libraryFilterClassId), 'All classes')
      : 'All classes';
    libFilterBtn.createSpan({ cls: 'hc-global-filter-label', text: libFilterLabel });
    const libFilterChev = libFilterBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(libFilterChev, 'chevron-down');

    libFilterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const close = this._openFilterDropdown(libFilterBtn, (dropEl) => {
        const allItem = dropEl.createDiv('hc-sem-drop-item');
        if (!this.libraryFilterClassId) allItem.addClass('hc-sem-drop-item--active');
        const allIcon = allItem.createSpan({ cls: 'hc-sem-drop-icon' });
        if (!this.libraryFilterClassId) setIcon(allIcon, 'check');
        allItem.createSpan({ text: 'All classes' });
        allItem.addEventListener('click', () => { this.libraryFilterClassId = null; close(); this.render(); });

        dropEl.createDiv('hc-sem-drop-divider');

        for (const c of (sem.classes || [])) {
          const item = dropEl.createDiv('hc-sem-drop-item');
          if (c.id === this.libraryFilterClassId) item.addClass('hc-sem-drop-item--active');
          const icon = item.createSpan({ cls: 'hc-sem-drop-icon' });
          if (c.id === this.libraryFilterClassId) setIcon(icon, 'check');
          const lbl = item.createSpan({ text: classLabel(c) });
          lbl.style.color = accentText(getColor(c.colorIndex));
          item.addEventListener('click', () => { this.libraryFilterClassId = c.id; close(); this.render(); });
        }
      });
    });

    // Right: sort + add
    const libRightControls = controlRow.createDiv('hc-global-right-controls');

    const sortBtn = libRightControls.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const sortIcon = sortBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(sortIcon, sortIcons[sortKey]);
    sortBtn.createSpan({ text: sortLabels[sortKey] });
    sortBtn.addEventListener('click', () => {
      sem.librarySort = sortCycle[sortKey];
      this.plugin.save();
      this.render(true); // #60
    });

    // 2026-10-29: paste a reading list. The Library filter's class (else the
    // class being viewed) starts selected.
    const bulkBtn = libRightControls.createEl('button', { cls: 'hc-btn' });
    const bulkIcon = bulkBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(bulkIcon, 'list-plus');
    bulkBtn.createSpan({ text: 'Bulk add' });
    bulkBtn.addEventListener('click', () => {
      const preselect = this.libraryFilterClassId || (cls && cls.id) || null;
      new BulkAddResourcesModal(this.app, this.plugin, sem.id, sem.classes, preselect, () => {
        this.plugin.save();
        this.render(true);
      }).open();
    });

    const addBtn = libRightControls.createEl('button', { cls: 'hc-btn' });
    const addIcon = addBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(addIcon, 'plus');
    addBtn.createSpan({ text: 'Add resource' });
    addBtn.addEventListener('click', () => {
      new AddResourceModal(this.app, this.plugin, sem.id, sem.classes, () => {
        this.plugin.save();
        this.render();
      }).open();
    });

    const list = content.createDiv('hc-resource-list');

    if (resources.length === 0) {
      const empty = list.createDiv('hc-empty');
      empty.createDiv({ cls: 'hc-empty-text', text: 'No resources yet. Add your first one above.' });
    } else {
      for (const resource of resources) {
        this._renderLibraryRow(list, resource, sem, cls);
      }
    }
  }

  _renderLibraryRow(container, resource, sem, cls) {
    const row = container.createDiv('hc-resource-row');

    const main = row.createDiv('hc-resource-main');
    main.createDiv({ cls: 'hc-resource-title', text: resource.title });
    if (resource.author) {
      main.createDiv({ cls: 'hc-resource-author', text: resource.author });
    }
    // "Required · Kindle" under the author (2026-10-30: was under the chips
    // on the right, which crowded the row on a phone). Silent when absent.
    const meta = resourceMetaLine(resource);
    if (meta) main.createDiv({ cls: 'hc-resource-meta', text: meta });
    // 2026-10-29: silent when absent (Principle 5).
    if (resource.reminder) {
      const rem = main.createDiv({ cls: 'hc-resource-reminder' });
      const remIcon = rem.createSpan({ cls: 'hc-resource-reminder-icon' });
      setIcon(remIcon, 'sticky-note');
      rem.createSpan({ text: resource.reminder });
    }

    // Right: chips + status.
    const right = row.createDiv('hc-resource-right');

    if (resource.classIds && resource.classIds.length > 0) {
      const chipsEl = right.createDiv('hc-resource-class-chips');
      for (const classId of resource.classIds) {
        const c = sem.classes.find(x => x.id === classId);
        if (c) {
          const chip = chipsEl.createSpan({ cls: 'hc-resource-class-chip', text: classLabel(c) });
          chip.style.color = accentText(getColor(c.colorIndex));
          chip.style.background = getColor(c.colorIndex).bg;
        }
      }
    }

    // #43: toggle in place instead of only on the detail screen. Library was
    // the one list whose status pill had no handler, so the click fell
    // through to the row's navigate below and you had to open the book,
    // toggle there, and come back. Same shape as Lectures/Assignments/
    // Readings/Exams: stopPropagation keeps the row's own click from firing,
    // and render(true) preserves scroll so a long Library doesn't jump to the
    // top on every toggle. 
    const statusEl = right.createDiv({ cls: `hc-resource-status hc-resource-status--${resource.status || 'unread'} hc-status-clickable` });
    statusEl.setText(resourceStatusLabel(resource.status || 'unread'));
    statusEl.setAttribute('aria-label', 'Click to change status');
    statusEl.addEventListener('click', (e) => {
      e.stopPropagation();
      resource.status = cycleResourceStatus(resource.status || 'unread');
      this.plugin.save();
      this.render(true);
    });

    row.addEventListener('click', () => this.navigate('resource', cls.id, null, null, null, resource.id));
  }

  // ─── Resource detail ──────────────────────────────────────────────────────

  _renderResourceDetail(content) {
    const sem = this._getViewedSemester();
    if (!sem) { this.navigate('dashboard'); return; }
    const cls = sem.classes.find(c => c.id === this.currentClassId);
    if (!cls) { this.navigate('dashboard'); return; }
    const resource = this.plugin.findResource(sem.id, this.currentResourceId);
    if (!resource) { this.currentTab = 'Library'; this.navigate('class', cls.id); return; }

    const color = getColor(cls.colorIndex);

    // Top bar: back button + prev/next nav (same layout as Lecture detail)
    const topbar = content.createDiv('hc-detail-topbar');
    const backBtn = topbar.createEl('button', { cls: 'hc-btn hc-lecture-back-btn' });
    const backIcon = backBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(backIcon, 'arrow-left');
    this._bindBack(backBtn, classLabel(cls), () => {
      this.currentTab = 'Library';
      this.navigate('class', cls.id);
    });

    // Steps through the Library list as it was showing: same class filter and
    // sort. Opened from somewhere the filter hides it (an assignment's book
    // link), the arrows walk the whole Library instead. Hidden for one item.
    let order = getLibraryOrder(sem, this.libraryFilterClassId);
    if (!order.includes(resource)) order = getLibraryOrder(sem, null);
    const ri = order.indexOf(resource);
    if (order.length > 1 && ri !== -1) {
      const navEl = topbar.createDiv('hc-detail-nav');
      const prevRes = order[ri - 1] || null;
      const nextRes = order[ri + 1] || null;
      const prevBtn = navEl.createEl('button', { cls: 'hc-detail-nav-btn' });
      setIcon(prevBtn, 'chevron-left');
      prevBtn.disabled = !prevRes;
      prevBtn.addEventListener('click', () => {
        if (prevRes) this._step('resource', cls.id, null, null, null, prevRes.id);
      });
      navEl.createSpan({ cls: 'hc-detail-nav-pos', text: `${ri + 1} / ${order.length}` });
      const nextBtn = navEl.createEl('button', { cls: 'hc-detail-nav-btn' });
      setIcon(nextBtn, 'chevron-right');
      nextBtn.disabled = !nextRes;
      nextBtn.addEventListener('click', () => {
        if (nextRes) this._step('resource', cls.id, null, null, null, nextRes.id);
      });
    }

    // Title
    content.createDiv({ cls: 'hc-lecture-detail-title', text: resource.title });

    // Author
    if (resource.author) {
      content.createDiv({ cls: 'hc-resource-detail-author', text: resource.author });
    }

    // Actions row
    const actionsRow = content.createDiv('hc-lecture-detail-actions');

    const statusBtn = actionsRow.createEl('button', { cls: `hc-lecture-status-btn hc-lecture-status-btn--${resource.status || 'unread'}` });
    statusBtn.setText(resourceStatusLabel(resource.status || 'unread'));
    statusBtn.addEventListener('click', () => {
      resource.status = cycleResourceStatus(resource.status || 'unread');
      this.plugin.save();
      this.render();
    });

    const editBtn = actionsRow.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const editIcon = editBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(editIcon, 'pencil');
    editBtn.createSpan({ text: 'Edit' });
    editBtn.addEventListener('click', () => {
      new EditResourceModal(this.app, this.plugin, sem.id, sem.classes, resource, () => {
        this.plugin.save();
        this.render();
      }).open();
    });

    const deleteBtn = actionsRow.createEl('button', { cls: 'hc-btn hc-btn--sm hc-btn--danger' });
    const deleteIcon = deleteBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(deleteIcon, 'trash-2');
    deleteBtn.createSpan({ text: 'Delete' });
    deleteBtn.addEventListener('click', () => {
      new DeleteResourceModal(this.app, this.plugin, sem.id, resource, () => {
        this.plugin.save();
        this.currentTab = 'Library';
        // No history entry: the screen being left no longer exists (#32).
        this._step('class', cls.id);
      }).open();
    });

    // Classes
    if (resource.classIds && resource.classIds.length > 0) {
      content.createDiv({ cls: 'hc-lecture-section-label', text: 'Classes' });
      const chipsRow = content.createDiv('hc-resource-detail-chips');
      for (const classId of resource.classIds) {
        const c = sem.classes.find(x => x.id === classId);
        if (c) {
          const chip = chipsRow.createSpan({ cls: 'hc-resource-class-chip', text: classLabel(c) });
          chip.style.color = accentText(getColor(c.colorIndex));
          chip.style.background = getColor(c.colorIndex).bg;
        }
      }
    }

    // Type
    if (resource.type) {
      content.createDiv({ cls: 'hc-lecture-section-label', text: 'Type' });
      content.createDiv({ cls: 'hc-resource-detail-type', text: resource.type });
    }
    // #44 C: silent when absent.
    if (RESOURCE_ROLES[resource.role]) {
      content.createDiv({ cls: 'hc-lecture-section-label', text: 'Use' });
      content.createDiv({ cls: 'hc-resource-detail-type', text: RESOURCE_ROLES[resource.role] });
    }
    // 2026-10-29: silent when absent.
    if (resource.myCopy) {
      content.createDiv({ cls: 'hc-lecture-section-label', text: 'My copy' });
      content.createDiv({ cls: 'hc-resource-detail-type', text: resource.myCopy });
    }

    // Sources
    const hasVault = !!resource.vaultLink;
    const hasUrl = !!resource.url;

    if (hasVault || hasUrl) {
      content.createDiv({ cls: 'hc-lecture-section-label', text: 'Sources' });
      const sourcesEl = content.createDiv('hc-resource-sources');

      if (hasVault) {
        const vaultRow = sourcesEl.createDiv('hc-resource-source-row');
        const vaultIcon = vaultRow.createSpan({ cls: 'hc-resource-source-icon' });
        setIcon(vaultIcon, 'file');
        const vaultInfo = vaultRow.createDiv('hc-resource-source-info');
        vaultInfo.createDiv({ cls: 'hc-resource-source-label', text: 'Vault link' });
        // #8: show just the filename, not the full vault path — raw paths
        // were noisy and unhelpful once nested in subfolders (fastermadman)
        // A resource usually points at the user's own existing note, so there's
        // no Create note here; Edit changes the link.
        if (this.plugin.noteIsMissing(resource.vaultLink)) {
          vaultRow.addClass('hc-resource-source-row--missing');
          vaultInfo.createDiv({ cls: 'hc-resource-source-path hc-note-missing', text: missingNoteText(resource.vaultLink) });
        } else {
          vaultInfo.createDiv({ cls: 'hc-resource-source-path', text: resource.vaultLink.split('/').pop() });
          const openIcon = vaultRow.createSpan({ cls: 'hc-resource-source-open' });
          setIcon(openIcon, 'external-link');
          vaultRow.addEventListener('click', () => {
            // #14: guard before opening — openLinkText silently creates a new
            // empty file at the path when nothing is there.
            const file = this.app.vault.getAbstractFileByPath(resource.vaultLink);
            if (file) this.plugin.openNoteLink(resource.vaultLink);
            else new Notice('Note not found in vault.');
          });
        }
      }

      if (hasUrl) {
        const urlRow = sourcesEl.createDiv('hc-resource-source-row');
        const urlIcon = urlRow.createSpan({ cls: 'hc-resource-source-icon' });
        setIcon(urlIcon, 'globe');
        const urlInfo = urlRow.createDiv('hc-resource-source-info');
        urlInfo.createDiv({ cls: 'hc-resource-source-label', text: 'URL' });
        urlInfo.createDiv({ cls: 'hc-resource-source-path', text: resource.url });
        const openIcon = urlRow.createSpan({ cls: 'hc-resource-source-open' });
        setIcon(openIcon, 'external-link');
        urlRow.addEventListener('click', () => {
          window.open(resource.url, '_blank');
        });
      }
    }

    // Referenced by
    const allRefs = [];
    for (const c of (sem.classes || [])) {
      for (const a of (c.assignments || [])) {
        if (a.linkedBook === resource.id) {
          allRefs.push({ assignment: a, refCls: c, lectureLabel: 'Class-level' });
        }
      }
      const lecsSorted = getLecturesSorted(c);
      lecsSorted.forEach((lec, i) => {
        for (const a of (lec.assignments || [])) {
          if (a.linkedBook === resource.id) {
            allRefs.push({ assignment: a, refCls: c, lectureLabel: `L${i + 1} — ${lec.title}` });
          }
        }
      });
    }

    if (allRefs.length > 0) {
      content.createDiv({
        cls: 'hc-lecture-section-label',
        text: `Referenced by ${allRefs.length} assignment${allRefs.length === 1 ? '' : 's'}`,
      });
      const refList = content.createDiv('hc-resource-refs');
      for (const { assignment, refCls, lectureLabel } of allRefs) {
        const refRow = refList.createDiv('hc-resource-ref-row');

        const chip = refRow.createSpan({ cls: 'hc-resource-class-chip', text: classLabel(refCls) });
        chip.style.color = accentText(getColor(refCls.colorIndex));
        chip.style.background = getColor(refCls.colorIndex).bg;

        const refInfo = refRow.createDiv('hc-resource-ref-info');
        refInfo.createDiv({ cls: 'hc-resource-ref-title', text: assignment.title });
        refInfo.createDiv({ cls: 'hc-resource-ref-lecture', text: lectureLabel });

        const chevron = refRow.createSpan({ cls: 'hc-resource-ref-chevron' });
        setIcon(chevron, 'chevron-right');

        // refCls can be a *different* class in the same semester, which trips
        // the class-changed reset in navigate(). Forward the id or the jump
        // would silently fall back to the current semester.
        refRow.addEventListener('click', () => this.navigate('assignment', refCls.id, null, assignment.id, null, null, this.viewedSemesterId));
      }
    }

    // Reminder (2026-10-29): one line, saved on blur like Notes. Through
    // updateResource so a cleared reminder removes the key.
    content.createDiv({ cls: 'hc-lecture-section-label', text: 'Reminder' });
    const reminderInput = content.createEl('input', { cls: 'hc-resource-reminder-input', type: 'text' });
    reminderInput.value = resource.reminder || '';
    reminderInput.placeholder = 'Add a reminder…';
    reminderInput.addEventListener('keydown', e => { if (e.key === 'Enter') reminderInput.blur(); });
    reminderInput.addEventListener('blur', () => {
      if ((reminderInput.value || '').trim() === (resource.reminder || '')) return;
      this.plugin.updateResource(sem.id, resource.id, { reminder: reminderInput.value });
      this.plugin.save();
    });

    // Notes
    content.createDiv({ cls: 'hc-lecture-section-label', text: 'Notes' });
    const textarea = content.createEl('textarea', { cls: 'hc-lecture-notes' });
    textarea.value = resource.notes || '';
    textarea.placeholder = 'Add notes…';
    textarea.addEventListener('blur', () => {
      resource.notes = textarea.value;
      this.plugin.save();
    });
  }

  // ─── Assignments (global) ─────────────────────────────────────────────────

  _renderAssignmentsView(content) {
    const sem = this.plugin.getCurrentSemester();
    if (!sem) {
      this._renderCreateSemester(content);
      return;
    }

    // #15: the view is a sortable table now, so the old three-way cycle button
    // is gone — column headers do that job. assignSort (the cycle key) is
    // migrated once into the new key/dir pair rather than read at render time,
    // so the old value doesn't linger as a second source of truth.
    if (!sem.assignSortKey) {
      const carried = { due: 'due', class: 'code', status: 'status' }[sem.assignSort];
      sem.assignSortKey = carried || 'due';
      sem.assignSortDir = 'asc';
      delete sem.assignSort;
      this.plugin.save();
    }
    if (sem.assignShowDone === undefined) sem.assignShowDone = false;

    const showDone = sem.assignShowDone;
    const classes  = sem.classes || [];

    // ── Controls row ──────────────────────────────────────────────────────────
    const controlRow = content.createDiv('hc-assign-controls hc-global-controls');

    // Left: class filter + type filter
    const leftFilters = controlRow.createDiv('hc-global-left-filters');

    // Class filter dropdown
    const filterWrap = leftFilters.createDiv('hc-global-filter-wrap');
    const filterBtn  = filterWrap.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const filterIcon = filterBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(filterIcon, 'filter');
    const filterLabel = this.globalAssignFilterClassId
      ? classLabel(classes.find(c => c.id === this.globalAssignFilterClassId), 'All classes')
      : 'All classes';
    filterBtn.createSpan({ cls: 'hc-global-filter-label', text: filterLabel });
    const filterChev = filterBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(filterChev, 'chevron-down');

    filterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const close = this._openFilterDropdown(filterBtn, (dropEl) => {
        const allItem = dropEl.createDiv('hc-sem-drop-item');
        if (!this.globalAssignFilterClassId) allItem.addClass('hc-sem-drop-item--active');
        const allIcon = allItem.createSpan({ cls: 'hc-sem-drop-icon' });
        if (!this.globalAssignFilterClassId) setIcon(allIcon, 'check');
        allItem.createSpan({ text: 'All classes' });
        allItem.addEventListener('click', () => {
          this.globalAssignFilterClassId = null;
          close();
          this.render();
        });

        dropEl.createDiv('hc-sem-drop-divider');

        for (const cls of classes) {
          const item = dropEl.createDiv('hc-sem-drop-item');
          if (cls.id === this.globalAssignFilterClassId) item.addClass('hc-sem-drop-item--active');
          const icon = item.createSpan({ cls: 'hc-sem-drop-icon' });
          if (cls.id === this.globalAssignFilterClassId) setIcon(icon, 'check');
          const label = item.createSpan({ text: classLabel(cls) });
          label.style.color = accentText(getColor(cls.colorIndex));
          item.addEventListener('click', () => {
            this.globalAssignFilterClassId = cls.id;
            close();
            this.render();
          });
        }
      });
    });

    // Type filter dropdown
    const typeFilterWrap = leftFilters.createDiv('hc-global-filter-wrap');
    const typeFilterBtn  = typeFilterWrap.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const typeFilterIcon = typeFilterBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(typeFilterIcon, 'tag');
    typeFilterBtn.createSpan({ cls: 'hc-global-filter-label', text: this.globalAssignFilterType || 'All types' });
    const typeFilterChev = typeFilterBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(typeFilterChev, 'chevron-down');

    typeFilterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const close = this._openFilterDropdown(typeFilterBtn, (dropEl) => {
        const allTypeItem = dropEl.createDiv('hc-sem-drop-item');
        if (!this.globalAssignFilterType) allTypeItem.addClass('hc-sem-drop-item--active');
        const allTypeIcon = allTypeItem.createSpan({ cls: 'hc-sem-drop-icon' });
        if (!this.globalAssignFilterType) setIcon(allTypeIcon, 'check');
        allTypeItem.createSpan({ text: 'All types' });
        allTypeItem.addEventListener('click', () => {
          this.globalAssignFilterType = null;
          close();
          this.render();
        });

        dropEl.createDiv('hc-sem-drop-divider');

        for (const type of getAssignmentTypes(this.plugin)) { // #62
          const typeStyle = getTypeStyle(type);
          const item = dropEl.createDiv('hc-sem-drop-item');
          if (type === this.globalAssignFilterType) item.addClass('hc-sem-drop-item--active');
          const icon = item.createSpan({ cls: 'hc-sem-drop-icon' });
          if (type === this.globalAssignFilterType) setIcon(icon, 'check');
          const lbl = item.createSpan({ text: type });
          lbl.style.color = typeText(typeStyle);
          item.addEventListener('click', () => {
            this.globalAssignFilterType = type;
            close();
            this.render();
          });
        }
      });
    });

    // Right side controls
    const rightControls = controlRow.createDiv('hc-global-right-controls');

    // Show done toggle
    const doneToggle = rightControls.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const doneIcon = doneToggle.createSpan({ cls: 'hc-btn-icon' });
    setIcon(doneIcon, showDone ? 'eye-off' : 'eye');
    doneToggle.createSpan({ text: showDone ? 'Hide done' : 'Show done' });
    doneToggle.addEventListener('click', () => {
      sem.assignShowDone = !sem.assignShowDone;
      this.plugin.save();
      this.render();
    });

    // ── Gather + filter + sort ────────────────────────────────────────────────
    let allAssigns = getAllAssignments(sem);

    if (this.globalAssignFilterClassId) {
      allAssigns = allAssigns.filter(a => a.classId === this.globalAssignFilterClassId);
    }
    if (this.globalAssignFilterType) {
      allAssigns = allAssigns.filter(a => a.type === this.globalAssignFilterType);
    }
    if (!showDone) {
      allAssigns = allAssigns.filter(a => !isDoneLike(a.status));
      // #55: completed/dropped classes sit behind "Show done" too, matching
      // Calendar and Today — unless that class is picked in the filter, which
      // is an explicit request to see it.
      if (!this.globalAssignFilterClassId) {
        allAssigns = allAssigns.filter(a => !a.classInactive);
      }
    }

    // #58: the Status column sorts by the status it shows. It used to rank
    // by due urgency (overdue/today/soon), so two "Not started" rows sorted
    // apart and Done rows mixed in. Anything else reads as Not started, same
    // as statusLabel(). Due date stays the tiebreaker, so urgency still
    // orders rows within one status.
    const STATUS_RANK = { 'not-started': 0, 'in-progress': 1, 'done': 2 };
    const statusRank = (a) => STATUS_RANK[a.status] ?? 0;

    // ── Sort ──────────────────────────────────────────────────────────────────
    const dir = sem.assignSortDir === 'desc' ? -1 : 1;
    const txt = (v) => (v || '');

    // Undated rows always sink, in both directions. Reversing the sort should
    // reverse the dated rows, not promote a pile of blanks to the top.
    const byDue = (a, b) => {
      if (!a.dueDate && !b.dueDate) return 0;
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      return dir * a.dueDate.localeCompare(b.dueDate);
    };

    // Secondary sort is always due date then title, so two rows with equal
    // primary keys never depend on array order (same principle as Courses).
    const tiebreak = (a, b) => {
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (!a.dueDate && b.dueDate) return 1;
      if (a.dueDate && !b.dueDate) return -1;
      return txt(a.title).localeCompare(txt(b.title));
    };

    // Reading estimate sorts by work per day, not by the string shown —
    // "9/day" must not sort above "14/day". Untracked rows sink like undated.
    // #63: the rule now lives in getReadingPaceRank, shared with words.
    const paceRank = (a) => getReadingPaceRank(a);

    allAssigns.sort((a, b) => {
      let primary = 0;
      const key = sem.assignSortKey;

      if (key === 'due') {
        primary = byDue(a, b);
      } else if (key === 'code') {
        primary = dir * txt(a.classCode).localeCompare(txt(b.classCode));
      } else if (key === 'type') {
        primary = dir * txt(a.type).localeCompare(txt(b.type));
      } else if (key === 'title') {
        primary = dir * txt(a.title).localeCompare(txt(b.title));
      } else if (key === 'status') {
        primary = dir * (statusRank(a) - statusRank(b));
      } else if (key === 'grade') {
        // Ungraded sinks in both directions, same reasoning as undated.
        const ga = (a.grade || '').trim(), gb = (b.grade || '').trim();
        if (!ga && !gb) primary = 0;
        else if (!ga) return 1;
        else if (!gb) return -1;
        else primary = dir * ga.localeCompare(gb);
      } else if (key === 'pace') {
        const pa = paceRank(a), pb = paceRank(b);
        if (pa === null && pb === null) primary = 0;
        else if (pa === null) return 1;
        else if (pb === null) return -1;
        else primary = dir * (pa - pb);
      }

      return primary || tiebreak(a, b);
    });

    // ── Table ─────────────────────────────────────────────────────────────────
    if (allAssigns.length === 0) {
      const empty = content.createDiv('hc-empty');
      empty.createDiv({
        cls: 'hc-empty-text',
        text: showDone ? 'No assignments found.' : 'No pending assignments.',
      });
      return;
    }

    const table = content.createDiv('hc-atable');

    const headRow = table.createDiv('hc-atable-head');
    const cols = [
      { key: 'code',   label: 'Code'   },
      { key: 'type',   label: 'Type'   },
      { key: 'title',  label: 'Title'  },
      { key: 'due',    label: 'Due'    },
      { key: 'status', label: 'Status' },
      { key: 'grade',  label: 'Grade'  },
      { key: 'pace',   label: 'Reading est.' },
    ];
    for (const col of cols) {
      const th = headRow.createDiv('hc-atable-th');
      th.createSpan({ text: col.label });
      if (sem.assignSortKey === col.key) {
        th.addClass('hc-atable-th--active');
        const arrow = th.createSpan({ cls: 'hc-atable-sort-icon' });
        setIcon(arrow, sem.assignSortDir === 'asc' ? 'chevron-up' : 'chevron-down');
      }
      th.addEventListener('click', () => this._assignSortBy(sem, col.key));
    }

    // Seams mark where the class changes, but only while actually sorted by
    // code — otherwise they would divide nothing. Same rule as Courses.
    const seams = sem.assignSortKey === 'code';
    let prevClassId = null;

    this._showSeq('assignment', allAssigns.map(a => ({ classId: a.classId, lectureId: a.lectureId || null, id: a.id })));
    for (const a of allAssigns) {
      const cls = classes.find(c => c.id === a.classId);
      if (!cls) continue;

      const typeStyle = getTypeStyle(a.type);
      const info      = a.dueDate ? getDueInfo(a.dueDate) : null;
      const color     = getColor(cls.colorIndex);

      const row = table.createDiv('hc-atable-row');
      if (seams && prevClassId !== null && a.classId !== prevClassId) {
        row.addClass('hc-atable-row--seam');
      }
      prevClassId = a.classId;
      if (isDoneLike(a.status)) row.addClass('hc-atable-row--done');
      // #55: a completed/dropped class's row only appears with Show done or a
      // class filter, and is greyed like done rows with no urgency color, so
      // it reads as history rather than live work.
      if (a.classInactive) row.addClass('hc-atable-row--done');

      // Code
      const codeEl = row.createDiv({ cls: 'hc-atable-code', text: classLabel(cls) });
      codeEl.style.color = accentText(color);

      // Type pill — same treatment as the card list it replaces.
      const pillCell = row.createDiv('hc-atable-typecell');
      const pill = pillCell.createSpan({ cls: 'hc-assign-pill' });
      fillTypePill(pill, a.type || 'Other', this.plugin.data.settings);
      pill.style.color = pillText(typeStyle);
      pill.style.background = typeStyle.bg;

      // Title + lecture context. Context moves under the title rather than
      // taking its own column: it's the widest field with the least sorting
      // value, and losing it entirely would drop information the card list
      // showed.
      const titleCell = row.createDiv('hc-atable-titlecell');
      const titleRow = titleCell.createDiv('hc-title-flag-row');
      titleRow.createDiv({ cls: 'hc-atable-title', text: a.title });
      renderTermWindowFlag(titleRow, a.dueDate, cls, isDoneLike(a.status) || a.classInactive);

      let lecLabel = 'Class-level';
      if (a.lectureId) {
        const lec = (cls.lectures || []).find(l => l.id === a.lectureId);
        if (lec) {
          const sorted = getLecturesSorted(cls);
          lecLabel = `L${sorted.indexOf(lec) + 1} — ${lec.title}`;
        }
      }
      if (a.classInactive) lecLabel += ` · Class ${classStatusLabel(cls.status).toLowerCase()}`;
      titleCell.createDiv({ cls: 'hc-atable-context', text: lecLabel });

      // Due date. Urgency colour carries the same meaning it does elsewhere;
      // the note ("Overdue", "Tomorrow") rides underneath rather than beside,
      // so the column stays narrow.
      const dueCell = row.createDiv('hc-atable-duecell');
      if (info) {
        const dateEl = dueCell.createDiv({ cls: 'hc-atable-due', text: formatDate(a.dueDate) });
        if (!isDoneLike(a.status) && !a.classInactive) {
          paintDue(dateEl, info);
          if (info.urgency !== 'upcoming') {
            const note = dueCell.createDiv({ cls: 'hc-atable-due-note', text: info.urgency === 'overdue' ? 'Overdue' : info.note });
            paintDue(note, info);
            addStatusIcon(note, info.urgency);
          }
        }
      } else {
        dueCell.createDiv({ cls: 'hc-atable-empty', text: '—' });
      }

      // Status — click to cycle, same as the list this replaces.
      const statusEl = row.createDiv({ cls: `hc-atable-status hc-assign-status--${a.status} hc-status-clickable` });
      statusEl.setText(statusLabel(a.status));
      statusEl.setAttribute('aria-label', 'Click to change status');
      statusEl.addEventListener('click', (e) => {
        e.stopPropagation();
        // Rows here are spread copies from getAllAssignments — mutate the real object
        const found = this.plugin.findAssignment(sem.id, a.classId, a.id);
        if (found) {
          found.assignment.status = cycleStatus(found.assignment.status);
          this.plugin.save();
          this.render(true);
        }
      });

      // Grade — sparse by nature; a dash reads as "nothing yet" rather than
      // as a broken cell, matching Courses' unset-status treatment. #12:
      // an ungraded class's rows show a dash too, same as never-graded.
      const gradeText = isClassGraded(cls) ? (a.grade || '').trim() : '';
      row.createDiv({
        cls: gradeText ? 'hc-atable-grade' : 'hc-atable-empty',
        text: gradeText || '—',
      });

      // Reading estimate — only readings carry one, so most rows show a dash.
      const pace = getReadingPaceCompact(a);
      if (pace) {
        row.createDiv({
          cls: `hc-atable-pace hc-atable-pace--${pace.state}`,
          text: pace.text,
        });
      } else {
        row.createDiv({ cls: 'hc-atable-empty', text: '—' });
      }

      row.addEventListener('click', () => this.navigate('assignment', cls.id, null, a.id));
    }
  }


  // ─── Courses ──────────────────────────────────────────────────────────────

  // Lifecycle order, not alphabetical. Sorting Completed / Dropped / Ongoing by
  // first letter would be sorting noise.
  _statusRank(cls) {
    const s = cls.status || null;
    if (s === 'ongoing') return 1;
    if (s === 'completed') return 2;
    if (s === 'dropped') return 3;
    return 0; // unset
  }

  // #15: same click-semantics as _coursesSortBy — new column applies its
  // natural direction, active column toggles. Unlike Courses, the choice
  // persists on the semester: the old cycle-button sort already did, and
  // silently losing that on the redesign would be a downgrade.
  _assignSortBy(sem, key) {
    if (sem.assignSortKey === key) {
      sem.assignSortDir = sem.assignSortDir === 'asc' ? 'desc' : 'asc';
    } else {
      sem.assignSortKey = key;
      // Due date ascending puts the soonest first; everything else reads
      // naturally A-Z or lowest-rank-first.
      sem.assignSortDir = 'asc';
    }
    this.plugin.save();
    this.render();
  }

  // Clicking a new column applies that column's natural direction; clicking the
  // active column toggles. So the first click on anything is always useful.
  _coursesSortBy(key) {
    if (this.coursesSortKey === key) {
      this.coursesSortDir = this.coursesSortDir === 'asc' ? 'desc' : 'asc';
    } else {
      this.coursesSortKey = key;
      // Newest semester, most credits, and highest grade come first.
      this.coursesSortDir = (key === 'semester' || key === 'credits' || key === 'grade') ? 'desc' : 'asc';
    }
    this.render();
  }

  // Shared filter dropdown for the Courses view. Local closure over its own
  // panel element — the toolbar's this._semDropEl slot holds exactly one panel
  // and cannot be shared by two filters.
  _renderCoursesFilter(parent, opts) {
    const wrap = parent.createDiv('hc-global-filter-wrap');
    const btn = wrap.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const icon = btn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(icon, opts.icon);
    btn.createSpan({ cls: 'hc-global-filter-label', text: opts.label });
    const chev = btn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(chev, 'chevron-down');

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const close = this._openFilterDropdown(btn, (dropEl) => {
        opts.options.forEach((opt, i) => {
          const item = dropEl.createDiv('hc-sem-drop-item');
          const active = opt.value === opts.current;
          if (active) item.addClass('hc-sem-drop-item--active');
          const tick = item.createSpan({ cls: 'hc-sem-drop-icon' });
          if (active) setIcon(tick, 'check');
          item.createSpan({ text: opt.label });
          item.addEventListener('click', () => { close(); opts.onPick(opt.value); });
          if (i === 0 && opts.options.length > 1) dropEl.createDiv('hc-sem-drop-divider');
        });
      });
    });
  }

  _renderCoursesView(content) {
    const sems = this.plugin.data.semesters || [];

    // ── Filter ────────────────────────────────────────────────────────────────
    const visible = sems.filter(s => {
      if (this.coursesFilterYear !== null && s.year !== this.coursesFilterYear) return false;
      if (this.coursesFilterTerm !== null && s.term !== this.coursesFilterTerm) return false;
      return true;
    });

    // Flatten to rows. An empty semester simply contributes none — no heading,
    // no placeholder line, nothing to accumulate as clutter.
    const rows = [];
    // Credits and Grade (2026-10-17) are worked out once per row, so the cells
    // and the Grade sort read the same values. A dropped class shows no grade
    // and its credits don't count toward the total.
    for (const sem of visible) {
      for (const cls of (sem.classes || [])) {
        const dropped = cls.status === 'dropped';
        const credits = getClassCredits(cls);
        const grade = dropped ? null : getClassFinalGrade(this.plugin, cls);
        let gradePct = null;
        if (grade) {
          gradePct = grade.typed
            ? parseGrade(grade.text, getGradeScale(this.plugin, cls))
            : grade.percent;
        }
        rows.push({ sem, cls, credits, grade, gradePct, dropped });
      }
    }

    // #75: Classes and Groups are tabs once a group exists (Principle 5).
    const groupCount = (this.plugin.data.groups || []).length;
    const tab = groupCount && this.coursesTab === 'Groups' ? 'Groups' : 'Classes';

    // ── Header ────────────────────────────────────────────────────────────────
    const header = content.createDiv('hc-dash-header');
    const titleWrap = header.createDiv('hc-dash-title-wrap');
    titleWrap.createDiv({ cls: 'hc-courses-title', text: 'Courses' });
    if (tab === 'Groups') {
      titleWrap.createDiv({ cls: 'hc-dash-subtitle', text: `${groupCount} ${groupCount === 1 ? 'group' : 'groups'}` });
      this._renderClassGroupTabs(content, tab, (name) => { this.coursesTab = name; });
      this._renderCoursesGroups(content);
      return;
    }
    // Counts describe what is on screen, so they never disagree with the table.
    const creditTotal = rows.reduce((s, r) => s + (r.dropped || r.credits === null ? 0 : r.credits), 0);
    const creditPart = creditTotal > 0
      ? ` · ${formatPercent(creditTotal)} ${creditTotal === 1 ? 'credit' : 'credits'}`
      : '';
    titleWrap.createDiv({
      cls: 'hc-dash-subtitle',
      text: `${rows.length} ${rows.length === 1 ? 'class' : 'classes'} · ` +
            `${visible.length} ${visible.length === 1 ? 'semester' : 'semesters'}` +
            creditPart,
    });

    if (groupCount) this._renderClassGroupTabs(content, tab, (name) => { this.coursesTab = name; });

    // ── Empty state — nothing exists at all ───────────────────────────────────
    if (sems.length === 0) {
      this._renderCreateSemester(content);
      return;
    }

    // ── Filters ───────────────────────────────────────────────────────────────
    const years = [...new Set(
      sems.map(s => s.year).filter(y => typeof y === 'number')
    )].sort((a, b) => b - a);
    const terms = TERMS.filter(t => sems.some(s => s.term === t));

    if (years.length || terms.length) {
      const controlRow = content.createDiv('hc-assign-controls');
      const left = controlRow.createDiv('hc-global-left-filters');

      if (years.length) {
        this._renderCoursesFilter(left, {
          icon: 'calendar-range',
          label: this.coursesFilterYear === null ? 'All years' : String(this.coursesFilterYear),
          current: this.coursesFilterYear,
          options: [{ value: null, label: 'All years' }]
            .concat(years.map(y => ({ value: y, label: String(y) }))),
          onPick: v => { this.coursesFilterYear = v; this.render(); },
        });
      }

      if (terms.length) {
        this._renderCoursesFilter(left, {
          icon: 'filter',
          label: this.coursesFilterTerm === null ? 'All terms' : this.coursesFilterTerm,
          current: this.coursesFilterTerm,
          options: [{ value: null, label: 'All terms' }]
            .concat(terms.map(t => ({ value: t, label: t }))),
          onPick: v => { this.coursesFilterTerm = v; this.render(); },
        });
      }
    }

    if (rows.length === 0) {
      const empty = content.createDiv('hc-empty');
      empty.createDiv({
        cls: 'hc-empty-text',
        text: (this.coursesFilterYear !== null || this.coursesFilterTerm !== null)
          ? 'No classes match these filters.'
          : 'No classes yet.',
      });
      return;
    }

    // ── Sort ──────────────────────────────────────────────────────────────────
    const dir = this.coursesSortDir === 'desc' ? -1 : 1;
    const txt = (v) => (v || '');

    // Secondary sort is ALWAYS semester, newest first, then code. Permanent
    // decision: two rows with equal primary keys must not depend on array order.
    const bySemester = (a, b) => compareSemestersByTimeline(a.sem, b.sem, -1);

    const tiebreak = (a, b) =>
      bySemester(a, b) || txt(classLabel(a.cls)).localeCompare(txt(classLabel(b.cls)));

    rows.sort((a, b) => {
      let primary = 0;
      if (this.coursesSortKey === 'semester') {
        primary = compareSemestersByTimeline(a.sem, b.sem, dir);
      } else if (this.coursesSortKey === 'code') {
        primary = dir * txt(classLabel(a.cls)).localeCompare(txt(classLabel(b.cls)));
      } else if (this.coursesSortKey === 'course') {
        primary = dir * txt(a.cls.name).localeCompare(txt(b.cls.name));
      } else if (this.coursesSortKey === 'status') {
        primary = dir * (this._statusRank(a.cls) - this._statusRank(b.cls));
      } else if (this.coursesSortKey === 'credits' || this.coursesSortKey === 'grade') {
        // Blanks ("—") always go last, whichever way the column is sorted.
        const field = this.coursesSortKey === 'credits' ? 'credits' : 'gradePct';
        const va = a[field], vb = b[field];
        if (va === null && vb === null) primary = 0;
        else if (va === null) primary = 1;
        else if (vb === null) primary = -1;
        else primary = dir * (va - vb);
      }
      return primary || tiebreak(a, b);
    });

    // ── Table ─────────────────────────────────────────────────────────────────
    const table = content.createDiv('hc-courses-table');

    const headRow = table.createDiv('hc-courses-head');
    const cols = [
      { key: 'semester', label: 'Semester' },
      { key: 'code',     label: 'Code' },
      { key: 'course',   label: 'Course' },
      { key: 'credits',  label: 'Credits' },
      { key: 'grade',    label: 'Grade' },
      { key: 'status',   label: 'Status' },
    ];
    for (const col of cols) {
      const th = headRow.createDiv(`hc-courses-th hc-courses-th--${col.key}`);
      th.createSpan({ text: col.label });
      if (this.coursesSortKey === col.key) {
        th.addClass('hc-courses-th--active');
        const arrow = th.createSpan({ cls: 'hc-courses-sort-icon' });
        setIcon(arrow, this.coursesSortDir === 'asc' ? 'chevron-up' : 'chevron-down');
      }
      th.addEventListener('click', () => this._coursesSortBy(col.key));
    }

    // Seams mark where the semester changes, but only while the table is
    // actually ordered by semester — otherwise they would divide nothing.
    const seams = this.coursesSortKey === 'semester';
    let prevSemId = null;

    for (const { sem, cls, credits, grade } of rows) {
      const status = cls.status || null;
      const row = table.createDiv('hc-courses-row');
      if (seams && prevSemId !== null && sem.id !== prevSemId) {
        row.addClass('hc-courses-row--seam');
      }
      prevSemId = sem.id;
      if (status === 'completed' || status === 'dropped') {
        row.addClass('hc-courses-row--inactive');
      }

      const semCell = row.createDiv('hc-courses-sem');
      semCell.createSpan({ cls: 'hc-courses-sem-name', text: sem.name });
      if (typeof sem.year !== 'number') {
        semCell.createSpan({ cls: 'hc-courses-sem-tag', text: 'Undated' });
      }

      const codeEl = row.createDiv({ cls: 'hc-courses-code', text: cls.code });
      codeEl.style.color = accentText(getColor(cls.colorIndex));

      row.createDiv({ cls: 'hc-courses-name', text: cls.name });

      row.createDiv({
        cls: 'hc-courses-credits',
        text: credits === null ? '' : formatPercent(credits),
      });

      // Typed final grade reads plainly. A computed one is the letter and
      // percent, muted, marked "so far". Clicking a grade opens the class
      // on its Grades tab.
      // 1.14.0: an audited class with no grade reads "Audit", not a dash.
      const gradeEl = row.createDiv('hc-courses-grade');
      if (!grade) {
        gradeEl.addClass('hc-courses-grade--none');
        if (isClassAudit(cls)) {
          gradeEl.addClass('hc-courses-grade--audit');
          gradeEl.setText('Audit');
        } else {
          gradeEl.setText('—');
        }
      } else {
        if (grade.typed) {
          gradeEl.setText(grade.text);
        } else {
          gradeEl.addClass('hc-courses-grade--progress');
          gradeEl.createSpan({ text: `${grade.text} · ${formatPercent(grade.percent)}%` });
          gradeEl.createSpan({ cls: 'hc-courses-grade-tag', text: 'so far' });
        }
        gradeEl.setAttribute('aria-label', 'Open grades');
        gradeEl.addEventListener('click', (e) => {
          e.stopPropagation();
          this.navigate('class', cls.id, null, null, null, null, sem.id, 'Grades');
        });
      }

      const statusEl = row.createDiv({
        cls: `hc-courses-status hc-courses-status--${status || 'unset'}`,
        text: classStatusLabel(status),
      });
      statusEl.setAttribute('aria-label', 'Set class status');
      statusEl.addEventListener('click', (e) => {
        e.stopPropagation();
        const menu = new Menu();
        // Not set comes first and stays reachable, so setting a status is
        // never a one-way door.
        const options = [{ value: null, label: 'Not set' }].concat(
          CLASS_STATUSES.map(s => ({ value: s, label: classStatusLabel(s) }))
        );
        for (const opt of options) {
          menu.addItem(item => item
            .setTitle(opt.label)
            .setChecked(opt.value === status)
            .onClick(() => {
              // delete rather than = null: a cleared class and a brand-new
              // one then look identical in data.json, which is the truth.
              if (opt.value === null) delete cls.status;
              else cls.status = opt.value;
              this.plugin.save();
              this.render();
            }));
        }
        menu.showAtMouseEvent(e);
      });

      // Row actions. Right-click rather than a persistent button: Courses is a
      // quiet table and a "..." on every row would be visual noise for an action
      // most people never need. Appears only when there is somewhere to move to.
      // #64: Copy is always offered (its own semester counts), so the menu
      // always opens; Move still only when there's another semester.
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = new Menu();
        if (this.plugin.moveTargetsFor(sem.id).length) {
          menu.addItem(item => item
            .setTitle('Move to semester…')
            .setIcon('arrow-right-left')
            .onClick(() => {
              new MoveClassModal(this.app, this.plugin, sem.id, cls, () => {
                this.plugin.save();
                this.render();
              }).open();
            }));
        }
        menu.addItem(item => item
          .setTitle('Copy to semester…')
          .setIcon('copy')
          .onClick(() => {
            new CopyClassModal(this.app, this.plugin, sem.id, cls, () => {
              this.plugin.save();
              this.render();
            }).open();
          }));
        menu.showAtMouseEvent(e);
      });

      row.addEventListener('click', () => {
        // Courses spans every semester. Carry this row's semester forward as
        // transient view state rather than switching the current semester —
        // looking at an old term's class is not the same as being in that term.
        this.navigate('class', cls.id, null, null, null, null, sem.id);
      });
    }
  }

  // #75: the Groups tab: every group. Year and term filters don't apply, since
  // a group isn't in a semester.
  _renderCoursesGroups(content) {
    const today = getTodayISO();
    const groups = coursesGroupOrder(this.plugin.data.groups, today);
    if (!groups.length) return;
    const section = content.createDiv('hc-courses-groups');
    for (const group of groups) {
      const row = section.createDiv('hc-courses-group-row');
      if (isGroupEnded(group, today)) row.addClass('hc-courses-group-row--ended');
      row.createDiv({ cls: 'hc-courses-group-name', text: group.name }).style.color = accentText(getColor(group.colorIndex));
      const linked = this.plugin.findClassAnywhere(group.classId);
      row.createDiv({ cls: 'hc-courses-group-cell', text: linked ? classLabel(linked.cls) : '' });
      row.createDiv({ cls: 'hc-courses-group-cell', text: groupRunLabel(group) });
      row.createDiv({ cls: 'hc-courses-group-cell', text: groupNoteCountLabel(group, (p) => this.plugin.noteIsMissing(p)) });
      row.addEventListener('click', () => this.navigateToGroup(group.id, 'courses'));
    }
  }

  _renderCalendarView(content) {
    // #75: groups live outside semesters, so they keep the Calendar going
    // without one.
    let sem = this.plugin.getCurrentSemester();
    if (!sem) {
      if (!(this.plugin.data.groups || []).length) {
        this._renderCreateSemester(content);
        return;
      }
      sem = { classes: [] };
    }

    // A class filter left over from another semester or a deleted class would
    // hide everything while the button reads "All classes".
    if (this.calFilterClassId && !(sem.classes || []).some(c => c.id === this.calFilterClassId)) this.calFilterClassId = null;

    // The Classes and Meetings choices go when the last group does (they're no longer listed).
    if ((this.calFilterKind === 'meeting' || this.calFilterKind === 'class') && !(this.plugin.data.groups || []).length) this.calFilterKind = null;

    const today = new Date();
    if (this.calYear === null)  this.calYear  = today.getFullYear();
    if (this.calMonth === null) this.calMonth = today.getMonth();
    if (!this.calWeekStart)    this.calWeekStart = getWeekStartISO(getTodayISO());

    // ── Controls row ──────────────────────────────────────────────────────────
    const controls = content.createDiv('hc-cal-controls');

    const toggle = controls.createDiv('hc-cal-view-toggle');
    const monthBtn = toggle.createEl('button', { cls: 'hc-cal-toggle-btn', text: 'Month' });
    if (this.calView === 'month') monthBtn.addClass('hc-cal-toggle-btn--active');
    const weekBtn = toggle.createEl('button', { cls: 'hc-cal-toggle-btn', text: 'Week' });
    if (this.calView === 'week') weekBtn.addClass('hc-cal-toggle-btn--active');
    monthBtn.addEventListener('click', () => { this.calView = 'month'; this.render(); });
    weekBtn.addEventListener('click',  () => { this.calView = 'week';  this.render(); });

    const nav = controls.createDiv('hc-cal-nav');
    const prevBtn = nav.createEl('button', { cls: 'hc-cal-nav-btn' });
    setIcon(prevBtn, 'chevron-left');
    const titleEl = nav.createDiv('hc-cal-nav-title');
    const nextBtn = nav.createEl('button', { cls: 'hc-cal-nav-btn' });
    setIcon(nextBtn, 'chevron-right');

    const MONTH_NAMES = ['January','February','March','April','May','June',
                         'July','August','September','October','November','December'];

    if (this.calView === 'month') {
      titleEl.setText(`${MONTH_NAMES[this.calMonth]} ${this.calYear}`);
      prevBtn.addEventListener('click', () => {
        this.calMonth--;
        if (this.calMonth < 0) { this.calMonth = 11; this.calYear--; }
        this.render();
      });
      nextBtn.addEventListener('click', () => {
        this.calMonth++;
        if (this.calMonth > 11) { this.calMonth = 0; this.calYear++; }
        this.render();
      });
      const gridStart = monthGridStartISO(this.calYear, this.calMonth);
      this._renderCalLegend(content, sem, gridStart, addDaysISO(gridStart, MONTH_GRID_DAYS - 1));
      this._renderMonthGrid(content, sem);
    } else {
      const weekEndISO = addDaysISO(this.calWeekStart, 6);
      const ws = new Date(this.calWeekStart + 'T12:00:00');
      const we = new Date(weekEndISO      + 'T12:00:00');
      const fmt = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      titleEl.setText(`${fmt(ws)} – ${fmt(we)}`);
      prevBtn.addEventListener('click', () => { this.calWeekStart = addDaysISO(this.calWeekStart, -7); this.render(); });
      nextBtn.addEventListener('click', () => { this.calWeekStart = addDaysISO(this.calWeekStart,  7); this.render(); });
      this._renderCalLegend(content, sem, this.calWeekStart, weekEndISO);
      const heavy = this._calHeavyWeeks(sem).find(w => w.week === this.calWeekStart);
      if (heavy) {
        const note = content.createDiv('hc-cal-heavy-note');
        note.createSpan({ cls: 'hc-cal-heavy-tag', text: 'Heavy week' });
        note.createSpan({ text: heavyWeekDetail(heavy) });
      }
      this._renderWeekGrid(content, sem);
    }

    this._renderCalFilterBar(content, sem);
  }

  // 1.16.0: heavy weeks from this week to the semester's end, for marking the
  // Calendar. Every one is marked, dismissed or not: Got it only hides the
  // Overview banner. The whole load counts, whatever the class filter shows.
  _calHeavyWeeks(sem) {
    const today = getTodayISO();
    const end = sem && sem.endDate && sem.endDate > today ? sem.endDate : addDaysISO(today, 7 * 26);
    const weeks = Math.ceil((daysBetweenISO(getWeekStartISO(today), end) + 1) / 7);
    return getHeavyWeeks(sem, this.plugin.data.settings, today, Math.max(HEAVY_WEEKS_AHEAD, weeks));
  }

  // fromISO..toISO: the dates the grid draws (42 days for a month, 7 for a week).
  _renderCalLegend(content, sem, fromISO, toISO) {
    const classes = sem.classes || [];
    const groups = calendarLegendGroups(this.plugin.data.groups, fromISO, toISO);
    if (classes.length === 0 && groups.length === 0) return;

    const legend = content.createDiv('hc-cal-legend');

    // #75: meetings take their group's color.
    const renderGroupLegend = () => {
      const groupGroup = legend.createDiv('hc-cal-legend-group');
      groupGroup.createSpan({ cls: 'hc-cal-legend-grouplabel', text: 'Meetings' });
      for (const group of groups) {
        const item = groupGroup.createDiv('hc-cal-legend-item');
        item.createDiv('hc-cal-legend-dot').style.background = accentFill(getColor(group.colorIndex));
        item.createSpan({ cls: 'hc-cal-legend-label', text: group.name });
      }
    };
    if (classes.length === 0) { renderGroupLegend(); return; }

    // Lectures group — colored by class
    const classGroup = legend.createDiv('hc-cal-legend-group');
    classGroup.createSpan({ cls: 'hc-cal-legend-grouplabel', text: 'Lectures' });
    for (const cls of classes) {
      const c = getColor(cls.colorIndex);
      const item = classGroup.createDiv('hc-cal-legend-item');
      const dot = item.createDiv('hc-cal-legend-dot');
      dot.style.background = accentFill(c);
      item.createSpan({ cls: 'hc-cal-legend-label', text: classLabel(cls) });
    }

    legend.createDiv('hc-cal-legend-sep');

    // Assignment types group
    const typeGroup = legend.createDiv('hc-cal-legend-group');
    typeGroup.createSpan({ cls: 'hc-cal-legend-grouplabel', text: 'Assignments' });
    const typesToShow = ['Reading', 'Writing', 'Discussion', 'Project', 'Exam', 'Other'];
    for (const type of typesToShow) {
      const style = getTypeStyle(type);
      const item = typeGroup.createDiv('hc-cal-legend-item');
      const dot = item.createDiv('hc-cal-legend-dot');
      dot.style.background = style.color;
      // #62: custom types share the Other color.
      const label = type === 'Other' && getCustomTypes(this.plugin).length ? 'Other & custom' : type;
      item.createSpan({ cls: 'hc-cal-legend-label', text: label });
    }

    if (groups.length) {
      legend.createDiv('hc-cal-legend-sep');
      renderGroupLegend();
    }
  }

  _renderMonthGrid(content, sem) {
    const todayISO = getTodayISO();
    const gridStartISO = monthGridStartISO(this.calYear, this.calMonth);
    const heavyWeeks = new Map(this._calHeavyWeeks(sem).map(w => [w.week, w]));

    const grid = content.createDiv('hc-cal-grid');

    for (const d of ['Mon','Tue','Wed','Thu','Fri','Sat','Sun']) {
      grid.createDiv({ cls: 'hc-cal-day-header', text: d });
    }

    for (let i = 0; i < MONTH_GRID_DAYS; i++) {
      const dateISO = addDaysISO(gridStartISO, i);
      const d = new Date(dateISO + 'T12:00:00');
      const inMonth = d.getMonth() === this.calMonth && d.getFullYear() === this.calYear;
      const isToday = dateISO === todayISO;
      const items   = this._applyCalKindFilter(getDayItems(this.plugin, sem, dateISO, this.calFilterClassId));

      const cell = grid.createDiv('hc-cal-cell');
      if (isToday)  cell.addClass('hc-cal-cell--today');
      if (!inMonth) cell.addClass('hc-cal-cell--other-month');
      if (items.length > 0) {
        cell.addClass('hc-cal-cell--has-items');
        cell.addEventListener('click', () => this._showCalPopover(items, cell, dateISO));
      }

      const dateNum = cell.createDiv('hc-cal-date-num');
      dateNum.setText(String(d.getDate()));
      if (isToday) dateNum.addClass('hc-cal-date-num--today');

      // 1.16.0: a heavy week gets a band across its row, and a tag on Monday.
      const heavy = heavyWeeks.get(getWeekStartISO(dateISO));
      if (heavy) {
        cell.addClass('hc-cal-cell--heavy');
        if (dateISO === heavy.week) {
          const tag = cell.createDiv({ cls: 'hc-cal-heavy-tag', text: 'Heavy' });
          tag.setAttr('aria-label', `Heavy week: ${heavyWeekDetail(heavy)}`);
        }
      }

      // Type-colored pills — display only, no individual click listeners
      const maxPills = 3;
      const shown = items.slice(0, maxPills);
      const extra = items.length - maxPills;

      for (const item of shown) {
        const style = getCalItemStyle(item);
        const overdue = this._isCalItemOverdue(item);
        const done    = this._isCalItemDone(item);
        let pillCls = 'hc-cal-pill';
        if (item.kind === 'lecture' || item.kind === 'meeting') pillCls += ' hc-cal-pill--lecture';
        const pill = cell.createDiv(pillCls);
        if (done) {
          pill.style.background = 'var(--background-modifier-border)';
          pill.style.color = 'var(--text-muted)';
          pill.style.textDecoration = 'line-through';
        } else {
          pill.style.background = style.bg;
          pill.style.color = overdue ? dueRed(true) : style.color;
          if (overdue && dueBold('overdue')) pill.style.fontWeight = '700';
        }
        pill.setText(calItemDisplayTitle(item));
      }

      if (extra > 0) {
        cell.createDiv({ cls: 'hc-cal-more', text: `+${extra} more` });
      }
    }
  }

  _renderWeekGrid(content, sem) {
    const todayISO = getTodayISO();
    const SHORT_DAYS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

    const grid = content.createDiv('hc-cal-grid hc-cal-grid--week');

    // Header row
    for (let i = 0; i < 7; i++) {
      const dateISO = addDaysISO(this.calWeekStart, i);
      const d = new Date(dateISO + 'T12:00:00');
      const isToday = dateISO === todayISO;
      const hdr = grid.createDiv('hc-cal-week-header');
      if (isToday) hdr.addClass('hc-cal-week-header--today');
      hdr.createDiv({ cls: 'hc-cal-week-header-day',  text: SHORT_DAYS[i] });
      hdr.createDiv({ cls: 'hc-cal-week-header-date', text: String(d.getDate()) });
    }

    // Content row — cell click → popover (Option B)
    for (let i = 0; i < 7; i++) {
      const dateISO = addDaysISO(this.calWeekStart, i);
      const isToday = dateISO === todayISO;
      const items   = this._applyCalKindFilter(getDayItems(this.plugin, sem, dateISO, this.calFilterClassId));

      const cell = grid.createDiv('hc-cal-week-cell');
      if (isToday) cell.addClass('hc-cal-week-cell--today');
      if (items.length > 0) {
        cell.addClass('hc-cal-week-cell--has-items');
        cell.addEventListener('click', () => this._showCalPopover(items, cell, dateISO));
      }

      for (const item of items) {
        const style = getCalItemStyle(item);
        const overdue = this._isCalItemOverdue(item);
        const done    = this._isCalItemDone(item);
        let weekPillCls = 'hc-cal-week-pill';
        if (item.kind === 'lecture' || item.kind === 'meeting') weekPillCls += ' hc-cal-week-pill--lecture';
        const pill = cell.createDiv(weekPillCls);
        if (done) {
          pill.style.background = 'var(--background-modifier-border)';
          pill.style.color = 'var(--text-muted)';
          pill.style.textDecoration = 'line-through';
        } else {
          pill.style.background = style.bg;
          pill.style.color = overdue ? dueRed(true) : style.color;
          if (overdue && dueBold('overdue')) pill.style.fontWeight = '700';
        }
        pill.setText(calItemDisplayTitle(item));
      }
    }
  }

  _renderCalFilterBar(content, sem) {
    const classes = sem.classes || [];

    const bar = content.createDiv('hc-cal-filter-bar');
    // #47: each label + button pair lives in its own group so the bar can
    // wrap on a phone without stranding a label at the end of one line and
    // its button on the next. (LiveAQuietLife, 2026-10-03)
    const classGroup = bar.createDiv('hc-cal-filter-group');
    classGroup.createDiv({ cls: 'hc-cal-filter-label', text: 'Class' });

    const filterWrap = classGroup.createDiv('hc-cal-filter-wrap');
    const filterBtn  = filterWrap.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const filterIcon = filterBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(filterIcon, 'filter');
    const label = this.calFilterClassId
      ? classLabel(classes.find(c => c.id === this.calFilterClassId), 'All classes')
      : 'All classes';
    filterBtn.createSpan({ text: label });
    const chevron = filterBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(chevron, 'chevron-down');

    let dropEl = null;
    const closeDrop = () => { if (dropEl) { dropEl.remove(); dropEl = null; } };

    filterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (dropEl) { closeDrop(); return; }
      dropEl = filterWrap.createDiv('hc-sem-drop hc-cal-filter-drop');

      const allItem = dropEl.createDiv('hc-sem-drop-item');
      if (!this.calFilterClassId) allItem.addClass('hc-sem-drop-item--active');
      const allIcon = allItem.createSpan({ cls: 'hc-sem-drop-icon' });
      if (!this.calFilterClassId) setIcon(allIcon, 'check');
      allItem.createSpan({ text: 'All classes' });
      allItem.addEventListener('click', () => { this.calFilterClassId = null; closeDrop(); this.render(); });

      dropEl.createDiv('hc-sem-drop-divider');

      for (const cls of classes) {
        const item = dropEl.createDiv('hc-sem-drop-item');
        if (cls.id === this.calFilterClassId) item.addClass('hc-sem-drop-item--active');
        const icon = item.createSpan({ cls: 'hc-sem-drop-icon' });
        if (cls.id === this.calFilterClassId) setIcon(icon, 'check');
        const lbl = item.createSpan({ text: classLabel(cls) });
        lbl.style.color = accentText(getColor(cls.colorIndex));
        item.addEventListener('click', () => { this.calFilterClassId = cls.id; closeDrop(); this.render(); });
      }

      setTimeout(() => document.addEventListener('click', () => closeDrop(), { once: true }), 0);
    });

    // Show (kind) dropdown — mirrors the Class dropdown's shape.
    const kindGroup = bar.createDiv('hc-cal-filter-group');
    kindGroup.createDiv({ cls: 'hc-cal-filter-label', text: 'Show' });

    const kindWrap = kindGroup.createDiv('hc-cal-filter-wrap');
    const kindBtn  = kindWrap.createEl('button', { cls: 'hc-btn hc-btn--sm' });
    const kindIcon = kindBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(kindIcon, 'eye');
    const kindOpt = CAL_KIND_OPTIONS.find(o => o.value === this.calFilterKind);
    kindBtn.createSpan({ text: kindOpt ? kindOpt.label : 'All' });
    const kindChevron = kindBtn.createSpan({ cls: 'hc-btn-icon' });
    setIcon(kindChevron, 'chevron-down');

    let kindDropEl = null;
    const closeKindDrop = () => { if (kindDropEl) { kindDropEl.remove(); kindDropEl = null; } };

    kindBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (kindDropEl) { closeKindDrop(); return; }
      kindDropEl = kindWrap.createDiv('hc-sem-drop hc-cal-filter-drop');

      const hasGroups = !!(this.plugin.data.groups || []).length;
      for (const opt of CAL_KIND_OPTIONS.filter(o => (o.value !== 'meeting' && o.value !== 'class') || hasGroups)) {
        const item = kindDropEl.createDiv('hc-sem-drop-item');
        if (opt.value === this.calFilterKind) item.addClass('hc-sem-drop-item--active');
        const icon = item.createSpan({ cls: 'hc-sem-drop-icon' });
        if (opt.value === this.calFilterKind) setIcon(icon, 'check');
        item.createSpan({ text: opt.label });
        item.addEventListener('click', () => {
          this.calFilterKind = opt.value;
          // Type only means something when narrowed to Assignments — clear it
          // rather than leave a stale, invisible filter in effect.
          if (opt.value !== 'assignment') this.calFilterType = null;
          closeKindDrop();
          this.render();
        });
      }

      setTimeout(() => document.addEventListener('click', () => closeKindDrop(), { once: true }), 0);
    });

    // Type (assignment subtype) dropdown — drawn only when Show is narrowed
    // to Assignments, since it can do nothing otherwise. Same rule the
    // plugin already applies to "Show removed semesters."
    if (this.calFilterKind === 'assignment') {
      const typeGroup = bar.createDiv('hc-cal-filter-group');
      typeGroup.createDiv({ cls: 'hc-cal-filter-label', text: 'Type' });

      const typeWrap = typeGroup.createDiv('hc-cal-filter-wrap');
      const typeBtn  = typeWrap.createEl('button', { cls: 'hc-btn hc-btn--sm' });
      const typeIcon = typeBtn.createSpan({ cls: 'hc-btn-icon' });
      setIcon(typeIcon, 'tag');
      typeBtn.createSpan({ text: this.calFilterType || 'All types' });
      const typeChevron = typeBtn.createSpan({ cls: 'hc-btn-icon' });
      setIcon(typeChevron, 'chevron-down');

      let typeDropEl = null;
      const closeTypeDrop = () => { if (typeDropEl) { typeDropEl.remove(); typeDropEl = null; } };

      typeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeDropEl) { closeTypeDrop(); return; }
        typeDropEl = typeWrap.createDiv('hc-sem-drop hc-cal-filter-drop');

        const allTypeItem = typeDropEl.createDiv('hc-sem-drop-item');
        if (!this.calFilterType) allTypeItem.addClass('hc-sem-drop-item--active');
        const allTypeIcon = allTypeItem.createSpan({ cls: 'hc-sem-drop-icon' });
        if (!this.calFilterType) setIcon(allTypeIcon, 'check');
        allTypeItem.createSpan({ text: 'All types' });
        allTypeItem.addEventListener('click', () => { this.calFilterType = null; closeTypeDrop(); this.render(); });

        typeDropEl.createDiv('hc-sem-drop-divider');

        for (const type of getAssignmentTypes(this.plugin)) { // #62
          const typeStyle = getTypeStyle(type);
          const item = typeDropEl.createDiv('hc-sem-drop-item');
          if (type === this.calFilterType) item.addClass('hc-sem-drop-item--active');
          const icon = item.createSpan({ cls: 'hc-sem-drop-icon' });
          if (type === this.calFilterType) setIcon(icon, 'check');
          const lbl = item.createSpan({ text: type });
          lbl.style.color = typeText(typeStyle);
          item.addEventListener('click', () => { this.calFilterType = type; closeTypeDrop(); this.render(); });
        }

        setTimeout(() => document.addEventListener('click', () => closeTypeDrop(), { once: true }), 0);
      });
    }
  }

  // Applied at consumption, not inside getItemsForDate() — that function
  // stays shared with the Today sidebar, which does not get these filters.
  _applyCalKindFilter(items) {
    let filtered = items;
    if (this.calFilterKind === 'class') {
      filtered = filtered.filter(i => i.kind !== 'meeting');
    } else if (this.calFilterKind) {
      filtered = filtered.filter(i => i.kind === this.calFilterKind);
    }
    if (this.calFilterKind === 'assignment' && this.calFilterType) {
      filtered = filtered.filter(i => i.assignment.type === this.calFilterType);
    }
    return filtered;
  }

  _isCalItemOverdue(item) {
    if (item.kind === 'lecture') return false;
    if (item.kind === 'assignment') {
      return item.assignment.dueDate
        && getDaysUntil(item.assignment.dueDate) < 0
        && !isDoneLike(item.assignment.status);
    }
    if (item.kind === 'exam') {
      return item.exam.dueDate
        && getDaysUntil(item.exam.dueDate) < 0
        && !isDoneLike(item.exam.status);
    }
    return false;
  }

  _isCalItemDone(item) {
    if (item.kind === 'lecture')    return isDoneLike(item.lec.status);
    if (item.kind === 'assignment') return isDoneLike(item.assignment.status);
    if (item.kind === 'exam')       return isDoneLike(item.exam.status);
    return false;
  }

  _navigateCalItem(item) {
    if (item.kind === 'lecture')    this.navigate('lecture',    item.cls.id, item.lec.id);
    if (item.kind === 'assignment') this.navigate('assignment', item.cls.id, item.lectureId, item.assignment.id);
    if (item.kind === 'exam')       this.navigate('exam',       item.cls.id, null, null, item.exam.id);
    if (item.kind === 'meeting')    this.navigateToGroup(item.group.id);
  }

  _showCalPopover(items, cellEl, dateISO) {
    this._closeCalPopover();
    if (!items.length) return;

    const pop = document.body.createDiv('hc-cal-popover');
    this._calPopoverEl = pop;

    const rect = cellEl.getBoundingClientRect();
    const popW = 240;
    // #35: this picks a side (right of the cell, else left of it) but never
    // checked whether the fallback side actually fits — only `top` below
    // had a clamp. On a narrow phone week-row, rect.left often isn't big
    // enough to subtract a full 240px from and stay on screen, so the
    // popover rendered mostly off the left edge. Desktop almost always has
    // room on one side or the other, which is why this never surfaced
    // before.
    const rawLeft = (rect.right + popW + 8 < window.innerWidth)
      ? rect.right + 4
      : rect.left - popW - 4;
    const left = Math.max(8, Math.min(rawLeft, window.innerWidth - popW - 8));
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - 320));
    pop.style.left = `${left}px`;
    pop.style.top  = `${top}px`;
    pop.style.maxHeight = `${window.innerHeight - top - 8}px`;

    pop.createDiv({ cls: 'hc-cal-popover-date', text: formatDateLong(dateISO) });

    for (const item of items) {
      const style = getCalItemStyle(item);
      const overdue = this._isCalItemOverdue(item);
      const row = pop.createDiv('hc-cal-popover-item');
      if (overdue) row.addClass('hc-cal-popover-item--overdue');

      // Type-colored dot
      const dot = row.createDiv('hc-cal-popover-dot');
      dot.style.background = style.color;

      const info = row.createDiv('hc-cal-popover-info');
      const kindText = item.kind === 'lecture' ? 'Lecture'
        : item.kind === 'meeting' ? 'Meeting'
        : item.kind === 'exam' ? getExamType(item.exam)
        : (item.assignment.type || 'Assignment');
      const kindEl = info.createSpan({ cls: 'hc-cal-popover-kind' });
      const kindIcon = typeIconsOn(this.plugin.data.settings) ? itemKindIcon(item, this.plugin.data.settings) : null;
      if (kindIcon) { kindEl.addClass('hc-cal-popover-kind--icon'); setKindIcon(kindEl, kindIcon); }
      else kindEl.setText(kindText);
      const popTitle = info.createDiv({  cls: 'hc-cal-popover-title', text: item.title });
      if (overdue) addStatusIcon(popTitle, 'overdue');

      // §1.3 merged time — a lecture that matched its class's meeting schedule.
      // 1.14.0: and an assignment's due time or an exam's times.
      const popTime = formatItemTime(itemTimes(item));
      if (popTime) info.createDiv({ cls: 'hc-cal-popover-time', text: popTime });

      if (item.kind === 'meeting' && item.meeting.topic) {
        info.createDiv({ cls: 'hc-cal-popover-class', text: item.meeting.topic });
      }

      // Class code in muted text. A meeting may have no class.
      if (item.cls) info.createDiv({ cls: 'hc-cal-popover-class', text: classLabel(item.cls) });

      row.addEventListener('click', () => {
        this._closeCalPopover();
        this._navigateCalItem(item);
      });
    }

    this._calPopoverCloseHandler = (e) => {
      if (!pop.contains(e.target)) this._closeCalPopover();
    };
    setTimeout(() => document.addEventListener('click', this._calPopoverCloseHandler, true), 0);
  }

  _closeCalPopover() {
    if (this._calPopoverEl) { this._calPopoverEl.remove(); this._calPopoverEl = null; }
    if (this._calPopoverCloseHandler) {
      document.removeEventListener('click', this._calPopoverCloseHandler, true);
      this._calPopoverCloseHandler = null;
    }
  }

  // ─── Dropdown cleanup ─────────────────────────────────────────────────────

  _closeSemDrop() {
    if (this._semDropEl) { this._semDropEl.remove(); this._semDropEl = null; }
    if (this._semCloseHandler) {
      document.removeEventListener('click', this._semCloseHandler, true);
      this._semCloseHandler = null;
    }
  }

  // ─── Shared filter dropdown (class/type/year/term pickers) ────────────────
  // Appended to <body> and positioned fixed via getBoundingClientRect,
  // clamped to the viewport — NOT absolute inside the trigger's wrap. The
  // control rows carry overflow-x: auto, and CSS won't let overflow-x and
  // overflow-y differ: setting one to scroll forces the other away from
  // visible, which clipped any dropdown opening from inside those rows.
  // Same pattern as the #35 calendar popover. Consolidated here because
  // five call sites each had their own copy of this logic, which is how
  // one bug landed in all five at once.
  _openFilterDropdown(triggerBtn, populate) {
    if (this._filterDropdown) {
      const wasSameTrigger = this._filterDropdown.trigger === triggerBtn;
      this._filterDropdown.close();
      if (wasSameTrigger) return null;
    }

    const dropEl = document.body.createDiv('hc-sem-drop hc-sem-drop--floating');
    populate(dropEl);

    const rect = triggerBtn.getBoundingClientRect();
    const dropW = Math.max(dropEl.offsetWidth, 190);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - dropW - 8));
    const top = Math.min(rect.bottom + 6, window.innerHeight - 8);
    dropEl.style.left = `${left}px`;
    dropEl.style.top = `${top}px`;

    const close = () => {
      dropEl.remove();
      if (this._filterDropdown && this._filterDropdown.dropEl === dropEl) this._filterDropdown = null;
    };
    this._filterDropdown = { trigger: triggerBtn, dropEl, close };

    setTimeout(() => document.addEventListener('click', close, { once: true }), 0);
    return close;
  }
}

// ─── Modals ───────────────────────────────────────────────────────────────────

// Shown when Create semester opens on the way to another dialog.
const NO_SEMESTER_CLASS_INTRO = 'Create a semester first, then you can add your class.';
const NO_SEMESTER_GROUP_INTRO = 'Create a semester first, then you can add your group.';

class AddSemesterModal extends Modal {
  constructor(app, plugin, onSave, intro = null) {
    super(app);
    this.plugin = plugin;
    this.onSave = onSave;
    this.intro = intro;
    this.name = '';
    this.term = '';
    this.year = '';
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'New semester' });
    if (this.intro) contentEl.createEl('p', { cls: 'hc-modal-body', text: this.intro });

    let nameInput = null;

    new Setting(contentEl)
      .setName('Semester name')
      .setDesc('e.g. Fall 2025, Spring 2026')
      .addText(text => {
        nameInput = text.inputEl;
        text.setPlaceholder('Fall 2025').onChange(v => this.name = v);
        text.inputEl.focus();
        text.inputEl.addEventListener('keydown', e => { if (e.key === 'Enter') this._save(); });
      });

    // Fills an empty name field only. Never overwrites something you typed.
    const autofill = () => {
      if (!nameInput || nameInput.value.trim()) return;
      if (!this.term || !this.year.trim()) return;
      nameInput.value = `${this.term} ${this.year.trim()}`;
      this.name = nameInput.value;
    };

    _renderSemesterDateFields(contentEl, this, autofill);

    this._renderFooter(contentEl, 'Create semester', () => this._save());
  }

  _save() {
    if (!this.name.trim()) { new Notice('Semester name is required.'); return; }
    const year = _parseYearField(this.year);
    if (year === false) { new Notice('Year must be a 4-digit year between 1900 and 2199.'); return; }
    this.plugin.addSemester(this.name, this.term || null, year);
    // Close first: onSave can open the next dialog.
    this.close();
    this.onSave();
  }

  onClose() { this.contentEl.empty(); }
}

// Shared by both semester modals: term dropdown + year field, wired to
// `target.term` / `target.year`, with an optional autofill callback.
function _renderSemesterDateFields(contentEl, target, onChange) {
  new Setting(contentEl)
    .setName('Term')
    .setDesc('Optional. Sorts this semester in the Courses view.')
    .addDropdown(drop => {
      drop.addOption('', '—');
      for (const t of TERMS) drop.addOption(t, t);
      drop.setValue(target.term || '');
      drop.onChange(v => { target.term = v; if (onChange) onChange(); });
    });

  new Setting(contentEl)
    .setName('Year')
    .addText(text => {
      text.setPlaceholder('2026');
      text.setValue(target.year || '');
      text.onChange(v => { target.year = v; if (onChange) onChange(); });
    });
}

// '' -> null (cleared, valid). A bad value -> false, so the caller can tell
// "left blank" apart from "typed nonsense" and only complain about the latter.
function _parseYearField(raw) {
  const v = (raw || '').trim();
  if (!v) return null;
  if (!/^\d{4}$/.test(v)) return false;
  const n = parseInt(v, 10);
  if (n < 1900 || n > 2199) return false;
  return n;
}

class EditSemesterModal extends Modal {
  constructor(app, plugin, sem, onSave) {
    super(app);
    this.plugin = plugin;
    this.sem = sem;
    this.onSave = onSave;
    this.name = sem.name;
    this.term = sem.term || '';
    this.year = typeof sem.year === 'number' ? String(sem.year) : '';
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Edit semester' });

    let nameInput = null;

    new Setting(contentEl)
      .setName('Semester name')
      .addText(text => {
        nameInput = text.inputEl;
        text.setValue(this.sem.name).onChange(v => this.name = v);
        text.inputEl.focus();
        text.inputEl.select();
        text.inputEl.addEventListener('keydown', e => { if (e.key === 'Enter') this._save(); });
      });

    const autofill = () => {
      if (!nameInput || nameInput.value.trim()) return;
      if (!this.term || !this.year.trim()) return;
      nameInput.value = `${this.term} ${this.year.trim()}`;
      this.name = nameInput.value;
    };

    _renderSemesterDateFields(contentEl, this, autofill);

    this._renderFooter(contentEl, 'Save', () => this._save());
  }

  _save() {
    if (!this.name.trim()) { new Notice('Semester name is required.'); return; }
    const year = _parseYearField(this.year);
    if (year === false) { new Notice('Year must be a 4-digit year between 1900 and 2199.'); return; }
    this.plugin.updateSemester(this.sem.id, {
      name: this.name,
      term: this.term || null,
      year,
    });
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

// First-use explainer for removing a semester from the switcher. Shown once, then
// never again — the action is reversible, so a standing confirmation would be
// friction without a purpose.
class RemoveSemesterModal extends Modal {
  constructor(app, plugin, sem, onConfirm) {
    super(app);
    this.plugin = plugin;
    this.sem = sem;
    this.onConfirm = onConfirm;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Remove from list' });

    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `"${this.sem.name}" will stop appearing in the semester switcher. Nothing is deleted — its classes, lectures, assignments, exams, and library stay exactly as they are.`,
    });
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: 'You can still reach and edit its classes in Courses, and bring it back any time with "Show removed semesters" in the same dropdown.',
    });

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const okBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Remove from list' });
    okBtn.addEventListener('click', () => {
      this.onConfirm();
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// The way back. Lists removed semesters; clicking one restores it and selects it.
class RemovedSemestersModal extends Modal {
  constructor(app, plugin, onChange) {
    super(app);
    this.plugin = plugin;
    this.onChange = onChange;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Removed semesters' });

    const removed = this.plugin.removedSemesters()
      .sort((a, b) => compareSemestersByTimeline(a, b, 1));
    if (!removed.length) {
      contentEl.createEl('p', { cls: 'hc-modal-body', text: 'No semesters have been removed.' });
      return;
    }

    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: 'These are hidden from the switcher. Choose one to bring it back and switch to it.',
    });

    const list = contentEl.createDiv('hc-removed-list');
    for (const s of removed) {
      const row = list.createDiv('hc-removed-row');
      const info = row.createDiv('hc-removed-info');
      info.createDiv({ cls: 'hc-removed-name', text: s.name });
      const n = (s.classes || []).length;
      info.createDiv({ cls: 'hc-removed-meta', text: `${n} ${n === 1 ? 'class' : 'classes'}` });
      const restoreBtn = row.createEl('button', { cls: 'hc-btn', text: 'Restore' });
      restoreBtn.addEventListener('click', () => {
        this.plugin.restoreSemester(s.id);
        this.onChange();
        this.close();
      });
    }
  }

  onClose() { this.contentEl.empty(); }
}

class DeleteSemesterModal extends Modal {
  constructor(app, plugin, sem, onDelete) {
    super(app);
    this.plugin = plugin;
    this.sem = sem;
    this.onDelete = onDelete;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Delete semester' });

    // Body count — say exactly what is about to be lost
    const classes = this.sem.classes || [];
    let lectures = 0, assignments = 0, exams = 0;
    for (const cls of classes) {
      lectures += (cls.lectures || []).length;
      assignments += (cls.assignments || []).length;
      for (const lec of (cls.lectures || [])) assignments += (lec.assignments || []).length;
      exams += (cls.exams || []).length;
    }
    const resources = (this.sem.resources || []).length;

    const count = (n, singular, pluralWord) => `${n} ${n === 1 ? singular : (pluralWord || singular + 's')}`;
    const parts = [
      count(classes.length, 'class', 'classes'),
      count(lectures, 'lecture'),
      count(assignments, 'assignment'),
      count(exams, 'exam'),
      count(resources, 'library resource'),
    ];

    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `Delete "${this.sem.name}" and everything in it: ${parts.join(', ')}. This cannot be undone.`,
    });
    const groupNote = deleteSemesterGroupNote(this.plugin.data.groups, this.sem);
    if (groupNote) contentEl.createEl('p', { cls: 'hc-modal-body', text: groupNote });

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const deleteBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: 'Delete semester' });
    deleteBtn.addEventListener('click', () => {
      this.plugin.deleteSemester(this.sem.id);
      this.onDelete();
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// Shared by AddClassModal and EditClassModal. Date range is required once a
// time is set — this ties the §1.3 synthesis feature's correctness to
// itself, not to a semester-level date range that doesn't exist, and
// prevents a finished short module from meeting forever. Returns an error
// string, or null if valid.
function validateClassSchedule(formData) {
  const { startDate, endDate, meetingStartTime, meetingEndTime } = formData;
  // #25: an online class's times are hidden and ignored, so not checked.
  const anyTimeSet = !formData.online && !!(meetingStartTime || meetingEndTime);
  if (anyTimeSet) {
    if (!meetingStartTime || !meetingEndTime) {
      return 'Both start and end time are required together.';
    }
    if (meetingEndTime <= meetingStartTime) {
      return 'End time must be after start time.';
    }
    if (!startDate || !endDate) {
      return 'Start and end date are required once meeting times are set.';
    }
  }
  // 1.16.0: each day's own time, when the switch shows and is on.
  if (classDayTimesAvailable(formData) && formData.dayTimesOn) {
    if (!meetingStartTime || !meetingEndTime) {
      return 'Set the usual start and end time first.';
    }
    for (const day of DAYS) {
      if (!(formData.meetingDays || []).includes(day)) continue;
      const t = formDayTimes(formData, day);
      if (!t.start || !t.end) return `${day}: both start and end time are required.`;
      if (t.end <= t.start) return `${day}: end time must be after start time.`;
    }
  }
  if (startDate && endDate && endDate < startDate) {
    return 'End date must be after start date.';
  }
  return null;
}

// 1.16.0: the "Different times on some days" switch under the usual time, and
// when it's on, a start and end for each meeting day (the usual time until
// changed). Shared by AddClassModal and EditClassModal. Returns a redraw for
// when the days or the usual time change. Hidden with fewer than two days.
function renderClassDayTimes(contentEl, formData) {
  const box = contentEl.createDiv('hc-class-day-times');
  const draw = () => {
    box.empty();
    if (!classDayTimesAvailable(formData)) return;
    const days = DAYS.filter(d => (formData.meetingDays || []).includes(d));
    new Setting(box)
      .setName('Different times on some days')
      .setDesc(formData.dayTimesOn ? 'Change only the days that differ.' : 'For a class that meets at another time on some days.')
      .addToggle(t => t.setValue(!!formData.dayTimesOn).onChange(v => { formData.dayTimesOn = v; draw(); }));
    if (!formData.dayTimesOn) return;
    for (const day of days) {
      const t = formDayTimes(formData, day);
      const row = new Setting(box).setName(day);
      row.settingEl.addClass('hc-day-times-row');
      buildTimePicker(row.controlEl, `${day} start time`, t.start, v => setFormDayTime(formData, day, 'start', v));
      row.controlEl.createSpan({ cls: 'hc-day-times-dash', text: '–' });
      buildTimePicker(row.controlEl, `${day} end time`, t.end, v => setFormDayTime(formData, day, 'end', v));
    }
  };
  draw();
  return draw;
}

const CLASS_MODAL_TABS = ['Details', 'People', 'Schedule'];

// #67/#72: class record fields shared by Add class and Edit class, so the two
// dialogs can't drift. formData keys: trackGrades, credits, finalGrade,
// trackAttendance, attendanceMin. (2026-10-16)

// Track grades, then Credits and Final grade (hidden, but kept, while off).
// #12: off hides Grade everywhere for the class.
// 1.14.0: Audit sits just above, since turning it on turns Track grades off
// (a default; Track grades can go back on). Turning Audit off changes nothing.
function renderClassGradeFields(contentEl, formData) {
  const gradeFields = createDiv();
  let gradeToggle = null;
  new Setting(contentEl)
    .setClass('hc-setting-wide-desc')
    .setName('Audit')
    .setDesc('You’re taking this class without credit. Turning this on also turns off Track grades.')
    .addToggle(toggle => {
      toggle.setValue(!!formData.audit).onChange(v => {
        formData.audit = v;
        if (v && formData.trackGrades) {
          formData.trackGrades = false;
          if (gradeToggle) gradeToggle.setValue(false);
          gradeFields.toggle(false);
        }
      });
    });
  new Setting(contentEl).setName('Track grades').addToggle(toggle => {
    gradeToggle = toggle;
    toggle.setValue(formData.trackGrades).onChange(v => {
      formData.trackGrades = v;
      gradeFields.toggle(v);
    });
  });
  contentEl.appendChild(gradeFields);
  gradeFields.toggle(!!formData.trackGrades);
  new Setting(gradeFields).setName('Credits').addText(text => {
    text.inputEl.type = 'number';
    text.inputEl.min = '0';
    text.inputEl.step = 'any';
    text.setValue(formData.credits).onChange(v => formData.credits = v);
  });
  new Setting(gradeFields)
    .setName('Final grade')
    .setDesc('The grade on your transcript. Leave it blank to use the grade worked out in the Grades tab.')
    .addText(text => {
      text.setPlaceholder('e.g. A-');
      text.setValue(formData.finalGrade).onChange(v => formData.finalGrade = v);
    });
}

// 1.14.0: Self-paced, just above Online on the Schedule tab. Turning it on
// also turns Online on (a default; Online can go back off) and redraws the
// tab so the meeting fields hide. Turning it off changes nothing else.
function renderClassSelfPacedField(contentEl, formData, rerender) {
  new Setting(contentEl)
    .setClass('hc-setting-wide-desc')
    .setName('Self-paced')
    .setDesc('No set class meetings; you work at your own pace. Turning this on also turns on Online.')
    .addToggle(toggle => {
      toggle.setValue(!!formData.selfPaced).onChange(v => {
        formData.selfPaced = v;
        if (v && !formData.online) {
          formData.online = true;
          rerender();
        }
      });
    });
}

// Track attendance and its minimum, below the meeting schedule. `rerender`
// redraws the Schedule tab so the minimum appears or goes.
function renderClassAttendanceFields(contentEl, formData, rerender) {
  new Setting(contentEl)
    .setClass('hc-setting-wide-desc')
    .setName('Track attendance')
    .setDesc('Counts meetings from this schedule. Needs meeting days, times, and start and end dates. Meetings you don’t mark count as present. Mark absences from the attendance line in the class header, or tap the check beside a lecture’s date.')
    .addToggle(toggle => {
      toggle.setValue(formData.trackAttendance).onChange(v => {
        formData.trackAttendance = v;
        rerender();
      });
    });
  if (formData.trackAttendance) {
    new Setting(contentEl)
      .setClass('hc-setting-wide-desc')
      .setName('Minimum attendance (%)')
      .setDesc('Optional. Hold Course warns you when you’re near or below it.')
      .addText(text => {
        text.inputEl.type = 'number';
        text.inputEl.min = '1';
        text.inputEl.max = '100';
        text.setPlaceholder('e.g. 75');
        text.setValue(formData.attendanceMin).onChange(v => formData.attendanceMin = v);
      });
  }
}

// Returns an error message for bad credits or minimum, or null.
function validateClassRecord(formData) {
  const credits = String(formData.credits || '').trim();
  const c = Number(credits);
  if (credits && !(Number.isFinite(c) && c >= 0)) return 'Credits must be a number, 0 or more.';
  const min = String(formData.attendanceMin || '').trim();
  const m = Number(min);
  if (formData.trackAttendance && min && !(Number.isFinite(m) && m > 0 && m <= 100)) return 'Minimum attendance must be a percent from 1 to 100.';
  return null;
}

// Writes credits, final grade, and attendance onto a class. Additive keys:
// blank removes them. Turning attendance off keeps the marks and the minimum.
function applyClassRecord(cls, formData) {
  const credits = String(formData.credits || '').trim();
  if (credits) cls.credits = Number(credits); else delete cls.credits;
  const finalGrade = String(formData.finalGrade || '').trim();
  if (finalGrade) cls.finalGrade = finalGrade; else delete cls.finalGrade;
  if (formData.trackAttendance) {
    cls.trackAttendance = true;
    const min = String(formData.attendanceMin || '').trim();
    if (min) cls.attendanceMin = Number(min); else delete cls.attendanceMin;
  } else delete cls.trackAttendance;
}

class AddClassModal extends Modal {
  constructor(app, plugin, semesterId, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.onSave = onSave;
    this.currentTab = 'Details';
    this.formData = {
      name: '', code: '', courseUrl: '', meetingLink: '',
      professorName: '', professorEmail: '', officeHours: '',
      taName: '', taEmail: '', taOfficeHours: '',
      meetingDays: [],
      location: '', startDate: '', endDate: '', meetingStartTime: '', meetingEndTime: '',
      dayTimesOn: false, dayTimes: {}, // 1.16.0
      trackGrades: true,
      credits: '', finalGrade: '',               // #67
      trackAttendance: false, attendanceMin: '', // #72
      online: false,
      audit: false, selfPaced: false,            // 1.14.0
    };
    // #53 / Discussion #18: preselect the color addClass() would choose, so
    // the swatch shown is the one you get. Only a tap marks it picked.
    const sem = plugin.data.semesters.find(s => s.id === semesterId);
    this.semClasses = sem ? sem.classes : [];
    this.formData.colorIndex = firstFreeColorIndex(this.semClasses);
    this.formData.colorPicked = false;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.addClass('hc-class-modal');
    this.modalEl.addClass('hc-class-modal-frame');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Add class' });

    const tabRow = contentEl.createDiv('hc-tab-row');
    const fieldsEl = contentEl.createDiv('hc-class-modal-fields');

    const renderTabs = () => {
      tabRow.empty();
      for (const tab of CLASS_MODAL_TABS) {
        const btn = tabRow.createEl('button', { cls: 'hc-tab', text: tab });
        if (tab === this.currentTab) btn.addClass('hc-tab--active');
        btn.addEventListener('click', () => {
          this.currentTab = tab;
          renderTabs();
          renderFields();
        });
      }
    };

    const renderFields = () => {
      fieldsEl.empty();
      if (this.currentTab === 'Details')       this._renderDetailsFields(fieldsEl);
      else if (this.currentTab === 'People')   this._renderPeopleFields(fieldsEl);
      else                                     this._renderScheduleFields(fieldsEl);
    };

    renderTabs();
    renderFields();

    this._renderFooter(contentEl, 'Add class', () => this._save());
  }

  // Every field carries setValue(formData.x) alongside its placeholder —
  // fields are torn down and rebuilt on every tab switch, so without this
  // anything typed on a tab you've left would look erased, even though
  // formData still has it.
  _renderDetailsFields(contentEl) {
    new Setting(contentEl).setName('Class name').addText(text => {
      text.setPlaceholder('Introduction to the Old Testament').setValue(this.formData.name).onChange(v => this.formData.name = v);
      text.inputEl.focus();
    });

    new Setting(contentEl).setName('Class code').addText(text => {
      text.setPlaceholder('RLST 145').setValue(this.formData.code).onChange(v => this.formData.code = v);
    });

    new Setting(contentEl).setName('Course page URL').addText(text => {
      text.setPlaceholder('https://www.coursera.org/learn/...').setValue(this.formData.courseUrl).onChange(v => this.formData.courseUrl = v);
      urlInput(text.inputEl);
    });

    // #12: on by default — matches current behavior for every class no one
    // touches this for. Off hides Grade everywhere for this class (Grade
    // fields, grade chips, assignments and exams alike). #67: plus credits
    // and the final grade.
    renderClassGradeFields(contentEl, this.formData);

    renderColorPicker(contentEl, this.semClasses, null, this.formData.colorIndex, i => {
      this.formData.colorIndex = i;
      this.formData.colorPicked = true;
    });
  }

  _renderPeopleFields(contentEl) {
    new Setting(contentEl).setName('Professor name').addText(text => {
      text.setPlaceholder('Dr. Sarah Cohen').setValue(this.formData.professorName).onChange(v => this.formData.professorName = v);
    });

    new Setting(contentEl).setName('Professor email').addText(text => {
      text.setPlaceholder('cohen@university.edu').setValue(this.formData.professorEmail).onChange(v => this.formData.professorEmail = v);
      text.inputEl.type = 'email';
    });

    new Setting(contentEl).setName('Office hours').addText(text => {
      text.setPlaceholder('Wed 2–4 PM (Room 214)').setValue(this.formData.officeHours).onChange(v => this.formData.officeHours = v);
    });

    new Setting(contentEl).setName('TA name').addText(text => {
      text.setPlaceholder('Daniel Reyes').setValue(this.formData.taName).onChange(v => this.formData.taName = v);
    });

    new Setting(contentEl).setName('TA email').addText(text => {
      text.setPlaceholder('reyes@university.edu').setValue(this.formData.taEmail).onChange(v => this.formData.taEmail = v);
      text.inputEl.type = 'email';
    });

    new Setting(contentEl).setName('TA office hours').addText(text => {
      text.setPlaceholder('Mon 10–11 AM (Room 108)').setValue(this.formData.taOfficeHours).onChange(v => this.formData.taOfficeHours = v);
    });
  }

  _renderScheduleFields(contentEl) {
    // 1.14.0
    renderClassSelfPacedField(contentEl, this.formData, () => { contentEl.empty(); this._renderScheduleFields(contentEl); });
    // #25: Online (no meeting time). Hidden fields keep their values in
    // formData, so turning this off brings them back.
    new Setting(contentEl)
      .setName('Online (no meeting time)')
      .setDesc('Hides meeting days, times, location, and meeting link.')
      .addToggle(toggle => {
        toggle.setValue(this.formData.online).onChange(v => {
          this.formData.online = v;
          contentEl.empty();
          this._renderScheduleFields(contentEl);
        });
      });
    const online = this.formData.online;
    if (!online) this._renderDaysPicker(contentEl);

    if (!online) new Setting(contentEl).setName('Location').addText(text => {
      text.setPlaceholder('Room 214 or Zoom').setValue(this.formData.location).onChange(v => this.formData.location = v);
    });

    new Setting(contentEl).setName('Start date').addText(text => {
      text.inputEl.type = 'date';
      text.setValue(this.formData.startDate).onChange(v => this.formData.startDate = v);
    });

    new Setting(contentEl).setName('End date').addText(text => {
      text.inputEl.type = 'date';
      text.setValue(this.formData.endDate).onChange(v => this.formData.endDate = v);
    });

    if (online) return;

    renderTimePicker(contentEl, 'Start time', this.formData.meetingStartTime, v => { this.formData.meetingStartTime = v; this._redrawDayTimes?.(); });
    renderTimePicker(contentEl, 'End time', this.formData.meetingEndTime, v => { this.formData.meetingEndTime = v; this._redrawDayTimes?.(); });
    this._redrawDayTimes = renderClassDayTimes(contentEl, this.formData); // 1.16.0

    new Setting(contentEl).setName('Meeting link').addText(text => {
      text.setPlaceholder('https://zoom.us/j/...').setValue(this.formData.meetingLink).onChange(v => this.formData.meetingLink = v);
      urlInput(text.inputEl);
    });

    // #72
    renderClassAttendanceFields(contentEl, this.formData, () => { contentEl.empty(); this._renderScheduleFields(contentEl); });
  }

  _renderDaysPicker(contentEl) {
    const setting = new Setting(contentEl).setName('Meeting days');
    const picker = setting.controlEl.createDiv('hc-days-picker');
    for (const day of DAYS) {
      const chip = picker.createEl('button', { cls: 'hc-day-toggle', text: day, type: 'button' });
      if (this.formData.meetingDays.includes(day)) chip.addClass('hc-day-toggle--active');
      chip.addEventListener('click', () => {
        const idx = this.formData.meetingDays.indexOf(day);
        if (idx === -1) { this.formData.meetingDays.push(day); chip.addClass('hc-day-toggle--active'); }
        else { this.formData.meetingDays.splice(idx, 1); chip.removeClass('hc-day-toggle--active'); }
        this._redrawDayTimes?.(); // 1.16.0
      });
    }
  }

  _save() {
    if (!this.formData.name.trim()) { new Notice('Class name is required.'); return; }
    const scheduleError = validateClassSchedule(this.formData);
    if (scheduleError) { new Notice(scheduleError); return; }
    const recordError = validateClassRecord(this.formData);
    if (recordError) { new Notice(recordError); return; }
    const cls = this.plugin.addClass(this.semesterId, this.formData);
    if (cls) applyClassRecord(cls, this.formData);
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

// #72: past meetings, newest first, with a status for each. Changes save
// right away; onChange redraws the view behind.
class AttendanceModal extends Modal {
  constructor(app, plugin, cls, onChange) {
    super(app);
    this.plugin = plugin;
    this.cls = cls;
    this.onChange = onChange;
  }

  onOpen() { this._render(); }

  _render() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.addClass('hc-attendance-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: `Attendance — ${classLabel(this.cls)}` });
    const st = getAttendanceState(this.cls);
    if (!st) { contentEl.createDiv({ cls: 'hc-empty-text', text: 'Attendance isn’t on for this class.' }); return; }
    const sum = contentEl.createDiv({ cls: 'hc-attendance-summary' + (st.level ? ` hc-attendance--${st.level}` : ''), text: attendanceSummaryText(st) });
    sum.setAttribute('aria-live', 'polite');
    contentEl.createDiv({ cls: 'hc-grades-desc', text: 'Meetings you haven’t marked count as present. Excused and cancelled meetings don’t count either way.' });
    contentEl.createDiv({ cls: 'hc-grades-desc', text: 'You can also mark attendance from the date on each lecture.' });
    if (!st.meetings.length) {
      contentEl.createDiv({ cls: 'hc-empty-text', text: 'No meetings yet. They’ll appear here from the class’s start date.' });
      return;
    }
    const list = contentEl.createDiv('hc-attendance-list');
    for (const m of st.meetings) {
      const row = list.createDiv('hc-attendance-row');
      const d = new Date(m.date + 'T12:00:00');
      row.createSpan({ cls: 'hc-attendance-date', text: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) });
      const pills = row.createDiv('hc-attendance-pills');
      for (const s of ATTENDANCE_STATUSES) {
        const b = pills.createEl('button', { cls: `hc-attendance-pill hc-attendance-pill--${s}`, text: ATTENDANCE_LABELS[s] });
        if (m.status === s) b.addClass('hc-attendance-pill--on');
        b.setAttribute('aria-pressed', m.status === s ? 'true' : 'false');
        b.addEventListener('click', async () => {
          if (m.status === s) return;
          setAttendanceMark(this.cls, m.date, s);
          await this.plugin.save();
          if (this.onChange) this.onChange();
          const top = list.scrollTop;
          this._render();
          const nl = this.contentEl.querySelector('.hc-attendance-list');
          if (nl) nl.scrollTop = top;
        });
      }
    }
  }

  onClose() { this.contentEl.empty(); }
}

class EditClassModal extends Modal {
  constructor(app, plugin, semesterId, cls, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.cls = cls;
    this.onSave = onSave;
    this.currentTab = 'Details';
    this.formData = {
      name: cls.name || '',
      code: cls.code || '',
      courseUrl: cls.courseUrl || '',
      meetingLink: cls.meetingLink || '',
      professorName: cls.professorName || '',
      professorEmail: cls.professorEmail || '',
      officeHours: cls.officeHours || '',
      taName: cls.taName || '',
      taEmail: cls.taEmail || '',
      taOfficeHours: cls.taOfficeHours || '',
      meetingDays: [...(cls.meetingDays || [])],
      location: cls.location || '',
      startDate: cls.startDate || '',
      endDate: cls.endDate || '',
      meetingStartTime: cls.meetingStartTime || '',
      meetingEndTime: cls.meetingEndTime || '',
      ...classDayTimesFormData(cls), // 1.16.0: dayTimesOn, dayTimes
      trackGrades: isClassGraded(cls),
      // #67: kept while Track grades is off, like #25's hidden schedule fields.
      credits: cls.credits != null ? String(cls.credits) : '',
      finalGrade: cls.finalGrade || '',
      // #72
      trackAttendance: !!cls.trackAttendance,
      attendanceMin: cls.attendanceMin != null ? String(cls.attendanceMin) : '',
      online: isClassOnline(cls),
      audit: isClassAudit(cls),         // 1.14.0
      selfPaced: isClassSelfPaced(cls),
      colorIndex: typeof cls.colorIndex === 'number' ? cls.colorIndex % COLOR_PALETTE.length : 0,
      syllabusNote: cls.syllabusNote || '', // #44 A
    };
    this.origColorIndex = this.formData.colorIndex;
    this.colorTouched = false; // #69
    const sem = plugin.data.semesters.find(s => s.id === semesterId);
    this.semClasses = sem ? sem.classes : [];
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.addClass('hc-class-modal');
    this.modalEl.addClass('hc-class-modal-frame');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Edit class' });

    const tabRow = contentEl.createDiv('hc-tab-row');
    const fieldsEl = contentEl.createDiv('hc-class-modal-fields');

    const renderTabs = () => {
      tabRow.empty();
      for (const tab of CLASS_MODAL_TABS) {
        const btn = tabRow.createEl('button', { cls: 'hc-tab', text: tab });
        if (tab === this.currentTab) btn.addClass('hc-tab--active');
        btn.addEventListener('click', () => {
          this.currentTab = tab;
          renderTabs();
          renderFields();
        });
      }
    };

    const renderFields = () => {
      fieldsEl.empty();
      if (this.currentTab === 'Details')       this._renderDetailsFields(fieldsEl);
      else if (this.currentTab === 'People')   this._renderPeopleFields(fieldsEl);
      else                                     this._renderScheduleFields(fieldsEl);
    };

    renderTabs();
    renderFields();

    this._renderFooter(contentEl, 'Save changes', () => this._save());
  }

  _renderDetailsFields(contentEl) {
    new Setting(contentEl).setName('Class name').addText(text => {
      text.setValue(this.formData.name).onChange(v => this.formData.name = v);
      text.inputEl.focus();
    });

    new Setting(contentEl).setName('Class code').addText(text => {
      text.setValue(this.formData.code).onChange(v => this.formData.code = v);
    });

    new Setting(contentEl).setName('Course page URL').addText(text => {
      text.setValue(this.formData.courseUrl).onChange(v => this.formData.courseUrl = v);
      urlInput(text.inputEl);
    });

    this._renderSyllabusNoteField(contentEl); // #44 A

    // #12, #67
    renderClassGradeFields(contentEl, this.formData);

    renderColorPicker(contentEl, this.semClasses, this.cls, this.formData.colorIndex, i => {
      this.formData.colorIndex = i;
      this.colorTouched = true; // #69
    });
  }

  // #44 A: the note whose "## " sections go into the exported syllabus.
  // Same read-only display + Browse / Open / Remove as the other note links;
  // Create makes one from the template. Open and Create save the form, close
  // the dialog, and open the note in a new tab (user, 2026-10-21: the dialog
  // staying open over the note was awkward). If the form doesn't validate,
  // the dialog stays open with the usual notice; a note Create just made is
  // linked in the form, ready for the next Save.
  _saveAndOpenNote(path) {
    if (this._save()) this.plugin.openNoteLink(path, 'tab');
  }

  _renderSyllabusNoteField(contentEl) {
    const setting = new Setting(contentEl)
      .setName('Syllabus note')
      .setDesc('Your text for the syllabus: description, objectives, policies, and so on. Export syllabus reads this note but never changes it. Delete the Readings, Grading, or Schedule heading to leave that section out.');
    // Same sizing as the Linked note field: the filename takes the room,
    // buttons stay their natural width (on phones they otherwise stretch).
    setting.settingEl.addClass('hc-linked-note-setting', 'hc-syllabus-note-setting');
    const draw = () => {
      setting.controlEl.empty();
      const path = (this.formData.syllabusNote || '').trim();
      if (path) {
        const exists = !!this.app.vault.getAbstractFileByPath(path);
        setting.controlEl.createDiv({
          cls: 'hc-assign-link-display',
          text: exists ? path.split('/').pop() : `${path.split('/').pop()} (not found)`,
        });
        if (exists) {
          setting.controlEl.createEl('button', { text: 'Open' }).addEventListener('click', () => this._saveAndOpenNote(path));
        }
        setting.controlEl.createEl('button', { text: 'Remove' }).addEventListener('click', () => {
          this.formData.syllabusNote = '';
          draw();
        });
      } else {
        setting.controlEl.createEl('button', { text: 'Browse' }).addEventListener('click', () => {
          new VaultLinkSuggestModal(this.app, selected => {
            this.formData.syllabusNote = selected;
            draw();
          }).open();
        });
        setting.controlEl.createEl('button', { text: 'Create' }).addEventListener('click', () => {
          const target = { ...this.cls, code: this.formData.code.trim() || this.cls.code };
          const create = async (mode) => {
            try {
              this.formData.syllabusNote = await this.plugin.createSyllabusNote(target, mode);
            } catch (e) {
              console.error('Hold Course: syllabus note', e);
              new Notice(`Couldn't create the syllabus note: ${e.message || e}`);
              return;
            }
            draw();
            this._saveAndOpenNote(this.formData.syllabusNote);
          };
          // A note from before (e.g. after Remove) is still there: ask.
          const existing = this.plugin.syllabusNoteDefaultPath(target);
          if (this.app.vault.getAbstractFileByPath(existing)) {
            new SyllabusNoteChoiceModal(this.app, existing, create).open();
          } else {
            create('new');
          }
        });
      }
    };
    draw();
  }

  _renderPeopleFields(contentEl) {
    new Setting(contentEl).setName('Professor name').addText(text => {
      text.setValue(this.formData.professorName).onChange(v => this.formData.professorName = v);
    });

    new Setting(contentEl).setName('Professor email').addText(text => {
      text.setValue(this.formData.professorEmail).onChange(v => this.formData.professorEmail = v);
      text.inputEl.type = 'email';
    });

    new Setting(contentEl).setName('Office hours').addText(text => {
      text.setValue(this.formData.officeHours).onChange(v => this.formData.officeHours = v);
    });

    new Setting(contentEl).setName('TA name').addText(text => {
      text.setValue(this.formData.taName).onChange(v => this.formData.taName = v);
    });

    new Setting(contentEl).setName('TA email').addText(text => {
      text.setValue(this.formData.taEmail).onChange(v => this.formData.taEmail = v);
      text.inputEl.type = 'email';
    });

    new Setting(contentEl).setName('TA office hours').addText(text => {
      text.setValue(this.formData.taOfficeHours).onChange(v => this.formData.taOfficeHours = v);
    });
  }

  _renderScheduleFields(contentEl) {
    // 1.14.0
    renderClassSelfPacedField(contentEl, this.formData, () => { contentEl.empty(); this._renderScheduleFields(contentEl); });
    // #25: Online (no meeting time). Hidden fields keep their values in
    // formData, so turning this off brings them back.
    new Setting(contentEl)
      .setName('Online (no meeting time)')
      .setDesc('Hides meeting days, times, location, and meeting link.')
      .addToggle(toggle => {
        toggle.setValue(this.formData.online).onChange(v => {
          this.formData.online = v;
          contentEl.empty();
          this._renderScheduleFields(contentEl);
        });
      });
    const online = this.formData.online;
    if (!online) this._renderDaysPicker(contentEl);

    if (!online) new Setting(contentEl).setName('Location').addText(text => {
      text.setValue(this.formData.location).onChange(v => this.formData.location = v);
    });

    new Setting(contentEl).setName('Start date').addText(text => {
      text.inputEl.type = 'date';
      text.setValue(this.formData.startDate).onChange(v => this.formData.startDate = v);
    });

    new Setting(contentEl).setName('End date').addText(text => {
      text.inputEl.type = 'date';
      text.setValue(this.formData.endDate).onChange(v => this.formData.endDate = v);
    });

    if (online) return;

    renderTimePicker(contentEl, 'Start time', this.formData.meetingStartTime, v => { this.formData.meetingStartTime = v; this._redrawDayTimes?.(); });
    renderTimePicker(contentEl, 'End time', this.formData.meetingEndTime, v => { this.formData.meetingEndTime = v; this._redrawDayTimes?.(); });
    this._redrawDayTimes = renderClassDayTimes(contentEl, this.formData); // 1.16.0

    new Setting(contentEl).setName('Meeting link').addText(text => {
      text.setValue(this.formData.meetingLink).onChange(v => this.formData.meetingLink = v);
      urlInput(text.inputEl);
    });

    // #72: attendance, from the meeting schedule above.
    renderClassAttendanceFields(contentEl, this.formData, () => { contentEl.empty(); this._renderScheduleFields(contentEl); });
  }

  _renderDaysPicker(contentEl) {
    const setting = new Setting(contentEl).setName('Meeting days');
    const picker = setting.controlEl.createDiv('hc-days-picker');
    for (const day of DAYS) {
      const chip = picker.createEl('button', { cls: 'hc-day-toggle', text: day, type: 'button' });
      if (this.formData.meetingDays.includes(day)) chip.addClass('hc-day-toggle--active');
      chip.addEventListener('click', () => {
        const idx = this.formData.meetingDays.indexOf(day);
        if (idx === -1) { this.formData.meetingDays.push(day); chip.addClass('hc-day-toggle--active'); }
        else { this.formData.meetingDays.splice(idx, 1); chip.removeClass('hc-day-toggle--active'); }
        this._redrawDayTimes?.(); // 1.16.0
      });
    }
  }

  _save() {
    if (!this.formData.name.trim()) { new Notice('Class name is required.'); return; }
    const scheduleError = validateClassSchedule(this.formData);
    if (scheduleError) { new Notice(scheduleError); return; }
    const recordError = validateClassRecord(this.formData);
    if (recordError) { new Notice(recordError); return; }
    this.plugin.updateClass(this.semesterId, this.cls.id, {
      name: this.formData.name.trim(),
      code: this.formData.code.trim(),
      courseUrl: this.formData.courseUrl.trim(),
      meetingLink: this.formData.meetingLink.trim(),
      professorName: this.formData.professorName.trim(),
      professorEmail: this.formData.professorEmail.trim(),
      officeHours: this.formData.officeHours.trim(),
      taName: this.formData.taName.trim(),
      taEmail: this.formData.taEmail.trim(),
      taOfficeHours: this.formData.taOfficeHours.trim(),
      meetingDays: this.formData.meetingDays,
      location: this.formData.location.trim(),
      startDate: this.formData.startDate,
      endDate: this.formData.endDate,
      meetingStartTime: this.formData.meetingStartTime,
      meetingEndTime: this.formData.meetingEndTime,
    });
    // #12: presence-based, same as removed — updateClass's Object.assign
    // can't delete a key, so handled directly on the live class object.
    if (this.formData.trackGrades) delete this.cls.notGraded;
    else this.cls.notGraded = true;
    // #67, #72
    applyClassRecord(this.cls, this.formData);
    // #25: presence-based, same as notGraded.
    if (this.formData.online) this.cls.online = true;
    else delete this.cls.online;
    // 1.16.0: only days that differ from the usual time; none = no key.
    const dayTimes = classDayTimesForSave(this.formData);
    if (dayTimes) this.cls.meetingDayTimes = dayTimes;
    else delete this.cls.meetingDayTimes;
    // 1.14.0: presence-based, same as online.
    if (this.formData.audit) this.cls.audit = true;
    else delete this.cls.audit;
    if (this.formData.selfPaced) this.cls.selfPaced = true;
    else delete this.cls.selfPaced;
    // #44 A: presence-based.
    if ((this.formData.syllabusNote || '').trim()) this.cls.syllabusNote = this.formData.syllabusNote.trim();
    else delete this.cls.syllabusNote;
    // #53 / Discussion #18: only a swatch tap marks the color as picked, so
    // opening and saving Edit class never pins an automatic color.
    // #69: a tap, not a change. Comparing to the opening index meant tapping
    // the color a class already had did nothing, so it couldn't be kept
    // through a move. Same rule as Add class, where any tap counts.
    // (2026-10-09)
    if (this.colorTouched) {
      this.cls.colorIndex = this.formData.colorIndex;
      this.cls.colorPicked = true;
    }
    this.onSave();
    this.close();
    return true; // #44 A: lets Open / Create know the save went through
  }

  onClose() { this.contentEl.empty(); }
}

// Moves a class into another semester. Names what travels before it happens —
// the class carries its own lectures/assignments/exams, but resources need
// explaining because they live on the semester, not the class.
class MoveClassModal extends Modal {
  constructor(app, plugin, sourceSemesterId, cls, onMove) {
    super(app);
    this.plugin = plugin;
    this.sourceSemesterId = sourceSemesterId;
    this.cls = cls;
    this.onMove = onMove;
    this.targetId = null;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Move class' });

    const targets = this.plugin.moveTargetsFor(this.sourceSemesterId);
    if (!targets.length) {
      contentEl.createEl('p', {
        cls: 'hc-modal-body',
        text: 'There is no other semester to move this class into. Create one first.',
      });
      return;
    }

    // What actually travels — counted, not promised in the abstract.
    const lectures = (this.cls.lectures || []).length;
    const assignments = this.plugin._allClassAssignments(this.cls).length;
    const exams = (this.cls.exams || []).length;
    const n = (v, s, p) => `${v} ${v === 1 ? s : (p || s + 's')}`;
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `"${classFullName(this.cls)}" moves with ${n(lectures, 'lecture')}, ${n(assignments, 'assignment')}, and ${n(exams, 'exam')}. Nothing is deleted.`,
    });

    const targetOptions = {};
    for (const s of targets) targetOptions[s.id] = s.name;
    this.targetId = targets[0].id;
    new Setting(contentEl).setName('Move to').addDropdown(dd => {
      dd.addOptions(targetOptions);
      dd.setValue(this.targetId);
      dd.onChange(v => { this.targetId = v; });
    });

    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: 'Library resources used only by this class move with it. Any shared with a class staying behind are copied, so neither side loses a book.',
    });

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const moveBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Move class' });
    moveBtn.addEventListener('click', () => {
      const target = this.plugin.data.semesters.find(s => s.id === this.targetId);
      if (this.plugin.moveClass(this.sourceSemesterId, this.targetId, this.cls.id)) {
        this.onMove();
        new Notice(`"${classLabel(this.cls)}" moved to ${target ? target.name : 'the selected semester'}.`);
      }
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// Arrange classes (2026-12-05, user): the semester's classes in a vertical
// list with up/down buttons, so the wording fits a one- or two-column grid
// and a long move is one dialog, not one menu per step. Works the same on a
// phone (no dragging). Nothing changes until Done; closing any other way
// discards the draft. Finished classes are listed too (they are cards on the
// Overview), dimmed like their cards.
class ArrangeClassesModal extends Modal {
  constructor(app, plugin, semesterId, onDone) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.onDone = onDone;
    this.order = null;   // class ids, the draft
    this.movedId = null; // last row moved, marked so the eye can follow it
  }

  _sem() {
    return (this.plugin.data.semesters || []).find(s => s.id === this.semesterId) || null;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Arrange classes' });
    const sem = this._sem();
    if (!sem) { this.close(); return; }
    this.order = (sem.classes || []).map(c => c.id);
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `The order of the class cards for ${sem.name}. The Calendar, the filters, and the class arrows follow it too.`,
    });
    this.listEl = contentEl.createDiv('hc-arrange-list');
    this._drawList();

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const doneBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Done' });
    doneBtn.addEventListener('click', () => {
      const s = this._sem();
      if (s && reorderClasses(s, this.order)) {
        this.plugin.save();
        this.onDone();
      }
      this.close();
    });
  }

  _move(index, delta) {
    const to = index + delta;
    if (to < 0 || to >= this.order.length) return;
    const [id] = this.order.splice(index, 1);
    this.order.splice(to, 0, id);
    this.movedId = id;
    this._drawList();
  }

  _drawList() {
    const sem = this._sem();
    const byId = new Map(((sem && sem.classes) || []).map(c => [c.id, c]));
    const dim = this.plugin.data.settings.dimFinished !== false;
    this.listEl.empty();
    const ids = this.order.filter(id => byId.has(id));
    ids.forEach((id, i) => {
      const cls = byId.get(id);
      const row = this.listEl.createDiv('hc-arrange-row');
      if (isClassInactive(cls) && dim) row.addClass('hc-arrange-row--finished');
      if (id === this.movedId) row.addClass('hc-arrange-row--moved');
      row.createDiv('hc-arrange-bar').style.background = getColor(cls.colorIndex).accent;
      const text = row.createDiv('hc-arrange-text');
      const code = String(cls.code || '').trim();
      if (code) text.createSpan({ cls: 'hc-arrange-code', text: code });
      text.createSpan({ cls: 'hc-arrange-name', text: String(cls.name || '').trim() || classLabel(cls) });
      if (isClassInactive(cls)) text.createSpan({ cls: 'hc-class-status-tag', text: classStatusLabel(cls.status).toUpperCase() });
      const at = this.order.indexOf(id);
      const up = row.createEl('button', { cls: 'hc-detail-nav-btn hc-arrange-btn' });
      setIcon(up, 'chevron-up');
      up.setAttribute('aria-label', `Move ${classLabel(cls)} up`);
      up.disabled = i === 0;
      up.addEventListener('click', () => this._move(at, -1));
      const down = row.createEl('button', { cls: 'hc-detail-nav-btn hc-arrange-btn' });
      setIcon(down, 'chevron-down');
      down.setAttribute('aria-label', `Move ${classLabel(cls)} down`);
      down.disabled = i === ids.length - 1;
      down.addEventListener('click', () => this._move(at, 1));
    });
  }

  onClose() { this.contentEl.empty(); }
}

// #64: Copy class. Decisions on hc-logic-notes #64 (2026-10-09): any
// semester incl. its own; dates shift by whole weeks to a new start date, or
// clear (keep only offered when the class has no start date to shift from);
// one "Keep notes and note links" toggle, on by default; progress always
// resets; the rest of the class setup comes along unchanged.
// #44 A: Create, when "<code> Syllabus notes.md" already exists (it was
// removed from the class, or made for another class with the same code).
// onChoose('existing' | 'new'); Cancel does nothing. (user, 2026-10-21)
// Also used by Create on lecture and assignment notes (1.14.0), with text.
class SyllabusNoteChoiceModal extends Modal {
  constructor(app, path, onChoose, text) {
    super(app);
    this.path = path;
    this.onChoose = onChoose;
    this.text = text || {};
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: this.text.title || 'A syllabus note already exists' });
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: this.text.body || `${this.path} is already in your vault. Use it, or start a new note from the template? Starting a new one leaves the old note where it is.`,
    });
    const footer = contentEl.createDiv('hc-modal-footer');
    footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' }).addEventListener('click', () => this.close());
    footer.createEl('button', { cls: 'hc-btn', text: 'Start a new one' }).addEventListener('click', () => this._pick('new'));
    footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Use existing note' }).addEventListener('click', () => this._pick('existing'));
  }

  _pick(mode) {
    this.close();
    this.onChoose(mode);
  }

  onClose() { this.contentEl.empty(); }
}

// #44: export dialog. The possibly private fields are remembered per class in
// cls.syllabusExport ({ keyConcepts, noteTitles, itemNotes }: only true keys
// stored; the key is removed when all are off). If an earlier export exists,
// the dialog asks: Replace, or Keep both. Never overwrites silently, and never
// writes to the syllabus note.
class SyllabusExportModal extends Modal {
  constructor(app, plugin, cls, sem) {
    super(app);
    this.plugin = plugin;
    this.cls = cls;
    this.sem = sem;
    const o = cls.syllabusExport || {};
    this.opts = { keyConcepts: !!o.keyConcepts, noteTitles: !!o.noteTitles, itemNotes: !!o.itemNotes };
  }

  // The note is read first so the dialog can say which generated sections
  // its headings leave out.
  async onOpen() {
    try { this.noteText = await this.plugin.readSyllabusNote(this.cls); } catch (e) { this.noteText = null; }
    this._renderOptions();
  }

  onClose() { this.contentEl.empty(); }

  _renderOptions() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Export syllabus' });
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `Makes a note with the course details and schedule for ${classLabel(this.cls)}. Statuses, grades, and progress are never included.`,
    });
    contentEl.createEl('p', { cls: 'hc-modal-body', text: 'Also include:' });
    const toggle = (key, name, desc) => new Setting(contentEl).setName(name).setDesc(desc)
      .addToggle(t => t.setValue(this.opts[key]).onChange(v => { this.opts[key] = v; }));
    toggle('keyConcepts', 'Key Concepts & Lesson Goal', 'Shown under each lecture.');
    toggle('noteTitles', 'Linked notes', 'Links to the notes attached to lectures and assignments.');
    toggle('itemNotes', 'Assignment and exam notes', 'Shown under each assignment and exam.');
    // #44 A: say plainly which note is read and which is written.
    const notePath = this.plugin.syllabusNotePath(this.cls);
    const fileLine = (label, text, warn) => {
      const p = contentEl.createEl('p', { cls: warn ? 'hc-modal-body hc-modal-warning' : 'hc-modal-body' });
      p.createEl('strong', { text: label + ' ' });
      p.appendText(text);
    };
    fileLine('Reads from:', notePath
      ? `${notePath} (your syllabus note; not changed)`
      : (this.cls.syllabusNote
        ? `class details only. The syllabus note (${this.cls.syllabusNote}) wasn't found.`
        : 'class details only. To add a description, objectives, or policies, link a syllabus note in Edit class → Details.'));
    fileLine('Writes to:', `${this.plugin.syllabusPath(this.cls)}. You can change the folder in Hold Course settings.`);
    const omitted = syllabusOmitted(this.cls, this.sem, this.noteText, getGradeScale(this.plugin, this.cls));
    if (omitted.length) {
      const head = h => `"## ${h}" (or ${SYLLABUS_EXAMPLES[h].join(', ')})`;
      fileLine('Not included:', omitted.length === 1
        ? `${omitted[0]}. Add a ${head(omitted[0])} heading to the syllabus note to include it.`
        : `${omitted.join(', ')}. Add a heading to the syllabus note for each one you want: ${omitted.map(head).join('; ')}.`, true);
    }

    const footer = contentEl.createDiv('hc-modal-footer');
    footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' }).addEventListener('click', () => this.close());
    footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Export' })
      .addEventListener('click', () => this._export());
  }

  async _export() {
    const on = Object.keys(this.opts).filter(k => this.opts[k]);
    if (on.length) this.cls.syllabusExport = Object.fromEntries(on.map(k => [k, true]));
    else delete this.cls.syllabusExport;
    await this.plugin.save();
    if (this.app.vault.getAbstractFileByPath(this.plugin.syllabusPath(this.cls))) this._renderConflict();
    else this._write('new');
  }

  _renderConflict() {
    const { contentEl } = this;
    contentEl.empty();
    const path = this.plugin.syllabusPath(this.cls);
    // #44 A: the export's name is the syllabus note's own — never offer to
    // overwrite the note.
    const isNote = path === this.plugin.syllabusNotePath(this.cls);
    const name = path.split('/').pop();
    const notePath = this.plugin.syllabusNotePath(this.cls);
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: isNote ? 'Name already used' : `${name} is from an earlier export` });
    if (isNote) {
      contentEl.createEl('p', {
        cls: 'hc-modal-body',
        text: `${name} is this class's syllabus note, so the export can't use that name. Keep both saves the export as a separate copy.`,
      });
    } else {
      contentEl.createEl('p', { cls: 'hc-modal-body', text: 'Replace it with a new export?' });
      contentEl.createEl('p', {
        cls: 'hc-modal-body',
        text: (notePath ? `Your syllabus note (${notePath.split('/').pop()}) isn't changed. ` : '')
          + 'Only edits made directly in the old export are lost.',
      });
    }
    const footer = contentEl.createDiv('hc-modal-footer');
    footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' }).addEventListener('click', () => this.close());
    footer.createEl('button', { cls: isNote ? 'hc-btn hc-btn--primary' : 'hc-btn', text: 'Keep both' })
      .addEventListener('click', () => this._write('copy'));
    if (!isNote) {
      footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Replace' })
        .addEventListener('click', () => this._write('overwrite'));
    }
  }

  _write(mode) {
    this.close();
    this.plugin.writeSyllabus(this.cls, this.sem, this.opts, mode);
  }
}

class CopyClassModal extends Modal {
  constructor(app, plugin, sourceSemesterId, cls, onCopy) {
    super(app);
    this.plugin = plugin;
    this.sourceSemesterId = sourceSemesterId;
    this.cls = cls;
    this.onCopy = onCopy;
    this.targetId = sourceSemesterId;
    this.canShift = !!cls.startDate;
    this.dateMode = this.canShift ? 'shift' : 'keep';
    this.newStartDate = '';
    this.keepNotes = true;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Copy class' });

    const lectures = (this.cls.lectures || []).length;
    const assignments = this.plugin._allClassAssignments(this.cls).length;
    const exams = (this.cls.exams || []).length;
    const n = (v, s) => `${v} ${v === 1 ? s : s + 's'}`;
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `"${classFullName(this.cls)}" is copied with ${n(lectures, 'lecture')}, ${n(assignments, 'assignment')}, and ${n(exams, 'exam')}. The original isn't changed.`,
    });

    const targets = this.plugin.visibleSemesters();
    const targetOptions = {};
    for (const s of targets) {
      targetOptions[s.id] = s.id === this.sourceSemesterId ? `${s.name} (this semester)` : s.name;
    }
    new Setting(contentEl).setName('Copy to').addDropdown(dd => {
      dd.addOptions(targetOptions);
      dd.setValue(this.targetId);
      dd.onChange(v => { this.targetId = v; this._renderLibraryNote(); });
    });

    const dateOptions = this.canShift
      ? { shift: 'Move to a new start date', clear: 'Clear dates' }
      : { keep: 'Keep dates as they are', clear: 'Clear dates' };
    new Setting(contentEl).setName('Dates').addDropdown(dd => {
      dd.addOptions(dateOptions);
      dd.setValue(this.dateMode);
      dd.onChange(v => { this.dateMode = v; this._renderDateFields(); });
    });
    this.dateWrap = contentEl.createDiv();
    this._renderDateFields();

    new Setting(contentEl)
      .setName('Keep notes and note links')
      .setDesc('Key Concepts & Lesson Goal, assignment and exam notes, and links to vault notes.')
      .addToggle(t => t.setValue(this.keepNotes).onChange(v => { this.keepNotes = v; }));

    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: 'Statuses, grades, and reading progress start over. Professor, schedule, and location come along and can be edited afterwards.',
    });
    this.libraryNoteEl = contentEl.createEl('p', { cls: 'hc-modal-body' });
    this._renderLibraryNote();

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const copyBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Copy class' });
    copyBtn.addEventListener('click', () => this._copy());
  }

  _renderLibraryNote() {
    if (!this.libraryNoteEl) return;
    this.libraryNoteEl.setText(this.targetId === this.sourceSemesterId
      ? 'Its Library books are shared with the copy.'
      : 'Its Library books are copied into that semester, marked Unread.');
  }

  _renderDateFields() {
    this.dateWrap.empty();
    if (this.dateMode !== 'shift') return;
    let previewEl = null;
    const updatePreview = () => {
      if (!previewEl) return;
      if (!this.newStartDate) { previewEl.setText(''); return; }
      const days = copyShiftDays(this.cls.startDate, this.newStartDate);
      const weeks = Math.abs(days / 7);
      const dir = days > 0 ? 'later' : 'earlier';
      const range = this.cls.endDate
        ? ` Class runs ${formatDate(this.newStartDate)} – ${formatDate(addDaysISO(this.cls.endDate, days))}.`
        : '';
      previewEl.setText(days === 0
        ? `Dates stay the same.${range}`
        : `Dates move ${weeks} ${weeks === 1 ? 'week' : 'weeks'} ${dir}, so lectures keep their weekdays.${range}`);
    };
    new Setting(this.dateWrap)
      .setName('New start date')
      .setDesc(`Currently ${formatDate(this.cls.startDate)}.`)
      .addText(text => {
        text.inputEl.type = 'date';
        text.inputEl.value = this.newStartDate;
        text.onChange(v => { this.newStartDate = v; updatePreview(); });
      });
    previewEl = this.dateWrap.createEl('p', { cls: 'hc-modal-body' });
    updatePreview();
  }

  _copy() {
    if (this.dateMode === 'shift' && !this.newStartDate) {
      new Notice('Pick a new start date, or choose Clear dates.');
      return;
    }
    const target = this.plugin.data.semesters.find(s => s.id === this.targetId);
    const copy = this.plugin.copyClass(this.sourceSemesterId, this.targetId, this.cls.id, {
      dateMode: this.dateMode,
      newStartDate: this.newStartDate,
      keepNotes: this.keepNotes,
    });
    if (copy) {
      this.onCopy();
      new Notice(`"${classLabel(copy)}" copied to ${target ? target.name : 'the selected semester'}.`);
    }
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class DeleteClassModal extends Modal {
  constructor(app, plugin, semesterId, cls, onDelete) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.cls = cls;
    this.onDelete = onDelete;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Delete class' });

    // #48: name the Library outcome exactly, from the same plan deleteClass
    // runs. Each sentence appears only when its count is above zero.
    const { toDelete, toUntag } = this.plugin._classResourcePlan(this.semesterId, this.cls.id);
    const res = (n) => `${n} library ${n === 1 ? 'resource' : 'resources'}`;
    const parts = [
      `Delete "${classFullName(this.cls)}"? All its lectures, assignments, and exams will be removed.`,
    ];
    if (toDelete.length) parts.push(`${res(toDelete.length)} used only by this class will be deleted.`);
    if (toUntag.length) parts.push(`${res(toUntag.length)} used by other classes will stay.`);
    const groupNote = deleteClassGroupNote(this.plugin.data.groups, this.cls.id);
    if (groupNote) parts.push(groupNote);
    parts.push('This cannot be undone.');
    contentEl.createEl('p', { cls: 'hc-modal-body', text: parts.join(' ') });

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const deleteBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: 'Delete class' });
    deleteBtn.addEventListener('click', () => {
      this.plugin.deleteClass(this.semesterId, this.cls.id);
      this.onDelete();
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// ─── Add group / Edit group (#75) ─────────────────────────────────────────────
// One dialog for both (design §2). `sem` is the semester it opened in: its
// classes fill "For a class" and its span gives "End of this term". `group`
// is null when adding. onSave runs after the change is made.
class GroupModal extends Modal {
  constructor(app, plugin, sem, group, onSave) {
    super(app);
    this.plugin = plugin;
    this.sem = sem;
    this.group = group;
    this.onSave = onSave;
    this.span = semesterSpan(sem);
    this.classes = plugin.groupClassChoices(sem, group);
    const others = (plugin.data.groups || []).filter(g => g !== group);
    const defaultColor = firstFreeColorIndex([...((sem && sem.classes) || []), ...others]);
    this.formData = groupFormData(group, this.span, getTodayISO(), defaultColor);
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.addClass('hc-group-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: this.group ? 'Edit group' : 'Add group' });
    this.fieldsEl = contentEl.createDiv('hc-group-modal-fields');
    this._renderFields();
    this._renderFooter(contentEl, this.group ? 'Save' : 'Add group', () => this._save());
  }

  // Redraw after a choice that changes which fields show, keeping the scroll.
  _rerender() {
    const top = this.contentEl.scrollTop;
    this._renderFields();
    this.contentEl.scrollTop = top;
  }

  _renderFields() {
    const el = this.fieldsEl;
    const f = this.formData;
    el.empty();

    new Setting(el).setName('Name').addText(text => {
      text.setPlaceholder('Romans Reading Group').setValue(f.name).onChange(v => f.name = v);
      if (!this.group && !this._focused) { text.inputEl.focus(); this._focused = true; }
    });

    if (this.classes.length) {
      new Setting(el)
        .setClass('hc-setting-wide-desc')
        .setName('For a class')
        .setDesc('Optional. A study group takes the class’s color and end date.')
        .addDropdown(dd => {
          dd.addOption('', 'None');
          for (const c of this.classes) dd.addOption(c.id, classFullName(c));
          dd.setValue(f.classId).onChange(v => {
            applyGroupClassChoice(f, this.classes.find(c => c.id === v) || null, this.span);
            this._rerender();
          });
        });
    }

    const rep = new Setting(el).setName('Repeats').addDropdown(dd => {
      dd.addOption('week', 'Weekly');
      dd.addOption('2weeks', 'Every 2 weeks');
      dd.addOption('month', 'Monthly');
      dd.setValue(f.every).onChange(v => { f.every = v; this._rerender(); });
    });
    if (f.every === '2weeks') {
      rep.setClass('hc-setting-wide-desc').setDesc('Counted from the first meeting on or after the start date.');
    }

    if (f.every === 'month') {
      new Setting(el).setName('On the')
        .addDropdown(dd => {
          for (const n of REPEAT_NTH) dd.addOption(String(n), REPEAT_NTH_LABELS[n]);
          dd.setValue(String(f.nth)).onChange(v => f.nth = Number(v));
        })
        .addDropdown(dd => {
          for (const d of DAYS) dd.addOption(d, WEEKDAY_FULL[d]);
          dd.setValue(f.weekday).onChange(v => f.weekday = v);
        });
    } else {
      const days = new Setting(el).setName('Days');
      const picker = days.controlEl.createDiv('hc-days-picker');
      for (const day of DAYS) {
        const chip = picker.createEl('button', { cls: 'hc-day-toggle', text: day, type: 'button' });
        const on = f.days.includes(day);
        chip.toggleClass('hc-day-toggle--active', on);
        chip.setAttr('aria-pressed', on ? 'true' : 'false');
        chip.addEventListener('click', () => {
          const i = f.days.indexOf(day);
          if (i === -1) f.days.push(day); else f.days.splice(i, 1);
          chip.toggleClass('hc-day-toggle--active', i === -1);
          chip.setAttr('aria-pressed', i === -1 ? 'true' : 'false');
        });
      }
    }

    renderTimePicker(el, 'Start time', f.startTime, v => f.startTime = v);
    renderTimePicker(el, 'End time', f.endTime, v => f.endTime = v);

    new Setting(el).setName('Where').addText(text => {
      text.setPlaceholder('Room 12, or a meeting link').setValue(f.where).onChange(v => f.where = v);
    });

    new Setting(el).setName('Starts').addText(text => {
      text.inputEl.type = 'date';
      text.setValue(f.startDate).onChange(v => f.startDate = v);
    });

    if (f.until === 'term' && !this.span) f.until = 'ongoing';
    new Setting(el).setName('Runs until').addDropdown(dd => {
      if (this.span) dd.addOption('term', `End of this term (${formatDateYear(this.span.end)})`);
      dd.addOption('date', 'A date');
      dd.addOption('ongoing', 'Ongoing');
      dd.setValue(f.until).onChange(v => { f.until = v; this._rerender(); });
    });
    if (f.until === 'date') {
      new Setting(el).setName('End date').addText(text => {
        text.inputEl.type = 'date';
        text.setValue(f.endDate).onChange(v => f.endDate = v);
      });
    }

    renderColorPicker(el, (this.sem && this.sem.classes) || [], null, f.colorIndex, i => f.colorIndex = i);
  }

  _save() {
    const err = validateGroupForm(this.formData, this.span);
    if (err) { new Notice(err); return; }
    const fields = groupFieldsFromForm(this.formData, this.span);
    if (this.group) {
      this.plugin.updateGroup(this.group.id, fields);
      this.onSave();
    } else {
      this.onSave(this.plugin.addGroup(fields));
    }
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

// Delete group: confirm. Meeting notes stay in the vault.
class DeleteGroupModal extends Modal {
  constructor(app, plugin, group, onDelete) {
    super(app);
    this.plugin = plugin;
    this.group = group;
    this.onDelete = onDelete;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Delete group' });
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `Delete "${this.group.name}"? Its schedule, topics, and skipped dates will be removed. Meeting notes in your vault stay. This cannot be undone.`,
    });
    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const deleteBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: 'Delete group' });
    deleteBtn.addEventListener('click', () => {
      this.plugin.deleteGroup(this.group.id);
      this.onDelete();
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// Add meeting (dateISO null: date + topic) or Edit topic (dateISO set: topic
// only). onSave(dateISO, topic) runs after the check passes.
class GroupMeetingModal extends Modal {
  constructor(app, group, dateISO, topic, onSave) {
    super(app);
    this.group = group;
    this.adding = !dateISO;
    this.date = dateISO || getTodayISO();
    this.topic = topic || '';
    this.onSave = onSave;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', {
      cls: 'hc-modal-title',
      text: this.adding ? 'Add meeting' : `Topic for ${formatDate(this.date)}`,
    });
    if (this.adding) {
      new Setting(contentEl).setName('Date').addText(text => {
        text.inputEl.type = 'date';
        text.setValue(this.date).onChange(v => this.date = v);
      });
    }
    new Setting(contentEl).setName('Topic').setDesc('Optional.').addText(text => {
      text.setPlaceholder('Romans 8 discussion').setValue(this.topic).onChange(v => this.topic = v);
      text.inputEl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); this._save(); } });
      if (!this.adding) text.inputEl.focus();
    });
    this._renderFooter(contentEl, this.adding ? 'Add meeting' : 'Save', () => this._save());
  }

  _save() {
    if (this.adding) {
      const err = groupMeetingDateProblem(this.group, this.date, this.topic);
      if (err) { new Notice(err); return; }
    }
    this.onSave(this.date, this.topic.trim());
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

// ─── Shared modal footer helper ───────────────────────────────────────────────
// Attached to modal prototypes that share this pattern

function _makeDraggable(modal) {
  const el = modal.modalEl;
  // #34: position: fixed pins the modal to the viewport, which takes it out
  // of .modal-container — the element the keyboard fix shrinks. On a phone
  // that meant the container shrank correctly but the modal never moved,
  // so a tall one (Edit reading, which renders the Linked book block on top
  // of the shared fields) got squeezed by .modal's max-height while staying
  // pinned, and ended up drawn below the keyboard line: header still
  // visible, blank space where the modal should be.
  // Scoped to is-phone to match .hc-drag-bar's own boundary below. The drag
  // handler binds mouse events only, so it can never fire on a phone anyway
  // and the bar is already hidden there — pinning bought nothing. Tablets
  // and desktop keep it, where the drag genuinely works (a stylus fires
  // mouse-compatible events; the Boox case).
  if (!document.body.classList.contains('is-phone')) {
    el.style.position = 'fixed';
  }
  let isDragging = false, dragOffX = 0, dragOffY = 0;

  const onMouseMove = e => {
    if (!isDragging) return;
    el.style.left      = (e.clientX - dragOffX) + 'px';
    el.style.top       = (e.clientY - dragOffY) + 'px';
    el.style.transform = 'none';
    el.style.margin    = '0';
  };
  const onMouseUp = () => {
    isDragging = false;
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup',   onMouseUp);
  };

  const dragBar = modal.contentEl.createDiv('hc-drag-bar');
  dragBar.createSpan({ cls: 'hc-drag-bar-dots' });
  dragBar.createSpan({ cls: 'hc-drag-bar-label', text: 'drag to move' });

  dragBar.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    if (!el.style.left) {
      const rect = el.getBoundingClientRect();
      el.style.left      = rect.left + 'px';
      el.style.top       = rect.top  + 'px';
      el.style.transform = 'none';
      el.style.margin    = '0';
    }
    isDragging = true;
    dragOffX = e.clientX - el.getBoundingClientRect().left;
    dragOffY = e.clientY - el.getBoundingClientRect().top;
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup',   onMouseUp);
    e.preventDefault();
  });
}

function _renderFooter(contentEl, saveLabel, onSave) {
  const footer = contentEl.createDiv('hc-modal-footer');
  const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
  cancelBtn.addEventListener('click', () => this.close());
  const saveBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: saveLabel });
  saveBtn.addEventListener('click', onSave);
}

class AddLectureModal extends Modal {
  constructor(app, plugin, semesterId, classId, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classId = classId;
    this.onSave = onSave;
    this.formData = { title: '', date: '' };
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Add lecture' });

    new Setting(contentEl).setName('Title').addText(text => {
      text.setPlaceholder('Introduction & Canon Formation').onChange(v => this.formData.title = v);
      text.inputEl.focus();
      text.inputEl.addEventListener('keydown', e => { if (e.key === 'Enter') this._save(); });
    });

    const cls = this.plugin.findClass(this.semesterId, this.classId);
    const existingSorted = cls ? getLecturesSorted(cls) : [];
    const totalExisting = existingSorted.length;

    const warning = contentEl.createDiv('hc-lecture-reorder-warning');
    warning.style.display = 'none';

    new Setting(contentEl).setName('Date').addText(text => {
      text.inputEl.type = 'date';
      const checkPosition = (v) => {
        this.formData.date = v;
        if (!cls || !v || totalExisting === 0) { warning.style.display = 'none'; return; }
        // Simulate where this new lecture would land
        const simulated = sortLecturesByRule([...(cls.lectures || []), { date: v, _new: true }]); // #70
        const insertedPos = simulated.findIndex(l => l._new) + 1;
        if (insertedPos !== totalExisting + 1) {
          warning.setText(`⚠ This date inserts the lecture at position ${insertedPos} of ${totalExisting + 1}. Existing lecture numbers will update on save.`);
          warning.style.display = 'block';
        } else {
          warning.style.display = 'none';
        }
      };
      text.inputEl.addEventListener('input', e => checkPosition(e.target.value));
      text.inputEl.addEventListener('change', e => checkPosition(e.target.value));
    });

    this._renderFooter(contentEl, 'Add lecture', () => this._save());
  }

  _save() {
    if (!this.formData.title.trim()) { new Notice('Lecture title is required.'); return; }
    this.plugin.addLecture(this.semesterId, this.classId, this.formData);
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class EditLectureModal extends Modal {
  constructor(app, plugin, semesterId, classId, lec, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classId = classId;
    this.lec = lec;
    this.onSave = onSave;
    this.formData = { title: lec.title || '', date: lec.date || '' };
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Edit lecture' });

    new Setting(contentEl).setName('Title').addText(text => {
      text.setValue(this.formData.title).onChange(v => this.formData.title = v);
      text.inputEl.focus();
      text.inputEl.addEventListener('keydown', e => { if (e.key === 'Enter') this._save(); });
    });

    const cls = this.plugin.findClass(this.semesterId, this.classId);
    const sorted = cls ? getLecturesSorted(cls) : [];
    const currentPos = sorted.findIndex(l => l.id === this.lec.id) + 1;

    // Warning shown when new date would shift the lecture's position
    const warning = contentEl.createDiv('hc-lecture-reorder-warning');
    warning.style.display = 'none';

    new Setting(contentEl).setName('Date').addText(text => {
      text.inputEl.type = 'date';
      text.inputEl.value = this.formData.date;
      const checkReorder = (v) => {
        this.formData.date = v;
        if (!cls || !v) { warning.style.display = 'none'; return; }
        const simulated = sortLecturesByRule((cls.lectures || []).map(l => // #70
          l.id === this.lec.id ? { ...l, date: v } : l
        ));
        const newPos = simulated.findIndex(l => l.id === this.lec.id) + 1;
        if (newPos !== currentPos) {
          warning.setText(`⚠ This date moves the lecture from position ${currentPos} to ${newPos}. All lecture numbers will update on save.`);
          warning.style.display = 'block';
        } else {
          warning.style.display = 'none';
        }
      };
      text.inputEl.addEventListener('input', e => checkReorder(e.target.value));
      text.inputEl.addEventListener('change', e => checkReorder(e.target.value));
    });

    this._renderFooter(contentEl, 'Save changes', () => this._save());
  }

  _save() {
    if (!this.formData.title.trim()) { new Notice('Lecture title is required.'); return; }
    this.plugin.updateLecture(this.semesterId, this.classId, this.lec.id, {
      title: this.formData.title.trim(),
      date: this.formData.date,
    });
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class DeleteLectureModal extends Modal {
  constructor(app, plugin, semesterId, classId, lec, onDelete) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classId = classId;
    this.lec = lec;
    this.onDelete = onDelete;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Delete lecture' });
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `Delete "${this.lec.title}"? All assignments attached to this lecture will also be removed. This cannot be undone.`,
    });

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const deleteBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: 'Delete lecture' });
    deleteBtn.addEventListener('click', () => {
      this.plugin.deleteLecture(this.semesterId, this.classId, this.lec.id);
      this.onDelete();
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// Edit lectures (2026-12-06, user): every lecture of the class with a
// checkbox, in date order. Assign dates gives the checked ones new dates from
// a first day and meeting days (as Bulk add does), previewed in the list;
// Delete removes them after one confirmation. Nothing changes until one of
// the two is clicked; Cancel or closing discards. An online class gets both
// too (user, 2026-12-06: YouTube courses are put on a schedule this way); it
// has no meeting days saved, so none are picked to start with.
class EditLecturesModal extends Modal {
  constructor(app, plugin, semesterId, classId, onDone) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classId = classId;
    this.onDone = onDone;
    this.checked = new Set();
    this.startDate = '';
    const cls = plugin.findClass(semesterId, classId);
    this.meetingDays = isClassOnline(cls) ? [] : [...((cls && cls.meetingDays) || [])];
  }

  _cls() { return this.plugin.findClass(this.semesterId, this.classId); }

  // Checked lectures in list order.
  _checkedIds() {
    const cls = this._cls();
    return cls ? getLecturesSorted(cls).map(l => l.id).filter(id => this.checked.has(id)) : [];
  }

  _plan() {
    return planLectureDates(this._checkedIds(), this.startDate, this.meetingDays);
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.addClass('hc-bulk-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Edit lectures' });
    const cls = this._cls();
    if (!cls) { this.close(); return; }
    contentEl.createDiv({
      cls: 'hc-bulk-hint',
      text: 'Check the lectures to change, then assign them dates or delete them.',
    });

    const selRow = contentEl.createDiv('hc-edit-lectures-select');
    const allLabel = selRow.createEl('label', { cls: 'hc-edit-lectures-all' });
    this.allBox = allLabel.createEl('input', { type: 'checkbox' });
    allLabel.createSpan({ text: 'Select all' });
    this.allBox.addEventListener('change', () => {
      const c = this._cls();
      this.checked = this.allBox.checked ? new Set((c.lectures || []).map(l => l.id)) : new Set();
      this._refresh();
    });
    if ((cls.lectures || []).some(l => !l.date)) {
      const undatedBtn = selRow.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Select undated', type: 'button' });
      undatedBtn.addEventListener('click', () => {
        this.checked = new Set((this._cls().lectures || []).filter(l => !l.date).map(l => l.id));
        this._refresh();
      });
    }

    this.listEl = contentEl.createDiv('hc-bulk-preview hc-edit-lectures-list');

    {
      new Setting(contentEl)
        .setName('Assign dates')
        .setDesc('Pick the first day. The checked lectures get dates in list order, one per meeting day below. Lectures that already have a date are re-dated.')
        .addText(text => {
          text.inputEl.type = 'date';
          const onDate = (v) => { this.startDate = v; this._refresh(); };
          text.inputEl.addEventListener('input', e => onDate(e.target.value));
          text.inputEl.addEventListener('change', e => onDate(e.target.value));
        });
      const daysSetting = new Setting(contentEl).setName('Meeting days');
      const picker = daysSetting.controlEl.createDiv('hc-days-picker');
      for (const day of DAYS) {
        const chip = picker.createEl('button', { cls: 'hc-day-toggle', text: day, type: 'button' });
        if (this.meetingDays.includes(day)) chip.addClass('hc-day-toggle--active');
        chip.addEventListener('click', () => {
          const idx = this.meetingDays.indexOf(day);
          if (idx === -1) { this.meetingDays.push(day); chip.addClass('hc-day-toggle--active'); }
          else { this.meetingDays.splice(idx, 1); chip.removeClass('hc-day-toggle--active'); }
          this._refresh();
        });
      }
    }

    this.summaryEl = contentEl.createDiv('hc-bulk-summary');

    const footer = contentEl.createDiv('hc-modal-footer');
    this.deleteBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--danger hc-edit-lectures-delete', text: 'Delete…' });
    this.deleteBtn.addEventListener('click', () => this._confirmDelete());
    footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' }).addEventListener('click', () => this.close());
    {
      this.datesBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Assign dates' });
      this.datesBtn.addEventListener('click', () => this._assignDates());
    }
    this._refresh();
  }

  _refresh() {
    const cls = this._cls();
    if (!cls) return;
    const lectures = getLecturesSorted(cls);
    const plan = this._plan();
    const ids = this._checkedIds();
    const n = ids.length;

    this.allBox.checked = n > 0 && n === lectures.length;
    this.allBox.indeterminate = n > 0 && n < lectures.length;

    this.listEl.empty();
    lectures.forEach((lec, i) => {
      const row = this.listEl.createEl('label', { cls: 'hc-bulk-row hc-edit-lectures-row' });
      const box = row.createEl('input', { type: 'checkbox' });
      box.checked = this.checked.has(lec.id);
      box.addEventListener('change', () => {
        if (box.checked) this.checked.add(lec.id); else this.checked.delete(lec.id);
        this._refresh();
      });
      row.createSpan({ cls: 'hc-bulk-row-title', text: `${i + 1}. ${lec.title}` });
      const next = plan && plan.get(lec.id);
      const dateEl = row.createSpan({ cls: 'hc-bulk-row-date' });
      if (next) {
        dateEl.setText(formatDateWithDay(next));
        dateEl.addClass('hc-edit-lectures-date--new');
        dateEl.setAttribute('title', lec.date ? `Was ${formatDateWithDay(lec.date)}` : 'Had no date');
      } else if (lec.date) {
        dateEl.setText(formatDateWithDay(lec.date));
      } else {
        dateEl.setText('No date');
        dateEl.addClass('hc-bulk-row-date--none');
      }
    });

    let text = `${n} of ${lectures.length} checked`;
    if (n && plan) text += ` — new dates ${formatDateWithDay(plan.get(ids[0]))} to ${formatDateWithDay(plan.get(ids[n - 1]))}`;
    else if (n) text += ' — pick a first day and meeting days to assign dates';
    this.summaryEl.setText(text);

    this.deleteBtn.disabled = n === 0;
    this.deleteBtn.setText(n ? `Delete ${n}…` : 'Delete…');
    if (this.datesBtn) this.datesBtn.disabled = !plan;
  }

  _assignDates() {
    const plan = this._plan();
    const cls = this._cls();
    if (!plan || !cls) return;
    for (const lec of cls.lectures) if (plan.has(lec.id)) lec.date = plan.get(lec.id);
    this.plugin.save();
    new Notice(`Dated ${plan.size} lecture${plan.size === 1 ? '' : 's'}.`);
    this.onDone();
    this.close();
  }

  _confirmDelete() {
    const ids = this._checkedIds();
    const cls = this._cls();
    if (!ids.length || !cls) return;
    new DeleteLecturesModal(this.app, ids.length, countLectureItems(cls, ids), () => {
      const set = new Set(ids);
      const c = this._cls();
      if (c) c.lectures = c.lectures.filter(l => !set.has(l.id));
      this.plugin.save();
      new Notice(`Deleted ${ids.length} lecture${ids.length === 1 ? '' : 's'}.`);
      this.onDone();
      this.close();
    }).open();
  }

  onClose() { this.contentEl.empty(); }
}

// The one confirmation before Edit lectures deletes.
class DeleteLecturesModal extends Modal {
  constructor(app, count, itemCount, onConfirm) {
    super(app);
    this.count = count;
    this.itemCount = itemCount;
    this.onConfirm = onConfirm;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    const n = this.count, k = this.itemCount;
    const what = `${n} lecture${n === 1 ? '' : 's'}`;
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: `Delete ${what}?` });
    const items = k ? ` The ${k} assignment${k === 1 ? '' : 's'} and reading${k === 1 ? '' : 's'} attached to ${n === 1 ? 'it' : 'them'} go too.` : '';
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `Delete ${what} from this class?${items} Notes in your vault are left alone. This can't be undone.`,
    });
    const footer = contentEl.createDiv('hc-modal-footer');
    footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' }).addEventListener('click', () => this.close());
    footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: `Delete ${what}` }).addEventListener('click', () => {
      this.close();
      this.onConfirm();
    });
  }

  onClose() { this.contentEl.empty(); }
}

class BulkAddLecturesModal extends Modal {
  constructor(app, plugin, semesterId, classId, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classId = classId;
    this.onSave = onSave;
    this.text = '';
    this.startDate = '';
    const cls = plugin.findClass(semesterId, classId);
    // #25: an online class has no meeting pattern, so automatic dating is
    // hidden and lectures are added undated (dates typed on a line still count).
    this.online = isClassOnline(cls);
    this.meetingDays = this.online ? [] : [...((cls && cls.meetingDays) || [])];
    this.parsed = { rows: [], counts: { lectures: 0, dated: 0, undated: 0, skipped: 0 }, patternActive: false };
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.addClass('hc-bulk-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Bulk add lectures' });

    contentEl.createDiv({
      cls: 'hc-bulk-hint',
      text: 'One lecture per line. A date at the end of a line (2026-08-24, Aug 24, Aug 24, 2026, or 8/24) is optional.',
    });

    this.textarea = contentEl.createEl('textarea', { cls: 'hc-bulk-textarea' });
    this.textarea.setAttribute('placeholder', 'Introduction & Canon Formation\nThe Pentateuch\nWisdom, Poetry, and Psalms');
    this.textarea.setAttribute('rows', '8');
    this.textarea.addEventListener('input', () => { this.text = this.textarea.value; this._refresh(); });

    if (!this.online) {
      new Setting(contentEl)
        .setName('Assign dates automatically')
        .setDesc('Pick the first day of class. Dates follow the meeting days below. A blank line between lectures skips one meeting (for breaks).')
        .addText(text => {
          text.inputEl.type = 'date';
          const onDate = (v) => { this.startDate = v; this._refresh(); };
          text.inputEl.addEventListener('input',  e => onDate(e.target.value));
          text.inputEl.addEventListener('change', e => onDate(e.target.value));
        });

      const daysSetting = new Setting(contentEl).setName('Meeting days');
      const picker = daysSetting.controlEl.createDiv('hc-days-picker');
      for (const day of DAYS) {
        const chip = picker.createEl('button', { cls: 'hc-day-toggle', text: day, type: 'button' });
        if (this.meetingDays.includes(day)) chip.addClass('hc-day-toggle--active');
        chip.addEventListener('click', () => {
          const idx = this.meetingDays.indexOf(day);
          if (idx === -1) { this.meetingDays.push(day); chip.addClass('hc-day-toggle--active'); }
          else { this.meetingDays.splice(idx, 1); chip.removeClass('hc-day-toggle--active'); }
          this._refresh();
        });
      }
    }

    this.summaryEl = contentEl.createDiv('hc-bulk-summary');
    contentEl.createDiv({
      cls: 'hc-bulk-warning',
      text: 'Check every row before adding — a pasted line break can split one lecture into two, and this can\'t be undone in bulk. Short titles below are highlighted for a second look.',
    });
    this.previewEl = contentEl.createDiv('hc-bulk-preview');
    this.existingNote = contentEl.createDiv('hc-bulk-existing-note');

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    this.saveBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Add lectures' });
    this.saveBtn.addEventListener('click', () => this._save());

    this._refresh();
    this.textarea.focus();
  }

  _refresh() {
    this.parsed = parseBulkLectures(this.text, { startDate: this.startDate, meetingDays: this.meetingDays });
    const { rows, counts, patternActive, doubleSpaced } = this.parsed;

    this.summaryEl.empty();
    this.previewEl.empty();
    this.existingNote.empty();

    if (counts.lectures === 0) {
      this.summaryEl.setText(this.text.trim() ? 'No lectures found.' : 'Paste lectures above to preview.');
      this.saveBtn.setText('Add lectures');
      this.saveBtn.disabled = true;
      return;
    }

    const parts = [`${counts.lectures} lecture${counts.lectures === 1 ? '' : 's'}`];
    const detail = [];
    if (counts.dated) detail.push(`${counts.dated} dated`);
    if (counts.undated) detail.push(`${counts.undated} undated`);
    if (counts.skipped) detail.push(`${counts.skipped} skipped meeting${counts.skipped === 1 ? '' : 's'}`);
    if (detail.length) parts.push(detail.join(', '));
    this.summaryEl.setText(parts.join(' — '));
    if (patternActive && doubleSpaced) {
      this.summaryEl.createDiv({ cls: 'hc-bulk-summary-note', text: 'This paste has a blank line after every lecture, so single blank lines are ignored. Leave two blank lines to skip a meeting.' });
    }

    for (const row of rows) {
      const el = this.previewEl.createDiv('hc-bulk-row');
      if (row.kind === 'skip') {
        el.addClass('hc-bulk-row--skip');
        el.createSpan({ cls: 'hc-bulk-row-title', text: '— skipped —' });
        el.createSpan({ cls: 'hc-bulk-row-date', text: formatDateWithDay(row.date) });
        continue;
      }
      if (row.shortTitle) el.addClass('hc-bulk-row--short');
      const titleEl = el.createSpan({ cls: 'hc-bulk-row-title', text: row.title });
      if (row.shortTitle) titleEl.setAttribute('title', 'Short title — check this isn\'t a split line from a longer title.');
      const dateEl = el.createSpan({ cls: 'hc-bulk-row-date', text: row.date ? formatDateWithDay(row.date) : 'No date' });
      if (!row.date) dateEl.addClass('hc-bulk-row-date--none');
    }

    const cls = this.plugin.findClass(this.semesterId, this.classId);
    const existing = (cls && cls.lectures || []).length;
    if (existing > 0) {
      this.existingNote.setText(`This class already has ${existing} lecture${existing === 1 ? '' : 's'}. New lectures are added after them. Dated lectures sort by date; undated ones keep their place.`);
    }

    this.saveBtn.setText(`Add ${counts.lectures} lecture${counts.lectures === 1 ? '' : 's'}`);
    this.saveBtn.disabled = false;
  }

  _save() {
    const { rows, counts } = this.parsed;
    if (counts.lectures === 0) { new Notice('Nothing to add.'); return; }
    for (const row of rows) {
      if (row.kind !== 'lecture') continue;
      this.plugin.addLecture(this.semesterId, this.classId, { title: row.title, date: row.date });
    }
    new Notice(`Added ${counts.lectures} lecture${counts.lectures === 1 ? '' : 's'}.`);
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class BulkAddAssignmentsModal extends Modal {
  constructor(app, plugin, semesterId, classId, lectureId, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classId = classId;
    this.lectureId = lectureId;
    this.onSave = onSave;
    this.text = '';
    this.type = 'Reading';
    this.dueDate = '';
    this.parsed = { rows: [], counts: { assignments: 0 } };
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.addClass('hc-bulk-modal');

    const cls = this.plugin.findClass(this.semesterId, this.classId);
    const lec = cls && (cls.lectures || []).find(l => l.id === this.lectureId);
    this.dueDate = (lec && lec.date) || '';

    const lecNumber = this._lectureNumber(cls);
    contentEl.createEl('h2', {
      cls: 'hc-modal-title',
      text: lecNumber ? `Bulk add assignments — Lecture ${lecNumber}` : 'Bulk add assignments',
    });

    contentEl.createDiv({
      cls: 'hc-bulk-hint',
      text: this.dueDate
        ? `One assignment per line. All are due ${formatDateWithDay(this.dueDate)} — this lecture's date.`
        : 'One assignment per line. This lecture has no date, so due dates are left blank.',
    });

    this.textarea = contentEl.createEl('textarea', { cls: 'hc-bulk-textarea' });
    this.textarea.setAttribute('placeholder', 'Introduction to Joshua (JSB pp. 462-464)\nJoshua 1-13, 20, 23-24\nIntroduction to Judges (JSB pp. 508-510)');
    this.textarea.setAttribute('rows', '8');
    this.textarea.addEventListener('input', () => { this.text = this.textarea.value; this._refresh(); });

    addTypeDropdown(new Setting(contentEl).setName('Type'), this.plugin, { // #62
      value: this.type,
      onChange: v => { this.type = v; this._refresh(); },
    });

    this.summaryEl = contentEl.createDiv('hc-bulk-summary');
    contentEl.createDiv({
      cls: 'hc-bulk-warning',
      text: 'Check every row before adding — a pasted line break splits one assignment into two, and this can\'t be undone in bulk.',
    });
    this.previewEl = contentEl.createDiv('hc-bulk-preview');

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    this.saveBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Add assignments' });
    this.saveBtn.addEventListener('click', () => this._save());

    this._refresh();
    this.textarea.focus();
  }

  _lectureNumber(cls) {
    if (!cls) return null;
    const idx = getLecturesSorted(cls).findIndex(l => l.id === this.lectureId);
    return idx === -1 ? null : idx + 1;
  }

  _refresh() {
    this.parsed = parseBulkAssignments(this.text);
    const { rows, counts } = this.parsed;

    this.summaryEl.empty();
    this.previewEl.empty();

    if (counts.assignments === 0) {
      this.summaryEl.setText(this.text.trim() ? 'No assignments found.' : 'Paste assignments above to preview.');
      this.saveBtn.setText('Add assignments');
      this.saveBtn.disabled = true;
      return;
    }

    const plural = counts.assignments === 1 ? '' : 's';
    this.summaryEl.setText(this.dueDate
      ? `${counts.assignments} ${this.type} assignment${plural} — due ${formatDateWithDay(this.dueDate)}`
      : `${counts.assignments} ${this.type} assignment${plural} — no due date`);

    for (const row of rows) {
      const el = this.previewEl.createDiv('hc-bulk-row');
      el.createSpan({ cls: 'hc-bulk-row-title', text: row.title });
      const dateEl = el.createSpan({ cls: 'hc-bulk-row-date', text: this.dueDate ? formatDate(this.dueDate) : 'No date' });
      if (!this.dueDate) dateEl.addClass('hc-bulk-row-date--none');
    }

    this.saveBtn.setText(`Add ${counts.assignments} assignment${plural}`);
    this.saveBtn.disabled = false;
  }

  _save() {
    const { rows, counts } = this.parsed;
    if (counts.assignments === 0) { new Notice('Nothing to add.'); return; }
    for (const row of rows) {
      this.plugin.addAssignment(this.semesterId, this.classId, this.lectureId, {
        title: row.title,
        type: this.type,
        dueDate: this.dueDate,
      });
    }
    new Notice(`Added ${counts.assignments} assignment${counts.assignments === 1 ? '' : 's'}.`);
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class AddAssignmentModal extends Modal {
  // #9: defaultType lets a call site steer the opening type — the Assignments
  // tab now passes 'Writing', since Reading no longer shows up in that list
  // once saved and would otherwise seem to vanish. Readings tab, lecture-detail
  // and the command palette are left on the original 'Reading' default.
  // lockedType and excludeTypes fix the follow-on bug: a call site tied to one
  // specific tab shouldn't offer a Type choice that doesn't belong there. The
  // Readings tab passes lockedType 'Reading' — no dropdown at all, title reads
  // "Add reading". The Assignments tab passes excludeTypes ['Reading'] — the
  // dropdown stays, just without the option that would misfile the item.
  // Lecture-detail and the command palette pass neither, so they keep the
  // original full-choice picker (they aren't tied to a single tab).
  constructor(app, plugin, semesterId, cls, onSave, defaultLectureId = null, defaultType = 'Reading', lockedType = null, excludeTypes = []) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.cls = cls;
    this.onSave = onSave;
    this.lockedType = lockedType;
    this.excludeTypes = excludeTypes;
    let initialType = lockedType || defaultType;
    if (!lockedType && excludeTypes.includes(initialType)) {
      initialType = ASSIGNMENT_TYPES.find(t => !excludeTypes.includes(t)) || initialType;
    }
    this.formData = { title: '', type: initialType, dueDate: '', dueTime: '', lectureId: defaultLectureId || null, linkedNote: '' };
    // Pre-fill due date if opening from a lecture context
    if (defaultLectureId) {
      const lec = (cls.lectures || []).find(l => l.id === defaultLectureId);
      if (lec?.date) this.formData.dueDate = lec.date;
    }
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    // #9: title tracks lockedType so a Readings-tab add doesn't say
    // "Add assignment".
    const modalLabel = this.lockedType ? `Add ${this.lockedType.toLowerCase()}` : 'Add assignment';
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: modalLabel });

    new Setting(contentEl).setName('Title').addText(text => {
      text.setPlaceholder('Introduction to the OT, Ch. 1-3').onChange(v => this.formData.title = v);
      text.inputEl.focus();
    });

    if (this.lockedType) {
      // #9: this entry point only ever creates one type — no choice to make,
      // so no dropdown to make it with.
      this.formData.type = this.lockedType;
    } else {
      addTypeDropdown(new Setting(contentEl).setName('Type'), this.plugin, { // #62
        value: this.formData.type,
        exclude: this.excludeTypes,
        onChange: v => { this.formData.type = v; this._updateConditional(contentEl); },
      });
    }

    // Lecture selector before due date so it can autofill
    let dueDateInputEl = null;
    new Setting(contentEl).setName('Lecture').addDropdown(drop => {
      drop.addOption('', 'Class-level (no lecture)');
      const sorted = getLecturesSorted(this.cls);
      sorted.forEach((lec, i) => drop.addOption(lec.id, `Lecture ${i + 1} — ${lec.title}`));
      drop.setValue(this.formData.lectureId || '');
      drop.onChange(v => {
        this.formData.lectureId = v || null;
        if (v && dueDateInputEl) {
          const lec = this.cls.lectures.find(l => l.id === v);
          if (lec?.date) {
            dueDateInputEl.value = lec.date;
            this.formData.dueDate = lec.date;
          }
        }
      });
    });

    new Setting(contentEl).setName('Due date').addText(text => {
      text.inputEl.type = 'date';
      text.inputEl.value = this.formData.dueDate;
      dueDateInputEl = text.inputEl;
      text.onChange(v => this.formData.dueDate = v);
    });
    // 1.14.0: optional due time (blank = all day).
    renderTimePicker(contentEl, 'Due time', this.formData.dueTime, v => this.formData.dueTime = v);

    // Raised during #4 vault testing: setting up a reading required a trip
    // out to the detail screen just to attach the note that #4's estimate
    // depends on. Same read-only-once-linked field as the detail screen
    // (#8), just available at creation time too. Not gated to any one
    // type — the detail screen's version isn't either.
    this._renderLinkedNoteField(contentEl);

    // Conditional fields container
    contentEl.createDiv('hc-assign-conditional');
    this._updateConditional(contentEl);

    this._renderFooter(contentEl, modalLabel, () => this._save());
  }

  _updateConditional(contentEl) {
    const container = contentEl.querySelector('.hc-assign-conditional');
    if (!container) return;
    container.empty();
    if (this.formData.type === 'Reading') {
      const sem = this.plugin.data.semesters.find(s => s.id === this.semesterId);
      const classResources = sem ? (sem.resources || []).filter(r => (r.classIds || []).includes(this.cls.id)) : [];

      const setting = new Setting(container).setName('Linked book');
      setting.controlEl.addClass('hc-linked-book-control');
      setting.infoEl.addClass('hc-linked-book-info');
      const wrap = setting.controlEl.createDiv('hc-resource-picker-wrap');

      const label = wrap.createSpan({ cls: 'hc-resource-picker-label' });
      const clearBtn = wrap.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Clear', type: 'button' });

      const updatePicker = () => {
        const res = classResources.find(r => r.id === this.formData.linkedBook);
        label.setText(res ? res.title : 'None selected');
        label.style.color = res ? 'var(--text-normal)' : 'var(--text-faint)';
        clearBtn.style.display = this.formData.linkedBook ? '' : 'none';
      };
      updatePicker();

      const selectBtn = wrap.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Select', type: 'button' });
      selectBtn.addEventListener('click', () => {
        new ResourcePickSuggestModal(this.app, classResources, (resource) => {
          this.formData.linkedBook = resource.id;
          updatePicker();
        }, (titleHint) => {
          new QuickAddResourceModal(this.app, this.plugin, this.semesterId, this.cls.id, titleHint, (resource) => {
            classResources.push(resource);
            this.formData.linkedBook = resource.id;
            updatePicker();
          }).open();
        }).open();
      });

      clearBtn.addEventListener('click', () => {
        this.formData.linkedBook = '';
        updatePicker();
      });

    }
  }

  _save() {
    if (!this.formData.title.trim()) { new Notice('Assignment title is required.'); return; }
    const assign = this.plugin.addAssignment(this.semesterId, this.cls.id, this.formData.lectureId, this.formData);
    if (assign && this.formData.linkedBook) assign.linkedBook = this.formData.linkedBook;
    if (assign && this.formData.linkedNote) assign.linkedNote = this.formData.linkedNote;
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class EditAssignmentModal extends Modal {
  constructor(app, plugin, semesterId, cls, assignment, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.cls = cls;
    this.assignment = assignment;
    this.onSave = onSave;
    // #65: lecture membership is structural (which list the assignment lives
    // in), so read it rather than a field. Saved through moveAssignment().
    const found = plugin.findAssignment(semesterId, cls.id, assignment.id);
    this.originalLectureId = found ? found.lectureId : null;
    this.formData = {
      title: assignment.title || '',
      type: assignment.type || 'Other',
      dueDate: assignment.dueDate || '',
      dueTime: assignment.dueTime || '',
      lectureId: this.originalLectureId,
      linkedBook: assignment.linkedBook || '',
      linkedNote: assignment.linkedNote || '',
    };
  }

  // #9: title tracks the item's Type — a Reading opens as "Edit reading",
  // not "Edit assignment" — and updates live if the Type dropdown changes,
  // same split as everywhere else since #9.
  _modalLabel() {
    return this.formData.type === 'Reading' ? 'Edit reading' : 'Edit assignment';
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    const titleEl = contentEl.createEl('h2', { cls: 'hc-modal-title', text: this._modalLabel() });

    new Setting(contentEl).setName('Title').addText(text => {
      text.setValue(this.formData.title).onChange(v => this.formData.title = v);
      text.inputEl.focus();
    });

    addTypeDropdown(new Setting(contentEl).setName('Type'), this.plugin, { // #62
      value: this.formData.type,
      onChange: v => {
        this.formData.type = v;
        titleEl.setText(this._modalLabel());
        this._updateConditional(contentEl);
      },
    });

    // #65: Lecture dropdown, replacing the separate Move button/modal. Same
    // options and due-date autofill as Add assignment (and the old Move
    // dialog): picking a lecture with a date fills it in, visible before Save.
    let dueDateInputEl = null;
    new Setting(contentEl).setName('Lecture').addDropdown(drop => {
      drop.addOption('', 'Class-level (no lecture)');
      const sorted = getLecturesSorted(this.cls);
      sorted.forEach((lec, i) => drop.addOption(lec.id, `Lecture ${i + 1} — ${lec.title}`));
      drop.setValue(this.formData.lectureId || '');
      drop.onChange(v => {
        this.formData.lectureId = v || null;
        if (v && dueDateInputEl) {
          const lec = this.cls.lectures.find(l => l.id === v);
          if (lec?.date) {
            dueDateInputEl.value = lec.date;
            this.formData.dueDate = lec.date;
          }
        }
      });
    });

    new Setting(contentEl).setName('Due date').addText(text => {
      text.inputEl.type = 'date';
      text.inputEl.value = this.formData.dueDate;
      dueDateInputEl = text.inputEl;
      text.onChange(v => this.formData.dueDate = v);
    });
    // 1.14.0: optional due time (blank = all day).
    renderTimePicker(contentEl, 'Due time', this.formData.dueTime, v => this.formData.dueTime = v);

    // #4 follow-up: formData.linkedNote was already carried through _save()
    // below, but never had a field rendering it — editing a note link was
    // only reachable via the detail screen's Browse/Remove row. Same
    // read-only-once-linked field as Add reading now uses.
    this._renderLinkedNoteField(contentEl);

    contentEl.createDiv('hc-assign-conditional');
    this._updateConditional(contentEl);

    this._renderFooter(contentEl, 'Save changes', () => this._save());
  }

  _updateConditional(contentEl) {
    const container = contentEl.querySelector('.hc-assign-conditional');
    if (!container) return;
    container.empty();
    if (this.formData.type === 'Reading') {
      const sem = this.plugin.data.semesters.find(s => s.id === this.semesterId);
      const classResources = sem ? (sem.resources || []).filter(r => (r.classIds || []).includes(this.cls.id)) : [];

      const setting = new Setting(container).setName('Linked book');
      setting.controlEl.addClass('hc-linked-book-control');
      setting.infoEl.addClass('hc-linked-book-info');
      const wrap = setting.controlEl.createDiv('hc-resource-picker-wrap');

      const label = wrap.createSpan({ cls: 'hc-resource-picker-label' });
      const clearBtn = wrap.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Clear', type: 'button' });

      const updatePicker = () => {
        const res = classResources.find(r => r.id === this.formData.linkedBook);
        label.setText(res ? res.title : 'None selected');
        label.style.color = res ? 'var(--text-normal)' : 'var(--text-faint)';
        clearBtn.style.display = this.formData.linkedBook ? '' : 'none';
      };
      updatePicker();

      const selectBtn = wrap.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Select', type: 'button' });
      selectBtn.addEventListener('click', () => {
        new ResourcePickSuggestModal(this.app, classResources, (resource) => {
          this.formData.linkedBook = resource.id;
          updatePicker();
        }, (titleHint) => {
          new QuickAddResourceModal(this.app, this.plugin, this.semesterId, this.cls.id, titleHint, (resource) => {
            classResources.push(resource);
            this.formData.linkedBook = resource.id;
            updatePicker();
          }).open();
        }).open();
      });

      clearBtn.addEventListener('click', () => {
        this.formData.linkedBook = '';
        updatePicker();
      });

    }
  }

  _save() {
    if (!this.formData.title.trim()) { new Notice('Assignment title is required.'); return; }
    this.plugin.updateAssignment(this.semesterId, this.cls.id, this.assignment.id, {
      title: this.formData.title.trim(),
      type: this.formData.type,
      dueDate: this.formData.dueDate,
      dueTime: this.formData.dueTime,
      linkedBook: this.formData.type === 'Reading' ? this.formData.linkedBook : '',
      linkedNote: this.formData.linkedNote,
    });
    // #65: after the field edits, so the moved record carries them.
    if ((this.formData.lectureId || null) !== (this.originalLectureId || null)) {
      this.plugin.moveAssignment(this.semesterId, this.cls.id, this.assignment.id, this.formData.lectureId);
    }
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

// #63: the Measure by row, shared by setup and Edit setup. Only shown when
// words are possible (the linked note is Markdown) or already chosen, so a
// reading with no note link looks exactly as it did before.
function addMeasureByRow(containerEl, unit, onChange) {
  new Setting(containerEl).setName('Measure by').addDropdown(dd => {
    dd.addOption('pages', 'Pages');
    dd.addOption('words', 'Words (from linked note)');
    dd.setValue(unit);
    dd.onChange(onChange);
  });
}

// #30: first-ever setup for reading-pace tracking. Only opens when
// assignment.readingPace doesn't exist yet — re-enabling after hide skips
// this entirely (see _renderAssignmentDetail's toggle handler). onDone fires
// on any close (Save, Cancel, or the X) so the caller's toggle re-render
// always reflects what actually happened, not just the Save path.
// #63: Words is offered, and preselected, when the linked note is Markdown.
class ReadingPaceSetupModal extends Modal {
  constructor(app, assignment, onDone) {
    super(app);
    this.assignment = assignment;
    this.onDone = onDone;
    this.canWords = !!(HC.measure && HC.measure.isMarkdown(assignment.linkedNote));
    this.formData = {
      unit: this.canWords ? 'words' : 'pages',
      totalPages: '',
      targetDate: assignment.dueDate || '',
    };
  }

  onOpen() { this._render(); }

  _render() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Track this reading' });

    if (this.canWords) {
      addMeasureByRow(contentEl, this.formData.unit, v => { this.formData.unit = v; this._render(); });
    }

    if (this.formData.unit === 'pages') {
      new Setting(contentEl).setName('Total pages').addText(text => {
        text.inputEl.type = 'number';
        text.inputEl.min = '1';
        text.inputEl.value = this.formData.totalPages;
        text.inputEl.focus();
        text.onChange(v => this.formData.totalPages = v);
      });
    } else {
      const name = (this.assignment.linkedNote || '').split('/').pop();
      contentEl.createDiv({ cls: 'hc-reading-pace-modal-note', text: `Words are counted from ${name}, and recounted when it changes.` });
    }

    new Setting(contentEl).setName('By when').addText(text => {
      text.inputEl.type = 'date';
      text.inputEl.value = this.formData.targetDate;
      text.onChange(v => this.formData.targetDate = v);
    });

    this._renderFooter(contentEl, 'Start tracking', () => this._save());
  }

  _save() {
    const words = this.formData.unit === 'words';
    const pages = parseInt(this.formData.totalPages, 10);
    if (!words && (!pages || pages < 1)) { new Notice('Enter a page count of at least 1.'); return; }
    if (!this.formData.targetDate) { new Notice('Pick a target date.'); return; }

    this.assignment.readingPace = words ? { unit: 'words' } : { totalPages: pages, pagesRead: 0 };
    if (this.formData.targetDate !== this.assignment.dueDate) {
      this.assignment.readingPace.targetDateOverride = this.formData.targetDate;
    }
    this.close();
  }

  onClose() { this.contentEl.empty(); this.onDone(); }
}

// #30: logs progress against an existing readingPace, and doubles as the
// only edit surface for its setup (unit / total pages / target date) —
// reachable any time, not gated behind a toggle-off/on cycle. "Edit setup"
// writes immediately on its own Save and returns to the progress screen; it
// doesn't share an undo scope with the outer Cancel. Accepted simplification
// — two nested undo scopes would cost more than the edge case is worth.
// #63: word readings log "Finished through: [heading]" (or a percent when
// the note has no headings). The note is measured fresh when the dialog
// opens, so the heading list matches the note as it is now.
class ReadingPaceLogModal extends Modal {
  constructor(app, assignment, onDone) {
    super(app);
    this.assignment = assignment;
    this.onDone = onDone;
    this.pagesReadInput = String(assignment.readingPace.pagesRead || 0);
    this.editingSetup = false;
    this.measured = undefined; // undefined: not yet; null: note missing
    this.choice = null;        // words: selected option value
    this.percentInput = '';
  }

  onOpen() { this._render(); }

  async _measure() {
    this.measured = HC.measure ? await HC.measure.measure(this.assignment.linkedNote) : null;
    const rp = this.assignment.readingPace;
    const m = this.measured;
    if (m) {
      const mark = rp.wordMark;
      const { read, lost } = resolveWordsRead(rp, m);
      this.lost = lost;
      if (!mark) this.choice = 'start';
      else if (mark.end) this.choice = 'end';
      else if (lost) this.choice = 'keep';
      // A percent logged before the note had headings: offer to keep it.
      else if (mark.percent !== undefined) this.choice = m.headings.length ? 'keep' : 'percent';
      else this.choice = 'h' + findMarkedHeading(m.headings, mark);
      this.percentInput = String(m.words ? Math.round(read / m.words * 100) : 0);
    }
    this._render();
  }

  _render() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    const rp = this.assignment.readingPace;
    const words = rp.unit === 'words';

    if (this.editingSetup) { this._renderSetup(contentEl, rp); return; }

    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Log progress' });

    if (words && this.measured === undefined) {
      contentEl.createDiv({ cls: 'hc-reading-pace-modal-status', text: 'Counting words…' });
      if (!this._measuring) {
        this._measuring = true;
        this._measure().finally(() => { this._measuring = false; });
      }
      return;
    }

    const line = getReadingPaceLine(this.assignment);
    if (line) contentEl.createDiv({ cls: 'hc-reading-pace-modal-status', text: line.text });

    if (!words) {
      new Setting(contentEl).setName('Pages read so far').addText(text => {
        text.inputEl.type = 'number';
        text.inputEl.min = '0';
        text.inputEl.value = this.pagesReadInput;
        text.inputEl.focus();
        text.onChange(v => this.pagesReadInput = v);
      });
    } else if (!this.measured) {
      contentEl.createDiv({
        cls: 'hc-reading-pace-modal-note',
        text: "The linked note can't be found. Link it again in the reading's Note field, or switch to pages in Edit setup.",
      });
    } else {
      this._renderWordProgress(contentEl, rp, this.measured);
    }

    this._renderEditLink(contentEl, rp);
    if (words && !this.measured) {
      const footer = contentEl.createDiv('hc-modal-footer');
      footer.createEl('button', { cls: 'hc-btn', text: 'Close' }).addEventListener('click', () => this.close());
    } else {
      this._renderFooter(contentEl, 'Save', () => this._saveProgress());
    }
  }

  _renderWordProgress(contentEl, rp, m) {
    if (this.lost && rp.wordMark && rp.wordMark.heading !== undefined) {
      contentEl.createDiv({
        cls: 'hc-reading-pace-modal-note',
        text: `The heading “${rp.wordMark.heading}” is no longer in the note. Pick where you are again.`,
      });
    }

    if (!m.headings.length) {
      new Setting(contentEl).setName('Percent read').addText(text => {
        text.inputEl.type = 'number';
        text.inputEl.min = '0';
        text.inputEl.max = '100';
        text.inputEl.value = this.percentInput;
        text.inputEl.focus();
        text.onChange(v => { this.percentInput = v; this.choice = 'percent'; });
      });
      return;
    }

    // Indent by level, relative to the note's top level, so a note that
    // starts at H2 isn't indented throughout. Options are plain text, so
    // the indent is non-breaking spaces.
    const top = Math.min(...m.headings.map(h => h.level));
    new Setting(contentEl).setName('Finished through').addDropdown(dd => {
      if (this.choice === 'keep') {
        dd.addOption('keep', `Keep last count (${(rp.wordsRead || 0).toLocaleString('en-US')} words)`);
      }
      dd.addOption('start', 'Not started');
      m.headings.forEach((h, i) => {
        dd.addOption('h' + i, '   '.repeat(h.level - top) + h.text);
      });
      dd.addOption('end', 'Finished');
      dd.setValue(this.choice === 'percent' ? 'start' : this.choice);
      dd.selectEl.addClass('hc-reading-pace-heading-select');
      dd.onChange(v => this.choice = v);
    });
  }

  _renderEditLink(contentEl, rp) {
    const editLink = contentEl.createEl('a', { cls: 'hc-reading-pace-edit-link', text: 'Edit setup' });
    editLink.addEventListener('click', (e) => {
      e.preventDefault();
      this.editingSetup = true;
      this.editUnit = rp.unit === 'words' ? 'words' : 'pages';
      this.editTotalPages = String(rp.totalPages || '');
      this.editTargetDate = rp.targetDateOverride || this.assignment.dueDate || '';
      this._render();
    });
  }

  _renderSetup(contentEl, rp) {
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Edit setup' });

    const canWords = !!(HC.measure && HC.measure.isMarkdown(this.assignment.linkedNote));
    if (canWords || rp.unit === 'words') {
      addMeasureByRow(contentEl, this.editUnit, v => { this.editUnit = v; this._render(); });
    }

    if (this.editUnit === 'pages') {
      new Setting(contentEl).setName('Total pages').addText(text => {
        text.inputEl.type = 'number';
        text.inputEl.min = '1';
        text.inputEl.value = this.editTotalPages;
        text.inputEl.focus();
        text.onChange(v => this.editTotalPages = v);
      });
    }

    new Setting(contentEl).setName('By when').addText(text => {
      text.inputEl.type = 'date';
      text.inputEl.value = this.editTargetDate;
      text.onChange(v => this.editTargetDate = v);
    });

    this._renderFooter(contentEl, 'Save', () => this._saveSetup());
  }

  _saveProgress() {
    const rp = this.assignment.readingPace;
    if (rp.unit !== 'words') {
      const pages = parseInt(this.pagesReadInput, 10);
      if (isNaN(pages) || pages < 0) { new Notice('Enter a valid number of pages.'); return; }
      rp.pagesRead = pages;
      this.close();
      return;
    }

    const m = this.measured;
    const c = this.choice;
    if (c === 'keep') { this.close(); return; }
    if (c === 'start') delete rp.wordMark;
    else if (c === 'end') rp.wordMark = { end: true };
    else if (c === 'percent') {
      const p = parseFloat(this.percentInput);
      if (isNaN(p) || p < 0 || p > 100) { new Notice('Enter a percent from 0 to 100.'); return; }
      rp.wordMark = { percent: p };
    } else {
      const i = parseInt(c.slice(1), 10);
      const h = m.headings[i];
      // n: which occurrence of this text at this level, so duplicate
      // headings ("Summary" in every chapter) stay distinct.
      let n = 0;
      for (let j = 0; j < i; j++) {
        if (m.headings[j].level === h.level && m.headings[j].text === h.text) n++;
      }
      rp.wordMark = { heading: h.text, level: h.level, n };
    }
    // Saved alongside the mark: the fallback if the heading later vanishes.
    rp.wordsRead = resolveWordsRead(rp, m).read;
    if (!rp.wordMark) delete rp.wordsRead;
    this.close();
  }

  _saveSetup() {
    const rp = this.assignment.readingPace;
    const words = this.editUnit === 'words';
    const pages = parseInt(this.editTotalPages, 10);
    if (!words && (!pages || pages < 1)) { new Notice('Enter a page count of at least 1.'); return; }
    if (!this.editTargetDate) { new Notice('Pick a target date.'); return; }

    // Each unit keeps its own fields, so switching back loses nothing.
    if (words) rp.unit = 'words';
    else {
      delete rp.unit;
      rp.totalPages = pages;
      if (rp.pagesRead === undefined) rp.pagesRead = 0;
    }
    if (this.editTargetDate !== this.assignment.dueDate) {
      rp.targetDateOverride = this.editTargetDate;
    } else {
      delete rp.targetDateOverride;
    }
    this.editingSetup = false;
    this.measured = undefined;
    this._render();
  }

  onClose() { this.contentEl.empty(); this.onDone(); }
}

// #20: sets up or edits a writing goal: target words and by when. One
// dialog for both, since there's no progress to log — the draft note is the
// progress. onDone fires on any close, like ReadingPaceSetupModal.
class WritingGoalModal extends Modal {
  constructor(app, assignment, onDone) {
    super(app);
    this.assignment = assignment;
    this.onDone = onDone;
    const g = assignment.writingGoal;
    this.isNew = !g;
    this.formData = {
      targetWords: g && g.targetWords ? String(g.targetWords) : '',
      targetDate: (g && g.targetDateOverride) || assignment.dueDate || '',
    };
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: this.isNew ? 'Set a word goal' : 'Word goal' });

    const line = this.isNew ? null : getWritingGoalLine(this.assignment);
    if (line) contentEl.createDiv({ cls: 'hc-reading-pace-modal-status', text: line.text });

    const name = (this.assignment.linkedNote || '').split('/').pop();
    if (name) contentEl.createDiv({ cls: 'hc-reading-pace-modal-note', text: `Words written are counted from ${name}.` });

    new Setting(contentEl).setName('Target words').addText(text => {
      text.inputEl.type = 'number';
      text.inputEl.min = '1';
      text.inputEl.value = this.formData.targetWords;
      text.inputEl.focus();
      text.onChange(v => this.formData.targetWords = v);
    });

    new Setting(contentEl).setName('By when').addText(text => {
      text.inputEl.type = 'date';
      text.inputEl.value = this.formData.targetDate;
      text.onChange(v => this.formData.targetDate = v);
    });

    this._renderFooter(contentEl, this.isNew ? 'Start tracking' : 'Save', () => this._save());
  }

  _save() {
    const words = parseInt(this.formData.targetWords, 10);
    if (!words || words < 1) { new Notice('Enter a word count of at least 1.'); return; }
    if (!this.formData.targetDate) { new Notice('Pick a target date.'); return; }

    const g = this.assignment.writingGoal || (this.assignment.writingGoal = {});
    g.targetWords = words;
    if (this.formData.targetDate !== this.assignment.dueDate) g.targetDateOverride = this.formData.targetDate;
    else delete g.targetDateOverride;
    this.close();
  }

  onClose() { this.contentEl.empty(); this.onDone(); }
}

// ─── Recurring assignments (1.16.0) ──────────────────────────────────────────

// The series' name for sentences and tooltips: its title without the number.
function seriesLabel(series) {
  return String((series && series.title) || '').replace(/\s*#?\{n\}/g, '').trim() || 'this series';
}

// The small repeat icon before an occurrence's title on list rows.
function renderSeriesIcon(parentEl, cls, assignment) {
  const series = assignment && assignment.seriesId ? findSeries(cls, assignment.seriesId) : null;
  if (!series) return;
  const el = parentEl.createSpan({ cls: 'hc-series-icon' });
  setIcon(el, 'repeat');
  el.setAttribute('aria-label', `${seriesLabel(series)} · ${describeSeries(series)}`);
}

// Add or edit a series: the form, then a preview with one row per date
// (untick to skip). series null = new. opts: { lockedType, excludeTypes,
// defaultType }, as Add assignment takes them (#9).
class RecurringAssignmentModal extends Modal {
  constructor(app, plugin, semesterId, cls, series, opts, onDone) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.cls = cls;
    this.series = series;
    this.opts = opts || {};
    this.onDone = onDone;
    const exclude = this.opts.excludeTypes || [];
    let type = this.opts.lockedType || this.opts.defaultType || 'Writing';
    if (!this.opts.lockedType && exclude.includes(type)) type = ASSIGNMENT_TYPES.find(t => !exclude.includes(t)) || type;
    this.formData = seriesFormData(cls, series, getTodayISO(), type);
    this.seriesId = series ? series.id : generateId();
    this.step = 'form';
  }

  onOpen() {
    this._makeDraggable(this);
    this.contentEl.addClass('hc-modal');
    this.contentEl.addClass('hc-series-modal');
    this._draw();
  }

  _draw() {
    const el = this.contentEl;
    const top = el.scrollTop;
    el.empty();
    let title = 'Edit series';
    if (!this.series) title = this.opts.lockedType === 'Reading' ? 'Add recurring reading' : 'Add recurring assignment';
    el.createEl('h2', { cls: 'hc-modal-title', text: title });
    if (this.step === 'form') this._drawForm(el);
    else this._drawPreview(el);
    el.scrollTop = top;
  }

  _drawForm(el) {
    const f = this.formData;
    const cls = this.cls;

    new Setting(el).setClass('hc-setting-wide-desc').setName('Title').setDesc('Use {n} for the number: Reading response #{n}').addText(text => {
      text.setPlaceholder('Reading response #{n}').setValue(f.title).onChange(v => f.title = v);
      if (!this._focused) { text.inputEl.focus(); this._focused = true; }
    });

    if (this.opts.lockedType) {
      f.type = this.opts.lockedType;
    } else {
      addTypeDropdown(new Setting(el).setName('Type'), this.plugin, {
        value: f.type,
        exclude: this.opts.excludeTypes || [],
        onChange: v => { f.type = v; this._draw(); },
      });
    }

    const meetingsOk = seriesMeetingsAvailable(cls);
    if (!meetingsOk && f.every === 'meetings') f.every = 'week';
    const rep = new Setting(el).setName('Repeats').addDropdown(dd => {
      if (meetingsOk) dd.addOption('meetings', 'Every class meeting');
      dd.addOption('week', 'Weekly');
      dd.addOption('2weeks', 'Every 2 weeks');
      dd.setValue(f.every).onChange(v => {
        f.every = v;
        if (v !== 'meetings' && f.due === 'class') f.due = 'none';
        this._draw();
      });
    });
    if (f.every === '2weeks') {
      rep.setClass('hc-setting-wide-desc').setDesc('Counted from the first day on or after the start date.');
    }
    if (f.every !== 'meetings') {
      const days = new Setting(el).setName('Days');
      const picker = days.controlEl.createDiv('hc-days-picker');
      for (const day of DAYS) {
        const chip = picker.createEl('button', { cls: 'hc-day-toggle', text: day, type: 'button' });
        const on = f.days.includes(day);
        chip.toggleClass('hc-day-toggle--active', on);
        chip.setAttr('aria-pressed', on ? 'true' : 'false');
        chip.addEventListener('click', () => {
          const i = f.days.indexOf(day);
          if (i === -1) f.days.push(day); else f.days.splice(i, 1);
          chip.toggleClass('hc-day-toggle--active', i === -1);
          chip.setAttr('aria-pressed', i === -1 ? 'true' : 'false');
        });
      }
    }

    if (f.due === 'class' && f.every !== 'meetings') f.due = 'none';
    new Setting(el).setName('Due').addDropdown(dd => {
      dd.addOption('none', 'All day');
      if (f.every === 'meetings') dd.addOption('class', 'At class start');
      dd.addOption('time', 'At a time');
      dd.setValue(f.due).onChange(v => { f.due = v; this._draw(); });
    });
    if (f.due === 'time') renderTimePicker(el, 'Due time', f.dueTime, v => f.dueTime = v);

    new Setting(el).setName('Starts').addText(text => {
      text.inputEl.type = 'date';
      text.setValue(f.startDate).onChange(v => f.startDate = v);
    });

    if (f.ends === 'class' && !cls.endDate) f.ends = 'date';
    new Setting(el).setName('Ends').addDropdown(dd => {
      if (cls.endDate) dd.addOption('class', `At the end of the class (${formatDateYear(cls.endDate)})`);
      dd.addOption('date', 'On a date');
      dd.addOption('count', 'After a number of times');
      dd.setValue(f.ends).onChange(v => { f.ends = v; this._draw(); });
    });
    if (f.ends === 'date') {
      new Setting(el).setName('End date').addText(text => {
        text.inputEl.type = 'date';
        text.setValue(f.endDate).onChange(v => f.endDate = v);
      });
    } else if (f.ends === 'count') {
      new Setting(el).setName('How many times').addText(text => {
        text.inputEl.type = 'number';
        text.inputEl.min = '1';
        text.inputEl.max = String(SERIES_MAX);
        text.setValue(f.count).onChange(v => f.count = v);
      });
    }

    if (f.type === 'Reading') {
      const sem = (this.plugin.data.semesters || []).find(s => s.id === this.semesterId);
      const books = sem ? (sem.resources || []).filter(r => (r.classIds || []).includes(cls.id)) : [];
      if (books.length) {
        new Setting(el).setName('Linked book').addDropdown(dd => {
          dd.addOption('', 'None');
          for (const r of books) dd.addOption(r.id, r.title || 'Untitled');
          dd.setValue(books.some(r => r.id === f.linkedBook) ? f.linkedBook : '').onChange(v => f.linkedBook = v);
        });
      }
    }

    this._renderFooter(el, 'Preview…', () => {
      const err = validateSeriesForm(f, cls);
      if (err) { new Notice(err); return; }
      this.step = 'preview';
      this.contentEl.scrollTop = 0;
      this._draw();
    });
  }

  // The series as the form now describes it, and what saving would do.
  _plan() {
    const series = { id: this.seriesId, ...seriesFromForm(this.formData, this.cls) };
    const existing = this.series ? seriesOccurrences(this.cls, this.series.id) : [];
    return { series, plan: planSeries(series, this.cls, existing) };
  }

  _drawPreview(el) {
    const { series, plan } = this._plan();
    const made = plan.rows.filter(r => !r.skipped);
    const plural = n => `${n} assignment${n === 1 ? '' : 's'}`;
    const info = el.createDiv('hc-series-summary');
    info.createDiv({
      text: made.length
        ? `${plural(made.length)}, ${formatDateWithDay(made[0].date)} – ${formatDateWithDay(made[made.length - 1].date)}`
        : 'No dates to create.',
    });
    if (plan.kept.length) info.createDiv({ cls: 'hc-series-note', text: `Unchanged (started or graded): ${plan.kept.length}` });
    if (plan.remove.length) info.createDiv({ cls: 'hc-series-note', text: `Replaces ${plan.remove.length} not started.` });
    if (plan.capped) info.createDiv({ cls: 'hc-series-note', text: `Stopped at ${SERIES_MAX}.` });
    if (plan.rows.length) info.createDiv({ cls: 'hc-series-note', text: 'Untick a date to skip it.' });

    const lectures = getLecturesSorted(this.cls);
    const list = el.createDiv('hc-series-list');
    for (const row of plan.rows) {
      const r = list.createEl('label', { cls: 'hc-series-row' });
      if (row.skipped) r.addClass('hc-series-row--skipped');
      const box = r.createEl('input', { type: 'checkbox' });
      box.checked = !row.skipped;
      box.addEventListener('change', () => {
        const set = new Set(this.formData.skipped);
        if (box.checked) set.delete(row.date); else set.add(row.date);
        this.formData.skipped = [...set].sort();
        this._draw();
      });
      r.createSpan({ cls: 'hc-series-row-title', text: row.skipped ? 'Skipped' : row.fields.title });
      r.createSpan({ cls: 'hc-series-row-date', text: formatDateWithDay(row.date) });
      r.createSpan({
        cls: 'hc-series-row-time',
        text: row.skipped ? '' : (row.fields.dueTime ? formatTimeShort(row.fields.dueTime) : 'All day'),
      });
      const where = r.createSpan({ cls: 'hc-series-row-where' });
      if (row.lecture) where.setText(`→ Lecture ${lectures.indexOf(row.lecture) + 1}`);
      if (row.examDay) where.createSpan({ cls: 'hc-series-exam-tag', text: 'Exam day' });
    }

    const footer = el.createDiv('hc-modal-footer');
    const back = footer.createEl('button', { cls: 'hc-btn', text: 'Back' });
    back.addEventListener('click', () => { this.step = 'form'; this._draw(); });
    const label = this.series ? 'Save series' : `Create ${plural(made.length)}`;
    const save = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: label });
    if (!this.series && !made.length) save.disabled = true;
    save.addEventListener('click', () => {
      if (!this.series && !made.length) return;
      const created = this.plugin.saveSeries(this.semesterId, this.cls.id, series, plan);
      new Notice(this.series
        ? `Series saved: ${created} new, ${plan.kept.length} unchanged.`
        : `Created ${plural(created)}.`);
      this.onDone();
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// End series: confirm, naming how many upcoming untouched ones go.
class EndSeriesModal extends Modal {
  constructor(app, plugin, semesterId, cls, series, onDone) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.cls = cls;
    this.series = series;
    this.onDone = onDone;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'End series' });
    const today = getTodayISO();
    const n = this.plugin.countSeriesUntouchedAfter(this.semesterId, this.cls.id, this.series.id, today);
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: n
        ? `End “${seriesLabel(this.series)}” today? ${n} upcoming assignment${n === 1 ? '' : 's'} that ${n === 1 ? 'isn’t' : 'aren’t'} started will be removed. Started or graded ones stay.`
        : `End “${seriesLabel(this.series)}” today? Nothing upcoming needs removing.`,
    });
    const footer = contentEl.createDiv('hc-modal-footer');
    footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' }).addEventListener('click', () => this.close());
    const end = footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: 'End series' });
    end.addEventListener('click', () => {
      this.plugin.endSeries(this.semesterId, this.cls.id, this.series.id, today);
      this.onDone();
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

class DeleteAssignmentModal extends Modal {
  constructor(app, plugin, semesterId, classId, assignment, onDelete) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classId = classId;
    this.assignment = assignment;
    this.onDelete = onDelete;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Delete assignment' });
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `Delete "${this.assignment.title}"? This cannot be undone.`,
    });

    // 1.16.0: part of a series: only this one, or this and the later ones
    // that aren't started.
    const cls = this.plugin.findClass(this.semesterId, this.classId);
    const series = this.assignment.seriesId && this.assignment.dueDate ? findSeries(cls, this.assignment.seriesId) : null;
    this.mode = 'one';
    if (series) {
      const later = this.plugin.countSeriesUntouchedAfter(this.semesterId, this.classId, series.id, this.assignment.dueDate);
      const choices = contentEl.createDiv('hc-delete-choices');
      const choice = (value, text) => {
        const label = choices.createEl('label', { cls: 'hc-delete-choice' });
        const radio = label.createEl('input', { type: 'radio' });
        radio.name = 'hc-delete-series';
        radio.value = value;
        radio.checked = value === this.mode;
        radio.addEventListener('change', () => { if (radio.checked) this.mode = value; });
        label.createSpan({ text });
      };
      choice('one', 'Only this one');
      choice('later', `This and later ones that aren’t started (${later} more)`);
    }

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const deleteBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: 'Delete assignment' });
    deleteBtn.addEventListener('click', () => {
      if (series) this.plugin.deleteSeriesOccurrence(this.semesterId, this.classId, this.assignment, this.mode);
      else this.plugin.deleteAssignment(this.semesterId, this.classId, this.assignment.id);
      this.onDelete();
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// ─── Exam modals ──────────────────────────────────────────────────────────────

class AddExamModal extends Modal {
  constructor(app, plugin, semesterId, cls, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.cls = cls;
    this.onSave = onSave;
    this.formData = { title: '', dueDate: '', type: 'Exam', startTime: '', endTime: '' };
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Add exam' });

    new Setting(contentEl).setName('Title').addText(text => {
      text.setPlaceholder('e.g. Midterm Exam').onChange(v => this.formData.title = v);
      text.inputEl.focus();
    });

    addTypeDropdown(new Setting(contentEl).setName('Type'), this.plugin, {
      kind: 'exam', value: this.formData.type, onChange: v => this.formData.type = v,
    });

    new Setting(contentEl).setName('Due date').addText(text => {
      text.inputEl.type = 'date';
      text.inputEl.value = this.formData.dueDate;
      text.onChange(v => this.formData.dueDate = v);
    });

    // 1.14.0: optional times (blank = all day).
    renderTimePicker(contentEl, 'Start time', this.formData.startTime, v => this.formData.startTime = v);
    renderTimePicker(contentEl, 'End time', this.formData.endTime, v => this.formData.endTime = v);

    this._renderFooter(contentEl, 'Add exam', () => this._save());
  }

  _save() {
    if (!this.formData.title.trim()) { new Notice('Exam title is required.'); return; }
    { const bad = examTimeProblem(this.formData); if (bad) { new Notice(bad); return; } }
    this.plugin.addExam(this.semesterId, this.cls.id, this.formData);
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class EditExamModal extends Modal {
  constructor(app, plugin, semesterId, classId, exam, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classId = classId;
    this.exam = exam;
    this.onSave = onSave;
    this.formData = {
      title: exam.title || '',
      dueDate: exam.dueDate || '',
      type: getExamType(exam),
      startTime: exam.startTime || '',
      endTime: exam.endTime || '',
    };
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Edit exam' });

    new Setting(contentEl).setName('Title').addText(text => {
      text.setValue(this.formData.title).onChange(v => this.formData.title = v);
      text.inputEl.focus();
    });

    addTypeDropdown(new Setting(contentEl).setName('Type'), this.plugin, {
      kind: 'exam', value: this.formData.type, onChange: v => this.formData.type = v,
    });

    new Setting(contentEl).setName('Due date').addText(text => {
      text.inputEl.type = 'date';
      text.inputEl.value = this.formData.dueDate;
      text.onChange(v => this.formData.dueDate = v);
    });

    // 1.14.0: optional times (blank = all day).
    renderTimePicker(contentEl, 'Start time', this.formData.startTime, v => this.formData.startTime = v);
    renderTimePicker(contentEl, 'End time', this.formData.endTime, v => this.formData.endTime = v);

    this._renderFooter(contentEl, 'Save changes', () => this._save());
  }

  _save() {
    if (!this.formData.title.trim()) { new Notice('Exam title is required.'); return; }
    { const bad = examTimeProblem(this.formData); if (bad) { new Notice(bad); return; } }
    this.plugin.updateExam(this.semesterId, this.classId, this.exam.id, {
      title: this.formData.title.trim(),
      dueDate: this.formData.dueDate,
      type: this.formData.type,
      startTime: this.formData.startTime,
      endTime: this.formData.endTime,
    });
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class DeleteExamModal extends Modal {
  constructor(app, plugin, semesterId, classId, exam, onDelete) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classId = classId;
    this.exam = exam;
    this.onDelete = onDelete;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Delete exam' });
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `Delete "${this.exam.title}"? This cannot be undone.`,
    });

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const deleteBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: 'Delete exam' });
    deleteBtn.addEventListener('click', () => {
      this.plugin.deleteExam(this.semesterId, this.classId, this.exam.id);
      this.onDelete();
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// ─── My copy suggester (2026-10-29) ───────────────────────────────────────────
// Free text with a dropdown of places already used, plus a few starters.

class MyCopySuggest extends AbstractInputSuggest {
  constructor(app, inputEl, options, onPick) {
    super(app, inputEl);
    this.options = options;
    this.onPick = onPick;
  }
  getSuggestions(query) { return filterMyCopyOptions(this.options, query); }
  renderSuggestion(value, el) { el.setText(value); }
  selectSuggestion(value) {
    this.onPick(value);
    this.close();
  }
}

// ─── Vault file suggester ─────────────────────────────────────────────────────

// ─── Backup restore (1.16.0) ─────────────────────────────────────────────────

class BackupPickSuggestModal extends FuzzySuggestModal {
  constructor(app, files, onChoose) {
    super(app);
    this.files = files;
    this.onChoose = onChoose;
    this.setPlaceholder('Choose a Hold Course backup to restore…');
  }

  getItems() { return this.files; }
  getItemText(file) { return file.path; }
  onChooseItem(file) { this.onChoose(file); }
}

// The preview: where the backup came from, what it holds next to what's
// there now, missing notes, and what Replace does.
class RestoreBackupModal extends Modal {
  constructor(app, plugin, file, backup, onDone) {
    super(app);
    this.plugin = plugin;
    this.file = file;
    this.backup = backup;
    this.onDone = onDone;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Restore backup' });
    contentEl.createEl('p', { cls: 'hc-modal-body', text: backupSourceText(this.file.path, this.backup) });

    const now = backupCounts(this.plugin.data);
    const then = backupCounts(this.backup.data);
    const table = contentEl.createDiv('hc-restore-counts');
    table.createDiv({ cls: 'hc-restore-head', text: '' });
    table.createDiv({ cls: 'hc-restore-head', text: 'Now' });
    table.createDiv({ cls: 'hc-restore-head', text: 'In the backup' });
    for (const [key, label] of BACKUP_COUNT_ROWS) {
      const cls = now[key] !== then[key] ? 'hc-restore-cell hc-restore-diff' : 'hc-restore-cell';
      table.createDiv({ cls: 'hc-restore-label', text: label });
      table.createDiv({ cls, text: String(now[key]) });
      table.createDiv({ cls, text: String(then[key]) });
    }

    const missing = backupNotePaths(this.backup.data).filter(p => this.plugin.noteIsMissing(p)).length;
    if (missing) contentEl.createEl('p', { cls: 'hc-modal-body', text: backupMissingNotesText(missing) });

    const folder = this.plugin.exportFolder();
    contentEl.createEl('p', {
      cls: 'hc-modal-body hc-modal-warning',
      text: 'Restoring replaces everything in Hold Course, settings included, with this backup. Your current data is saved first as a new backup in '
        + (folder ? folder : 'the top of the vault') + ', so you can go back to it.',
    });

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const okBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: 'Replace with backup' });
    okBtn.addEventListener('click', async () => {
      okBtn.disabled = true;
      cancelBtn.disabled = true;
      const done = await this.plugin.restoreBackup(this.backup);
      this.close();
      if (done && this.onDone) this.onDone();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// #73 (1.16.0): turning task sync off. Keep the note (the default) or move it
// to Obsidian's trash. onChoose('keep' | 'trash'), or null when closed
// without choosing (sync stays on).
class TaskSyncOffModal extends Modal {
  constructor(app, path, onChoose) {
    super(app);
    this.path = path;
    this.onChoose = onChoose;
    this.choice = null;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Stop syncing tasks' });
    contentEl.createEl('p', {
      cls: 'hc-modal-body',
      text: `Hold Course will stop updating "${this.path}". Keep the note as it is, or move it to Obsidian's trash (the .trash folder in your vault, where you can get it back)?`,
    });
    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const trashBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: 'Move it to trash' });
    trashBtn.addEventListener('click', () => { this.choice = 'trash'; this.close(); });
    const keepBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Keep the note' });
    keepBtn.addEventListener('click', () => { this.choice = 'keep'; this.close(); });
    window.setTimeout(() => keepBtn.focus(), 0);
  }

  onClose() {
    this.contentEl.empty();
    const cb = this.onChoose;
    this.onChoose = null;
    if (cb) cb(this.choice);
  }
}

// 1.17.0: the preview for "Import tasks from notes" (F1: parse → preview →
// commit, the restore pattern). New, Changed, No longer found, and a count
// of the rest. Every row has a box; Import applies the ticked ones. A new
// task with no class asks for one, and the choice fills the other tasks
// from that note. "Same task?" matches a line that's no longer found to a
// new one (a retitled or moved line). Design: Vault task import design.md.
const VT_FIELD_LABELS = { title: 'Title', dueDate: 'Due', status: 'Status' };
const VT_STATUS_LABELS = { 'not-started': 'Not started', 'in-progress': 'In progress', done: 'Done' };
function vaultFieldText(field, v) {
  if (field === 'status') return VT_STATUS_LABELS[v] || v || '—';
  if (field === 'dueDate') return v ? formatDate(v) : 'no date';
  return v || '—';
}

class VaultImportModal extends Modal {
  constructor(app, plugin, sem, plan, scan, onDone) {
    super(app);
    this.plugin = plugin;
    this.sem = sem;
    this.plan = plan;
    this.scan = scan;
    this.onDone = onDone;
    this.classes = (sem.classes || []).filter(c => !isClassInactive(c));
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.addClass('hc-vt-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Import tasks from notes' });
    const plan = this.plan;
    const notes = this.scan.scanned.length;
    if (plan.empty) {
      contentEl.createEl('p', {
        cls: 'hc-modal-body hc-modal-warning',
        text: `No tasks were found in the listed folders and tags, though ${this._count(vaultTaskIndex(this.sem).size, 'item')} came from notes before. A folder may have been renamed, or a sync may not have finished, so nothing was changed. Check Settings → Import.`,
      });
      const footer = contentEl.createDiv('hc-modal-footer');
      footer.createEl('button', { cls: 'hc-btn', text: 'Close' }).addEventListener('click', () => this.close());
      return;
    }
    const bits = [];
    if (plan.new.length) bits.push(`${plan.new.length} new`);
    if (plan.changed.length) bits.push(`${plan.changed.length} changed`);
    if (plan.gone.length) bits.push(`${plan.gone.length} no longer found`);
    if (plan.unchanged) bits.push(`${plan.unchanged} unchanged`);
    contentEl.createEl('p', { cls: 'hc-modal-body', text: `Read ${this._count(notes, 'note')}: ${bits.join(', ')}. Only the ticked rows are applied.` });

    const list = contentEl.createDiv('hc-vt-list');
    this.selects = [];
    if (plan.new.length) this._renderNew(list);
    if (plan.changed.length) this._renderChanged(list);
    if (plan.gone.length) this._renderGone(list);

    this.hintEl = contentEl.createEl('p', { cls: 'hc-modal-body hc-vt-hint' });
    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    this.okBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Import' });
    this.okBtn.addEventListener('click', async () => {
      if (this._needClass().length) return;
      this.okBtn.disabled = true;
      cancelBtn.disabled = true;
      await this.plugin.applyVaultImport(this.sem, this.plan);
      this.close();
      if (this.onDone) this.onDone();
    });
    this._refresh();
  }

  _count(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }

  _check(parent, checked, onChange) {
    const cb = parent.createEl('input', { type: 'checkbox', cls: 'hc-vt-check' });
    cb.type = 'checkbox';
    cb.checked = !!checked;
    cb.addEventListener('change', () => { onChange(cb.checked); this._refresh(); });
    return cb;
  }

  _section(parent, text) {
    parent.createEl('h3', { cls: 'hc-vt-head', text });
  }

  _renderNew(parent) {
    this._section(parent, `New (${this.plan.new.length})`);
    for (const row of this.plan.new) {
      const el = parent.createDiv('hc-vt-row');
      row.el = el;
      this._check(el, row.checked, v => { row.checked = v; });
      const main = el.createDiv('hc-vt-main');
      main.createDiv({ cls: 'hc-vt-title', text: row.task.parsed.title });
      const due = row.task.parsed.dueDate ? `Due ${formatDate(row.task.parsed.dueDate)} · ` : '';
      main.createDiv({ cls: 'hc-vt-meta', text: due + row.task.path });
      const sel = el.createEl('select', { cls: 'dropdown hc-vt-class' });
      sel.createEl('option', { text: 'Choose a class…', value: '' }).value = '';
      for (const c of this.classes) sel.createEl('option', { text: classLabel(c), value: c.id }).value = c.id;
      sel.value = row.cls ? row.cls.id : '';
      sel.addEventListener('change', () => this._pickClass(row, sel.value));
      this.selects.push({ row, sel });
    }
  }

  // A class picked for one task fills the other tasks from its note that
  // have none yet, and is remembered for the note on Import.
  _pickClass(row, classId) {
    const cls = this.classes.find(c => c.id === classId) || null;
    row.cls = cls;
    row.picked = !!cls;
    if (cls) {
      for (const s of this.selects) {
        if (s.row !== row && !s.row.cls && s.row.task.path === row.task.path) {
          s.row.cls = cls; s.row.picked = true; s.sel.value = cls.id;
        }
      }
    }
    this._refresh();
  }

  _renderChanged(parent) {
    this._section(parent, `Changed in the note (${this.plan.changed.length})`);
    for (const row of this.plan.changed) {
      const box = parent.createDiv('hc-vt-item');
      box.createDiv({ cls: 'hc-vt-title', text: row.item.title });
      box.createDiv({ cls: 'hc-vt-meta', text: `${classLabel(row.cls)} · ${row.task.path}` });
      for (const f of row.fields) {
        const el = box.createDiv('hc-vt-row hc-vt-field');
        this._check(el, f.checked, v => { f.checked = v; });
        const main = el.createDiv('hc-vt-main');
        main.createDiv({ text: `${VT_FIELD_LABELS[f.field]}: ${vaultFieldText(f.field, f.from)} → ${vaultFieldText(f.field, f.to)}` });
        if (f.conflict) main.createDiv({ cls: 'hc-vt-meta hc-vt-conflict', text: 'Changed in Hold Course too. Hold Course\'s is kept unless you tick this.' });
      }
    }
  }

  _renderGone(parent) {
    this._section(parent, `No longer found (${this.plan.gone.length})`);
    parent.createDiv({ cls: 'hc-vt-meta', text: 'Kept in Hold Course unless ticked. Ticking one removes it from Hold Course.' });
    const offers = this.plan.new;
    for (const row of this.plan.gone) {
      const el = parent.createDiv('hc-vt-row');
      const cb = this._check(el, row.checked, v => { row.checked = v; });
      row.cb = cb;
      const main = el.createDiv('hc-vt-main');
      main.createDiv({ cls: 'hc-vt-title', text: row.item.title });
      const where = (row.item.source && row.item.source.path) || '';
      main.createDiv({ cls: 'hc-vt-meta', text: `${classLabel(row.cls)} · ${row.reason === 'cancelled' ? 'cancelled in ' : 'was in '}${where}` });
      if (row.reason !== 'missing' || !offers.length) continue;
      // Same task? Lines from the same note first.
      const sel = el.createEl('select', { cls: 'dropdown hc-vt-same' });
      sel.createEl('option', { text: 'Same task as…', value: '' }).value = '';
      const order = [...offers.keys()].sort((a, b) => (offers[b].task.path === where) - (offers[a].task.path === where));
      for (const i of order) {
        const t = offers[i].task;
        sel.createEl('option', { text: t.path === where ? t.parsed.title : `${t.parsed.title} (${t.path})`, value: String(i) }).value = String(i);
      }
      sel.value = '';
      sel.addEventListener('change', () => {
        const prev = row.sameAs;
        row.sameAs = sel.value === '' ? null : offers[Number(sel.value)];
        if (prev && prev.el) prev.el.removeClass('hc-vt-row--taken');
        if (row.sameAs) {
          // One new line can match only one item.
          for (const other of this.plan.gone) if (other !== row && other.sameAs === row.sameAs) { other.sameAs = null; if (other.sameSel) other.sameSel.value = ''; if (other.cb) other.cb.disabled = false; }
          if (row.sameAs.el) row.sameAs.el.addClass('hc-vt-row--taken');
          row.checked = false; cb.checked = false;
        }
        cb.disabled = !!row.sameAs;
        this._refresh();
      });
      row.sameSel = sel;
    }
  }

  // Ticked new rows still waiting for a class (not those matched by Same task?).
  _needClass() {
    const taken = new Set(this.plan.gone.filter(g => g.sameAs).map(g => g.sameAs));
    return this.plan.new.filter(r => r.checked && !r.cls && !taken.has(r));
  }

  _refresh() {
    if (!this.hintEl) return;
    const need = this._needClass().length;
    this.hintEl.setText(need
      ? `Choose a class for ${need === 1 ? 'the ticked task' : need + ' ticked tasks'} without one, or untick ${need === 1 ? 'it' : 'them'}.`
      : '');
    if (this.okBtn) this.okBtn.disabled = need > 0;
  }

  onClose() { this.contentEl.empty(); }
}

class VaultLinkSuggestModal extends FuzzySuggestModal {
  constructor(app, onChoose) {
    super(app);
    this.onChoose = onChoose;
    this.setPlaceholder('Type to search vault files…');
  }

  getItems() {
    return this.app.vault.getFiles();
  }

  getItemText(file) {
    return file.path;
  }

  onChooseItem(file, evt) {
    this.onChoose(file.path);
  }
}

// ─── Resource picker suggester ───────────────────────────────────────────────

class ResourcePickSuggestModal extends FuzzySuggestModal {
  constructor(app, resources, onChoose, onQuickAdd) {
    super(app);
    this.resources = resources;
    this.onChoose = onChoose;
    this.onQuickAdd = onQuickAdd;
    this.setPlaceholder('Type to search library resources…');
  }

  onOpen() {
    super.onOpen();
    const footer = this.modalEl.createDiv('hc-suggest-footer');
    const addBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--sm', text: '+ Quick add to Library' });
    addBtn.addEventListener('click', () => {
      const titleHint = this.inputEl?.value?.trim() || '';
      this.close();
      this.onQuickAdd(titleHint);
    });
  }

  getItems() { return this.resources; }

  getItemText(resource) {
    return resource.author ? `${resource.title} — ${resource.author}` : resource.title;
  }

  onChooseItem(resource) { this.onChoose(resource); }
}

// ─── Search modal (1.18.0) ────────────────────────────────────────────────────
// Search over buildSearchItems(), words as typed: every word must appear in
// the title, in any order, part of a word allowed (Obsidian's simple search,
// as in its vault search). Fuzzy matching was dropped (user, 2026-12-10):
// "calhoun" matched "Histori-cal … Geograp-h-ical … Backgr-oun-d". A class
// and its lectures are also found by the class's professor. Matches in the
// current semester (and groups) come first, then the rest; within each,
// classes first, then best match. Up to 100 shown. Each row
// shows the title, with the matched words marked, and a line saying what and
// where it is. An empty box lists the current semester's items first.
function searchItemText(item) {
  return item.prof ? `${item.title} ${item.prof}` : item.title;
}

function searchItems(items, query, limit = 100) {
  const q = String(query || '').trim();
  if (!q) return items.slice(0, limit).map(item => ({ item, match: { score: 0, matches: [] } }));
  const test = prepareSimpleSearch(q);
  const found = [];
  items.forEach((item, i) => {
    const match = test(searchItemText(item));
    if (match) found.push({ item, match, i });
  });
  // Title hits rank by match score. Items found only by the professor (a
  // class's lectures) have no score worth comparing, so they go after the
  // title hits, by date (undated last), then in list order.
  const isClass = it => (it.kind === 'class' ? 1 : 0);
  for (const f of found) f.inTitle = (f.match.matches || []).some(([s]) => s < f.item.title.length) ? 1 : 0;
  const byDate = (a, b) => ((a.item.date || '9999') < (b.item.date || '9999') ? -1 : (a.item.date || '9999') > (b.item.date || '9999') ? 1 : 0);
  found.sort((a, b) => (b.item.current - a.item.current) || (isClass(b.item) - isClass(a.item))
    || (b.inTitle - a.inTitle)
    || (a.inTitle ? b.match.score - a.match.score : byDate(a, b)) || (a.i - b.i));
  return found.slice(0, limit).map(({ item, match }) => ({ item, match }));
}

class SearchSuggestModal extends SuggestModal {
  constructor(app, items, onChoose, settings) {
    super(app);
    this.settings = settings;
    this.items = items;
    this.onChoose = onChoose;
    this.limit = 100;
    this.emptyStateText = 'No matches.';
    this.setPlaceholder('Search classes, lectures, assignments, exams, Library, groups…');
    this.modalEl.addClass('hc-search-modal');
  }

  getSuggestions(query) { return searchItems(this.items, query, this.limit); }

  renderSuggestion(result, el) {
    el.addClass('hc-search-result');
    const titleEl = el.createDiv('hc-search-title');
    // Mark only what falls in the title; a professor match shows on the line below.
    const len = result.item.title.length;
    const inTitle = (result.match.matches || []).filter(([s, e]) => e <= len);
    renderMatches(titleEl, result.item.title, inTitle);
    const kindIcon = typeIconsOn(this.settings) ? itemKindIcon(result.item, this.settings) : null;
    if (kindIcon) {
      // Icon first, then the rest of the line (class · semester · date).
      const metaEl = el.createDiv('hc-search-meta hc-search-meta--icon');
      setKindIcon(metaEl.createSpan({ cls: 'hc-search-kind-icon' }), kindIcon);
      const rest = searchItemMeta(result.item, true);
      if (rest) metaEl.createSpan({ text: rest });
    } else {
      el.createDiv({ cls: 'hc-search-meta', text: searchItemMeta(result.item) });
    }
  }

  onChooseSuggestion(result) { this.onChoose(result.item); }
}

// ─── Quick-add resource modal ─────────────────────────────────────────────────

class QuickAddResourceModal extends Modal {
  constructor(app, plugin, semesterId, classId, titleHint, onAdd) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classId = classId;
    this.title = titleHint;
    this.onAdd = onAdd;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Quick add to Library' });
    contentEl.createDiv({
      cls: 'hc-modal-body',
      text: 'Creates a minimal resource tagged to this class. Add details in Library later.',
    });

    new Setting(contentEl).setName('Title').addText(text => {
      text.setValue(this.title).onChange(v => this.title = v);
      text.inputEl.focus();
      text.inputEl.addEventListener('keydown', e => { if (e.key === 'Enter') this._save(); });
    });

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const addBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Add to Library' });
    addBtn.addEventListener('click', () => this._save());
  }

  _save() {
    if (!this.title.trim()) { new Notice('Title is required.'); return; }
    const resource = this.plugin.addResource(this.semesterId, {
      title: this.title.trim(),
      author: '',
      type: '',
      classIds: [this.classId],
      status: 'unread',
      vaultLink: '',
      url: '',
    });
    this.onAdd(resource);
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

// ─── Resource modals ──────────────────────────────────────────────────────────

// Bulk add resources (2026-10-29), format-neutral: what happens to each parsed
// row. action: 'new' (add), 'check' (add, but a similar title exists),
// 'tag' (already in the Library: add the chosen classes to it), 'skip'
// (reason 'have': already tagged to every chosen class; 'repeat': earlier in
// the same paste). key identifies a row across re-parses (for its checkbox).
function bulkResourcePlan(rows, resources, classIds) {
  const picked = classIds || [];
  const earlier = [];
  return rows.map(row => {
    const key = normalizeResourceText(row.title) + '|' + normalizeResourceText(row.author);
    const out = { ...row, key, match: null };
    const repeat = findResourceMatch(earlier, row.title, row.author);
    earlier.push(row);
    if (repeat && repeat.kind === 'exact') return { ...out, action: 'skip', reason: 'repeat' };
    const m = findResourceMatch(resources, row.title, row.author);
    if (m && m.kind === 'exact') {
      const has = m.resource.classIds || [];
      const missing = picked.filter(id => !has.includes(id));
      return missing.length
        ? { ...out, match: m.resource, action: 'tag', addClassIds: missing }
        : { ...out, match: m.resource, action: 'skip', reason: 'have' };
    }
    if (m) return { ...out, match: m.resource, action: 'check' };
    return { ...out, action: 'new' };
  });
}

class BulkAddResourcesModal extends Modal {
  constructor(app, plugin, semesterId, classes, preselectClassId, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classes = classes || [];
    this.onSave = onSave;
    this.text = '';
    this.unticked = new Set();
    this.plan = [];
    this.formData = {
      type: 'Book',
      role: '',
      classIds: preselectClassId && this.classes.some(c => c.id === preselectClassId) ? [preselectClassId] : [],
      onClassesChange: () => this._refresh(),
    };
  }

  _semResources() {
    const sem = this.plugin.data.semesters.find(s => s.id === this.semesterId);
    return (sem && sem.resources) || [];
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    // Same frame as Add/Edit resource (620px, 90vw on narrow screens): widening
    // contentEl instead ran the dialog off its frame.
    this.modalEl.addClass('hc-resource-modal-frame');
    contentEl.addClass('hc-modal');
    contentEl.addClass('hc-bulk-modal');
    contentEl.addClass('hc-bulk-resource-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Bulk add resources' });

    contentEl.createDiv({
      cls: 'hc-bulk-hint',
      text: 'One resource per line, as "Title by Author". A tab between title and author works too, for two columns copied from a spreadsheet. Add the other details later with Edit.',
    });

    this.textarea = contentEl.createEl('textarea', { cls: 'hc-bulk-textarea' });
    this.textarea.setAttribute('placeholder', 'Grasping God\'s Word by J. Scott Duvall and J. Daniel Hays\nThe Blue Parakeet by Scot McKnight\nHow to Read the Bible Book by Book by Gordon D. Fee and Douglas Stuart');
    this.textarea.setAttribute('rows', '8');
    this.textarea.addEventListener('input', () => { this.text = this.textarea.value; this._refresh(); });

    addResourceClassesSetting(contentEl, this.classes, this.formData);
    addResourceRoleSetting(contentEl, this.formData);
    addResourceTypeSetting(contentEl, this.formData);

    this.summaryEl = contentEl.createDiv('hc-bulk-summary');
    contentEl.createDiv({
      cls: 'hc-bulk-warning',
      text: 'Check every row before adding: a pasted line break splits one entry into two, and this can\'t be undone in bulk. Untick a row to leave it out.',
    });
    this.previewEl = contentEl.createDiv('hc-bulk-preview');

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    this.saveBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--primary', text: 'Add resources' });
    this.saveBtn.addEventListener('click', () => this._save());

    this._refresh();
    this.textarea.focus();
  }

  _codes(ids) {
    return this.classes.filter(c => (ids || []).includes(c.id)).map(c => classLabel(c)).join(', ');
  }

  _refresh() {
    if (!this.previewEl) return;
    const { rows } = parseBulkResources(this.text);
    this.plan = bulkResourcePlan(rows, this._semResources(), this.formData.classIds);

    this.summaryEl.empty();
    this.previewEl.empty();

    if (this.plan.length === 0) {
      this.summaryEl.setText(this.text.trim() ? 'No resources found.' : 'Paste a reading list above to preview.');
      this.saveBtn.setText('Add resources');
      this.saveBtn.disabled = true;
      return;
    }

    for (const p of this.plan) {
      const el = this.previewEl.createDiv('hc-bulk-row hc-bulk-res-row');
      if (p.action === 'skip') {
        el.addClass('hc-bulk-row--skip');
        el.createSpan({ cls: 'hc-bulk-res-check' });
      } else {
        const cb = el.createEl('input', { cls: 'hc-bulk-res-check', type: 'checkbox' });
        cb.checked = !this.unticked.has(p.key);
        cb.addEventListener('change', () => {
          if (cb.checked) this.unticked.delete(p.key); else this.unticked.add(p.key);
          this._refreshCounts();
        });
      }
      const text = el.createDiv('hc-bulk-res-text');
      text.createDiv({ cls: 'hc-bulk-row-title', text: p.title });
      text.createDiv({
        cls: 'hc-bulk-res-author' + (p.author ? '' : ' hc-bulk-res-author--none'),
        text: p.author || 'No author',
      });
      let note = '';
      if (p.action === 'new') note = 'New';
      else if (p.action === 'tag') note = `In Library: tag to ${this._codes(p.addClassIds)}`;
      else if (p.action === 'check') note = `Check: like "${p.match.title}"${p.match.author ? ' by ' + p.match.author : ''}`;
      else if (p.reason === 'have') note = 'Already in Library';
      else note = 'Repeated above';
      el.createDiv({ cls: `hc-bulk-res-note hc-bulk-res-note--${p.action}`, text: note });
    }
    this._refreshCounts();
  }

  _ticked() {
    return this.plan.filter(p => p.action !== 'skip' && !this.unticked.has(p.key));
  }

  _refreshCounts() {
    const ticked = this._ticked();
    const add = ticked.filter(p => p.action === 'new' || p.action === 'check').length;
    const tag = ticked.filter(p => p.action === 'tag').length;
    const check = ticked.filter(p => p.action === 'check').length;
    const skip = this.plan.filter(p => p.action === 'skip').length;
    const parts = [`${add} to add`];
    if (tag) parts.push(`${tag} already in Library, to tag`);
    if (check) parts.push(`${check} to check`);
    if (skip) parts.push(`${skip} skipped`);
    this.summaryEl.setText(parts.join(' · '));

    const s = n => (n === 1 ? '' : 's');
    let label = 'Add resources';
    if (add && tag) label = `Add ${add}, tag ${tag}`;
    else if (add) label = `Add ${add} resource${s(add)}`;
    else if (tag) label = `Tag ${tag} resource${s(tag)}`;
    this.saveBtn.setText(label);
    this.saveBtn.disabled = !(add || tag);
  }

  _save() {
    const ticked = this._ticked();
    if (!ticked.length) { new Notice('Nothing to add.'); return; }
    let added = 0, tagged = 0;
    for (const p of ticked) {
      if (p.action === 'tag') {
        p.match.classIds = [...(p.match.classIds || []), ...p.addClassIds.filter(id => !(p.match.classIds || []).includes(id))];
        tagged++;
      } else {
        this.plugin.addResource(this.semesterId, {
          title: p.title,
          author: p.author,
          type: this.formData.type,
          role: this.formData.role,
          classIds: [...this.formData.classIds],
          status: 'unread',
          vaultLink: '',
          url: '',
        });
        added++;
      }
    }
    const s = n => (n === 1 ? '' : 's');
    const parts = [];
    if (added) parts.push(`Added ${added} resource${s(added)}`);
    if (tagged) parts.push(`tagged ${tagged} already in your Library`);
    new Notice(parts.join(', ') + '.');
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class AddResourceModal extends Modal {
  constructor(app, plugin, semesterId, classes, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classes = classes;
    this.onSave = onSave;
    this.formData = { title: '', author: '', type: '', role: '', reminder: '', classIds: [], status: 'unread', myCopy: '', vaultLink: '', url: '' };
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    this.modalEl.addClass('hc-resource-modal-frame');
    contentEl.addClass('hc-modal');
    contentEl.addClass('hc-resource-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Add resource' });

    new Setting(contentEl).setName('Title').addText(text => {
      text.setPlaceholder('The Jewish Study Bible').onChange(v => { this.formData.title = v; this._clearDuplicate(); });
      text.inputEl.addEventListener('blur', () => this._checkDuplicate());
      text.inputEl.focus();
    });

    new Setting(contentEl).setName('Author').addText(text => {
      text.setPlaceholder('Author name').onChange(v => { this.formData.author = v; this._clearDuplicate(); });
      text.inputEl.addEventListener('blur', () => this._checkDuplicate());
    });

    // 2026-10-29: the same match rule as bulk add (findResourceMatch).
    this.dupEl = contentEl.createDiv('hc-resource-dup');

    addResourceTypeSetting(contentEl, this.formData);
    addResourceRoleSetting(contentEl, this.formData); // #44 C
    addResourceReminderSetting(contentEl, this.formData);

    new Setting(contentEl).setName('Status').addDropdown(drop => {
      drop.addOption('unread', 'Unread');
      drop.addOption('in-progress', 'In Progress');
      drop.addOption('done', 'Done');
      drop.setValue(this.formData.status);
      drop.onChange(v => this.formData.status = v);
    });

    addResourceClassesSetting(contentEl, this.classes, this.formData);
    addMyCopySetting(this.app, this.plugin, contentEl, this.formData);

    const addVaultLinkSetting = new Setting(contentEl).setName('Vault link');
    const renderAddVaultLinkField = () => {
      addVaultLinkSetting.controlEl.empty();
      const path = this.formData.vaultLink || '';

      if (path) {
        // #8: read-only once set, matching the other vault-link fields
        // (Resource detail, Lecture Notes, Assignment Linked Note) —
        // typing over a filename-only display would silently save a
        // folder-less path. Browse/Remove are the only way to change it.
        addVaultLinkSetting.controlEl.createDiv({ cls: 'hc-assign-link-display', text: path.split('/').pop() });
      } else {
        const input = addVaultLinkSetting.controlEl.createEl('input', { type: 'text' });
        input.placeholder = 'path/to/file.md';
        input.value = path;
        input.addEventListener('input', () => { this.formData.vaultLink = input.value; });
      }

      const browseBtn = addVaultLinkSetting.controlEl.createEl('button', { text: 'Browse' });
      browseBtn.addEventListener('click', () => {
        new VaultLinkSuggestModal(this.app, (selectedPath) => {
          this.formData.vaultLink = selectedPath;
          renderAddVaultLinkField();
        }).open();
      });

      if (path) {
        const removeBtn = addVaultLinkSetting.controlEl.createEl('button', { text: 'Remove' });
        removeBtn.addEventListener('click', () => {
          this.formData.vaultLink = '';
          renderAddVaultLinkField();
        });
      }
    };
    renderAddVaultLinkField();

    new Setting(contentEl).setName('URL').addText(text => {
      text.setPlaceholder('https://…').onChange(v => this.formData.url = v);
      urlInput(text.inputEl);
    });

    this._renderFooter(contentEl, 'Add resource', () => this._save());
  }

  _semResources() {
    const sem = this.plugin.data.semesters.find(s => s.id === this.semesterId);
    return (sem && sem.resources) || [];
  }

  // Checked when Title or Author loses focus, not per keystroke: mid-typing,
  // "The " matched the start of every "The …" title as similar, and the button-less
  // "similar" note showed before the full title could match exactly. Typing
  // again clears a stale note.
  _clearDuplicate() { if (this.dupEl) this.dupEl.empty(); this._dupKey = null; }

  _checkDuplicate() {
    const el = this.dupEl;
    if (!el) return;
    const match = findResourceMatch(this._semResources(), this.formData.title, this.formData.author);
    // Same result as shown: leave it, so a blur from clicking "Use that one"
    // doesn't replace the button mid-click.
    const key = match ? `${match.kind}:${match.resource.id}` : '';
    if (key === this._dupKey && (key === '' || el.hasChildNodes())) return;
    this._dupKey = key;
    el.empty();
    if (!match) return;
    const r = match.resource;
    const name = r.author ? `"${r.title}" by ${r.author}` : `"${r.title}"`;
    if (match.kind === 'possible') {
      el.createSpan({ text: `A similar title is already in your Library: ${name}.` });
      return;
    }
    el.createSpan({ text: `Already in your Library: ${name}. Adding it makes a second entry. ` });
    const useBtn = el.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Use that one', type: 'button' });
    useBtn.addEventListener('click', () => {
      const add = this.formData.classIds.filter(id => !(r.classIds || []).includes(id));
      if (add.length) r.classIds = [...(r.classIds || []), ...add];
      const codes = this.classes.filter(c => add.includes(c.id)).map(c => classLabel(c));
      new Notice(codes.length ? `Tagged "${r.title}" to ${codes.join(', ')}.` : `"${r.title}" is already in your Library.`);
      this.onSave();
      this.close();
    });
  }

  _save() {
    if (!this.formData.title.trim()) { new Notice('Title is required.'); return; }
    this.plugin.addResource(this.semesterId, this.formData);
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class EditResourceModal extends Modal {
  constructor(app, plugin, semesterId, classes, resource, onSave) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.classes = classes;
    this.resource = resource;
    this.onSave = onSave;
    this.formData = {
      title: resource.title || '',
      author: resource.author || '',
      type: resource.type || '',
      role: resource.role || '',
      reminder: resource.reminder || '',
      classIds: [...(resource.classIds || [])],
      status: resource.status || 'unread',
      myCopy: resource.myCopy || '',
      vaultLink: resource.vaultLink || '',
      url: resource.url || '',
    };
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this._makeDraggable(this);
    this.modalEl.addClass('hc-resource-modal-frame');
    contentEl.addClass('hc-modal');
    contentEl.addClass('hc-resource-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Edit resource' });

    new Setting(contentEl).setName('Title').addText(text => {
      text.setValue(this.formData.title).onChange(v => this.formData.title = v);
      text.inputEl.focus();
    });

    new Setting(contentEl).setName('Author').addText(text => {
      text.setValue(this.formData.author).onChange(v => this.formData.author = v);
    });

    addResourceTypeSetting(contentEl, this.formData);
    addResourceRoleSetting(contentEl, this.formData); // #44 C
    addResourceReminderSetting(contentEl, this.formData);

    new Setting(contentEl).setName('Status').addDropdown(drop => {
      drop.addOption('unread', 'Unread');
      drop.addOption('in-progress', 'In Progress');
      drop.addOption('done', 'Done');
      drop.setValue(this.formData.status);
      drop.onChange(v => this.formData.status = v);
    });

    addResourceClassesSetting(contentEl, this.classes, this.formData);
    addMyCopySetting(this.app, this.plugin, contentEl, this.formData);

    const editVaultLinkSetting = new Setting(contentEl).setName('Vault link');
    const renderEditVaultLinkField = () => {
      editVaultLinkSetting.controlEl.empty();
      const path = this.formData.vaultLink || '';

      if (path) {
        // #8: read-only once set, matching the other vault-link fields
        // (Resource detail, Lecture Notes, Assignment Linked Note) —
        // typing over a filename-only display would silently save a
        // folder-less path. Browse/Remove are the only way to change it.
        editVaultLinkSetting.controlEl.createDiv({ cls: 'hc-assign-link-display', text: path.split('/').pop() });
      } else {
        const input = editVaultLinkSetting.controlEl.createEl('input', { type: 'text' });
        input.placeholder = 'path/to/file.md';
        input.value = path;
        input.addEventListener('input', () => { this.formData.vaultLink = input.value; });
      }

      const browseBtn = editVaultLinkSetting.controlEl.createEl('button', { text: 'Browse' });
      browseBtn.addEventListener('click', () => {
        new VaultLinkSuggestModal(this.app, (selectedPath) => {
          this.formData.vaultLink = selectedPath;
          renderEditVaultLinkField();
        }).open();
      });

      if (path) {
        const removeBtn = editVaultLinkSetting.controlEl.createEl('button', { text: 'Remove' });
        removeBtn.addEventListener('click', () => {
          this.formData.vaultLink = '';
          renderEditVaultLinkField();
        });
      }
    };
    renderEditVaultLinkField();

    new Setting(contentEl).setName('URL').addText(text => {
      text.setValue(this.formData.url).setPlaceholder('https://…').onChange(v => this.formData.url = v);
      urlInput(text.inputEl);
    });

    this._renderFooter(contentEl, 'Save changes', () => this._save());
  }

  _save() {
    if (!this.formData.title.trim()) { new Notice('Title is required.'); return; }
    this.plugin.updateResource(this.semesterId, this.resource.id, {
      title: this.formData.title.trim(),
      author: this.formData.author.trim(),
      type: this.formData.type.trim(),
      role: this.formData.role,
      reminder: this.formData.reminder,
      classIds: this.formData.classIds,
      status: this.formData.status,
      myCopy: this.formData.myCopy,
      vaultLink: this.formData.vaultLink.trim(),
      url: this.formData.url.trim(),
    });
    this.onSave();
    this.close();
  }

  onClose() { this.contentEl.empty(); }
}

class DeleteResourceModal extends Modal {
  constructor(app, plugin, semesterId, resource, onDelete) {
    super(app);
    this.plugin = plugin;
    this.semesterId = semesterId;
    this.resource = resource;
    this.onDelete = onDelete;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('hc-modal');
    contentEl.createEl('h2', { cls: 'hc-modal-title', text: 'Delete resource' });
    // #51: name the readings that lose their book, from the same list
    // deleteResource() clears. Sentence appears only when the count is above
    // zero, same as the Delete class dialog (#48).
    const refCount = this.plugin._resourceBookRefs(this.semesterId, this.resource.id).length;
    const parts = [`Delete "${this.resource.title}"?`];
    if (refCount) {
      parts.push(`It's the linked book for ${refCount} ${refCount === 1 ? 'reading' : 'readings'}. ${refCount === 1 ? 'That reading stays' : 'Those readings stay'}, without a linked book.`);
    }
    parts.push('This cannot be undone.');
    contentEl.createEl('p', { cls: 'hc-modal-body', text: parts.join(' ') });

    const footer = contentEl.createDiv('hc-modal-footer');
    const cancelBtn = footer.createEl('button', { cls: 'hc-btn', text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());
    const deleteBtn = footer.createEl('button', { cls: 'hc-btn hc-btn--danger', text: 'Delete resource' });
    deleteBtn.addEventListener('click', () => {
      this.plugin.deleteResource(this.semesterId, this.resource.id);
      this.onDelete();
      this.close();
    });
  }

  onClose() { this.contentEl.empty(); }
}

// ─── Today Sidebar View ───────────────────────────────────────────────────────

class HoldCourseTodayView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType()    { return TODAY_VIEW_TYPE; }
  getDisplayText() { return 'Hold Course — Today'; }
  getIcon()        { return 'calendar-clock'; }

  async onOpen()  {
    // 1.17.1: on a 1.16.0 phone the sidebar has its own document.
    this.plugin.applyEinkClass();
    this.plugin.applyUiScale();
    this.render();
    // Re-render when the date rolls over so Today/Tomorrow stay truthful overnight
    this.registerInterval(window.setInterval(() => {
      if (this._renderedISO && this._renderedISO !== getTodayISO()) this.render();
    }, 60 * 1000));
  }
  async onClose() { this.contentEl.empty(); }

  render() {
    this._renderedISO = getTodayISO();
    const { contentEl } = this;
    contentEl.empty();

    const root = contentEl.createDiv('hc-today-root');

    const sem = this.plugin.getCurrentSemester();
    // #75: groups don't belong to a semester, so their meetings still show.
    if (!sem && !(this.plugin.data.groups || []).length) {
      root.createDiv({ cls: 'hc-today-empty', text: 'Nothing scheduled.' });
      return;
    }

    const todayISO    = getTodayISO();
    const tomorrowISO = addDaysISO(todayISO, 1);

    this._renderSection(root, sem, todayISO, 'Today');
    this._renderSection(root, sem, tomorrowISO, 'Tomorrow');
  }

  _renderSection(root, sem, dateISO, label) {
    const items = getDayItems(this.plugin, sem, dateISO, null);

    const section = root.createDiv('hc-today-section');
    section.createDiv({ cls: 'hc-today-section-label', text: label });

    if (items.length === 0) {
      section.createDiv({ cls: 'hc-today-empty-msg', text: `Nothing ${label === 'Today' ? 'today' : 'tomorrow'}.` });
      return;
    }

    const { untimed, timed } = orderDayItems(items);

    // Band labels only earn their place when there's an actual split to
    // announce — a single unadorned list otherwise, no header hanging over
    // a one-item section.
    // #75: a meeting with no time isn't due, so it goes above that label.
    const allDayMeetings = untimed.filter(i => i.kind === 'meeting');
    const dueItems = untimed.filter(i => i.kind !== 'meeting');
    const showBandLabels = dueItems.length > 0 && (timed.length > 0 || allDayMeetings.length > 0);
    const open = (item) => this.plugin.openItem(item);
    for (const item of allDayMeetings) renderTodayItem(section, item, open);

    if (showBandLabels) {
      addStatusIcon(section.createDiv({
        cls: 'hc-today-band-label',
        text: label === 'Today' ? 'Due today' : 'Due tomorrow',
      }), label === 'Today' ? 'today' : 'soon');
    }
    const opts = { settings: this.plugin.data.settings };
    for (const item of dueItems) renderTodayItem(section, item, open, opts);
    for (const item of timed)    renderTodayItem(section, item, open, opts);
  }
}

// Shared Linked Note field for the assignment Add/Edit modals — same
// read-only-once-linked shape as the detail screen's version (#8), reused
// rather than re-implemented so both places can only ever drift out of
// sync in one spot, not two. Attached to AddAssignmentModal and
// EditAssignmentModal below. Reads/writes this.formData.linkedNote; the
// caller's _save() is responsible for actually persisting it.
// First version wrapped this in three nested divs (mirroring the detail
// screen's markup), which broke inside a modal's Setting row — those
// wrapper divs don't get the flex-grow/shrink treatment their un-wrapped
// children need, so a long filename overflowed the modal and a short one
// stayed collapsed instead of matching the row's width. Rebuilt to match
// AddResourceModal's already-working Vault Link field instead: elements
// live directly under setting.controlEl, no wrappers, same as that field.
function _renderLinkedNoteField(container) {
  const setting = new Setting(container).setName('Linked note');
  setting.settingEl.addClass('hc-linked-note-setting');

  const renderNoteField = () => {
    setting.controlEl.empty();
    const path = this.formData.linkedNote || '';

    if (path) {
      setting.controlEl.createDiv({ cls: 'hc-assign-link-display', text: path.split('/').pop() });
    } else {
      const noteInput = setting.controlEl.createEl('input', { cls: 'hc-assign-link-input', type: 'text' });
      noteInput.placeholder = 'path/to/note.md';
      noteInput.value = path;
      noteInput.addEventListener('blur', () => {
        this.formData.linkedNote = noteInput.value.trim();
      });
    }

    const browseBtn = setting.controlEl.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Browse', type: 'button' });
    browseBtn.addEventListener('click', () => {
      new VaultLinkSuggestModal(this.app, (selectedPath) => {
        this.formData.linkedNote = selectedPath;
        renderNoteField();
      }).open();
    });

    if (path) {
      const removeBtn = setting.controlEl.createEl('button', { cls: 'hc-btn hc-btn--sm', text: 'Remove', type: 'button' });
      removeBtn.addEventListener('click', () => {
        this.formData.linkedNote = '';
        renderNoteField();
      });
    }
  };
  renderNoteField();
}

// ─── Shared modal behaviours — attach after all class definitions ─────────────

const DRAGGABLE_MODALS = [
  AddSemesterModal, EditSemesterModal, AddClassModal, EditClassModal,
  AddLectureModal, EditLectureModal, BulkAddLecturesModal, EditLecturesModal,
  AddAssignmentModal, BulkAddAssignmentsModal, EditAssignmentModal,
  ReadingPaceSetupModal, ReadingPaceLogModal, WritingGoalModal,
  AddExamModal, EditExamModal, GroupModal, GroupMeetingModal, RecurringAssignmentModal,
  QuickAddResourceModal, AddResourceModal, EditResourceModal, BulkAddResourcesModal,
];
for (const Cls of DRAGGABLE_MODALS) {
  Cls.prototype._makeDraggable = _makeDraggable;
}

AddSemesterModal.prototype._renderFooter    = _renderFooter;
EditSemesterModal.prototype._renderFooter   = _renderFooter;
AddClassModal.prototype._renderFooter       = _renderFooter;
EditClassModal.prototype._renderFooter      = _renderFooter;
AddLectureModal.prototype._renderFooter     = _renderFooter;
EditLectureModal.prototype._renderFooter    = _renderFooter;
AddAssignmentModal.prototype._renderFooter  = _renderFooter;
EditAssignmentModal.prototype._renderFooter = _renderFooter;
AddAssignmentModal.prototype._renderLinkedNoteField  = _renderLinkedNoteField;
EditAssignmentModal.prototype._renderLinkedNoteField = _renderLinkedNoteField;
ReadingPaceSetupModal.prototype._renderFooter = _renderFooter;
ReadingPaceLogModal.prototype._renderFooter   = _renderFooter;
WritingGoalModal.prototype._renderFooter      = _renderFooter;
AddExamModal.prototype._renderFooter        = _renderFooter;
EditExamModal.prototype._renderFooter       = _renderFooter;
AddResourceModal.prototype._renderFooter    = _renderFooter;
EditResourceModal.prototype._renderFooter   = _renderFooter;
GroupModal.prototype._renderFooter          = _renderFooter;
GroupMeetingModal.prototype._renderFooter   = _renderFooter;
RecurringAssignmentModal.prototype._renderFooter = _renderFooter;

// ─── Export ───────────────────────────────────────────────────────────────────

module.exports = HoldCoursePlugin;

/* nosourcemap */