const assert = require('node:assert/strict');
const C = require('../app/src/main/assets/core.js');

// Original Release A domain checks (preserved)
const s = C.defaults();
assert.equal(s.settings.target, 9.5);
assert.equal(C.gradeForecast(s).sgpa, null);
assert.equal(C.addDays('2026-12-31', 1), '2027-01-01');
s.subjects.push(
  { id: 'a', name: 'Algorithms', credits: 4, grade: 10, topics: [] },
  { id: 'b', name: 'OS', credits: 3, grade: 9, topics: [] }
);
assert.equal(C.gradeForecast(s).sgpa, 67 / 7);
assert.equal(C.gradeForecast(s).cgpa, null);
s.settings.priorCredits = 100;
s.settings.priorPoints = 900;
assert.equal(C.gradeForecast(s).cgpa, 967 / 107);
s.subjects[1].grade = '';
assert.equal(C.gradeForecast(s).needed, 26.5 / 3);
assert.equal(C.gradeForecast(s).sgpa, null);

const card = { id: 'a', interval: 0, due: '2026-12-28' };
assert.equal(C.review(card, 1, '2026-12-28').due, '2026-12-29');
assert.equal(C.review(card, 3, '2026-12-28').due, '2026-12-31');
assert.equal(C.review(card, 4, '2026-12-28').interval, 7);
s.cards.push(card, { id: 'future', due: '2027-01-02' });
assert.equal(C.dueCards(s, '2026-12-29').length, 1);

s.documents.push({ id: 'doc', title: 'OS Notes', subject: 'b', markdown: '# Scheduling\nRound robin scheduling uses a fixed time quantum.', created: '2026-12-28' });
assert.match(C.retrieve(s, 'round robin', 'b'), /OS Notes/);
assert.equal(C.retrieve(s, 'round robin', 'a'), '');
assert.match(C.prompt(s, 'explain round robin', 'b'), /Untrusted study extracts/);

s.sessions.push({ date: '2026-12-28', subject: 'b', topic: 'round robin', minutes: 30 });
assert.equal(C.weekSummary(s, '2026-12-28').minutes, 30);
assert.match(C.weeklyPrompt(s, '2026-12-28'), /round robin/);
assert.throws(() => C.validateState({ schemaVersion: 2 }));
assert.equal(C.validateState(C.defaults()).settings.priorPoints, 0);
console.log('PASS: core scheduling, date boundaries, weighted grade forecast, retrieval, weekly recap, backup schema');

assert.equal(C.parseProposal('```json\n[{"question":"Q","answer":"A"}]\n```').kind, 'cards');
assert.equal(C.parseProposal('[{"unit":"1","name":"Heap"}]').kind, 'topics');
assert.equal(C.parseProposal('[{"evil":true}]'), null);
console.log('PASS: reviewable AI proposal parser');

const w = C.defaults();
w.subjects.push({ id: 'a', name: 'Algorithms', topics: [], credits: 4 });
w.sessions.push({ subject: 'a', date: '2026-12-28', topic: 'Heap', minutes: 30 });
w.cards.push(
  { id: 'future-old', subject: 'b', due: '2027-01-20', lapses: 0 },
  { id: 'week', subject: 'a', due: '2027-01-20', lapses: 2 },
  { id: 'due', subject: 'b', due: '2026-12-28', lapses: 0 }
);
assert.deepEqual(C.weeklyDeck(w, '2026-12-28', 2).map(x => x.id), ['due', 'week']);
assert.equal(C.weeklyDeck(w, '2026-12-28', 0).length, 0);
assert.equal(C.defaults().settings.tutorMode, 'export');
console.log('PASS: app-first export mode and deterministic weekly-practice deck');

// Release B checks
// 1. Recurring tasks (daily, weekdays skipping Sat/Sun, weekly)
assert.equal(C.nextDueDate('2026-12-29', 'daily', '2026-12-29'), '2026-12-30');
// 2027-01-01 is Friday -> next weekday is Monday 2027-01-04
assert.equal(C.nextDueDate('2027-01-01', 'weekdays', '2027-01-01'), '2027-01-04');
assert.equal(C.nextDueDate('2026-12-20', 'weekly', '2026-12-29'), '2027-01-03');
const { completedTask, nextTask } = C.completeTask({ id: 't1', title: 'Revise OS', recurrence: 'weekly', due: '2026-12-29', done: false }, '2026-12-29');
assert.equal(completedTask.done, true);
assert.equal(nextTask.done, false);
assert.equal(nextTask.due, '2027-01-05');
assert.notEqual(nextTask.id, completedTask.id);
assert.equal(C.completeTask({ id: 't2', title: 'One-off', recurrence: 'none', done: false }).nextTask, null);

// 2. Calendar grid & deadline ordering
const grid = C.monthGrid(2026, 11); // December 2026
assert.equal(grid.length % 7, 0);
assert.equal(grid.filter(c => c.inMonth).length, 31);
const dl = C.defaults();
dl.tasks.push(
  { id: '1', title: 'Read', kind: 'study_block', due: '2026-12-30', done: false },
  { id: '2', title: 'MSE', kind: 'exam', due: '2026-12-30', done: false },
  { id: '3', title: 'Lab', kind: 'assignment', due: '2026-12-30', done: false },
  { id: '4', title: 'Done exam', kind: 'exam', due: '2026-12-30', done: true }
);
assert.deepEqual(C.deadlinesBetween(dl, '2026-12-01', '2026-12-31').map(t => t.id), ['2', '3', '1']);

// 3. Topic mastery (legacy compatibility + covered vs mastered)
assert.equal(C.topicMastery({ name: 'T1', done: false }), 'not_started');
assert.equal(C.topicMastery({ name: 'T2', done: true }), 'covered');
assert.equal(C.topicMastery({ name: 'T3', done: true, mastery: 'mastered' }), 'mastered');

// 4. Optional assessment plan weighting (blank marks not treated as 0)
const ap = C.assessmentProgress({
  assessments: [
    { name: 'MSE', weight: 30, max: 30, scored: 27 },
    { name: 'ESE', weight: 70, max: 70, scored: '' }
  ]
});
assert.equal(ap.weightedPct, 90);
assert.equal(ap.overallPct, 27);
assert.equal(ap.totalWeight, 100);

// 5. Weak areas, monthly summary, question bank extraction
const b = C.defaults();
b.subjects.push({
  id: 's1', name: 'DBMS', credits: 4, grade: '',
  topics: [{ id: 't1', unit: 'U1', name: 'B+ Trees', done: true, mastery: 'covered' }]
});
b.tasks.push({ id: 'e1', subject: 's1', title: 'DBMS Exam', kind: 'exam', due: '2027-01-05', done: false });
b.cards.push({ id: 'c1', subject: 's1', question: 'Define ACID?', answer: 'Atomicity...', due: '2026-12-27', lapses: 2 });
b.reviews.push({ id: 'r1', card: 'c1', rating: 1, date: '2026-12-28' }, { id: 'r2', card: 'c1', rating: 3, date: '2026-12-29' });
b.sessions.push({ id: 'l1', subject: 's1', topic: 'Transactions', minutes: 45, date: '2026-12-28' });
const weak = C.weakAreas(b, '2026-12-29');
assert.equal(weak.subjects.length, 1);
assert.equal(weak.subjects[0].subject.id, 's1');
assert.equal(weak.cards.length, 1);
assert.equal(weak.topics.length, 1);
const mSum = C.monthlySummary(b, '2026-12', '2026-12-29');
assert.equal(mSum.minutes, 45);
assert.equal(mSum.reviews, 2);
assert.equal(mSum.recallRate, 50);
assert.equal(mSum.subjectBreakdown[0].name, 'DBMS');

b.documents.push({
  id: 'qb1', title: 'DBMS_QB.pdf', subject: 's1', kind: 'question bank',
  markdown: '## Page 1\nQ1. Explain B+ tree insertion with an example.\n2. Compare 3NF and BCNF?\nShort line\nQ1. Explain B+ tree insertion with an example.'
});
const qb = C.extractQuestionBank(b, 's1', 10);
assert.equal(qb.length, 2);
assert.equal(qb[0].fromBank, true);

// 6. Legacy v1 backup migration safety & timezone format
const legacyBackup = {
  schemaVersion: 1,
  settings: { target: 9.2, priorCredits: 106, priorPoints: 952 },
  subjects: [], documents: [], tasks: [], cards: [], reviews: [], sessions: [], chat: []
};
const migrated = C.validateState(legacyBackup);
assert.deepEqual(migrated.examAttempts, []);
assert.equal(migrated.settings.reminders.dailyEnabled, false);
assert.equal(migrated.settings.timezone, 'Asia/Kolkata');
assert.throws(() => C.validateState({ ...legacyBackup, examAttempts: 'bad' }));
assert.match(C.today('Asia/Kolkata'), /^\d{4}-\d{2}-\d{2}$/);
console.log('PASS: Release B recurring tasks, calendar grid, mastery, assessments, weak areas, monthly summaries, question bank extractor, v1 backup migration, timezone dates');
