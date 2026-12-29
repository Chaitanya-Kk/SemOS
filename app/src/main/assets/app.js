'use strict';
const C = StudyCore;
const $ = id => document.getElementById(id);
const N = window.Native;

let S = C.defaults();
let page = 'today';
let currentSubject = '';
let reviewId = '';
let revealed = false;
let pending = null;
let toastTimer;
let readOnly = false;
let weeklyQueue = null;
let weeklyTotal = 0;

// Release B view state
let calMonth = ''; // YYYY-MM
let calSelected = ''; // YYYY-MM-DD
let historyMode = 'week'; // 'week' | 'month'
let historyMonth = ''; // YYYY-MM
let examSession = null; // { subject, items, index, scores, timerMode, secondsLeft, intervalId, revealed, draft }

const esc = value => String(value ?? '').replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]));
const nowDate = () => C.today(S.settings?.timezone || '');
const subjectName = id => S.subjects.find(x => x.id === id)?.name || 'General';
const fmt = value => Number(value).toFixed(2);
const fmtTimer = sec => {
  const s = Math.max(0, Number(sec) || 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const btn = (label, action, id = '', klass = '') => `<button type="button" class="${klass}" data-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
const empty = (title, text) => `<div class="empty"><strong>${esc(title)}</strong>${esc(text)}</div>`;
const heading = (title, sub = '', extra = '') => `<div class="intro"><div class="row row-wrap"><h2>${esc(title)}</h2>${extra}</div>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;
const section = (label, extra = '') => `<div class="section"><h3>${esc(label)}</h3>${extra}</div>`;
const pill = (text, cls = '') => `<span class="pill ${cls}">${esc(text)}</span>`;
const pctClass = p => `w${Math.max(0, Math.min(100, Math.round((Number(p) || 0) / 10) * 10))}`;
const monthLabel = ym => {
  const [y, m] = ym.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 15));
};
const shiftMonth = (ym, delta) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 15);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 5000);
}

function save() {
  if (readOnly) { toast('Database recovery required; not saved.'); return false; }
  try {
    const raw = JSON.stringify(S);
    if (N) { const err = N.save(raw); if (err) throw Error(err); }
    else localStorage.setItem('semesteros', raw);
    return true;
  } catch (e) {
    toast('Not saved: ' + e.message);
    return false;
  }
}

function change(fn) {
  const previous = JSON.stringify(S);
  fn();
  if (!save()) { S = JSON.parse(previous); render(); return false; }
  render();
  return true;
}

function load() {
  try {
    const raw = N ? N.load() : localStorage.getItem('semesteros');
    if (raw) {
      const x = JSON.parse(raw);
      if (x.loadError) throw Error(x.loadError);
      S = C.validateState(x);
    }
  } catch (e) {
    readOnly = true;
    toast('Study data could not be read. Recovery required: ' + e.message);
  }
  const t = nowDate();
  calMonth = t.slice(0, 7);
  calSelected = t;
  historyMonth = t.slice(0, 7);
}

function getStatus() {
  try {
    return N ? JSON.parse(N.status()) : { localSupported: false, modelReady: false, hasKey: false, notifications: { supported: false, granted: false, enabled: false, needsPermission: false } };
  } catch {
    return { localSupported: false, modelReady: false, hasKey: false, notifications: { supported: false, granted: false, enabled: false, needsPermission: false } };
  }
}

function activeMode() {
  const m = S.settings.tutorMode;
  return m === 'local' && !getStatus().localSupported ? 'export' : (['local', 'cloud', 'export'].includes(m) ? m : 'export');
}

function stopExamTimer() {
  if (examSession?.intervalId) {
    clearInterval(examSession.intervalId);
    examSession.intervalId = null;
  }
}

function startExamTimer() {
  stopExamTimer();
  if (!examSession || examSession.timerMode === 'none') return;
  examSession.intervalId = setInterval(() => {
    if (!examSession || page !== 'recall') { stopExamTimer(); return; }
    if (examSession.secondsLeft > 0) {
      examSession.secondsLeft -= 1;
      const el = $('exam-timer');
      if (el) {
        el.textContent = fmtTimer(examSession.secondsLeft);
        el.parentElement?.classList.toggle('urgent', examSession.secondsLeft <= 30);
      }
      if (examSession.secondsLeft === 0) {
        toast('Time is up — reveal and self-score your attempt.');
      }
    }
  }, 1000);
}

function go(id) {
  stopExamTimer();
  weeklyQueue = null;
  weeklyTotal = 0;
  examSession = null;
  page = id;
  if (id !== 'subject') currentSubject = '';
  revealed = false;
  if (id === 'calendar' && !calMonth) {
    const t = nowDate();
    calMonth = t.slice(0, 7);
    calSelected = t;
  }
  if (id === 'history' && !historyMonth) historyMonth = nowDate().slice(0, 7);
  render();
  window.scrollTo(0, 0);
}

window.handleBack = function () {
  if ($('dialog').open) { closeModal(); return true; }
  if (page === 'subject') { go('subjects'); return true; }
  if (page === 'settings' || page === 'history') { go('progress'); return true; }
  if (page === 'calendar') { go('today'); return true; }
  if (page === 'recall' && (examSession || weeklyQueue !== null)) { go('recall'); return true; }
  return false;
};

function render() {
  const navMap = { subject: 'subjects', settings: 'progress', history: 'progress', calendar: 'today' };
  const activeTab = navMap[page] || page;
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.id === activeTab));
  const eye = $('semester-eyebrow');
  if (eye) eye.textContent = S.settings.semesterLabel || 'CURRENT SEMESTER';
  document.querySelector('.target').innerHTML = esc(fmt(S.settings.target)) + ' <small>TARGET</small>';
  const views = { today, subjects, subject, recall, tutor, progress, settings, calendar, history };
  $('main').innerHTML = (readOnly ? '<div class="panel note">Database load failed. Restore a valid backup in Progress → Settings; saving is disabled until recovery.</div>' : '') + (views[page] || today)();
}

const taskKindLabel = k => ({ exam: 'Exam', assignment: 'Assignment', study_block: 'Study block', task: 'Task' }[k || 'task'] || 'Task');
const taskKindCls = k => ({ exam: 'exam', assignment: 'warn', study_block: 'info', task: '' }[k || 'task'] || '');
const recLabel = r => ({ daily: 'Daily', weekdays: 'Weekdays', weekly: 'Weekly' }[r] || '');

function taskCard(t) {
  const tday = nowDate();
  const overdue = t.due && t.due < tday && !t.done;
  const dueText = t.due ? (t.time ? `${t.due} · ${t.time}` : t.due) : 'No deadline';
  const badges = [];
  if (t.kind && t.kind !== 'task') badges.push(pill(taskKindLabel(t.kind), taskKindCls(t.kind)));
  if (t.recurrence && t.recurrence !== 'none') badges.push(pill(recLabel(t.recurrence), 'good'));
  if (overdue) badges.push(pill('Overdue', 'warn'));
  return `<article class="item ${t.done ? 'done' : ''}">${btn(t.done ? '✓' : '○', 'toggleTask', t.id, 'check')}<div class="body"><div class="title">${esc(t.title)}</div><div class="muted">${esc(subjectName(t.subject))} · ${esc(dueText)}</div>${badges.length ? `<div class="pill-row">${badges.join('')}</div>` : ''}</div>${btn('Edit', 'editTask', t.id, 'textbtn')}</article>`;
}

function today() {
  const tday = nowDate();
  const w = C.weekSummary(S, tday);
  const openTasks = S.tasks.filter(t => !t.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (a.time || '99:99').localeCompare(b.time || '99:99'));
  const due = C.dueCards(S, tday);
  const weak = C.weakAreas(S, tday);
  const examsSoon = openTasks.filter(t => t.kind === 'exam' && t.due && t.due >= tday && t.due <= C.addDays(tday, 14));
  const dateDisplay = new Intl.DateTimeFormat('en-IN', { weekday: 'long', month: 'long', day: 'numeric', timeZone: S.settings.timezone || undefined }).format(new Date());
  return `${heading('Make today count.', dateDisplay)}
    <div class="hero"><div class="hero-row"><div><div class="label">Next recall session</div><div class="metric">${due.length}</div><p>${due.length ? 'Questions ready to review' : 'No questions due today'}</p></div>${btn('Start recall', 'go', 'recall')}</div></div>
    <div class="grid">
      <div class="panel"><div class="muted">Study this week</div><div class="big">${w.minutes}<small class="muted"> min</small></div></div>
      <div class="panel"><div class="muted">Reviews this week</div><div class="big">${w.reviews}${w.recallRate !== null ? `<small class="muted"> · ${w.recallRate}%</small>` : ''}</div></div>
    </div>
    <div class="quick-links">
      ${btn('Calendar', 'go', 'calendar')}
      ${btn(`Weak (${weak.subjects.length})`, 'go', 'progress')}
      ${btn('History', 'go', 'history')}
    </div>
    ${examsSoon.length ? section('Upcoming exams') + examsSoon.slice(0, 3).map(taskCard).join('') : ''}
    ${section('Tasks & deadlines', `<div class="inline" style="flex:0">${btn('Calendar', 'go', 'calendar', 'textbtn')}${btn('+ Add', 'addTask', '', 'textbtn')}</div>`)}
    ${openTasks.length ? openTasks.slice(0, 8).map(taskCard).join('') + (openTasks.length > 8 ? `<div class="actions">${btn(`View all ${openTasks.length} in Calendar`, 'go', 'calendar', 'full')}</div>` : '') : empty('All clear', 'Add assignments, exam dates, recurring tasks or study blocks.')}
    ${section('Weekend revision')}
    <div class="panel"><div class="row"><div class="title">Weekly recall checkpoint</div>${pill(w.start, 'good')}</div><p class="muted spaced">Review a prioritized deck of cards from this week and weak areas, or run a timed written-exam drill offline.</p><div class="actions">${btn('Start offline drill', 'weeklyDeck', '', 'primary')}${btn('Exam practice', 'openExamSetup')}${btn('Log study', 'logStudy')}${btn('AI practice prompt', 'weekly')}${btn('Export prompt', 'weeklyExport')}</div></div>
    ${S.tasks.some(t => t.done) ? section('Completed') + S.tasks.filter(t => t.done).slice(-5).reverse().map(taskCard).join('') : ''}`;
}

function calendar() {
  const tday = nowDate();
  if (!calMonth) calMonth = tday.slice(0, 7);
  if (!calSelected) calSelected = tday;
  const [yr, mo] = calMonth.split('-').map(Number);
  const cells = C.monthGrid(yr, mo - 1);
  const monthStart = `${calMonth}-01`;
  const monthEnd = `${calMonth}-${String(new Date(yr, mo, 0).getDate()).padStart(2, '0')}`;
  const openTasks = S.tasks.filter(t => !t.done);
  const byDate = {};
  for (const t of openTasks) {
    if (!t.due) continue;
    (byDate[t.due] = byDate[t.due] || []).push(t);
  }
  const dayTasks = (byDate[calSelected] || []).sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
  const overdue = openTasks.filter(t => t.due && t.due < tday).sort((a, b) => a.due.localeCompare(b.due));
  const upcomingMonth = C.deadlinesBetween(S, monthStart, monthEnd);
  const undated = openTasks.filter(t => !t.due);

  return `${heading('Calendar', `Dates shown in ${S.settings.timezone || 'device timezone'}. No invented timetable.`, btn('← Today', 'go', 'today', 'textbtn'))}
    <div class="panel">
      <div class="row">
        ${btn('‹', 'calPrev', '', 'check')}
        <div class="title">${esc(monthLabel(calMonth))}</div>
        ${btn('›', 'calNext', '', 'check')}
      </div>
      <div class="cal-head spaced">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => `<div>${d}</div>`).join('')}</div>
      <div class="cal-grid">
        ${cells.map(c => {
          const list = byDate[c.date] || [];
          const hasExam = list.some(x => x.kind === 'exam');
          const hasOver = list.some(x => c.date < tday);
          const hasBlock = list.some(x => x.kind === 'study_block');
          const hasOther = list.some(x => !x.kind || x.kind === 'task' || x.kind === 'assignment');
          const dots = [];
          if (hasExam) dots.push('<span class="cal-dot exam"></span>');
          if (hasOver) dots.push('<span class="cal-dot overdue"></span>');
          if (hasOther) dots.push('<span class="cal-dot"></span>');
          if (hasBlock) dots.push('<span class="cal-dot block"></span>');
          const cls = `cal-cell${c.inMonth ? '' : ' out'}${c.date === tday ? ' today' : ''}${c.date === calSelected ? ' selected' : ''}`;
          return `<button type="button" class="${cls}" data-action="calSelect" data-id="${esc(c.date)}"><span>${c.day}</span><span class="cal-dots">${dots.join('')}</span></button>`;
        }).join('')}
      </div>
      <div class="pill-row spaced">${pill('Exam', 'exam')}${pill('Task / Assignment', 'good')}${pill('Study block', 'info')}${pill('Overdue', 'warn')}</div>
    </div>
    ${section(`Selected: ${calSelected}`, btn('+ Add on date', 'addTaskOnDate', calSelected, 'textbtn'))}
    ${dayTasks.length ? dayTasks.map(taskCard).join('') : empty('No items on this day', 'Tap "+ Add on date" to schedule an exam, assignment, recurring task or study block.')}
    ${overdue.length ? section(`Overdue (${overdue.length})`) + overdue.map(taskCard).join('') : ''}
    ${section(`This month (${upcomingMonth.length})`)}
    ${upcomingMonth.length ? upcomingMonth.map(taskCard).join('') : empty('No scheduled deadlines', 'Add your real exam and assignment dates.')}
    ${undated.length ? section(`No deadline (${undated.length})`) + undated.map(taskCard).join('') : ''}`;
}

function subjects() {
  return `${heading('Subjects', 'Organize syllabus coverage, mastery, assessments and source material.', btn('+ Add', 'addSubject', '', 'primary'))}
    ${S.subjects.length ? S.subjects.map(s => {
      const st = C.subjectStats(S, s.id, nowDate());
      const aText = st.assessment.overallPct !== null ? ` · Marks ${st.assessment.overallPct}%` : '';
      return `<div class="panel"><div class="row"><div><div class="title">${esc(s.name)}</div><div class="muted">${esc(s.credits)} credits · ${st.docCount} docs · ${st.cardCount} cards${esc(aText)}</div></div>${btn('Open', 'openSubject', s.id, 'textbtn')}</div>
        <div class="bar"><span class="${pctClass(st.coveragePct)}"></span></div>
        <div class="bar mastery"><span class="${pctClass(st.masteryPct)}"></span></div>
        <div class="row row-wrap"><span class="muted">${st.coveredTopics}/${st.totalTopics} covered · ${st.masteredTopics} mastered</span><div class="pill-row" style="margin:0">${pill('Cov ' + st.coveragePct + '%')}${pill('Mast ' + st.masteryPct + '%', st.masteryPct > 0 ? 'good' : '')}</div></div></div>`;
    }).join('') : empty('Add your first subject', 'Enter the subject and credits, then import the syllabus.')}
    ${section('Unassigned documents', btn('Import', 'importDoc', '', 'textbtn'))}
    ${S.documents.filter(x => !x.subject).map(docCard).join('') || empty('No unassigned documents', 'You can import files before assigning subjects.')}`;
}

function docCard(d) {
  return `<article class="panel"><div class="row"><div class="body"><div class="title">${esc(d.title)}</div><div class="muted">${esc(d.kind)} · ${Math.round((d.markdown || '').length / 1000)} KB text · ${esc(d.created)}</div></div>${btn('View', 'viewDoc', d.id, 'textbtn')}</div>${d.warnings?.length ? '<div class="note">' + esc(d.warnings[0]) + '</div>' : ''}<div class="actions">${btn('Markdown', 'exportDoc', d.id)}${btn('Make cards', 'docCards', d.id)}${d.kind === 'syllabus' && d.subject ? btn('Suggest topics', 'docTopics', d.id) : ''}${btn('Delete', 'deleteDoc', d.id, 'danger')}</div></article>`;
}

function subject() {
  const s = S.subjects.find(x => x.id === currentSubject);
  if (!s) return subjects();
  const st = C.subjectStats(S, s.id, nowDate());
  const units = {};
  for (const t of s.topics) {
    const u = (t.unit || 'Unassigned unit').trim();
    (units[u] = units[u] || []).push(t);
  }
  const unitEntries = Object.entries(units);
  const assessments = st.assessment.items;

  return `${heading(s.name, `${s.credits} credits · ${st.coveredTopics}/${st.totalTopics} covered · ${st.masteredTopics} mastered`, btn('← Subjects', 'go', 'subjects', 'textbtn'))}
    <div class="actions">${btn('Edit subject', 'editSubject', s.id)}${btn('Log study', 'logStudy', s.id)}${btn('Add recall card', 'addCard', s.id)}${btn('Exam practice', 'openExamSetup', s.id)}${btn('Import suggestions', 'pasteProposal', s.id)}</div>
    <div class="panel spaced">
      <div class="row"><span class="muted">Syllabus progress (covered vs mastered)</span><span class="muted">${st.minutesTotal} min logged</span></div>
      <div class="bar"><span class="${pctClass(st.coveragePct)}"></span></div>
      <div class="bar mastery"><span class="${pctClass(st.masteryPct)}"></span></div>
      <div class="pill-row">${pill(`Covered ${st.coveragePct}%`, 'warn')}${pill(`Mastered ${st.masteryPct}%`, 'good')}${st.dueCards ? pill(`${st.dueCards} due cards`, 'warn') : ''}</div>
    </div>
    ${section('Syllabus topics', btn('+ Topic', 'addTopic', s.id, 'textbtn'))}
    ${s.topics.length ? unitEntries.map(([unitName, list]) => {
      const mCount = list.filter(t => C.topicMastery(t) === 'mastered').length;
      const cCount = list.filter(t => C.topicMastery(t) !== 'not_started').length;
      return `<div class="unit-head"><span>${esc(unitName)}</span><span>${cCount}/${list.length} cov · ${mCount} mast</span></div>` +
        list.map(t => {
          const m = C.topicMastery(t);
          const sym = m === 'mastered' ? '●' : m === 'covered' ? '◐' : '○';
          const label = m === 'mastered' ? 'Mastered' : m === 'covered' ? 'Covered' : 'Not started';
          return `<div class="item ${m === 'mastered' ? 'done' : ''}"><button type="button" class="mastery-btn ${m}" data-action="cycleTopic" data-id="${esc(t.id)}" aria-label="Cycle mastery status">${sym}</button><div class="body"><div class="title">${esc(t.name)}</div><div class="muted">${esc(label)} · Tap marker to cycle</div></div>${btn('Edit', 'editTopic', t.id, 'textbtn')}</div>`;
        }).join('');
    }).join('') : empty('No topics yet', 'Add units and topics from your syllabus or import its PDF.')}
    ${section('Assessment plan (optional)', btn('+ Component', 'addAssessment', s.id, 'textbtn'))}
    ${assessments.length ? `<div class="panel"><div class="row"><div class="title">Weighted marks entered</div>${pill(st.assessment.weightedPct !== null ? `${st.assessment.weightedPct}% of scored` : 'Unscored', 'good')}</div><div class="muted spaced">Total weight defined: ${st.assessment.totalWeight}% · No institutional grade cutoffs assumed.</div></div>` +
      assessments.map(a => `<div class="item"><div class="body"><div class="title">${esc(a.name)}</div><div class="muted">Weight ${esc(a.weight)}% · Score ${a.scored === '' || a.scored == null ? 'Pending' : `${esc(a.scored)} / ${esc(a.max)}`}</div></div>${btn('Edit', 'editAssessment', `${s.id}::${a.id}`, 'textbtn')}</div>`).join('')
      : empty('No assessment scheme entered', 'Optionally add your actual MSE, ESE, quiz or lab weights to track marks.')}
    ${section('Study documents', btn('+ Import', 'importDoc', s.id, 'textbtn'))}
    ${S.documents.filter(d => d.subject === s.id).map(docCard).join('') || empty('No documents', 'Upload your syllabus, lecture notes or question bank.')}
    ${section('Recall cards')}
    ${S.cards.filter(c => c.subject === s.id).map(c => `<div class="item"><div class="body"><div class="title">${esc(c.question)}</div><div class="muted">Next review: ${esc(c.due || 'Now')}${c.lapses ? ` · ${c.lapses} lapse(s)` : ''}</div></div>${btn('Edit', 'editCard', c.id, 'textbtn')}</div>`).join('') || empty('No cards', 'Build questions from your lecture notes.')}`;
}

function renderExamSession() {
  const es = examSession;
  if (es.index >= es.items.length) {
    const total = es.scores.reduce((a, b) => a + b, 0);
    const max = es.items.length * 10;
    const pct = max ? Math.round((total / max) * 100) : 0;
    return `${heading('Exam practice complete', `${es.items.length} question(s) self-scored`, btn('Done', 'endExam', '', 'primary'))}
      <div class="hero"><div class="label">Self-scored result</div><div class="metric">${pct}%</div><p>${total} / ${max} points · Saved to study history</p></div>
      ${es.items.map((item, i) => `<div class="item"><div class="body"><div class="title">${esc(item.question)}</div><div class="muted">${esc(item.source || subjectName(item.subject))}</div></div>${pill(`${es.scores[i] ?? 0}/10`, (es.scores[i] ?? 0) >= 8 ? 'good' : (es.scores[i] ?? 0) === 0 ? 'exam' : 'warn')}</div>`).join('')}
      <div class="actions">${btn('Back to Recall', 'endExam', '', 'primary')}${btn('View History', 'go', 'history')}</div>`;
  }
  const item = es.items[es.index];
  return `${heading('Written-exam practice', `Question ${es.index + 1} of ${es.items.length}`, btn('Exit', 'endExam', '', 'textbtn'))}
    ${es.timerMode !== 'none' ? `<div class="timer-bar ${es.secondsLeft <= 30 ? 'urgent' : ''}"><span>Timer (${es.timerMode === 'per_q' ? 'per question' : 'total'})</span><strong id="exam-timer">${fmtTimer(es.secondsLeft)}</strong></div>` : ''}
    <div class="panel spaced">
      <div class="pill-row">${pill(subjectName(item.subject), 'good')}${pill(item.fromBank ? `QB: ${item.source}` : 'Recall card', item.fromBank ? 'info' : '')}</div>
      <div class="recall-front spaced">${esc(item.question)}</div>
      <label class="spaced" for="examDraft">Your written attempt (not stored permanently)</label>
      <textarea id="examDraft" placeholder="Outline your derivation, key steps or answer before revealing…" ${es.revealed ? 'readonly' : ''}>${esc(es.draft || '')}</textarea>
      ${es.revealed
        ? `<div class="answer">${esc(item.answer)}</div>
           <p class="muted spaced">Self-score honestly:</p>
           <div class="rating">
             ${btn('Missed · 0/10', 'examScore', '0')}
             ${btn('Partial · 5/10', 'examScore', '5')}
             ${btn('Strong · 8/10', 'examScore', '8', 'primary')}
             ${btn('Mastered · 10/10', 'examScore', '10')}
           </div>`
        : btn('Reveal & self-score', 'examReveal', '', 'primary full spaced')}
    </div>`;
}

function recall() {
  if (examSession) return renderExamSession();
  const tday = nowDate();
  const due = C.dueCards(S, tday);
  const weak = C.weakAreas(S, tday);
  const practice = weeklyQueue !== null;
  const queue = practice ? weeklyQueue.map(id => S.cards.find(c => c.id === id)).filter(Boolean) : due;
  const card = queue.find(c => c.id === reviewId) || queue[0];
  if (card) reviewId = card.id;
  return `${heading(practice ? 'Weekly recall drill' : 'Active recall', practice ? `${Math.max(0, weeklyTotal - queue.length)}/${weeklyTotal} reviewed · ${queue.length} remaining` : `${due.length} due · ${S.cards.length} total cards`, btn('+ Card', 'addCard', '', 'primary'))}
    ${practice ? `<div class="actions spaced">${btn('End weekly drill', 'endWeekly')}${btn('Import suggestions', 'pasteProposal')}</div>` : ''}
    ${card ? `<div class="panel spaced"><div class="row">${pill(subjectName(card.subject), 'good')}${pill(practice ? 'Weekly practice' : 'Due ' + (card.due || tday))}${card.lapses ? pill(`${card.lapses} lapse(s)`, 'warn') : ''}</div><div class="recall-front spaced">${esc(card.question)}</div><p class="muted spaced">Think or say your answer before revealing it.</p>${revealed ? `<div class="answer">${esc(card.answer)}</div><div class="rating">${[1, 2, 3, 4].map((v, i) => btn(['Again', 'Hard', 'Good', 'Easy'][i] + (practice && card.due > tday ? '' : ' · ' + C.review(card, v, tday).interval + 'd'), 'rate', String(v), v === 3 ? 'primary' : '')).join('')}</div>` : btn('Reveal answer', 'reveal', '', 'primary full spaced')}</div>` : practice ? empty('Weekly drill complete', 'All selected cards were reviewed. Return to your daily queue.') : empty('You’re caught up', 'Create a few cards or come back when more are due.')}
    ${section('Practice modes')}
    <div class="panel"><p class="muted">Practice this week’s cards offline, run a timed written-exam drill from cards or imported question banks, or export a contextual prompt for another AI.</p><div class="actions">${btn('Begin offline drill', 'weeklyDeck', '', 'primary')}${btn('Exam practice', 'openExamSetup')}${btn('AI practice prompt', 'weekly')}${btn('Export prompt', 'weeklyExport')}${btn('Paste suggestions', 'pasteProposal')}</div></div>
    ${weak.cards.length ? section(`Weak cards (${weak.cards.length})`) + weak.cards.slice(0, 6).map(w => `<div class="item"><div class="body"><div class="title">${esc(w.card.question)}</div><div class="muted">${esc(subjectName(w.card.subject))} · ${w.card.lapses || 0} lapse(s) · ${w.hardCount} hard/again (14d)</div></div>${btn('Edit', 'editCard', w.card.id, 'textbtn')}</div>`).join('') : ''}
    ${section('All cards')}
    ${S.cards.map(c => `<div class="item"><div class="body"><div class="title">${esc(c.question)}</div><div class="muted">${esc(subjectName(c.subject))} · ${esc(c.due || 'Due now')}</div></div>${btn('Edit', 'editCard', c.id, 'textbtn')}</div>`).join('') || empty('Your deck is empty', 'Add a card to start.')}`;
}

function tutor() {
  const stat = getStatus(), mode = activeMode(), cloud = mode === 'cloud', exportOnly = mode === 'export';
  return `${heading('Study tutor', 'Prepare grounded study prompts, or use an enabled AI provider.', btn('Settings', 'go', 'settings', 'textbtn'))}
    <div class="panel"><div class="row">${pill(exportOnly ? 'Export-only · offline' : cloud ? 'Cloud · opt-in' : 'Local · on-device', cloud ? 'warn' : 'good')}<span class="muted">${exportOnly ? 'No model required' : cloud ? (stat.hasKey ? 'API key saved' : 'Key needed') : (stat.modelReady ? 'Model file imported' : 'Model needed')}</span></div><label class="spaced">Document scope<select id="scope"><option value="">All subjects</option>${S.subjects.map(s => `<option value="${esc(s.id)}" ${currentSubject === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label><div class="actions">${btn('Weekly drill', 'weekly')}${btn('Paste AI suggestions', 'pasteProposal', currentSubject)}${btn('Clear chat', 'clearChat')}</div></div>
    ${S.chat.map(c => `<div class="panel chat ${c.role === 'user' ? 'you' : ''}"><div class="muted">${c.role === 'user' ? 'You' : esc(c.provider || 'Tutor')}</div>${esc(c.text)}${c.role === 'assistant' ? `<div class="actions">${btn('Save as card', 'answerCard', c.id, 'textbtn')}${C.parseProposal(c.text) ? btn('Review suggested ' + C.parseProposal(c.text).kind, 'reviewProposal', c.id, 'textbtn') : ''}</div>` : ''}</div>`).join('')}
    ${pending ? `<div class="panel muted">${esc(pending.label || 'Tutor is working…')}</div>` : ''}
    <form id="askForm"><label for="question">Ask a question</label><textarea id="question" maxlength="16000" placeholder="Explain this topic, then test me…" required></textarea><div class="actions"><button class="primary" type="submit" ${pending ? 'disabled' : ''}>${exportOnly ? 'Export study prompt' : `Send to ${cloud ? 'cloud' : 'local'} tutor`}</button>${btn('Copy prompt', 'copyQuestion')}${btn('Share prompt', 'shareQuestion')}${exportOnly ? '' : btn('Export prompt', 'exportQuestion')}</div></form>
    <div class="panel spaced"><div class="row"><div class="title">Modular inference</div>${pill(stat.localSupported ? 'Local backend compiled' : 'Core-only build', stat.localSupported ? 'good' : '')}</div><p class="muted spaced">Model selection and the Hugging Face Model Manager are intentionally deferred until the core study workflows are validated. All core features work without any model.</p></div>`;
}

function progress() {
  const tday = nowDate();
  const g = C.gradeForecast(S);
  const w = C.weekSummary(S, tday);
  const weak = C.weakAreas(S, tday);
  const attempts = S.examAttempts || [];
  const avgExam = attempts.length ? Math.round(attempts.reduce((a, x) => a + (x.max ? x.score / x.max : 0), 0) / attempts.length * 100) : null;

  return `${heading('Grade trajectory', 'Track the outcome, weak areas, and actual study record.', btn('Settings', 'go', 'settings', 'textbtn'))}
    <div class="hero"><div class="label">Projected semester SGPA</div><div class="metric">${g.sgpa === null ? '—' : fmt(g.sgpa)}</div><p>Target ${fmt(S.settings.target)} · ${g.scoredCredits}/${g.credits} credits projected</p></div>
    <div class="grid"><div class="panel"><div class="muted">Projected CGPA</div><div class="big">${g.cgpa == null ? '—' : fmt(g.cgpa)}</div></div><div class="panel"><div class="muted">Best possible SGPA</div><div class="big">${g.max == null ? '—' : fmt(g.max)}</div></div></div>
    ${g.needed == null ? '' : `<div class="panel spaced"><div class="muted">Average needed in remaining credits</div><div class="big">${fmt(Math.max(0, g.needed))}</div>${g.needed > 10 ? '<div class="note">The current targets cannot reach the SGPA goal.</div>' : ''}</div>`}
    ${section('Weak areas', pill(`${weak.subjects.length} flagged`, weak.subjects.length ? 'warn' : 'good'))}
    ${weak.subjects.length ? weak.subjects.slice(0, 4).map(ws => `<div class="item"><div class="body"><div class="title">${esc(ws.subject.name)}</div><div class="muted">${esc(ws.reasons.join(' · '))}</div></div>${btn('Open', 'openSubject', ws.subject.id, 'textbtn')}</div>`).join('') : empty('No weak areas flagged yet', 'As you review cards, log topics as covered/mastered, and enter exam dates, priority gaps appear here.')}
    ${section('Credit-weighted forecast', btn('Edit target', 'go', 'settings', 'textbtn'))}
    ${S.subjects.length ? S.subjects.map(s => `<div class="item"><div class="body"><div class="title">${esc(s.name)}</div><div class="muted">${esc(s.credits)} credits</div></div>${pill(s.grade === '' || s.grade == null ? 'Unplanned' : fmt(s.grade), 'good')}${btn('Set', 'editSubject', s.id, 'textbtn')}</div>`).join('') : empty('Add your subjects', 'Once credits and projected grades are set, your SGPA forecast appears.')}
    ${section('Activity & backup', btn('History', 'go', 'history', 'textbtn'))}
    <div class="panel"><div class="row"><div><div class="big">${w.minutes} min</div><div class="muted">This week · ${w.topics} sessions · ${w.reviews} reviews${avgExam !== null ? ` · Exam avg ${avgExam}%` : ''}</div></div>${btn('Log study', 'logStudy')}</div><div class="actions">${btn('Study history', 'go', 'history', 'primary')}${btn('Export backup', 'backupExport')}${btn('Export study context', 'allExport')}</div></div>`;
}

function history() {
  const tday = nowDate();
  if (!historyMonth) historyMonth = tday.slice(0, 7);
  const sum = historyMode === 'week' ? C.weekSummary(S, tday) : C.monthlySummary(S, historyMonth, tday);
  const maxMin = Math.max(1, ...sum.subjectBreakdown.map(x => x.minutes));
  const logs = S.sessions.filter(x => x.date >= sum.start && x.date <= sum.end).sort((a, b) => b.date.localeCompare(a.date));
  const attempts = (S.examAttempts || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 10);

  return `${heading('Study history', 'Actual logged sessions, recall accuracy and practice exams.', btn('← Progress', 'go', 'progress', 'textbtn'))}
    <div class="actions">${btn('This week', 'histMode', 'week', historyMode === 'week' ? 'primary' : '')}${btn('Monthly', 'histMode', 'month', historyMode === 'month' ? 'primary' : '')}${btn('Log study', 'logStudy')}</div>
    ${historyMode === 'month' ? `<div class="panel spaced"><div class="row">${btn('‹', 'histPrev', '', 'check')}<div class="title">${esc(monthLabel(historyMonth))}</div>${btn('›', 'histNext', '', 'check')}</div></div>` : ''}
    <div class="grid3 spaced">
      <div class="panel"><div class="muted">Minutes</div><div class="big">${sum.minutes}</div></div>
      <div class="panel"><div class="muted">Reviews</div><div class="big">${sum.reviews}</div></div>
      <div class="panel"><div class="muted">Good/Easy</div><div class="big">${sum.recallRate !== null ? sum.recallRate + '%' : '—'}</div></div>
    </div>
    ${section('Time by subject')}
    ${sum.subjectBreakdown.length ? `<div class="panel">${sum.subjectBreakdown.map(b => `<div class="spaced" style="margin-top:8px"><div class="row"><span class="title">${esc(b.name)}</span><span class="muted">${b.minutes} min</span></div><div class="bar info"><span class="${pctClass((b.minutes / maxMin) * 100)}"></span></div></div>`).join('')}</div>` : empty('No sessions in this period', 'Log your class or self-study sessions to build history.')}
    ${section(`Sessions (${logs.length})`)}
    ${logs.length ? logs.map(l => `<div class="item"><div class="body"><div class="title">${esc(l.topic)}</div><div class="muted">${esc(l.date)} · ${esc(subjectName(l.subject))} · ${esc(l.minutes)} min</div></div>${btn('Edit', 'editSession', l.id, 'textbtn')}</div>`).join('') : empty('No study logs yet', 'Use Log study after classes or revision blocks.')}
    ${section(`Written-exam practice (${attempts.length})`)}
    ${attempts.length ? attempts.map(a => `<div class="item"><div class="body"><div class="title">${esc(a.subject ? subjectName(a.subject) : 'All subjects')} · ${a.count}Q</div><div class="muted">${esc(a.date)} · ${esc(a.sourceLabel || 'mixed')}</div></div>${pill(`${a.score}/${a.max} (${a.max ? Math.round(a.score / a.max * 100) : 0}%)`, a.max && a.score / a.max >= 0.8 ? 'good' : 'warn')}</div>`).join('') : empty('No practice exams yet', 'Run a timed, manually scored practice session in Recall.')}`;
}

function settings() {
  const stat = getStatus();
  const notif = stat.notifications || {};
  const rem = S.settings.reminders || C.defaultReminders();
  return `${heading('Settings', 'Your documents, reminders and grades stay on this device.', btn('← Progress', 'go', 'progress', 'textbtn'))}
    <div class="panel"><h3>Academic goal</h3><form id="settingsForm">
      <label>Semester label<input name="semesterLabel" value="${esc(S.settings.semesterLabel || 'Current Semester')}" maxlength="40" required></label>
      <label>Target SGPA<input type="number" step="0.01" min="0" max="10" name="target" value="${esc(S.settings.target)}" required></label>
      <label>Previous credits<input name="priorCredits" type="number" min="0" value="${esc(S.settings.priorCredits)}" required></label>
      <label>Previous grade points<input name="priorPoints" type="number" min="0" step="0.01" value="${esc(S.settings.priorPoints)}" required></label>
      <label>Timezone<input name="timezone" value="${esc(S.settings.timezone || 'Asia/Kolkata')}" placeholder="Asia/Kolkata" required></label>
      <label>Weekend drill day<select name="weekendDay"><option value="6" ${Number(S.settings.weekendDay) === 6 ? 'selected' : ''}>Saturday</option><option value="0" ${Number(S.settings.weekendDay) === 0 ? 'selected' : ''}>Sunday</option></select></label>
      <label>Tutor mode<select name="tutorMode"><option value="export" ${activeMode() === 'export' ? 'selected' : ''}>Export only (no model required)</option>${stat.localSupported ? `<option value="local" ${activeMode() === 'local' ? 'selected' : ''}>Local (on-device)</option>` : ''}<option value="cloud" ${S.settings.tutorMode === 'cloud' ? 'selected' : ''}>Cloud (explicit send confirmation)</option></select></label>
      <label>OpenAI-compatible HTTPS endpoint<input name="endpoint" type="url" value="${esc(S.settings.endpoint)}"></label>
      <label>Cloud model identifier<input name="cloudModel" value="${esc(S.settings.cloudModel)}" placeholder="Provider model ID"></label>
      <button class="primary" type="submit">Save settings</button>
    </form></div>
    <div class="panel"><div class="row"><h3>Local reminders</h3>${pill(!notif.supported ? 'Android only' : notif.granted && notif.enabled ? 'Allowed' : 'Permission needed', notif.granted && notif.enabled ? 'good' : 'warn')}</div>
      <p class="muted spaced">Reminders are computed locally from your due recall cards and saved exam dates — no internet, cloud or LLM runs in the background. Permission is only requested when you tap below.</p>
      ${notif.supported && (!notif.granted || !notif.enabled) ? `<div class="actions">${btn('Allow notifications', 'reqNotif', '', 'primary')}</div>` : ''}
      <form id="reminderForm" class="spaced">
        <div class="toggle-row"><label for="remDaily">Daily due-review reminder</label><input id="remDaily" type="checkbox" name="dailyEnabled" ${rem.dailyEnabled ? 'checked' : ''}></div>
        <label>Daily reminder time<input type="time" name="dailyTime" value="${esc(rem.dailyTime || '19:30')}"></label>
        <div class="toggle-row"><label for="remWeekend">Weekend recall checkpoint</label><input id="remWeekend" type="checkbox" name="weekendEnabled" ${rem.weekendEnabled ? 'checked' : ''}></div>
        <label>Weekend reminder time<input type="time" name="weekendTime" value="${esc(rem.weekendTime || '10:00')}"></label>
        <div class="toggle-row"><label for="remDeadline">Upcoming exam & task alerts</label><input id="remDeadline" type="checkbox" name="deadlineEnabled" ${rem.deadlineEnabled ? 'checked' : ''}></div>
        <label>Alert lead window (days ahead)<input type="number" min="0" max="14" name="deadlineDays" value="${esc(rem.deadlineDays ?? 2)}"></label>
        <div class="actions"><button class="primary" type="submit">Save reminders</button>${notif.supported ? btn('Send test notification', 'testNotif') : ''}</div>
      </form>
    </div>
    <div class="panel"><div class="row"><h3>Local model</h3>${pill(!stat.localSupported ? 'Not in core build' : stat.modelReady ? 'Imported' : 'Not imported', stat.modelReady ? 'good' : 'warn')}</div><p class="muted spaced">${stat.localSupported ? 'Import a compatible .litertlm instruction model. CPU inference is used; weights are not bundled.' : 'The core app is fully usable without an inference runtime. A later stage will add the modular Model Manager and selectable local backend.'}</p>${stat.localSupported ? `<div class="actions">${btn('Import model', 'importModel', '', 'primary')}</div>` : ''}</div>
    <div class="panel"><div class="row"><h3>Cloud API key</h3>${pill(stat.hasKey ? 'Saved in Keystore' : 'Not configured')}</div><form id="keyForm"><label>API key<input type="password" name="key" autocomplete="off" placeholder="Paste your provider key" required></label><button type="submit">Save key securely</button> ${btn('Remove key', 'removeKey', '', 'danger')}</form><p class="muted spaced">Cloud sends your selected question, recent chat and retrieved excerpts to the configured endpoint only after you confirm. No automatic fallback.</p></div>
    <div class="panel"><h3>Backup and portability</h3><div class="actions">${btn('Export JSON', 'backupExport')}${btn('Restore JSON', 'backupImport')}${btn('Export Markdown', 'allExport')}${btn('Clear all data', 'resetData', '', 'danger')}</div><p class="muted spaced">Backup includes notes, cards, progress, study logs, exam attempts and chat. It excludes API keys, model weights and original PDFs.</p></div>`;
}

const field = (label, name, value = '', type = 'text', attrs = '') => `<label>${esc(label)}<input type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
const textarea = (label, name, value = '', attrs = '') => `<label>${esc(label)}<textarea name="${name}" ${attrs}>${esc(value)}</textarea></label>`;
const select = (label, name, opts, value) => `<label>${esc(label)}<select name="${name}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const subjectOptions = () => [['', 'General / unassigned'], ...S.subjects.map(s => [s.id, s.name])];
let modalSubmit = null;

function modal(title, fields, submit, label = 'Save', extra = '') {
  modalSubmit = submit;
  $('dialog-content').innerHTML = `<form id="modalForm"><h2>${esc(title)}</h2>${fields}<div class="actions"><button class="primary" type="submit">${esc(label)}</button>${btn('Cancel', 'closeModal')}${extra}</div></form>`;
  $('dialog').showModal();
}
function closeModal() { if ($('dialog').open) $('dialog').close(); modalSubmit = null; }

function editSubject(id) {
  const s = S.subjects.find(x => x.id === id);
  modal(
    s ? 'Edit subject' : 'New subject',
    field('Subject name', 'name', s?.name || '', 'text', 'required maxlength="100"') +
    field('Credits', 'credits', s?.credits || 3, 'number', 'min="1" max="30" required') +
    field('Projected grade points (0–10, optional)', 'grade', s?.grade ?? '', 'number', 'step="0.01" min="0" max="10"'),
    v => change(() => {
      if (s) {
        s.name = v.name.trim();
        s.credits = Number(v.credits);
        s.grade = v.grade === '' ? '' : Number(v.grade);
      } else {
        S.subjects.push({ id: C.uid(), name: v.name.trim(), credits: Number(v.credits), grade: v.grade === '' ? '' : Number(v.grade), topics: [], assessments: [] });
      }
    }),
    'Save',
    s ? btn('Delete subject', 'deleteSubject', s.id, 'danger') : ''
  );
}

function editTopic(topicId) {
  const s = S.subjects.find(x => x.id === currentSubject);
  const t = s?.topics.find(x => x.id === topicId);
  if (!s || !t) return;
  const m = C.topicMastery(t);
  modal(
    'Edit syllabus topic',
    field('Unit', 'unit', t.unit || 'Unit 1', 'text', 'maxlength="60"') +
    field('Topic', 'name', t.name || '', 'text', 'required maxlength="200"') +
    select('Status', 'mastery', [['not_started', 'Not started'], ['covered', 'Covered (studied)'], ['mastered', 'Mastered (tested & confident)']], m),
    v => change(() => {
      t.unit = v.unit.trim();
      t.name = v.name.trim();
      t.mastery = v.mastery;
      t.done = v.mastery !== 'not_started';
    }),
    'Save',
    btn('Remove topic', 'deleteTopic', t.id, 'danger')
  );
}

function editAssessment(subjectId, assessId = '') {
  const s = S.subjects.find(x => x.id === subjectId);
  if (!s) return;
  if (!Array.isArray(s.assessments)) s.assessments = [];
  const a = s.assessments.find(x => x.id === assessId);
  modal(
    a ? 'Edit assessment' : 'Add assessment component',
    field('Component name (e.g., MSE, ESE, Lab)', 'name', a?.name || '', 'text', 'required maxlength="80"') +
    field('Weight (%)', 'weight', a?.weight ?? 20, 'number', 'min="1" max="100" step="0.5" required') +
    field('Maximum marks', 'max', a?.max ?? 100, 'number', 'min="1" max="1000" step="0.5" required') +
    field('Scored marks (leave blank if pending)', 'scored', a?.scored ?? '', 'number', 'min="0" max="1000" step="0.5"'),
    v => {
      const max = Number(v.max);
      if (v.scored !== '' && Number(v.scored) > max) { toast('Scored marks cannot exceed maximum marks.'); return false; }
      return change(() => {
        if (!Array.isArray(s.assessments)) s.assessments = [];
        const data = { name: v.name.trim(), weight: Number(v.weight), max, scored: v.scored === '' ? '' : Number(v.scored) };
        if (a) Object.assign(a, data);
        else s.assessments.push({ id: C.uid(), ...data });
      });
    },
    'Save',
    a ? btn('Delete', 'deleteAssessment', `${subjectId}::${assessId}`, 'danger') : ''
  );
}

function editTask(id, defaultDue = '') {
  const t = S.tasks.find(x => x.id === id);
  modal(
    t ? 'Edit task / deadline' : 'New task / deadline',
    field('Title', 'title', t?.title || '', 'text', 'required maxlength="180"') +
    select('Type', 'kind', [['task', 'Task'], ['assignment', 'Assignment'], ['exam', 'Exam'], ['study_block', 'Study block']], t?.kind || 'task') +
    select('Subject', 'subject', subjectOptions(), t?.subject || currentSubject) +
    field('Date / Deadline', 'due', t?.due || defaultDue || '', 'date') +
    field('Time (optional)', 'time', t?.time || '', 'time') +
    select('Repeat', 'recurrence', [['none', 'Does not repeat'], ['daily', 'Daily'], ['weekdays', 'Weekdays (Mon–Fri)'], ['weekly', 'Weekly']], t?.recurrence || 'none'),
    v => change(() => {
      if (t) Object.assign(t, v);
      else S.tasks.push({ id: C.uid(), ...v, done: false });
    }),
    'Save',
    t ? btn('Delete', 'deleteTask', id, 'danger') : ''
  );
}

function editCard(id = '', subjectId = '', q = '', a = '') {
  const card = S.cards.find(x => x.id === id);
  modal(
    card ? 'Edit recall card' : 'New recall card',
    select('Subject', 'subject', subjectOptions(), card?.subject || subjectId || currentSubject) +
    textarea('Question', 'question', card?.question || q, 'required maxlength="1500"') +
    textarea('Answer', 'answer', card?.answer || a, 'required maxlength="6000"'),
    v => change(() => {
      if (card) Object.assign(card, v);
      else S.cards.push({ id: C.uid(), ...v, due: nowDate(), created: nowDate(), interval: 0, reps: 0, lapses: 0 });
    }),
    'Save',
    card ? btn('Delete', 'deleteCard', id, 'danger') : ''
  );
}

function logStudy(id) {
  modal(
    'Log a study session',
    select('Subject', 'subject', subjectOptions(), id || currentSubject) +
    field('Topic or unit', 'topic', '', 'text', 'required maxlength="200"') +
    field('Minutes studied', 'minutes', '30', 'number', 'min="1" max="720" required') +
    field('Date', 'date', nowDate(), 'date', 'required'),
    v => change(() => S.sessions.push({ id: C.uid(), ...v, minutes: Number(v.minutes) }))
  );
}

function editSession(id) {
  const l = S.sessions.find(x => x.id === id);
  if (!l) return;
  modal(
    'Edit study session',
    select('Subject', 'subject', subjectOptions(), l.subject || '') +
    field('Topic or unit', 'topic', l.topic || '', 'text', 'required maxlength="200"') +
    field('Minutes studied', 'minutes', l.minutes || 30, 'number', 'min="1" max="720" required') +
    field('Date', 'date', l.date || nowDate(), 'date', 'required'),
    v => change(() => Object.assign(l, v, { minutes: Number(v.minutes) })),
    'Save',
    btn('Delete', 'deleteSession', id, 'danger')
  );
}

function openExamSetup(defaultSubject = '') {
  modal(
    'Written-exam practice',
    select('Scope', 'subject', subjectOptions(), defaultSubject || currentSubject) +
    select('Question source', 'source', [['both', 'Recall cards + question bank'], ['cards', 'Recall cards only'], ['bank', 'Imported question banks only']], 'both') +
    select('Questions', 'count', [['5', '5 questions'], ['10', '10 questions'], ['15', '15 questions']], '5') +
    select('Timer', 'timerMode', [['none', 'No timer'], ['per_q', '3 minutes per question'], ['total', '15 minutes total']], 'per_q') +
    '<p class="muted">One question at a time. Write your attempt, reveal the reference answer, and self-score honestly. No AI required.</p>',
    v => {
      const limit = Number(v.count) || 5;
      const cards = (v.source === 'cards' || v.source === 'both')
        ? S.cards.filter(c => !v.subject || c.subject === v.subject)
          .sort((a, b) => (b.lapses || 0) - (a.lapses || 0) || (a.due || '').localeCompare(b.due || ''))
          .map(c => ({ id: c.id, question: c.question, answer: c.answer, subject: c.subject || '', fromBank: false }))
        : [];
      const bank = (v.source === 'bank' || v.source === 'both') ? C.extractQuestionBank(S, v.subject, limit) : [];
      const items = [...bank, ...cards].slice(0, limit);
      if (!items.length) {
        toast('Add recall cards or import a question bank document for this scope first.');
        return false;
      }
      examSession = {
        subject: v.subject,
        sourceLabel: v.source,
        items,
        index: 0,
        scores: [],
        timerMode: v.timerMode,
        secondsLeft: v.timerMode === 'per_q' ? 180 : v.timerMode === 'total' ? 900 : 0,
        intervalId: null,
        revealed: false,
        draft: ''
      };
      page = 'recall';
      render();
      startExamTimer();
      window.scrollTo(0, 0);
      return true;
    },
    'Start practice'
  );
}

function requireNative() { if (N) return true; toast('This action requires the Android app.'); return false; }
function copyText(text) {
  if (N && typeof N.copyText === 'function') { N.copyText(text); return; }
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => toast('Copied to clipboard')).catch(() => toast('Copy unavailable'));
  else toast('Copy requires the Android app.');
}
function exportText(name, text, mime = 'text/markdown') {
  if (N) N.exportFile(name, mime, text);
  else {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: mime }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
}

function markdownAll() {
  let out = `# ${S.settings.semesterLabel || 'Semester'} study context\n\nTarget SGPA: ${S.settings.target}\n\n## Subjects\n`;
  for (const s of S.subjects) {
    out += `\n### ${s.name} (${s.credits} credits)\n`;
    for (const t of s.topics) {
      const m = C.topicMastery(t);
      out += `- [${m === 'mastered' ? 'M' : m === 'covered' ? 'x' : ' '}] ${t.unit}: ${t.name}\n`;
    }
  }
  out += '\n## Tasks & Deadlines\n' + S.tasks.map(x => `- [${x.done ? 'x' : ' '}] ${x.due || 'No date'} (${taskKindLabel(x.kind)}) ${subjectName(x.subject)}: ${x.title}`).join('\n');
  out += '\n\n## Study sessions\n' + S.sessions.map(x => `- ${x.date} — ${subjectName(x.subject)} — ${x.topic} — ${x.minutes} min`).join('\n');
  out += '\n\n## Recall cards\n' + S.cards.map(x => `\n### ${x.question}\n${x.answer}\nNext review: ${x.due}`).join('\n');
  out += '\n\n## Documents\n' + S.documents.map(d => `\n# ${d.title}\nSubject: ${subjectName(d.subject)}\n${d.markdown}`).join('\n');
  return out;
}

function prefill(text, subjectId = '') {
  page = 'tutor';
  currentSubject = subjectId;
  render();
  $('question').value = text;
  window.scrollTo(0, document.body.scrollHeight);
  $('question').focus();
}

function ask(question, subjectId) {
  if (!question.trim() || pending) return;
  const mode = activeMode();
  if (mode === 'export') {
    exportText('Tutor_prompt.md', question.startsWith('Create a weekend active-recall session') ? question : C.prompt(S, question, subjectId, S.chat));
    return;
  }
  if (!requireNative()) return;
  if (mode === 'local' && !getStatus().modelReady) { toast('Import a compatible model first, or choose Export only.'); return; }
  if (mode === 'cloud' && !getStatus().hasKey) { toast('Configure your cloud API key first.'); return; }
  if (mode === 'cloud' && !confirm('Send this question, relevant document excerpts and recent chat to the configured cloud API?')) return;
  const promptText = question.startsWith('Create a weekend active-recall session') ? question : C.prompt(S, question, subjectId, S.chat);
  const id = C.uid();
  if (!change(() => S.chat.push({ id, role: 'user', text: question, subject: subjectId }))) return;
  pending = { id, label: mode === 'local' ? 'Local tutor is thinking…' : 'Waiting for the cloud tutor…' };
  render();
  N.ask(id, mode, promptText, S.settings.endpoint, S.settings.cloudModel);
  window.scrollTo(0, document.body.scrollHeight);
}

function removeFrom(key, id) { if (confirm('Delete this item?')) { closeModal(); change(() => { S[key] = S[key].filter(x => x.id !== id); }); } }

function showProposal(proposal, subjectId = '') {
  const lines = proposal.values.map(v => `<div class="panel">${esc(proposal.kind === 'cards' ? v.question + '\n' + v.answer : v.unit + ' — ' + v.name)}</div>`).join('');
  modal(
    'Review suggested ' + proposal.kind,
    select('Assign to subject', 'subject', subjectOptions(), subjectId) + `<p class="note">Check every suggestion against your material. Confirm only if the proposed items are accurate.</p>${lines}`,
    v => {
      if (proposal.kind === 'topics' && !v.subject) { toast('Select a subject for syllabus topics.'); return false; }
      return change(() => {
        if (proposal.kind === 'cards') {
          for (const item of proposal.values) {
            if (!S.cards.some(c => c.subject === v.subject && c.question.trim().toLowerCase() === item.question.trim().toLowerCase())) {
              S.cards.push({ id: C.uid(), ...item, subject: v.subject, due: nowDate(), created: nowDate(), interval: 0, reps: 0, lapses: 0 });
            }
          }
        } else {
          const s = S.subjects.find(x => x.id === v.subject);
          if (s) {
            for (const t of proposal.values) {
              if (!s.topics.some(x => x.name === t.name && x.unit === t.unit)) {
                s.topics.push({ id: C.uid(), ...t, done: false, mastery: 'not_started' });
              }
            }
          }
        }
      });
    },
    'Add reviewed suggestions'
  );
}

function action(a, id) {
  const tday = nowDate();
  switch (a) {
    case 'go': go(id); break;
    case 'openSubject': page = 'subject'; currentSubject = id; render(); window.scrollTo(0, 0); break;
    case 'addSubject': case 'editSubject': editSubject(id); break;
    case 'deleteSubject':
      if (confirm('Delete subject? Its documents, tasks and cards will become unassigned.')) {
        closeModal();
        change(() => {
          S.subjects = S.subjects.filter(s => s.id !== id);
          for (const key of ['documents', 'tasks', 'cards', 'sessions', 'examAttempts']) {
            if (Array.isArray(S[key])) S[key].forEach(x => { if (x.subject === id) x.subject = ''; });
          }
        });
        go('subjects');
      }
      break;
    case 'addTask': case 'editTask': editTask(id); break;
    case 'addTaskOnDate': editTask('', id); break;
    case 'deleteTask': removeFrom('tasks', id); break;
    case 'toggleTask':
      change(() => {
        const idx = S.tasks.findIndex(x => x.id === id);
        if (idx < 0) return;
        const t = S.tasks[idx];
        if (!t.done) {
          const { completedTask, nextTask } = C.completeTask(t, tday);
          S.tasks[idx] = completedTask;
          if (nextTask) {
            S.tasks.push(nextTask);
            toast(`Completed. Next scheduled for ${nextTask.due}.`);
          }
        } else {
          t.done = false;
        }
      });
      break;
    case 'calPrev': calMonth = shiftMonth(calMonth, -1); render(); break;
    case 'calNext': calMonth = shiftMonth(calMonth, 1); render(); break;
    case 'calSelect': calSelected = id; render(); break;
    case 'histMode': historyMode = id; render(); break;
    case 'histPrev': historyMonth = shiftMonth(historyMonth, -1); render(); break;
    case 'histNext': historyMonth = shiftMonth(historyMonth, 1); render(); break;
    case 'addTopic':
      modal(
        'Add syllabus topic',
        field('Unit', 'unit', 'Unit 1', 'text', 'maxlength="60"') +
        field('Topic', 'name', '', 'text', 'required maxlength="200"') +
        select('Status', 'mastery', [['not_started', 'Not started'], ['covered', 'Covered (studied)'], ['mastered', 'Mastered (tested & confident)']], 'not_started'),
        v => change(() => S.subjects.find(s => s.id === id).topics.push({ id: C.uid(), unit: v.unit.trim(), name: v.name.trim(), mastery: v.mastery, done: v.mastery !== 'not_started' }))
      );
      break;
    case 'cycleTopic':
      change(() => {
        const t = S.subjects.find(s => s.id === currentSubject)?.topics.find(x => x.id === id);
        if (!t) return;
        const cur = C.topicMastery(t);
        const next = cur === 'not_started' ? 'covered' : cur === 'covered' ? 'mastered' : 'not_started';
        t.mastery = next;
        t.done = next !== 'not_started';
      });
      break;
    case 'toggleTopic': // legacy alias
      change(() => {
        const t = S.subjects.find(s => s.id === currentSubject)?.topics.find(x => x.id === id);
        if (t) { t.done = !t.done; t.mastery = t.done ? 'covered' : 'not_started'; }
      });
      break;
    case 'editTopic': editTopic(id); break;
    case 'deleteTopic':
      if (confirm('Remove topic?')) {
        closeModal();
        change(() => {
          const s = S.subjects.find(x => x.id === currentSubject);
          if (s) s.topics = s.topics.filter(t => t.id !== id);
        });
      }
      break;
    case 'addAssessment': editAssessment(id); break;
    case 'editAssessment': { const [sid, aid] = id.split('::'); editAssessment(sid, aid); break; }
    case 'deleteAssessment': {
      const [sid, aid] = id.split('::');
      if (confirm('Delete assessment component?')) {
        closeModal();
        change(() => {
          const s = S.subjects.find(x => x.id === sid);
          if (s && Array.isArray(s.assessments)) s.assessments = s.assessments.filter(x => x.id !== aid);
        });
      }
      break;
    }
    case 'logStudy': logStudy(id); break;
    case 'editSession': editSession(id); break;
    case 'deleteSession': removeFrom('sessions', id); break;
    case 'importDoc':
      if (requireNative()) modal('Import study documents', select('Document category', 'kind', [['syllabus', 'Syllabus'], ['notes', 'Lecture notes'], ['question bank', 'Question bank'], ['assignment', 'Assignment'], ['other', 'Other']], 'notes'), v => { N.importDocuments(id, v.kind); return true; }, 'Choose files');
      break;
    case 'viewDoc': {
      const d = S.documents.find(x => x.id === id); if (!d) break;
      modalSubmit = null;
      $('dialog-content').innerHTML = `<h2>${esc(d.title)}</h2>${(d.warnings || []).map(w => `<p class="note">${esc(w)}</p>`).join('')}<div class="doc-text spaced">${esc(d.markdown)}</div><div class="actions">${btn('Export Markdown', 'exportDoc', id, 'primary')}${btn('Copy text', 'copyDoc', id)}${btn('Close', 'closeModal')}</div>`;
      $('dialog').showModal();
      break;
    }
    case 'copyDoc': { const d = S.documents.find(x => x.id === id); if (d) copyText(`# ${d.title}\n\n${d.markdown}`); break; }
    case 'exportDoc': { const d = S.documents.find(x => x.id === id); if (d) exportText(d.title.replace(/\.[^.]+$/, '') + '.md', `# ${d.title}\n\n${d.markdown}`); break; }
    case 'deleteDoc': removeFrom('documents', id); break;
    case 'docCards': { const d = S.documents.find(x => x.id === id); if (d) prefill(`Using the document "${d.title}", draft 5 short active-recall questions with evidence-based answers. Return ONLY a JSON array of objects with string fields "question" and "answer". Include document title and page in each answer when known. I will review the proposal before saving.`, d.subject); break; }
    case 'docTopics': { const d = S.documents.find(x => x.id === id); if (d) prefill(`Extract the syllabus units and examinable topics from "${d.title}". Return ONLY a JSON array of objects with string fields "unit" and "name". Include only topics explicitly present; return at most 30 items.`, d.subject); break; }
    case 'reviewProposal': { const i = S.chat.findIndex(c => c.id === id), proposal = i >= 0 ? C.parseProposal(S.chat[i].text) : null; if (proposal) showProposal(proposal, S.chat[i - 1]?.subject || ''); break; }
    case 'pasteProposal': modal('Paste structured suggestions', select('Subject', 'subject', subjectOptions(), id || currentSubject) + textarea('JSON produced by an external AI', 'proposal', '', 'required maxlength="100000"'), v => { const proposal = C.parseProposal(v.proposal); if (!proposal) { toast('Expected a JSON array of question/answer or unit/name objects.'); return false; } closeModal(); showProposal(proposal, v.subject); return false; }, 'Review'); break;
    case 'addCard': editCard('', id); break;
    case 'editCard': editCard(id); break;
    case 'deleteCard': removeFrom('cards', id); break;
    case 'reveal': revealed = true; render(); break;
    case 'rate': {
      const c = S.cards.find(x => x.id === reviewId);
      if (c && revealed) {
        const level = Number(id);
        const practice = weeklyQueue !== null;
        const scheduled = !c.due || c.due <= tday;
        const updated = C.review(c, level, tday);
        revealed = false;
        reviewId = '';
        if (change(() => {
          if (!practice || scheduled) Object.assign(c, updated);
          else if (level === 1) { c.lapses = (c.lapses || 0) + 1; c.due = C.addDays(tday, 1); c.interval = 1; }
          S.reviews.push({ id: C.uid(), card: c.id, rating: level, date: tday, practice });
        })) {
          if (practice) weeklyQueue = weeklyQueue.filter(v => v !== c.id);
          render();
        }
      }
      break;
    }
    case 'weeklyDeck':
      stopExamTimer();
      examSession = null;
      page = 'recall';
      reviewId = '';
      revealed = false;
      weeklyQueue = C.weeklyDeck(S, tday).map(c => c.id);
      weeklyTotal = weeklyQueue.length;
      render();
      window.scrollTo(0, 0);
      if (!weeklyTotal) toast('Add recall cards or import reviewed AI suggestions to begin.');
      break;
    case 'endWeekly': go('recall'); break;
    case 'openExamSetup': openExamSetup(id); break;
    case 'examReveal':
      if (!examSession) break;
      examSession.draft = $('examDraft')?.value || '';
      examSession.revealed = true;
      render();
      break;
    case 'examScore': {
      if (!examSession || !examSession.revealed) break;
      const score = Number(id) || 0;
      const item = examSession.items[examSession.index];
      examSession.scores.push(score);
      // Update card schedule conservatively if backed by a recall card
      if (!item.fromBank) {
        const card = S.cards.find(c => c.id === item.id);
        if (card) {
          const level = score === 0 ? 1 : score === 5 ? 2 : score === 8 ? 3 : 4;
          const scheduled = !card.due || card.due <= tday;
          const updated = C.review(card, level, tday);
          change(() => {
            if (scheduled) Object.assign(card, updated);
            else if (level === 1) { card.lapses = (card.lapses || 0) + 1; card.due = C.addDays(tday, 1); card.interval = 1; }
            S.reviews.push({ id: C.uid(), card: card.id, rating: level, date: tday, practice: true });
          });
        }
      }
      examSession.index += 1;
      examSession.revealed = false;
      examSession.draft = '';
      if (examSession.index >= examSession.items.length) {
        stopExamTimer();
        const total = examSession.scores.reduce((a, b) => a + b, 0);
        const max = examSession.items.length * 10;
        const entry = {
          id: C.uid(),
          date: tday,
          subject: examSession.subject || '',
          sourceLabel: examSession.sourceLabel || 'mixed',
          count: examSession.items.length,
          score: total,
          max
        };
        change(() => {
          if (!Array.isArray(S.examAttempts)) S.examAttempts = [];
          S.examAttempts.push(entry);
        });
      } else {
        if (examSession.timerMode === 'per_q') examSession.secondsLeft = 180;
        render();
      }
      break;
    }
    case 'endExam': stopExamTimer(); examSession = null; page = 'recall'; render(); window.scrollTo(0, 0); break;
    case 'weekly': prefill(C.weeklyPrompt(S, tday)); break;
    case 'weeklyExport': exportText('Weekend_recall_prompt.md', C.weeklyPrompt(S, tday)); break;
    case 'copyQuestion': { const q = $('question')?.value; if (!q?.trim()) { toast('Enter your question first'); break; } copyText(q.startsWith('Create a weekend active-recall session') ? q : C.prompt(S, q, $('scope')?.value || '', S.chat)); break; }
    case 'exportQuestion': { const q = $('question')?.value; if (!q?.trim()) { toast('Enter your question first'); break; } exportText('Tutor_prompt.md', q.startsWith('Create a weekend active-recall session') ? q : C.prompt(S, q, $('scope')?.value || '', S.chat)); break; }
    case 'shareQuestion': { const q = $('question')?.value; if (!q?.trim()) { toast('Enter your question first'); break; } if (requireNative()) N.shareText(q.startsWith('Create a weekend active-recall session') ? q : C.prompt(S, q, $('scope')?.value || '', S.chat)); break; }
    case 'answerCard': { const i = S.chat.findIndex(x => x.id === id); if (i >= 0) editCard('', S.chat[i - 1]?.subject || '', S.chat[i - 1]?.text?.slice(0, 1500) || '', S.chat[i].text?.slice(0, 6000) || ''); break; }
    case 'clearChat': if (!pending && confirm('Clear chat history?')) change(() => { S.chat = []; }); else if (pending) toast('Wait for the current tutor response'); break;
    case 'reqNotif': if (requireNative() && typeof N.requestNotificationPermission === 'function') N.requestNotificationPermission(); break;
    case 'testNotif': if (requireNative() && typeof N.testNotification === 'function') N.testNotification(); break;
    case 'importModel': if (requireNative()) N.importModel(); break;
    case 'removeKey': if (requireNative() && confirm('Remove saved cloud API key?')) N.setCloudKey(''); break;
    case 'backupExport': exportText('SemesterOS_backup.json', JSON.stringify(S, null, 2), 'application/json'); break;
    case 'backupImport': if (requireNative()) N.importBackup(); break;
    case 'allExport': {
      const slug = (S.settings.semesterLabel || 'Semester').replace(/[^a-zA-Z0-9]+/g, '_');
      exportText(`${slug}_study_context.md`, markdownAll());
      break;
    }
    case 'resetData':
      modal(
        'Clear all study data?',
        '<p class="note">Export a JSON backup first. This deletes all subjects, notes, cards, reviews, sessions, exam attempts and tasks on this device. API keys are managed separately.</p>' +
        field('Type DELETE to confirm', 'confirmText', '', 'text', 'required autocomplete="off"'),
        v => {
          if (v.confirmText.trim() !== 'DELETE') { toast('Type DELETE exactly to clear all data.'); return false; }
          readOnly = false;
          const keptSettings = { ...C.defaults().settings };
          S = C.defaults();
          S.settings = keptSettings;
          if (save()) { go('today'); toast('All study data cleared.'); }
          return true;
        },
        'Clear data'
      );
      break;
    case 'closeModal': closeModal(); break;
  }
}

window.receiveNative = function (payload) {
  try {
    const { type, data } = JSON.parse(payload);
    switch (type) {
      case 'documents': {
        const created = nowDate();
        const docs = data.docs.map(d => ({ ...d, id: C.uid(), created }));
        if (change(() => S.documents.push(...docs))) {
          toast(`${docs.length} document(s) imported${data.errors.length ? '; ' + data.errors.join('; ') : ''}`);
        }
        break;
      }
      case 'answer':
        if (pending?.id === data.id) {
          pending = null;
          change(() => S.chat.push({ id: C.uid(), role: 'assistant', provider: data.mode, text: data.answer }));
          if (page === 'tutor') window.scrollTo(0, document.body.scrollHeight);
        }
        break;
      case 'answerError': pending = null; render(); toast(data.message); break;
      case 'backup': {
        const restored = C.validateState(JSON.parse(data.text));
        if (confirm('Replace all SemesterOS study data with this backup?')) {
          const old = S; const wasReadOnly = readOnly;
          S = restored; readOnly = false;
          if (save()) { go('today'); toast('Backup restored'); }
          else { S = old; readOnly = wasReadOnly; render(); }
        }
        break;
      }
      case 'openTab':
        if (['today', 'subjects', 'recall', 'tutor', 'progress', 'calendar', 'history', 'settings'].includes(data.tab)) go(data.tab);
        break;
      case 'notificationStatus':
        render();
        toast(data.granted && data.enabled ? 'Notifications enabled.' : 'Notification permission not granted.');
        break;
      case 'model': case 'status': render(); toast(data.message || 'Settings updated'); break;
      case 'busy': case 'notice': case 'error': toast(data.message); break;
    }
  } catch (e) {
    toast('Action failed: ' + e.message);
  }
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]');
  if (b) { e.preventDefault(); action(b.dataset.action, b.dataset.id || ''); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'scope') currentSubject = e.target.value;
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target;
  const v = Object.fromEntries(new FormData(form));
  if (form.id === 'modalForm' && modalSubmit) {
    const result = modalSubmit(v);
    if (result !== false) closeModal();
  } else if (form.id === 'askForm') {
    ask($('question').value, $('scope').value);
  } else if (form.id === 'settingsForm') {
    if (Number(v.priorPoints) > 10 * Number(v.priorCredits)) {
      toast('Grade points cannot exceed 10 × previous credits');
      return;
    }
    change(() => Object.assign(S.settings, v, {
      semesterLabel: (v.semesterLabel || 'Current Semester').trim(),
      timezone: (v.timezone || 'Asia/Kolkata').trim(),
      weekendDay: Number(v.weekendDay),
      target: Number(v.target),
      priorCredits: Number(v.priorCredits),
      priorPoints: Number(v.priorPoints)
    }));
    if (N && typeof N.syncReminders === 'function') N.syncReminders();
    toast('Settings saved');
  } else if (form.id === 'reminderForm') {
    const fd = new FormData(form);
    change(() => {
      S.settings.reminders = {
        dailyEnabled: fd.get('dailyEnabled') === 'on',
        dailyTime: String(v.dailyTime || '19:30'),
        weekendEnabled: fd.get('weekendEnabled') === 'on',
        weekendTime: String(v.weekendTime || '10:00'),
        deadlineEnabled: fd.get('deadlineEnabled') === 'on',
        deadlineDays: Math.max(0, Math.min(14, Number(v.deadlineDays) || 0))
      };
    });
    if (N && typeof N.syncReminders === 'function') N.syncReminders();
    toast('Reminder schedule saved');
  } else if (form.id === 'keyForm' && requireNative()) {
    N.setCloudKey(v.key);
    form.reset();
  }
});

load();
render();
