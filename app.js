(function () {
  'use strict';
  const L = window.WorkoutLib;
  const KEY = 'workout-app.v1';
  const view = document.getElementById('view');
  const title = document.getElementById('page-title');
  const TITLES = { workout: 'Workout', stretch: 'Daily stretching', meals: 'Meals', shopping: 'Shopping list', progress: 'Progress', body: 'Body map', data: 'Import & backup' };
  const UNITS = [['g', 'g'], ['oz', 'oz'], ['lb', 'lb'], ['cup', 'cup'], ['tbsp', 'tbsp'], ['tsp', 'tsp']];

  let exercises = [];
  let index = null;
  let state = load();
  let tab = 'workout';
  let selectedDay = 0;
  let mealUnit = state.mealUnit || 'g';
  let search = '';
  let doneStretch = {}; // { 'dayTitle|kind|exercise_id': true } for the current session, cleared on save
  let bodyMode = 'sore';

  // ---- helpers -------------------------------------------------------------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return Object.assign(blank(), JSON.parse(raw));
    } catch (e) { /* fall through */ }
    return blank();
  }
  function blank() {
    return { workoutPlan: null, mealPlan: null, logs: [], pantry: [], checked: {}, mealUnit: 'g', soreness: {} };
  }
  let planSyncTimer = null;
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { toast('Storage is full. Export a backup and remove old logs.', 'err'); }
    schedulePlanSync();
  }
  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function exName(id) {
    const e = index && index.byId.get(id);
    return e ? e.name : id;
  }
  // Shown fixed at the top of the screen, so it is visible even when the save button is far down the list.
  function toast(text, kind) {
    const box = document.createElement('div');
    box.className = 'msg toast ' + (kind || 'ok');
    box.textContent = text;
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 4000);
  }

  // ---- animation (two frames alternate; one timer drives all) --------------
  function animHTML(ex) {
    const imgs = ex && ex.images ? ex.images : [];
    if (!imgs.length) return '<div class="anim"><div class="noimg">No animation for this exercise</div></div>';
    const frames = imgs.slice(0, 2).map((src, i) =>
      '<img src="' + esc(src) + '" alt="' + esc((ex.name || '') + ' position ' + (i + 1)) + '" class="' + (i === 0 ? 'show' : '') + '">').join('');
    return '<div class="anim" data-n="' + imgs.slice(0, 2).length + '" data-frame="0">' + frames + '</div>';
  }
  setInterval(() => {
    document.querySelectorAll('.anim[data-n="2"]:not([data-paused])').forEach((el) => {
      const next = el.dataset.frame === '1' ? '0' : '1';
      el.dataset.frame = next;
      el.querySelectorAll('img').forEach((img, i) => img.classList.toggle('show', String(i) === next));
    });
  }, 700);

  // ---- rendering -----------------------------------------------------------
  function setTab(t) {
    tab = t;
    title.textContent = TITLES[t];
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    render();
    window.scrollTo(0, 0);
  }
  function render() {
    if (!index) { view.innerHTML = '<p class="muted">Loading exercises…</p>'; return; }
    const map = { workout: renderWorkout, stretch: renderStretch, meals: renderMeals, shopping: renderShopping, progress: renderProgress, body: renderBody, data: renderData };
    map[tab]();
  }

  // Daily stretching tab: a row of the last seven days (tap one to tick it), with each stretch, its demo, a timer and a tick for each side and set.
  // Ticks are kept for two weeks.
  function renderStretch() {
    const picks = L.dailyStretchFor(exercises);
    const today = todayISO();
    const oldest = addDaysISO(today, -13);
    const selDay = state.stretchDay && state.stretchDay >= oldest && state.stretchDay <= today ? state.stretchDay : today;
    const allTicks = state.dailyStretch || {};
    const counts = state.stretchSets || {};
    const keysFor = (picks2) => picks2.flatMap((p) => {
      const n = counts[p.exercise.id] || 1;
      const sides = p.sides === 2 ? ['L', 'R'] : ['B'];
      return sides.flatMap((side) => Array.from({ length: n }, (_, i) => ({ p, key: p.exercise.id + '|' + side + '|' + i, side, i })));
    });
    const allKeys = keysFor(picks);
    const doneOn = (d) => allKeys.filter((k) => (allTicks[d] || {})[k.key]).length;
    // Seven-day row, oldest on the left, today on the right.
    let chips = '';
    for (let back = 6; back >= 0; back--) {
      const d = addDaysISO(today, -back);
      const done = doneOn(d);
      const all = done === allKeys.length && allKeys.length > 0;
      const label = new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' });
      const num = Number(d.slice(8, 10));
      chips += '<button class="chip' + (d === selDay ? ' on' : '') + '" data-stretch-day="' + d + '" style="text-align:center;min-width:44px;padding:6px 4px">' +
        label + '<br>' + num + (all ? ' ✓' : (done ? ' · ' + done : '')) + '</button>';
    }
    const ticks = allTicks[selDay] || {};
    const cards = picks.map((p) => {
      const n = counts[p.exercise.id] || 1;
      const sides = p.sides === 2 ? ['L', 'R'] : ['B'];
      const label = { L: 'Left', R: 'Right', B: 'Both' };
      let boxes = '';
      let allDone = true;
      for (const side of sides) {
        for (let i = 0; i < n; i++) {
          const key = p.exercise.id + '|' + side + '|' + i;
          if (!ticks[key]) allDone = false;
          boxes += '<label class="check" style="margin:0 12px 0 0"><input type="checkbox" data-daily-set="' + esc(key) + '" data-date="' + selDay + '" ' + (ticks[key] ? 'checked' : '') + '> ' + label[side] + (n > 1 ? ' ' + (i + 1) : '') + '</label>';
        }
      }
      return '<div class="lift' + (allDone ? ' done' : '') + '">' +
        '<div><strong>' + esc(p.exercise.name) + '</strong></div>' +
        '<div class="meta">' + esc(p.muscle) + ' · hold ' + esc(p.hold_sec) + ' s' + (p.sides === 2 ? ' each side' : '') + '</div>' +
        '<div class="row" style="margin:8px 0">' + boxes + '</div>' +
        '<div class="row" style="margin:6px 0"><span class="muted">Sets per side</span>' +
          '<button class="chip" data-daily-count="' + esc(p.exercise.id) + '" data-delta="-1">− set</button>' +
          '<button class="chip" data-daily-count="' + esc(p.exercise.id) + '" data-delta="1">+ set</button>' +
          '<button class="chip" data-timer="' + esc(p.hold_sec) + '" data-label="' + esc(p.exercise.name) + ' hold">Timer ' + esc(p.hold_sec) + ' s</button></div>' +
        detailsHTML(p.exercise) +
        '</div>';
    }).join('');
    const shown = doneOn(selDay);
    const dayName = new Date(selDay + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    view.innerHTML = '<h2>Daily stretching</h2>' +
      '<div class="row" style="margin-bottom:10px">' + chips + '</div>' +
      '<p class="muted" style="font-size:13px">' + esc(dayName) + (selDay === today ? ' (today)' : '') + ' · about ' + L.dailyMinutes(picks, counts) + ' minutes · ' + shown + ' of ' + allKeys.length + ' done</p>' +
      cards;
  }

  // Workout -----------------------------------------------------------------
  // One chip per plan for the next four weeks, so a later week can be looked at before it starts.
  function planPicker() {
    const choices = state.planChoices || [];
    if (choices.length < 2) return '';
    const today = todayISO();
    const shortDate = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return '<div class="muted" style="font-size:12px;margin-bottom:4px">Plans</div><div class="row">' +
      choices.map((c) => {
        const when = !c.starts || c.starts <= today ? 'current' : 'from ' + shortDate(c.starts);
        return '<button class="chip ' + (c.id === state.planId ? 'on' : '') + '" data-plan="' + esc(c.id) + '">' +
          esc((c.plan && c.plan.name) || 'Workout plan') + ' (' + when + ')</button>';
      }).join('') + '</div>';
  }

  function renderWorkout() {
    const plan = state.workoutPlan;
    let html = '';
    if (!plan) {
      html += '<div class="card"><h3>No workout plan yet</h3><p class="muted">Plan with Claude, then paste or upload the JSON in the Import tab.</p></div>';
    } else {
      selectedDay = Math.min(selectedDay, plan.days.length - 1);
      html += planPicker();
      html += '<h2>' + esc(plan.name) + '</h2><div class="row">';
      plan.days.forEach((d, i) => {
        html += '<button class="chip ' + (i === selectedDay ? 'on' : '') + '" data-day="' + i + '">' + esc(d.day || 'Day ' + (i + 1)) + (loggedThisWeek(d.title) ? ' ✓' : '') + '</button>';
      });
      html += '</div>';
      const day = plan.days[selectedDay];
      const dd = (state.drafts || {})[day.title] || {};
      for (const k of Object.keys(dd)) if (k.startsWith('stretch|')) doneStretch[k.slice(8)] = dd[k];
      html += '<h2>' + esc(day.title || 'Today') + '</h2>';
      html += soreCheck(day);
      html += logSession(day, plan);
    }
    html += activitySection();
    html += librarySection();
    view.innerHTML = html;
  }

  // Asks about soreness before training any muscle that is at least moderately sore.
  function soreCheck(day) {
    const sore = soreByRegion(true);
    const today = todayISO();
    const manual = (state.soreness || {})[today] || {};
    const due = dayRegions(day).filter((r) => sore[r] && sore[r].level >= 2);
    if (!due.length) return '';
    const levels = ['None', 'Mild', 'Moderate', 'Severe'];
    return '<div class="card warn"><h3>Still sore?</h3>' +
      '<p class="muted">These muscles are in today\'s workout and look sore. Confirm how they feel before you train.</p>' +
      due.map((r) => '<div class="row"><span>' + esc(REGION_NAMES[r] || r) + '</span>' +
        '<span class="muted" style="margin-left:auto">estimated ' + levels[sore[r].level] + '</span></div>' +
        soreChips(r, manual[r])).join('') +
      '</div>';
  }

  // Which lift has its replacement list open: { day, idx }, or null.
  let swapOpen = null;

  // Lists exercises for the same muscles that can take this lift's place.
  function swapPanel(i) {
    const day = state.workoutPlan.days[selectedDay];
    const ex = day.exercises[i];
    const options = L.replacementsFor(ex.exercise_id, exercises, day.exercises.map((x) => x.exercise_id), 12);
    if (!options.length) {
      return '<div class="card"><p class="muted">No other lifts work these same muscles.</p>' +
        '<button class="chip" data-cancel-swap="1">Close</button></div>';
    }
    return '<div class="card"><h3>Replace with</h3>' +
      '<p class="muted">Same muscles. Your sets, reps, rest and notes stay the same.</p>' +
      options.map((o) => '<div class="row" style="margin:6px 0"><span>' + esc(o.name) + '</span>' +
        '<span class="muted" style="margin-left:auto;font-size:12px">' + esc(o.equipment || '') + '</span>' +
        '<button class="chip" data-swap-to="' + esc(o.id) + '" data-swap-idx="' + i + '">Use</button></div>').join('') +
      '<button class="chip" data-cancel-swap="1" style="margin-top:8px">Close</button></div>';
  }

  function lastWeightFor(exId) {
    const rows = L.exerciseHistory(state.logs, exId);
    return rows.length ? rows[rows.length - 1].topWeight : '';
  }

  // Demo and instructions stay closed until opened, so the list stays short.
  function detailsHTML(e) {
    if (!e) return '';
    let html = '';
    if (e.images && e.images.length) {
      html += '<details><summary>Show demo</summary><div style="margin-top:8px">' + animHTML(e) + '</div></details>';
    }
    if (e.instructions && e.instructions.length) {
      html += '<details><summary>How to do it</summary><ol>' + e.instructions.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol></details>';
    }
    return html;
  }

  // Warmup or cooldown moves, each with a tick box and a timer. Ticks are saved with the workout log.
  function stretchBlock(kind, day, cfg) {
    const ids = day.exercises.map((e) => e.exercise_id);
    const isWarm = kind === 'warmup';
    const picks = isWarm ? L.warmupFor(ids, exercises) : L.cooldownFor(ids, exercises, { hold_sec: cfg.hold_sec });
    if (!picks.length) return '';
    const intro = isWarm
      ? 'Light cardio, then slow reps of each move before your first lift.'
      : 'One stretch for each muscle you trained. Hold each for about ' + esc(cfg.hold_sec) + ' seconds.';
    let html = '<h3 style="margin-top:14px">' + (isWarm ? 'Warmup' : 'Cooldown stretches') + '</h3>' +
      '<p class="muted" style="font-size:13px">' + intro + '</p>';
    picks.forEach((p, i) => {
      const key = day.title + '|' + kind + '|' + p.exercise.id;
      const done = !!doneStretch[key];
      const meta = isWarm
        ? (p.minutes ? p.minutes + ' min easy pace' : (p.reps || 10) + ' slow reps each side')
        : esc(p.muscle) + ' · hold ' + cfg.hold_sec + ' s';
      const secs = isWarm ? (p.minutes ? p.minutes * 60 : 30) : cfg.hold_sec;
      const timerText = isWarm ? (p.minutes ? p.minutes + ' min' : '30 s') : cfg.hold_sec + ' s';
      html += '<div class="lift' + (done ? ' done' : '') + '" data-stretch-row="' + esc(key) + '">' +
        '<label class="check" style="margin:0 0 4px"><input type="checkbox" data-stretch="' + esc(key) + '" ' + (done ? 'checked' : '') + '>' +
        '<span><strong>' + (i + 1) + '. ' + esc(p.exercise.name) + '</strong></span></label>' +
        '<div class="meta">' + meta + '</div>' +
        '<div class="row" style="margin:6px 0"><button class="chip" data-timer="' + secs + '" data-label="' + esc(p.exercise.name) + (isWarm ? '' : ' hold') + '">Timer ' + esc(timerText) + '</button></div>' +
        detailsHTML(p.exercise) +
        '</div>';
    });
    return html;
  }

  // One lift: name, sets and reps, last weight, target, the set log with weights, then the demo and replace controls.
  function liftBlock(ex, i, d) {
    const e = index.byId.get(ex.exercise_id);
    const last = lastWeightFor(ex.exercise_id);
    const hasLast = last !== '' && last != null;
    const rest = ex.rest_sec || 90;
    const meta = esc(ex.sets) + ' sets × ' + esc(ex.reps || '?') + ' reps' +
      (ex.rest_sec ? ' · rest ' + esc(ex.rest_sec) + 's' : '') +
      (hasLast ? ' · last ' + esc(last) + ' lb' : '');
    const skipped = !!d[ex.exercise_id + '|skip'];
    const dis = skipped ? ' disabled' : '';
    let rows = '';
    let ticked = 0;
    for (let s = 0; s < ex.sets; s++) {
      const key = ex.exercise_id + '|' + s;
      const repsV = d[key + '|reps'] != null ? d[key + '|reps'] : (parseInt(ex.reps, 10) || '');
      const wV = d[key + '|weight_lb'] != null ? d[key + '|weight_lb'] : (ex.target_lb != null ? ex.target_lb : (hasLast ? last : ''));
      const done = !!d[key + '|done'];
      if (done) ticked++;
      rows += '<tr class="' + (done ? 'done' : '') + '"><td><label class="check" style="margin:0"><input type="checkbox" data-done="' + esc(key) + '" ' + (done ? 'checked' : '') + dis + '> Set ' + (s + 1) + '</label></td>' +
        '<td><input class="num" inputmode="numeric" data-ex="' + esc(ex.exercise_id) + '" data-set="' + s + '" data-f="reps" value="' + esc(repsV) + '" placeholder="reps"' + dis + '></td>' +
        '<td><input class="num" inputmode="decimal" data-ex="' + esc(ex.exercise_id) + '" data-set="' + s + '" data-f="weight_lb" value="' + esc(wV) + '" placeholder="lb"' + dis + '></td>' +
        '<td><button class="chip" data-timer="' + rest + '" data-label="' + esc(exName(ex.exercise_id)) + ' rest">Rest ' + esc(rest) + 's</button></td></tr>';
    }
    const muscles = e ? [].concat(e.primaryMuscles, e.secondaryMuscles).map((m) => '<span class="pill">' + esc(m) + '</span>').join('') : '';
    return '<div class="lift' + (ex.sets && ticked === ex.sets ? ' done' : '') + (skipped ? ' skipped' : '') + '">' +
      '<div><strong>' + (i + 1) + '. ' + esc(e ? e.name : ex.exercise_id) + '</strong></div>' +
      '<div class="meta">' + meta + '</div>' +
      (ex.notes ? '<div class="meta">' + esc(ex.notes) + '</div>' : '') +
      '<div class="row" style="margin:8px 0"><span class="muted">Target</span>' +
        '<input class="num" inputmode="decimal" data-target="' + esc(ex.exercise_id) + '" value="' + esc(ex.target_lb != null ? ex.target_lb : '') + '" placeholder="lb">' +
        '<button class="chip" data-adjust="' + esc(ex.exercise_id) + '" data-step="-5">−5 lb</button>' +
        '<button class="chip" data-adjust="' + esc(ex.exercise_id) + '" data-step="5">+5 lb</button>' +
        '<button class="chip" data-sets="' + esc(ex.exercise_id) + '" data-delta="-1">− set</button>' +
        '<button class="chip" data-sets="' + esc(ex.exercise_id) + '" data-delta="1">+ set</button></div>' +
      '<table><thead><tr><th></th><th>Reps</th><th>Weight</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div style="margin-top:6px">' + muscles + '</div>' +
      detailsHTML(e) +
      '<div class="row" style="margin-top:8px"><button class="chip" data-skip="' + esc(ex.exercise_id) + '">' + (skipped ? 'Restore' : 'Skip today') + '</button>' +
      (e ? '<button class="chip" data-replace="' + i + '">Replace</button>' : '') + '</div>' +
      (swapOpen && swapOpen.day === selectedDay && swapOpen.idx === i ? swapPanel(i) : '') +
      '</div>';
  }

  // Session drafts: every set value and stretch tick is saved as it changes, so nothing is lost if the page closes.
  function draftFor(title) {
    state.drafts = state.drafts || {};
    if (!state.drafts[title]) state.drafts[title] = {};
    return state.drafts[title];
  }

  // The whole day in one list: warmup, each lift with its set log, then cooldown, so nothing needs a scroll back up.
  function logSession(day, plan) {
    const d = (state.drafts || {})[day.title] || {};
    const showCooldown = !plan.cooldown || plan.cooldown.enabled !== false;
    const weekNote = loggedThisWeek(day.title)
      ? (() => {
          const next = nextUnloggedDay();
          return '<div class="msg ok">' + esc(day.day || day.title) + ' is logged for this week. ' +
            (next >= 0 ? 'Next up: ' + esc(plan.days[next].day || plan.days[next].title) + '.' : 'Every workout is logged this week.') + '</div>';
        })()
      : '';
    return '<h2>Log this workout</h2><div class="card">' + weekNote +
      '<label>Date</label><input type="date" id="log-date" value="' + esc(d.__date || todayISO()) + '">' +
      '<p class="muted" style="font-size:12px">Each entry is saved as you type, so nothing is lost if the page closes.</p>' +
      stretchBlock('warmup', day, plan.cooldown || {}) +
      '<h3 style="margin-top:14px">Lifts</h3>' +
      '<div class="row" style="margin:6px 0"><button id="check-all" data-day="' + selectedDay + '">Check all sets</button></div>' +
      day.exercises.map((ex, i) => liftBlock(ex, i, d)).join('') +
      (showCooldown ? stretchBlock('cooldown', day, plan.cooldown || {}) : '') +
      (loggedThisWeek(day.title)
        ? ''
        : '<div class="row" style="margin-top:12px"><button class="primary" id="save-session" data-day="' + selectedDay + '">Save workout</button></div>') +
      '</div>';
  }

  // A week runs Monday to Sunday. A day counts as logged for the week when a saved workout for it has a date in that week.
  function padDate(dt) {
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
  }
  function addDaysISO(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d + n);
    return padDate(dt);
  }
  function mondayOf(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const dow = (new Date(y, m - 1, d).getDay() + 6) % 7;
    return addDaysISO(iso, -dow);
  }
  // A plan's week is the Monday-to-Sunday week it starts in. A plan with no start date uses this week.
  function loggedThisWeek(title) {
    const start = mondayOf(state.planStarts || todayISO());
    const end = addDaysISO(start, 6);
    return state.logs.some((l) => l.day === title && l.date >= start && l.date <= end);
  }
  // Index of the first plan day not yet logged this week, or -1 when every day is logged.
  function nextUnloggedDay() {
    if (!state.workoutPlan) return -1;
    return state.workoutPlan.days.findIndex((d) => !loggedThisWeek(d.title));
  }

  function saveSession(dayIdx) {
    const day = state.workoutPlan.days[dayIdx];
    if (loggedThisWeek(day.title)) { toast(day.title + ' is already logged this week.', 'err'); return; }
    const date = document.getElementById('log-date').value || todayISO();
    const dayDraft = (state.drafts || {})[day.title] || {};
    const entries = day.exercises.filter((ex) => !dayDraft[ex.exercise_id + '|skip']).map((ex) => {
      const sets = [];
      for (let s = 0; s < ex.sets; s++) {
        const reps = view.querySelector('[data-ex="' + ex.exercise_id + '"][data-set="' + s + '"][data-f="reps"]');
        const wt = view.querySelector('[data-ex="' + ex.exercise_id + '"][data-set="' + s + '"][data-f="weight_lb"]');
        if (reps && wt && Number(reps.value) > 0) sets.push({ reps: Number(reps.value), weight_lb: Number(wt.value) || 0 });
      }
      return { exercise_id: ex.exercise_id, sets };
    }).filter((e) => e.sets.length);
    const prefix = day.title + '|';
    const doneIds = (kind) => Object.keys(doneStretch).filter((k) => k.startsWith(prefix + kind + '|') && doneStretch[k])
      .map((k) => k.split('|')[2]);
    const warmup = doneIds('warmup');
    const cooldown = doneIds('cooldown');
    if (!entries.length && !warmup.length && !cooldown.length) { toast('Enter reps or tick a stretch first.', 'err'); return; }
    // Replace an earlier save for the same date and day, so re-saving does not duplicate.
    state.logs = state.logs.filter((l) => !(l.date === date && l.day === day.title));
    const log = { date, day: day.title, entries, warmup, cooldown };
    state.logs.push(log);
    if (state.drafts) delete state.drafts[day.title];
    save();
    queueUpload(log);
    Object.keys(doneStretch).forEach((k) => { if (k.startsWith(prefix)) delete doneStretch[k]; });
    const next = nextUnloggedDay();
    selectedDay = next >= 0 ? next : dayIdx;
    toast('Saved ' + date + ' workout.', 'ok');
    render();
  }

  // Other activity (squash, biking and so on). Kept apart from the lift logs. It counts toward the body map, not toward the week's days.
  const ACTIVITY_IDEAS = ['Squash', 'Biking', 'Running', 'Swimming', 'Basketball', 'Disc golf', 'Walking', 'Hiking', 'Tennis'];
  // Which body-map muscles each activity works. Primary counts in full, secondary counts half.
  const ACTIVITY_MUSCLES = {
    squash: { primary: ['quadriceps', 'calves', 'glutes'], secondary: ['forearms', 'shoulders', 'obliques'] },
    biking: { primary: ['quadriceps', 'hamstrings', 'glutes'], secondary: ['calves'] },
    running: { primary: ['quadriceps', 'hamstrings', 'calves', 'glutes'], secondary: ['abdominals'] },
    swimming: { primary: ['lats', 'shoulders'], secondary: ['triceps', 'chest', 'abdominals'] },
    basketball: { primary: ['quadriceps', 'calves'], secondary: ['glutes', 'shoulders', 'forearms'] },
    'disc golf': { primary: ['shoulders', 'obliques'], secondary: ['forearms', 'middle back'] },
    walking: { primary: ['calves', 'glutes'], secondary: ['hamstrings'] },
    hiking: { primary: ['quadriceps', 'glutes', 'calves'], secondary: ['hamstrings', 'lower back'] },
    tennis: { primary: ['shoulders', 'forearms', 'obliques'], secondary: ['quadriceps', 'calves', 'glutes'] },
  };
  // Activities count toward the body map as sets: about one set per 15 minutes.
  // Common short names map to the activity they mean, so "Walk" counts as walking and "Bike" as biking.
  const ACTIVITY_ALIASES = { walk: 'walking', run: 'running', bike: 'biking', cycling: 'biking', bicycle: 'biking', swim: 'swimming', hike: 'hiking' };
  function activityKey(name) { const k = L.normalizeName(name); return ACTIVITY_ALIASES[k] || k; }
  function bodyLogs() {
    const acts = (state.activities || []).filter((a) => ACTIVITY_MUSCLES[activityKey(a.name)]);
    return state.logs.concat(acts.map((a) => ({
      date: a.date, day: 'activity',
      entries: [{ exercise_id: 'activity:' + activityKey(a.name), sets: Array.from({ length: Math.max(1, Math.round(a.minutes / 15)) }, () => ({ reps: 1, weight_lb: 0 })) }],
    })));
  }
  function bodyExercises() {
    const virtual = Object.keys(ACTIVITY_MUSCLES).map((k) => ({
      id: 'activity:' + k, name: k, primaryMuscles: ACTIVITY_MUSCLES[k].primary, secondaryMuscles: ACTIVITY_MUSCLES[k].secondary,
    }));
    return exercises.concat(virtual);
  }
  function activitySection() {
    return '<h2>Other activity</h2><div class="card">' +
      '<label>Activity</label><input id="act-name" list="act-ideas" placeholder="e.g. Squash" maxlength="99">' +
      '<datalist id="act-ideas">' + ACTIVITY_IDEAS.map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist>' +
      '<div class="row"><div><label>Minutes</label><input id="act-minutes" class="num" inputmode="numeric" placeholder="45"></div>' +
      '<div><label>Date</label><input id="act-date" type="date" value="' + esc(todayISO()) + '"></div></div>' +
      '<label>How hard</label><select id="act-intensity"><option value="easy">Easy</option><option value="moderate" selected>Moderate</option><option value="hard">Hard</option></select>' +
      '<label>Notes (optional)</label><input id="act-notes" placeholder="e.g. 3 games" maxlength="499">' +
      '<div class="row" style="margin-top:8px"><button class="primary" id="save-activity">Save activity</button></div>' +
      '</div>';
  }

  function librarySection() {
    const q = L.normalizeName(search);
    const hits = q ? exercises.filter((e) => e.name.toLowerCase().includes(q)).slice(0, 30) : [];
    let html = '<h2>Exercise library</h2><div class="card">' +
      '<input id="lib-search" placeholder="Search ' + exercises.length + ' exercises" value="' + esc(search) + '">';
    hits.forEach((e) => {
      html += '<details style="margin-top:10px"><summary>' + esc(e.name) + '</summary>' +
        '<div style="margin-top:8px">' + animHTML(e) + '</div>' +
        '<div>' + [].concat(e.primaryMuscles, e.secondaryMuscles).map((m) => '<span class="pill">' + esc(m) + '</span>').join('') + '</div>' +
        (e.instructions.length ? '<ol>' + e.instructions.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' : '') +
        '</details>';
    });
    if (q && !hits.length) html += '<p class="muted">No matches.</p>';
    return html + '</div>';
  }

  // Meals -------------------------------------------------------------------
  function unitSelect(id, value) {
    return '<select id="' + id + '" style="width:auto">' +
      UNITS.map(([v, label]) => '<option value="' + v + '"' + (v === value ? ' selected' : '') + '>' + label + '</option>').join('') +
      '</select>';
  }

  // Meals: a card per meal (plain colored cards for now), grouped by day. Tapping a card opens its macros, ingredients and steps.
  let openMeal = null;
  const MEAL_COLORS = { Breakfast: '#f59e0b', Lunch: '#10b981', Dinner: '#3b82f6', Snack: '#a855f7' };
  function mealTypes(meals) {
    const out = new Map();
    meals.forEach((m) => { if (m.slot) out.set(m, m.slot.charAt(0).toUpperCase() + m.slot.slice(1)); });
    meals.forEach((m) => { if (out.has(m)) return; if (/bagel|paratha|breakfast/i.test(m.name)) out.set(m, 'Breakfast'); else if (/shake|snack|toast|pinwheel|bites/i.test(m.name)) out.set(m, 'Snack'); });
    const rest = meals.filter((m) => !out.has(m));
    rest.forEach((m, i) => out.set(m, i === rest.length - 1 ? 'Dinner' : 'Lunch'));
    return out;
  }
  function mealDetailHTML(d, m) {
    const t = L.servingTotals(m);
    const key = d.date + '|' + m.name;
    const weekdayOf = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' });
    const batch = Number(m.servings) > 1;
    const batchNote = m.leftover ? 'Second serving from ' + weekdayOf(m.cookedOn) + '. Already cooked, nothing to make.' : (batch ? 'Cooked for ' + m.servings + ' servings: eat one now and keep one for ' + weekdayOf(m.leftover_on) + '.' : '');
    const tile = (label, value) => '<div style="flex:1;text-align:center;background:#ffffff;color:#111827;border:1px solid #d1d5db;border-radius:10px;padding:8px 4px"><div style="font-size:18px;font-weight:700;color:#111827">' + value + '</div><div style="font-size:11px;color:#374151">' + label + '</div></div>';
    const dayName = d.date ? new Date(d.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' }) : '';
    let h = '<div class="row spread"><button class="small" data-meal-close="1">Back</button><span class="muted" style="font-size:13px">' + esc(dayName) + '</span></div>';
    h += '<h2>' + esc(m.name) + (m.leftover ? ' (2nd serving)' : '') + '</h2>';
    if (batchNote) h += '<p class="muted" style="margin:0 0 8px">' + esc(batchNote) + ' Macros are per serving.</p>';
    h += '<div class="card"><div style="display:flex;gap:6px">' + tile('kcal', t.kcal) + tile('protein g', t.protein_g) + tile('carbs g', t.carbs_g) + tile('fat g', t.fat_g) + tile('fiber g', t.fiber_g) + '</div>' +
      '<label class="check" style="padding:10px 0 0"><input type="checkbox" data-eat="' + esc(key) + '" ' + (weekEaten[key] ? 'checked' : '') + '> I ate this</label></div>';
    h += '<div class="card"><h3>Ingredients' + (batch || m.leftover ? ' (whole batch)' : '') + '</h3>';
    (m.ingredients || []).forEach((ing) => {
      const conv = L.convertGrams(Number(ing.amount_g), ing.name, mealUnit);
      const amount = conv ? L.formatAmount(conv) : Math.round(ing.amount_g) + ' g (no ' + mealUnit + ' conversion for this item)';
      const kc = (ing.kcal !== undefined ? ing.kcal + ' kcal' : 'kcal not set') + (ing.fiber_g !== undefined ? ' · ' + ing.fiber_g + ' g fiber' : '');
      h += '<div class="check" style="padding:6px 0"><span>' + esc(ing.name) + '</span><span class="muted" style="margin-left:auto;text-align:right">' + esc(amount) + '<br><span style="font-size:12px">' + esc(kc) + '</span></span></div>';
    });
    h += '</div>';
    if (m.steps && m.steps.length) {
      h += '<div class="card"><h3>How to cook it</h3>' + (m.time_min ? '<p class="muted" style="margin:0 0 8px">About ' + esc(m.time_min) + ' min</p>' : '') +
        '<ol style="padding-left:20px;margin:0">' + m.steps.map((x) => '<li style="margin-bottom:8px">' + esc(x) + '</li>').join('') + '</ol></div>';
    }
    return h;
  }

  function renderMeals() {
    const plan = state.mealPlan;
    if (plan && plan.starts && weekLogsFor !== plan.starts) loadWeekLogs();
    let html = '<div class="row spread"><span class="muted">Show amounts in</span>' + unitSelect('meal-unit', mealUnit) + '</div>';
    if (!plan) {
      html += '<div class="card"><h3>No meal plan yet</h3><p class="muted">Your weekly meal plan shows here once Claude makes it. You can also import one in the Import tab.</p></div>';
      view.innerHTML = html;
      return;
    }
    if (openMeal) {
      for (const d of L.expandedDays(plan)) {
        for (const m of d.meals || []) {
          if (d.date + '|' + m.name === openMeal) { view.innerHTML = html + mealDetailHTML(d, m); return; }
        }
      }
      openMeal = null;
    }
    const fmtDay = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    html += '<div class="card" data-go-tab="shopping" style="cursor:pointer;background:#ecfdf5;color:#047857;font-weight:600">Pick up your groceries &rsaquo;</div>';
    L.expandedDays(plan).forEach((d, di) => {
      const meals = d.meals || [];
      const dayT = L.dayServingTotals(d);
      const eatenMeals = meals.filter((m) => weekEaten[d.date + '|' + m.name]);
      const eatenT = L.dayServingTotals({ meals: eatenMeals });
      const left = 3200 - eatenT.kcal;
      html += '<h2>' + esc(d.date ? fmtDay(d.date) : 'Day ' + (di + 1)) + '</h2>' +
        '<p class="muted" style="margin:0 0 4px">Day ' + (di + 1) + ' of ' + plan.days.length + ' · ' + eatenT.kcal + ' of 3,200 kcal eaten · ' + (left >= 0 ? left + ' remaining' : Math.abs(left) + ' over') + '</p>' +
        '<p class="muted" style="margin:0 0 10px;font-size:13px">Planned ' + dayT.kcal + ' kcal' + (dayT.fiber_n ? ' · fiber ' + dayT.fiber_g + ' g of a 30 g goal' : '') + '</p>';
      const types = mealTypes(meals);
      html += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px">';
      meals.forEach((m) => {
        const key = d.date + '|' + m.name;
        const type = types.get(m) || 'Meal';
        const color = MEAL_COLORS[type] || '#64748b';
        const mT = L.servingTotals(m);
        html += '<div data-meal-open="' + esc(key) + '" style="cursor:pointer;background:#ffffff;color:#111827;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.12)">' +
          '<div style="background:' + color + ';color:#fff;padding:10px 12px;font-size:12px;font-weight:700;letter-spacing:.4px">' + esc(type.toUpperCase()) + ' · ' + mT.kcal + ' kcal</div>' +
          '<div style="padding:10px 12px"><div style="font-weight:600;line-height:1.25;color:#111827">' + esc(m.name) + (m.leftover ? ' (2nd serving)' : '') + '</div>' +
          '<div style="font-size:12px;margin-top:4px;color:#374151">' + (m.time_min ? 'About ' + esc(m.time_min) + ' min' : '') + (mT.fiber_n ? (m.time_min ? ' · ' : '') + 'fiber ' + mT.fiber_g + ' g' : '') + '</div>' +
          '<label style="display:block;padding:6px 0 0;font-size:13px;color:#111827"><input type="checkbox" data-eat="' + esc(key) + '" ' + (weekEaten[key] ? 'checked' : '') + '> Eaten</label></div></div>';
      });
      html += '</div>';
    });
    view.innerHTML = html;
  }

  // Shopping ----------------------------------------------------------------
  // Shopping and meal logs for the plan's week, from Supabase. Kept in memory and refreshed when the plan changes.
  let weekPurchases = {};
  let weekEaten = {};
  let weekLogsFor = null;
  const neededG = {};
  function packChoice(key, need) {
    const opts = L.packOptions(key, need);
    const saved = state.packs && state.packs[key];
    return opts.some((o) => o.grams === saved) ? saved : opts[0].grams;
  }
  function upsertRow(table, body, onConflict) {
    if (!SUPABASE) return Promise.resolve();
    return getSession().catch(() => null).then((s) => s && fetch(SUPABASE.url + '/rest/v1/' + table + '?on_conflict=' + onConflict, {
      method: 'POST',
      headers: Object.assign({}, authHeaders(s), { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify(body),
    })).then((r) => { if (r && !r.ok) toast('Could not save to your account (error ' + r.status + ').', 'err'); }).catch(() => {});
  }
  function savePurchase(key, bought) {
    const plan = state.mealPlan;
    if (!plan || !plan.starts) return;
    const pack = packChoice(key, neededG[key] || 0);
    weekPurchases[key] = { item: key, pack_g: pack, bought };
    upsertRow('grocery_purchases', { week_starts: plan.starts, item: key, store: 'Walmart', pack_g: pack, bought }, 'user_id,week_starts,item');
  }
  async function loadWeekLogs() {
    if (!SUPABASE || !index || !state.mealPlan || !state.mealPlan.starts) return;
    const start = state.mealPlan.starts;
    if (weekLogsFor === start) return;
    weekLogsFor = start;
    const s = await getSession();
    if (!s) return;
    const end = addDaysISO(start, 6);
    const [p, e] = await Promise.all([
      fetch(SUPABASE.url + '/rest/v1/grocery_purchases?select=item,pack_g,bought&week_starts=eq.' + start, { headers: authHeaders(s) }),
      fetch(SUPABASE.url + '/rest/v1/meal_logs?select=log_date,meal_name,eaten&log_date=gte.' + start + '&log_date=lte.' + end, { headers: authHeaders(s) }),
    ]);
    if (p.ok) { weekPurchases = {}; (await p.json()).forEach((r) => { weekPurchases[r.item] = r; }); }
    if (e.ok) { weekEaten = {}; (await e.json()).forEach((r) => { weekEaten[r.log_date + '|' + r.meal_name] = !!r.eaten; }); }
    render();
  }

  function renderShopping() {
    const plan = state.mealPlan;
    let html = '<div class="row spread"><span class="muted">Show amounts in</span>' + unitSelect('shop-unit', mealUnit) + '</div>';
    if (!plan) {
      html += '<div class="card"><h3>No meal plan yet</h3><p class="muted">Import a meal plan to build a shopping list.</p></div>';
      view.innerHTML = html;
      return;
    }
    const pantry = new Set(state.pantry);
    const list = L.buildShoppingList(plan, pantry);
    if (plan.starts && weekLogsFor !== plan.starts) loadWeekLogs();
    if (!list.length) html += '<p class="muted">Nothing to buy. Everything is in your pantry.</p>';
    list.forEach((group) => {
      html += '<h2>' + esc(group.section) + '</h2><div class="card">';
      group.items.forEach((it) => {
        const conv = L.convertGrams(it.grams, it.name, mealUnit);
        const amount = conv ? L.formatAmount(conv) : it.grams + ' g';
        const done = !!state.checked[it.key];
        neededG[it.key] = it.grams;
        const opts = L.packOptions(it.key, it.grams);
        const chosen = packChoice(it.key, it.grams);
        const leftover = Math.max(0, chosen - it.grams);
        html += '<div class="check ' + (done ? 'done' : '') + '">' +
          '<input type="checkbox" data-check="' + esc(it.key) + '" ' + (done ? 'checked' : '') + '>' +
          '<span>' + esc(it.name) + ' <span class="muted">' + esc(amount) + '</span>' +
          (leftover > 0 ? '<br><span class="muted" style="font-size:12px">Leftover about ' + Math.round(leftover) + ' g for next week</span>' : '') + '</span>' +
          '<select data-pack="' + esc(it.key) + '" style="margin-left:auto;max-width:160px;font-size:13px">' +
          opts.map((o) => '<option value="' + o.grams + '"' + (o.grams === chosen ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') + '</select>' +
          '<button class="small" style="margin-left:6px" data-have="' + esc(it.key) + '">I have it</button></div>';
      });
      html += '</div>';
    });
    if (state.pantry.length) {
      html += '<h2>Pantry (excluded)</h2><div class="card">';
      state.pantry.forEach((k) => {
        html += '<div class="check"><span>' + esc(k) + '</span><button class="small" style="margin-left:auto" data-unhave="' + esc(k) + '">Remove</button></div>';
      });
      html += '</div>';
    }
    view.innerHTML = html;
  }

  // Progress ----------------------------------------------------------------
  // ---- Cloud copy (Supabase) ---------------------------------------------------
  // Each saved workout joins a queue and is sent to the workout_logs table (see supabase/schema.sql).
  // The app can only add rows there. Off until window.SUPABASE_CONFIG is set: { url, key }.
  const SUPABASE = window.SUPABASE_CONFIG || null;
  let flushing = false;

  function queueUpload(log) {
    if (!SUPABASE) return;
    state.uploadQueue = (state.uploadQueue || []).concat([log]);
    save();
    flushUploads();
  }

  // Sends queued workouts one at a time. A network failure keeps the workout queued for the next try.
  // A rejected row (4xx) is dropped so it cannot block the queue.
  function flushUploads() {
    if (!SUPABASE || flushing || !(state.uploadQueue || []).length) return;
    flushing = true;
    const next = state.uploadQueue[0];
    const isActivity = next.kind === 'activity';
    const body = isActivity
      ? { date: next.date, name: next.name, minutes: next.minutes, notes: next.notes || '', intensity: INTENSITY[next.intensity] ? next.intensity : 'moderate' }
      : { date: next.date, day: next.day, entries: next.entries, warmup: next.warmup, cooldown: next.cooldown };
    getSession().catch(() => null).then((s) => fetch(SUPABASE.url + (isActivity ? '/rest/v1/activity_logs' : '/rest/v1/workout_logs'), {
      method: 'POST',
      headers: {
        apikey: SUPABASE.key,
        Authorization: 'Bearer ' + (s ? s.access_token : SUPABASE.key),
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(body),
    })).then((r) => {
      const rejected = r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429 && r.status !== 401;
      if (!r.ok && !rejected) throw new Error('retry ' + r.status);
      if (!r.ok) toast('A workout could not be uploaded (error ' + r.status + '). It is still saved on this phone.', 'err');
      state.uploadQueue = state.uploadQueue.slice(1);
      save();
      flushing = false;
      flushUploads();
    }).catch(() => { flushing = false; });
  }

  // Exercises you have logged, in the order they were first logged.
  function loggedExerciseIds() {
    return [...new Set(state.logs.flatMap((l) => l.entries.map((e) => e.exercise_id)))];
  }

  // Options for the Progress dropdown: only exercises you have logged. Empty text lists them all;
  // typed text keeps the ones whose names start with it. The selected exercise stays in the list when the box is empty.
  function progressOptions(text, selected) {
    const logged = loggedExerciseIds();
    const q = L.normalizeName(text);
    let list = q ? logged.filter((id) => L.normalizeName(exName(id)).startsWith(q)) : logged.slice();
    if (!q && selected && !list.includes(selected)) list = [selected].concat(list);
    if (!list.length) return '<option disabled>No logged exercise starts with "' + esc(text) + '"</option>';
    return list.map((id) => '<option value="' + esc(id) + '"' + (id === selected ? ' selected' : '') + '>' + esc(exName(id)) + '</option>').join('');
  }

  // Every session that counts as exercise: saved strength workouts plus logged activities (squash, biking, and so on).
  // Daily stretching is not included.
  function workoutSummaryHTML() {
    const today = todayISO();
    const thisMon = mondayOf(today);
    const sessions = [
      ...state.logs.filter((l) => l.date).map((l) => ({ date: l.date, kind: 'Strength' })),
      ...(state.activities || []).filter((a) => a.date).map((a) => ({ date: a.date, kind: a.name || 'Activity' })),
    ];
    if (!sessions.length) return '<h2>Workouts</h2><div class="card"><p class="muted">Your workouts and activities (squash, biking) will show here, one bar per week.</p></div>';
    const weeks = [];
    for (let back = 7; back >= 0; back--) weeks.push(addDaysISO(thisMon, -7 * back));
    const counts = weeks.map((w) => sessions.filter((x) => mondayOf(x.date) === w).length);
    const max = Math.max(1, ...counts);
    const last4Total = counts.slice(-4).reduce((x, y) => x + y, 0);
    const lastDate = sessions.map((x) => x.date).sort().pop();
    const daysSince = Math.round((new Date(today + 'T12:00:00') - new Date(lastDate + 'T12:00:00')) / 86400000);
    const strength = state.logs.filter((l) => l.date).length;
    const other = sessions.length - strength;
    // Weeks in a row with at least one session, counting back from this week (or last week if this week has none yet).
    let streak = 0;
    for (let i = counts.length - 1; i >= 0; i--) {
      if (counts[i] > 0) streak++;
      else if (i === counts.length - 1) continue;
      else break;
    }
    const rows = weeks.map((w, i) => '<tr><td>' + esc(new Date(w + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) + '</td>' +
      '<td style="text-align:right">' + counts[i] + '</td>' +
      '<td style="width:55%"><div class="barwrap"><div class="bar" style="width:' + Math.round((counts[i] / max) * 100) + '%"></div></div></td></tr>').join('');
    return '<h2>Workouts</h2><div class="card">' +
      '<table><tbody>' +
      '<tr><td>Total sessions</td><td style="text-align:right"><strong>' + sessions.length + '</strong> (' + strength + ' strength, ' + other + ' other)</td></tr>' +
      '<tr><td>Last 4 weeks</td><td style="text-align:right"><strong>' + last4Total + '</strong> (' + (last4Total / 4).toFixed(1) + ' a week)</td></tr>' +
      '<tr><td>Last session</td><td style="text-align:right">' + esc(lastDate) + (daysSince === 0 ? ' (today)' : (daysSince > 0 ? ' (' + daysSince + ' days ago)' : '')) + '</td></tr>' +
      '<tr><td>Weeks in a row</td><td style="text-align:right">' + streak + '</td></tr>' +
      '</tbody></table>' +
      '<p class="muted" style="font-size:12px;margin:12px 0 4px">Sessions per week, last 8 weeks</p>' +
      '<table><tbody>' + rows + '</tbody></table>' +
      '</div>';
  }

  // Activities that count as cardio. Disc golf is left out.
  const CARDIO_ACTIVITIES = new Set(['squash', 'biking', 'running', 'swimming', 'basketball', 'walking', 'hiking', 'tennis']);
  // Intensity multiplies minutes into cardio load: 30 easy minutes = 30, 30 hard minutes = 90. Older entries count as moderate.
  const INTENSITY = { easy: 1, moderate: 2, hard: 3 };
  const intensityOf = (a) => INTENSITY[a.intensity] ? a.intensity : 'moderate';
  // Column chart for the last eight weeks. Each column is scaled to the biggest week, and its value is printed above it.
  function columnChartHTML(items, color) {
    const top = Math.max(1, ...items.map((x) => x.value));
    const cols = items.map((x) => {
      const h = Math.round((x.value / top) * 100);
      return '<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;min-width:0">' +
        '<div style="font-size:11px;color:var(--muted);margin-bottom:3px;white-space:nowrap">' + x.value + '</div>' +
        '<div style="width:70%;height:' + h + 'px;min-height:' + (x.value > 0 ? 2 : 0) + 'px;background:' + color + ';border-radius:4px 4px 0 0"></div>' +
        '<div style="font-size:11px;line-height:1.2;color:var(--muted);margin-top:4px;white-space:nowrap">' + x.label + '</div>' +
        '</div>';
    }).join('');
    return '<div style="display:flex;align-items:flex-end;gap:4px;height:140px;border-bottom:1px solid var(--line);padding-top:4px">' + cols + '</div>';
  }
  // The 11 muscle groups to hit every week (as in the "every muscle group" guide). Lifts and activities both count; a group counts once it has at least one set.
  const COVERAGE_GROUPS = [['shoulders', 'Shoulders'], ['chest', 'Chest'], ['back', 'Back'], ['biceps', 'Biceps'], ['triceps', 'Triceps'], ['forearms', 'Forearms'], ['abs', 'Abs'], ['glutes', 'Glutes'], ['quads', 'Quads'], ['hamstrings', 'Hamstrings'], ['calves', 'Calves']];
  // Weekly coverage: which of the 11 groups are hit this week (Monday to Sunday), and how many of the last 8 weeks hit all 11.
  function coverageHTML() {
    const today = todayISO();
    const mon = mondayOf(today);
    const sun = addDaysISO(mon, 6);
    const logs = bodyLogs();
    const exs = bodyExercises();
    const hit = (region) => COVERAGE_GROUPS.filter(([k]) => (region[k] || 0) > 0);
    const now = hit(L.weeklyLoad(logs, exs, sun, 7));
    const missing = COVERAGE_GROUPS.filter(([k]) => !(now.some(([n]) => n === k)));
    let fullWeeks = 0;
    for (let back = 7; back >= 0; back--) {
      const end = addDaysISO(mon, -7 * back + 6);
      if (hit(L.weeklyLoad(logs, exs, end, 7)).length === COVERAGE_GROUPS.length) fullWeeks++;
    }
    const pills = COVERAGE_GROUPS.map(([k, label]) => {
      const ok = now.some(([n]) => n === k);
      return '<span style="display:inline-block;margin:0 6px 6px 0;padding:4px 10px;border-radius:999px;font-size:13px;border:1px solid ' + (ok ? 'var(--accent)' : 'var(--line)') + ';color:' + (ok ? 'var(--accent)' : 'var(--muted)') + '">' + (ok ? '✓ ' : '') + esc(label) + '</span>';
    }).join('');
    return '<h2>Weekly coverage</h2><div class="card">' +
      '<p style="margin:0 0 6px"><strong>This week: ' + now.length + ' of ' + COVERAGE_GROUPS.length + ' muscle groups</strong></p>' +
      '<div style="margin-bottom:8px">' + pills + '</div>' +
      (missing.length ? '<p class="muted" style="font-size:13px;margin:0 0 6px">Still to hit this week: ' + esc(missing.map(([, l]) => l).join(', ')) + '.</p>' : '<p class="good" style="font-size:13px;margin:0 0 6px">All 11 hit this week.</p>') +
      '<p class="muted" style="font-size:12px;margin:0">Weeks in the last 8 that hit all 11: ' + fullWeeks + ' of 8. Lifts and activities both count.</p>' +
      '</div>';
  }

  // Cardio load and muscular sets in their own charts. The Day view shows the last 14 days; the Week view shows the last 8 weeks (Monday to Sunday).
  function weeklyLoadHTML() {
    const today = todayISO();
    const thisMon = mondayOf(today);
    const logs = bodyLogs();
    const exs = bodyExercises();
    const acts = state.activities || [];
    const view = state.loadView === 'week' ? 'week' : 'day';
    const fmt = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const cardioOn = (a, from, to) => a.date >= from && a.date <= to && CARDIO_ACTIVITIES.has(activityKey(a.name));
    const measure = (from, to) => {
      const inRange = acts.filter((a) => cardioOn(a, from, to));
      const minutes = inRange.reduce((sum, a) => sum + (Number(a.minutes) || 0), 0);
      const load = inRange.reduce((sum, a) => sum + (Number(a.minutes) || 0) * INTENSITY[intensityOf(a)], 0);
      const region = L.weeklyLoad(logs, exs, to, to === from ? 1 : 7);
      const sets = Math.round(Object.values(region).reduce((x, y) => x + y, 0));
      return { minutes: Math.round(minutes), load: Math.round(load), sets, region };
    };
    let items;
    if (view === 'day') {
      items = [];
      for (let back = 13; back >= 0; back--) {
        const d = addDaysISO(today, -back);
        const dt = new Date(d + 'T12:00:00');
        const label = esc(dt.toLocaleDateString('en-US', { weekday: 'narrow' })) + '<br>' + dt.getDate();
        items.push({ key: d, label, ...measure(d, d) });
      }
    } else {
      items = [];
      for (let back = 7; back >= 0; back--) {
        const mon = addDaysISO(thisMon, -7 * back);
        items.push({ key: mon, label: esc(fmt(mon)), ...measure(mon, addDaysISO(mon, 6)) });
      }
    }
    const cur = view === 'day' ? measure(today, today) : items[items.length - 1];
    const curRegion = view === 'day' ? measure(addDaysISO(today, -6), today) : cur;
    const muscles = Object.entries(curRegion.region).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
    const mTop = Math.max(1, ...muscles.map(([, v]) => v));
    const muscleRows = muscles.length
      ? muscles.map(([k, v]) => '<tr><td>' + esc(REGION_NAMES[k] || k) + '</td><td style="width:60%">' +
          '<div class="barwrap"><div class="bar" style="width:' + Math.round((v / mTop) * 100) + '%"></div></div></td>' +
          '<td style="text-align:right">' + (Math.round(v * 10) / 10) + '</td></tr>').join('')
      : '';
    const toggle = '<div class="row" style="margin:12px 0 4px">' +
      '<button class="chip' + (view === 'day' ? ' on' : '') + '" data-load-view="day">Last 14 days</button>' +
      '<button class="chip' + (view === 'week' ? ' on' : '') + '" data-load-view="week">Last 8 weeks</button></div>';
    const period = view === 'day' ? 'Each column is one day, ending today.' : 'Each column is one Monday-to-Sunday week, ending this week.';
    const cardioChart = columnChartHTML(items.map((x) => ({ label: x.label, value: x.load })), 'var(--accent)');
    const muscleChart = columnChartHTML(items.map((x) => ({ label: x.label, value: x.sets })), 'var(--warn)');
    const periodLabel = view === 'day' ? 'Today' : 'This week (' + esc(fmt(thisMon)) + '–' + esc(fmt(addDaysISO(thisMon, 6))) + ')';
    return toggle +
      '<h2>Cardio load</h2><div class="card">' +
      '<p style="margin:0 0 4px"><strong>' + periodLabel + '</strong>: ' + cur.minutes + ' minutes, load ' + cur.load + '</p>' +
      '<p class="muted" style="font-size:12px;margin:0 0 10px">' + period + ' Load is minutes times intensity: easy 1, moderate 2, hard 3. Cardio is squash, biking, running, swimming, basketball, walking, hiking and tennis.</p>' +
      cardioChart +
      '</div>' +
      '<h2>Muscular load</h2><div class="card">' +
      '<p style="margin:0 0 4px"><strong>' + periodLabel + '</strong>: ' + cur.sets + ' sets</p>' +
      '<p class="muted" style="font-size:12px;margin:0 0 10px">' + period + ' Sets from lifts and activities. A secondary muscle counts half.</p>' +
      muscleChart +
      (muscleRows ? '<p class="muted" style="font-size:12px;margin:14px 0 4px">Muscles in the last 7 days (sets). Full bar = ' + (Math.round(mTop * 10) / 10) + '.</p>' +
        '<table><tbody>' + muscleRows + '</tbody></table>' : '') +
      '</div>';
  }

  function renderProgress() {
    const summary = workoutSummaryHTML() + coverageHTML() + weeklyLoadHTML();
    const ids = [...new Set(state.logs.flatMap((l) => l.entries.map((e) => e.exercise_id)))];
    if (!ids.length) {
      view.innerHTML = summary + '<div class="card"><h3>No workouts logged yet</h3><p class="muted">Save a workout on the Workout tab and it will show up here.</p></div>';
      return;
    }
    const selected = state.progressEx && index.byId.has(state.progressEx) ? state.progressEx : ids[0];
    const rows = L.exerciseHistory(state.logs, selected);
    const maxW = Math.max(1, ...rows.map((r) => r.topWeight));
    // Typing narrows the dropdown to exercises whose names start with what you type. Empty box = your logged exercises.
    let html = summary + '<label>Type to find an exercise</label>' +
      '<input id="prog-type" placeholder="e.g. Bar" autocomplete="off">' +
      '<label>Exercise</label>' +
      '<select id="prog-ex">' + progressOptions('', selected) + '</select>';
    html += '<h2>Weight lifted over time</h2><div class="card">';
    if (!rows.length) html += '<p class="muted">No saved sets for this exercise yet.</p>';
    rows.forEach((r, i) => {
      const prev = i ? rows[i - 1].topWeight : null;
      const delta = prev == null ? '' : (r.topWeight - prev);
      html += '<div style="margin-bottom:10px"><div class="row spread"><span>' + esc(r.date) + '</span><span>' +
        esc(r.topWeight) + ' lb ' + (delta === '' ? '' : '<span class="' + (delta > 0 ? 'good' : delta < 0 ? 'bad' : 'muted') + '">' + (delta > 0 ? '+' : '') + delta + '</span>') +
        '</span></div><div class="barwrap"><div class="bar" style="width:' + Math.round((r.topWeight / maxW) * 100) + '%"></div></div></div>';
    });
    html += '</div>';

    const dates = [...new Set(rows.map((r) => r.date))];
    if (dates.length >= 2) {
      const a = state.cmpA && dates.includes(state.cmpA) ? state.cmpA : dates[0];
      const b = state.cmpB && dates.includes(state.cmpB) ? state.cmpB : dates[dates.length - 1];
      const cmp = L.compareSessions(rows, a, b);
      const opts = (sel) => dates.map((d) => '<option value="' + d + '"' + (d === sel ? ' selected' : '') + '>' + d + '</option>').join('');
      html += '<h2>Compare two dates</h2><div class="card"><div class="row">' +
        '<select id="cmp-a" style="width:auto">' + opts(a) + '</select> → ' +
        '<select id="cmp-b" style="width:auto">' + opts(b) + '</select></div>';
      if (cmp) {
        const c = cmp.change;
        html += '<p>Top weight: ' + esc(cmp.from.topWeight) + ' lb → ' + esc(cmp.to.topWeight) + ' lb ' +
          '<span class="' + (c > 0 ? 'good' : c < 0 ? 'bad' : 'muted') + '">(' + (c > 0 ? '+' : '') + c + ' lb)</span></p>' +
          '<p class="muted">Compares the heaviest set on each date. Load shows training progress, not muscle size.</p>';
      }
      html += '</div>';
    }
    view.innerHTML = html;
  }

  // Body map ---------------------------------------------------------------
  const REGION_NAMES = {
    abs: 'Abs', chest: 'Chest (pecs)', shoulders: 'Shoulders', biceps: 'Biceps', triceps: 'Triceps', forearms: 'Forearms',
    quads: 'Quads', hamstrings: 'Hamstrings', glutes: 'Glutes', adductors: 'Inner thigh', calves: 'Calves',
    back: 'Back', lower_back: 'Lower back', neck: 'Neck',
  };
  // What each muscle group covers, what it does, and what trains it. Shown in the muscle's panel and in the guide.
  const REGION_INFO = {
    chest: { muscles: 'Pectoralis major (upper, middle and lower fibres) and pectoralis minor', does: 'Pulls the upper arm across the body and in front, and pushes forward.', trained: 'Bench press, push-ups, cable flyes' },
    shoulders: { muscles: 'Deltoids: front, side and rear heads, over the top of the shoulder joint', does: 'Raises the arm forward, out to the side and back, and steadies the shoulder.', trained: 'Overhead press, lateral raises, rear delt flyes' },
    back: { muscles: 'Latissimus dorsi, trapezius and rhomboids: the broad muscles of the back and between the shoulder blades', does: 'Pulls the arms down and back, and moves and holds the shoulder blades.', trained: 'Lat pulldowns, rows, pull-ups, face pulls' },
    lower_back: { muscles: 'Erector spinae, the muscles running either side of the spine', does: 'Keeps the spine upright and extends the back.', trained: 'Deadlifts, back extensions, good mornings' },
    abs: { muscles: 'Rectus abdominis and the obliques along the sides of the waist', does: 'Bends the trunk forward, rotates and side-bends it, and stabilises the core.', trained: 'Cable crunches, leg raises, planks, side bends' },
    biceps: { muscles: 'Biceps brachii, the front of the upper arm', does: 'Bends the elbow and turns the palm up.', trained: 'Curls, chin-ups, hammer curls' },
    triceps: { muscles: 'Triceps brachii, the back of the upper arm (three heads)', does: 'Straightens the elbow.', trained: 'Pushdowns, dips, skull crushers' },
    forearms: { muscles: 'Flexors and extensors of the wrist and fingers', does: 'Bends and straightens the wrist, and grips.', trained: 'Wrist curls, farmer carries, dead hangs' },
    glutes: { muscles: 'Gluteus maximus, medius and minimus (the buttocks and hip sides)', does: 'Extends and rotates the hip, and steadies the pelvis.', trained: 'Squats, hip thrusts, lunges, abductions' },
    quads: { muscles: 'Quadriceps: rectus femoris and three vastus muscles, the front of the thigh', does: 'Straightens the knee and flexes the hip.', trained: 'Squats, leg press, leg extensions' },
    hamstrings: { muscles: 'Biceps femoris, semitendinosus and semimembranosus, the back of the thigh', does: 'Bends the knee and extends the hip.', trained: 'Romanian deadlifts, leg curls' },
    adductors: { muscles: 'Adductor longus, brevis and magnus, the inner thigh', does: 'Pulls the legs together.', trained: 'Adductor machine, sumo squats, copenhagen planks' },
    calves: { muscles: 'Gastrocnemius (the big calf muscle) and soleus, below the knee', does: 'Points the foot down and helps with walking and jumping.', trained: 'Standing and seated calf raises' },
    neck: { muscles: 'Sternocleidomastoid and the neck extensors and flexors', does: 'Moves and holds the head.', trained: 'Neck flexion and extension (light, controlled)' },
  };

  function regionInfoHTML(region) {
    const info = REGION_INFO[region];
    if (!info) return '';
    return '<p class="muted" style="margin-top:8px"><strong>Muscles:</strong> ' + esc(info.muscles) + '.<br>' +
      '<strong>What it does:</strong> ' + esc(info.does) + '<br>' +
      '<strong>Trained by:</strong> ' + esc(info.trained) + '.</p>';
  }

  let bodyMounted = false;

  // Soreness today: the estimate from completed workouts, replaced by anything entered by hand.
  // A manual 0 clears the estimate for that muscle.
  // excludeToday: used before training, so the workout you are about to do does not count as soreness.
  function soreByRegion(excludeToday) {
    const today = todayISO();
    const logs = excludeToday ? bodyLogs().filter((l) => l.date !== today) : bodyLogs();
    const sore = L.autoSoreness(logs, bodyExercises(), today);
    const manual = (state.soreness && state.soreness[today]) || {};
    for (const [region, level] of Object.entries(manual)) {
      if (level > 0) sore[region] = { level, source: 'manual' };
      else delete sore[region];
    }
    return sore;
  }

  function dayRegions(day) {
    const set = new Set();
    for (const ex of day.exercises || []) {
      const e = index && index.byId.get(ex.exercise_id);
      if (!e) continue;
      for (const m of e.primaryMuscles || []) { const r = L.REGION_OF[m]; if (r) set.add(r); }
    }
    return [...set];
  }

  // The muscle last tapped on the figure, with its tap point. Kept across re-renders.
  let bodySelected = null;

  // Days since the last logged workout, and how many muscle groups are fresh (not sore today).
  function recoveryStats(sore) {
    const dates = state.logs.filter((l) => (l.entries || []).length > 0).map((l) => l.date).sort();
    const last = dates[dates.length - 1];
    const days = last ? Math.max(0, Math.round((Date.parse(todayISO() + 'T00:00:00Z') - Date.parse(last + 'T00:00:00Z')) / 86400000)) : null;
    const groups = Object.keys(REGION_INFO);
    const fresh = groups.filter((r) => !(sore[r] && sore[r].level > 0)).length;
    return '<div class="card stats">' +
      '<div><div class="stat-num">' + (days == null ? '–' : days) + '</div><div class="stat-label">Days since your last workout</div></div>' +
      '<div><div class="stat-num">' + fresh + '</div><div class="stat-label">Fresh muscle groups of ' + groups.length + '</div></div>' +
      '</div>';
  }

  function renderBody() {
    const load = L.weeklyLoad(bodyLogs(), bodyExercises(), todayISO(), 7);
    const sore = soreByRegion();
    const chip = (k, label) => '<button class="chip ' + (bodyMode === k ? 'on' : '') + '" data-bodymode="' + k + '">' + label + '</button>';
    view.innerHTML =
      '<div class="row" style="margin-bottom:8px">' + chip('sore', 'Recovery') + chip('heat', 'Training') + '</div>' +
      recoveryStats(sore) +
      '<div class="card" style="padding:6px;position:relative"><div id="body-canvas" style="height:440px;touch-action:none"></div>' +
      '<div id="body-dot" class="body-dot" hidden></div><div id="body-label" class="body-label" hidden></div></div>' +
      '<div id="body-menu"></div>' +
      '<div id="body-panel"></div>' +
      '<details class="card"><summary><strong>Muscle guide</strong></summary>' +
      Object.keys(REGION_INFO).map((r) => '<div style="margin-top:10px"><strong>' + esc(REGION_NAMES[r] || r) + '</strong>' + regionInfoHTML(r) + '</div>').join('') +
      '</details>' +
      '<p class="muted">Drag to turn the figure. Tap a muscle to see its sets or log soreness. Tap it again, or tap away from the body, to clear. This is a stylised figure, not medical imaging. If pain is sharp, lasts, or gets worse, see a doctor or physiotherapist.</p>';
    window.BodyMap.render(document.getElementById('body-canvas'), {
      mode: bodyMode, load, sore,
      onTap: (region, x, y) => onBodyTap(region, x, y, load, sore),
    });
    applyBodySelection(load, sore);
  }

  // Tapping a muscle selects it; tapping the same muscle, the empty space or skin clears the choice.
  function onBodyTap(region, x, y, load, sore) {
    if (!region || (bodySelected && bodySelected.region === region)) bodySelected = null;
    else bodySelected = { region, x, y };
    applyBodySelection(load, sore);
  }

  function applyBodySelection(load, sore) {
    renderBodyMenu(load, sore);
    const label = document.getElementById('body-label');
    const dot = document.getElementById('body-dot');
    const panel = document.getElementById('body-panel');
    if (!bodySelected) {
      if (label) label.hidden = true;
      if (dot) dot.hidden = true;
      if (panel) panel.innerHTML = '';
      return;
    }
    showRegion(bodySelected.region, load, sore, bodySelected.x, bodySelected.y);
  }

  // The mode's legend. While a muscle is selected it sits in that muscle's panel, after the name.
  function bodyLegend() {
    if (bodyMode === 'heat') {
      return '<div class="ramp"></div><div class="row muted"><span>Fewer sets</span><span style="margin-left:auto">More sets</span></div>';
    }
    if (bodyMode === 'sore') {
      const levels = ['Fresh', 'Mild', 'Moderate', 'Severe'];
      const colors = ['#7d7d95', '#f0b429', '#f0893b', '#ef4444'];
      return '<div class="muted">' + [0, 1, 2, 3].map((i) => '<span class="swatch" style="background:' + colors[i] + '"></span>' + levels[i]).join('&nbsp;&nbsp;&nbsp;') + '</div>';
    }
    return '';
  }

  // Each colouring mode has its own menu: a legend and the muscles it applies to.
  // Shown only when no muscle is selected; with a selection the legend moves into the panel.
  function renderBodyMenu(load, sore) {
    const el = document.getElementById('body-menu');
    if (!el) return;
    if (bodySelected) { el.innerHTML = ''; return; }
    const name = (r) => esc(REGION_NAMES[r] || r);
    if (bodyMode === 'heat') {
      const rows = Object.entries(load).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
      el.innerHTML = '<div class="card"><h3>Training, last 7 days</h3>' + bodyLegend() +
        (rows.length
          ? rows.map(([r, v]) => '<div class="row"><span>' + name(r) + '</span><span style="margin-left:auto">' + v + ' sets</span></div>').join('')
          : '<p class="muted">No sets logged in the last 7 days.</p>') +
        '</div>';
    } else if (bodyMode === 'sore') {
      // Recovery: muscles coloured by how recently and how hard they were worked. Fresh means not worked in the last few days.
      const levels = ['', 'Mild', 'Moderate', 'Severe'];
      const worked = Object.entries(sore).filter(([, s]) => s && s.level > 0);
      const hardest = worked.slice().sort((a, b) => (b[1].score || b[1].level * 5) - (a[1].score || a[1].level * 5)).slice(0, 3);
      const fresh = Object.keys(REGION_INFO).filter((r) => !(sore[r] && sore[r].level > 0));
      el.innerHTML = '<div class="card"><h3>Recovery</h3>' +
        '<p class="muted">Estimated from your saved workouts. A muscle lights up as soon as you save a workout that trains it, and fades over three days.</p>' +
        bodyLegend() +
        '<h3 style="margin-top:12px">Worked hardest recently</h3>' +
        (hardest.length
          ? hardest.map(([r, s]) => '<div class="row"><span>' + name(r) + '</span><span style="margin-left:auto">' + levels[s.level] + '</span></div>').join('')
          : '<p class="muted">Nothing worked in the last few days.</p>') +
        '<h3 style="margin-top:12px">Fresh</h3>' +
        '<p>' + (fresh.length ? fresh.map((r) => name(r)).join(', ') : 'None') + '</p>' +
        '</div>';
    } else {
      el.innerHTML = '';
    }
  }

  function showRegion(region, load, sore, x, y) {
    const levels = ['None', 'Mild', 'Moderate', 'Severe'];
    const level = sore[region] ? sore[region].level : 0;
    const canvas = document.getElementById('body-canvas');
    // Tap points come in canvas coordinates; the label and dot sit in the card around the canvas.
    const px = x + (canvas ? canvas.offsetLeft : 0);
    const py = y + (canvas ? canvas.offsetTop : 0);
    const label = document.getElementById('body-label');
    const dot = document.getElementById('body-dot');
    if (label && dot && x != null) {
      label.hidden = false;
      dot.hidden = false;
      label.textContent = (REGION_NAMES[region] || region) + ' · ' + (load[region] || 0) + ' sets · ' + levels[level];
      const W = label.parentNode.clientWidth;
      const lw = label.offsetWidth || 150;
      const left = px + 14 + lw > W - 8 ? px - 14 - lw : px + 14;
      label.style.left = Math.max(8, left) + 'px';
      label.style.top = Math.max(8, py - 12) + 'px';
      dot.style.left = px + 'px';
      dot.style.top = py + 'px';
    }
    const panel = document.getElementById('body-panel');
    if (!panel) return;
    const manual = ((state.soreness || {})[todayISO()] || {})[region];
    panel.innerHTML = '<div class="card"><h3>' + esc(REGION_NAMES[region] || region) + '</h3>' +
      bodyLegend() + regionInfoHTML(region) +
      '<p class="muted">Sets in the last 7 days: ' + (load[region] || 0) + '</p>' +
      '<p class="muted">Soreness today: ' + levels[level] + (sore[region] && sore[region].source === 'manual' ? ' (entered by you)' : ' (estimated)') + '</p>' +
      soreChips(region, manual) + '</div>';
  }

  function soreChips(region, current) {
    const levels = ['None', 'Mild', 'Moderate', 'Severe'];
    return '<label>Enter soreness for today</label><div class="row">' +
      levels.map((l, i) => '<button class="chip ' + (current === i ? 'on' : '') + '" data-region="' + region + '" data-soreness="' + i + '">' + l + '</button>').join('') +
      '</div>';
  }

  // Import & backup --------------------------------------------------------
  // Shown on the Import tab so you can tell which version of the app your phone has loaded.
  const APP_VERSION = 'v1.81';

  const PROMPT = [
    'Plan my week using this exact JSON format, and output only the JSON.',
    'For exercises, use names exactly as they appear in the attached exercise-names.txt list.',
    '',
    'Workout plan format:',
    '{"type":"workout_plan","version":1,"name":"...","days":[{"day":"Mon","title":"Upper A","exercises":[{"exercise":"Barbell Bench Press - Medium Grip","sets":4,"reps":"6-8","rest_sec":120,"target_lb":135,"notes":""}]}]}',
    '"target_lb" is the weight to lift, in pounds. Leave it out if you do not know it.',
    '',
    'Meal plan format (grams only, amount_g is required):',
    '{"type":"meal_plan","version":1,"days":[{"date":"2026-11-25","meals":[{"name":"Oatmeal","servings":1,"ingredients":[{"name":"rolled oats","amount_g":80}]}]}]}',
  ].join('\n');

  // Lists saved workouts and other activities together, each with its own Delete button (newest first).
  function savedLogsHTML() {
    const acts = state.activities || [];
    if (!state.logs.length && !acts.length) return '<h2>Saved workouts</h2><div class="card"><p class="muted">No saved workouts yet.</p></div>';
    const items = [
      ...state.logs.map((l, i) => {
        const sets = (l.entries || []).reduce((n, e) => n + (e.sets || []).filter((x) => x.reps > 0).length, 0);
        return { date: l.date || '', html: '<span>' + esc(l.date) + ' · ' + esc(l.day) + ' · ' + sets + ' sets</span>', del: 'data-del-log="' + i + '"' };
      }),
      ...acts.map((a, i) => ({
        date: a.date || '',
        html: '<span>' + esc(a.date) + ' · ' + esc(a.name) + ' · ' + esc(a.minutes) + ' min · ' + esc(intensityOf(a)) + (a.notes ? ' · ' + esc(a.notes) : '') + '</span>',
        del: 'data-del-activity="' + i + '"',
      })),
    ].sort((x, y) => y.date.localeCompare(x.date));
    const rows = items.map((x) => '<div class="row" style="justify-content:space-between;align-items:center;margin-top:8px">' +
      x.html + '<button class="bad" style="color:var(--bad)" ' + x.del + '>Delete</button></div>').join('');
    return '<h2>Saved workouts</h2><div class="card"><p class="muted">Delete one entry at a time. Activities show their minutes and how hard they were.</p>' + rows + '</div>';
  }

  function renderData() {
    view.innerHTML =
      '<p class="muted" style="font-size:12px">App version ' + APP_VERSION + '</p>' +
      '<h2>Import workout plan</h2><div class="card">' +
      '<textarea id="wp-text" placeholder="Paste workout plan JSON here"></textarea>' +
      '<input type="file" accept="application/json,.json" data-file="workout" style="margin-top:8px">' +
      '<div class="row" style="margin-top:8px"><button class="primary" data-import="workout">Import workout</button></div></div>' +
      '<h2>Import meal plan</h2><div class="card">' +
      '<textarea id="mp-text" placeholder="Paste meal plan JSON here"></textarea>' +
      '<input type="file" accept="application/json,.json" data-file="meal" style="margin-top:8px">' +
      '<div class="row" style="margin-top:8px"><button class="primary" data-import="meal">Import meal plan</button></div></div>' +
      '<h2>Give Claude the format</h2><div class="card">' +
      '<p class="muted">Copy this into Claude, and attach exercise-names.txt.</p>' +
      '<textarea id="prompt-text" readonly>' + esc(PROMPT) + '</textarea>' +
      '<div class="row" style="margin-top:8px"><button data-copy="prompt-text">Copy prompt</button>' +
      '<a class="btn" href="exercise-names.txt" download>Download exercise-names.txt</a></div></div>' +
      '<h2>Get next weights from Claude</h2><div class="card">' +
      '<p class="muted">Copies your last 14 days of sets and current targets. Paste it into Claude. Claude replies with the plan and a target weight for each lift. Copy that reply and paste it into Import workout above.</p>' +
      '<div class="row"><button class="primary" data-training-log="1">Copy training log</button></div>' +
      '<div id="log-box"></div></div>' +
      savedLogsHTML() +
      '<h2>Backup</h2><div class="card">' +
      '<p class="muted">Save a backup file to iCloud Drive from the share sheet (Save to Files).</p>' +
      '<div class="row"><button class="primary" data-backup="export">Export backup</button>' +
      '<label class="btn" style="margin:0">Restore backup<input type="file" accept="application/json,.json" data-file="backup" hidden></label></div>' +
      '</div>' +
      '<div id="backup-box"></div><div id="import-msgs"></div>';
  }

  function showMsgs(errors, warnings, okText) {
    const box = document.getElementById('import-msgs');
    if (!box) return;
    let html = '';
    if (errors.length) html += '<div class="msg err">' + errors.slice(0, 12).map(esc).join('<br>') + (errors.length > 12 ? '<br>…and more' : '') + '</div>';
    (warnings || []).forEach((w) => html += '<div class="msg warn">' + esc(w) + '</div>');
    if (okText) html += '<div class="msg ok">' + esc(okText) + '</div>';
    box.innerHTML = html;
  }

  function importJSON(kind, text) {
    let obj;
    try { obj = JSON.parse(text); }
    catch (e) { showMsgs(['That is not valid JSON. Check for a missing comma or bracket.'], [], ''); return; }
    if (kind === 'workout') {
      const r = L.validateWorkoutPlan(obj, index);
      if (!r.ok) { showMsgs(r.errors, r.warnings, ''); return; }
      state.workoutPlan = r.plan;
      // An imported plan is a new plan on the account, not an edit to the one that was showing.
      state.planId = null;
      state.planStarts = null;
      state.syncedPlan = null;
      selectedDay = 0;
      save();
      showMsgs([], r.warnings, 'Workout plan imported: ' + r.plan.days.length + ' days.');
    } else {
      const r = L.validateMealPlan(obj);
      if (!r.ok) { showMsgs(r.errors, r.warnings, ''); return; }
      state.mealPlan = r.plan;
      save();
      showMsgs([], r.warnings, 'Meal plan imported: ' + r.plan.days.length + ' days.');
    }
  }

  function download(name, text) {
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // ---- events --------------------------------------------------------------
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  view.addEventListener('click', (ev) => {
    const t = ev.target;
    if (t.dataset && t.dataset.goTab) { setTab(t.dataset.goTab); return; }
    if (t.dataset && t.dataset.mealClose) { openMeal = null; render(); return; }
    const mealCard = t.closest ? t.closest('[data-meal-open]') : null;
    if (mealCard && t.tagName !== 'INPUT' && t.tagName !== 'LABEL') { openMeal = mealCard.dataset.mealOpen; render(); window.scrollTo(0, 0); return; }
    if (t.id === 'save-session') { saveSession(Number(t.dataset.day)); return; }
    if (t.id === 'save-activity') {
      const name = (document.getElementById('act-name').value || '').trim();
      const minutes = Math.round(Number(document.getElementById('act-minutes').value));
      const date = document.getElementById('act-date').value || todayISO();
      const notes = (document.getElementById('act-notes').value || '').trim();
      if (!name) { toast('Type the activity, for example Squash.', 'err'); return; }
      if (!(minutes > 0 && minutes < 1440)) { toast('Enter the minutes, for example 45.', 'err'); return; }
      const intensity = document.getElementById('act-intensity').value || 'moderate';
      const a = { date, name, minutes, notes, intensity };
      state.activities = (state.activities || []).concat([a]);
      save();
      queueUpload(Object.assign({ kind: 'activity' }, a));
      toast('Saved ' + name + '.', 'ok');
      render();
      return;
    }
    if (t.dataset.delActivity != null) {
      const i = Number(t.dataset.delActivity);
      const a = (state.activities || [])[i];
      if (a && confirm('Delete ' + a.name + ' on ' + a.date + '? This only removes it from this phone.')) {
        state.activities.splice(i, 1); save(); render(); toast('Activity deleted.', 'ok');
      }
      return;
    }
    if (t.dataset.skip) {
      // Greys out a lift for this session only. Restore brings it back. Nothing is saved for it.
      const day = state.workoutPlan.days[selectedDay];
      const d = draftFor(day.title);
      const key = t.dataset.skip + '|skip';
      if (d[key]) delete d[key]; else d[key] = true;
      save();
      render();
      return;
    }
    if (t.id === 'check-all') {
      // Ticks every set of every lift in this workout, or clears them all if they are already ticked.
      const day = state.workoutPlan.days[selectedDay];
      const d = draftFor(day.title);
      const boxes = [...view.querySelectorAll('[data-done]')].filter((cb) => !cb.disabled);
      const val = boxes.some((cb) => !cb.checked);
      boxes.forEach((cb) => {
        cb.checked = val;
        d[cb.dataset.done + '|done'] = val;
        const tr = cb.closest('tr');
        if (tr) tr.classList.toggle('done', val);
      });
      view.querySelectorAll('.lift').forEach((l) => {
        const b = [...l.querySelectorAll('[data-done]')];
        if (b.length) l.classList.toggle('done', b.every((x) => x.checked));
      });
      t.textContent = val ? 'Clear all checks' : 'Check all sets';
      save();
      return;
    }
    if (t.dataset.replace != null) { swapOpen = { day: selectedDay, idx: Number(t.dataset.replace) }; render(); return; }
    if (t.dataset.cancelSwap != null) { swapOpen = null; render(); return; }
    if (t.dataset.timer) { startTimer(t.dataset.label || 'Timer', Number(t.dataset.timer)); return; }
    if (t.dataset.sets) {
      // Adds or removes one set of this lift in the plan (1 to 10 sets).
      const day = state.workoutPlan.days[selectedDay];
      const ex = day.exercises.find((x) => x.exercise_id === t.dataset.sets);
      const next = ex ? Math.min(10, Math.max(1, ex.sets + Number(t.dataset.delta))) : 0;
      if (ex && next !== ex.sets) { ex.sets = next; save(); render(); }
      return;
    }
    if (t.dataset.adjust) {
      // Moves the weight of every set of this lift by the step, and saves it.
      const day = state.workoutPlan.days[selectedDay];
      const id = t.dataset.adjust;
      const ex = day.exercises.find((x) => x.exercise_id === id);
      const d = draftFor(day.title);
      for (let s = 0; ex && s < ex.sets; s++) {
        const wt = view.querySelector('[data-ex="' + id + '"][data-set="' + s + '"][data-f="weight_lb"]');
        if (!wt) continue;
        const next = Math.max(0, (Number(wt.value) || 0) + Number(t.dataset.step));
        wt.value = String(next);
        d[id + '|' + s + '|weight_lb'] = String(next);
      }
      save();
      return;
    }
    if (t.dataset.swapTo) {
      // Changes the planned exercise for this day. Earlier logs keep the exercise they were logged with.
      const day = state.workoutPlan.days[selectedDay];
      day.exercises[Number(t.dataset.swapIdx)].exercise_id = t.dataset.swapTo;
      swapOpen = null;
      save();
      toast('Exercise replaced.');
      render();
      return;
    }
    if (t.dataset.bodymode) { bodyMode = t.dataset.bodymode; renderBody(); return; }
    if (t.dataset.soreness != null && t.dataset.region) {
      const today = todayISO();
      state.soreness = state.soreness || {};
      state.soreness[today] = state.soreness[today] || {};
      state.soreness[today][t.dataset.region] = Number(t.dataset.soreness);
      queueSoreness(today, t.dataset.region, Number(t.dataset.soreness));
      save(); render(); return;
    }
    if (t.dataset.stretchDay) { state.stretchDay = t.dataset.stretchDay; render(); return; }
    if (t.dataset.loadView) { state.loadView = t.dataset.loadView; save(); render(); return; }
    if (t.dataset.dailyCount) {
      const id = t.dataset.dailyCount;
      state.stretchSets = state.stretchSets || {};
      state.stretchSets[id] = Math.min(3, Math.max(1, (state.stretchSets[id] || 1) + Number(t.dataset.delta)));
      save(); render(); return;
    }
    if (t.dataset.plan) { choosePlan(t.dataset.plan); return; }
    if (t.dataset.day != null && t.dataset.day !== '') { selectedDay = Number(t.dataset.day); render(); return; }
    if (t.dataset.import) {
      const kind = t.dataset.import;
      const text = document.getElementById(kind === 'workout' ? 'wp-text' : 'mp-text').value.trim();
      if (!text) { showMsgs(['Paste JSON or choose a file first.'], [], ''); return; }
      importJSON(kind, text);
      return;
    }
    if (t.dataset.have) {
      const k = t.dataset.have;
      if (!state.pantry.includes(k)) state.pantry.push(k);
      save(); render(); return;
    }
    if (t.dataset.unhave) {
      state.pantry = state.pantry.filter((k) => k !== t.dataset.unhave);
      save(); render(); return;
    }
    if (t.dataset.trainingLog) {
      if (!state.workoutPlan) { toast('Import a workout plan first.', 'err'); return; }
      const text = JSON.stringify(L.buildFeedback(state.workoutPlan, state.logs, todayISO(), 14, exName), null, 1);
      const box = document.getElementById('log-box');
      if (box) box.innerHTML = '<textarea id="log-text" readonly style="min-height:120px">' + esc(text) + '</textarea>' +
        '<div class="row" style="margin-top:8px"><button data-copy="log-text">Copy log</button></div>';
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('Training log copied.', 'ok'), () => toast('Tap Copy log below.'));
      return;
    }
    if (t.dataset.copy) {
      const el = document.getElementById(t.dataset.copy);
      el.select();
      if (navigator.clipboard) navigator.clipboard.writeText(el.value).then(() => toast('Prompt copied.', 'ok'));
      return;
    }
    if (t.dataset.backup === 'export') {
      const text = JSON.stringify(state, null, 2);
      // Some viewers block file downloads, so also show the backup as text to copy.
      const box = document.getElementById('backup-box');
      if (box) {
        box.innerHTML = '<p class="muted">Copy this text into a note in Files (iCloud Drive) and save it as a .json file.</p>' +
          '<textarea id="backup-text" readonly style="min-height:120px">' + esc(text) + '</textarea>' +
          '<div class="row" style="margin-top:8px"><button data-copy="backup-text">Copy backup</button></div>';
      }
      try { download('workout-backup-' + todayISO() + '.json', text); } catch (e) { /* downloads may be blocked */ }
      return;
    }
    if (t.dataset.delLog !== undefined) {
      const log = state.logs[Number(t.dataset.delLog)];
      if (log && confirm('Delete the ' + log.day + ' workout from ' + log.date + '? This cannot be undone.')) {
        state.logs.splice(Number(t.dataset.delLog), 1); save(); render(); toast('Workout deleted.', 'ok');
      }
      return;
    }
    const anim = t.closest ? t.closest('.anim') : null;
    if (anim && anim.dataset.n === '2') {
      if (anim.dataset.paused) delete anim.dataset.paused; else anim.dataset.paused = '1';
    }
  });

  view.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.dataset.done) {
      // Ticking a set saves with the session draft and marks the lift done once every set is ticked.
      const day = state.workoutPlan.days[selectedDay];
      draftFor(day.title)[t.dataset.done + '|done'] = t.checked;
      save();
      const row = t.closest('tr');
      if (row) row.classList.toggle('done', t.checked);
      const lift = t.closest('.lift');
      if (lift) lift.classList.toggle('done', [...lift.querySelectorAll('input[data-done]')].every((x) => x.checked));
      return;
    }
    if (t.dataset.target) {
      const day = state.workoutPlan.days[selectedDay];
      const ex = day.exercises.find((x) => x.exercise_id === t.dataset.target);
      if (ex) { if (t.value === '') delete ex.target_lb; else ex.target_lb = Number(t.value); save(); }
      return;
    }
    if (t.dataset.dailySet) {
      const day = t.dataset.date || todayISO();
      const oldest = addDaysISO(todayISO(), -13);
      const next = {};
      for (const d of Object.keys(state.dailyStretch || {})) if (d >= oldest) next[d] = state.dailyStretch[d];
      next[day] = Object.assign({}, next[day], { [t.dataset.dailySet]: t.checked });
      state.dailyStretch = next;
      save(); render(); return;
    }
    if (t.dataset.stretch) {
      doneStretch[t.dataset.stretch] = t.checked;
      draftFor(t.dataset.stretch.split('|')[0])['stretch|' + t.dataset.stretch] = t.checked;
      save();
      const row = t.closest('.lift');
      if (row) row.classList.toggle('done', t.checked);
      return;
    }
    if (t.id === 'meal-unit') { mealUnit = t.value; state.mealUnit = mealUnit; save(); renderMeals(); return; }
    if (t.id === 'shop-unit') { mealUnit = t.value; state.mealUnit = mealUnit; save(); renderShopping(); return; }
    if (t.dataset.pack) {
      state.packs = state.packs || {};
      state.packs[t.dataset.pack] = Number(t.value);
      save();
      if (weekPurchases[t.dataset.pack] && weekPurchases[t.dataset.pack].bought) savePurchase(t.dataset.pack, true);
      renderShopping();
      return;
    }
    if (t.dataset.eat) {
      const cut = t.dataset.eat.indexOf('|');
      const date = t.dataset.eat.slice(0, cut);
      const name = t.dataset.eat.slice(cut + 1);
      weekEaten[t.dataset.eat] = t.checked;
      upsertRow('meal_logs', { log_date: date, meal_name: name, eaten: t.checked }, 'user_id,log_date,meal_name');
      renderMeals();
      return;
    }
    if (t.dataset.check) { state.checked[t.dataset.check] = t.checked; save(); savePurchase(t.dataset.check, t.checked); renderShopping(); return; }
    if (t.id === 'prog-ex') { state.progressEx = t.value; save(); renderProgress(); return; }
    if (t.id === 'cmp-a') { state.cmpA = t.value; save(); renderProgress(); return; }
    if (t.id === 'cmp-b') { state.cmpB = t.value; save(); renderProgress(); return; }
    if (t.dataset.file) {
      const file = t.files && t.files[0];
      if (!file) return;
      file.text().then((text) => {
        if (t.dataset.file === 'backup') {
          try {
            const restored = JSON.parse(text);
            if (!restored || !Array.isArray(restored.logs)) throw new Error('bad');
            state = Object.assign(blank(), restored); save(); toast('Backup restored.', 'ok'); render();
          } catch (e) { showMsgs(['That file is not a valid backup.'], [], ''); }
        } else {
          const ta = document.getElementById(t.dataset.file === 'workout' ? 'wp-text' : 'mp-text');
          if (ta) ta.value = text;
          importJSON(t.dataset.file, text);
        }
      });
    }
  });

  view.addEventListener('input', (ev) => {
    const el = ev.target;
    if (el.id === 'prog-type') {
      const sel = document.getElementById('prog-ex');
      if (sel) sel.innerHTML = progressOptions(el.value, state.progressEx);
      return;
    }
    if (el.dataset && el.dataset.f && el.dataset.ex && state.workoutPlan) {
      draftFor(state.workoutPlan.days[selectedDay].title)[el.dataset.ex + '|' + el.dataset.set + '|' + el.dataset.f] = el.value;
      save();
      return;
    }
    if (el.id === 'log-date' && state.workoutPlan) {
      draftFor(state.workoutPlan.days[selectedDay].title).__date = el.value;
      save();
      return;
    }
    if (ev.target.id === 'lib-search') {
      const pos = ev.target.selectionStart;
      search = ev.target.value;
      renderWorkout();
      const again = document.getElementById('lib-search');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    }
  });

  // ---- Timers: one at a time, shown above the tabs so they keep running while you move around the app ----
  let timer = null; // { label, endAt, total }
  function fmtTime(sec) { return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
  function startTimer(label, sec) { timer = { label, endAt: Date.now() + sec * 1000, total: sec }; drawTimer(); }
  function drawTimer() {
    const bar = document.getElementById('timer-bar');
    if (!bar) return;
    if (!timer) { bar.hidden = true; return; }
    const left = Math.max(0, Math.ceil((timer.endAt - Date.now()) / 1000));
    if (left === 0) {
      const done = timer.label;
      timer = null;
      bar.hidden = true;
      if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
      toast('Done: ' + done, 'ok');
      return;
    }
    bar.hidden = false;
    document.getElementById('timer-label').textContent = timer.label;
    document.getElementById('timer-time').textContent = fmtTime(left);
  }
  function setupTimerBar() {
    const bar = document.createElement('div');
    bar.id = 'timer-bar';
    bar.className = 'timer-bar';
    bar.hidden = true;
    bar.innerHTML = '<span id="timer-label"></span><strong id="timer-time"></strong>' +
      '<button id="timer-add">+15 s</button><button id="timer-stop">Stop</button>';
    document.body.appendChild(bar);
    document.getElementById('timer-add').addEventListener('click', () => { if (timer) { timer.endAt += 15000; drawTimer(); } });
    document.getElementById('timer-stop').addEventListener('click', () => { timer = null; drawTimer(); });
    setInterval(drawTimer, 250);
  }

  // Plans sync to workout_plans under an anonymous account that belongs to this phone. Plans made in Claude
  // appear here on the next open; plan edits made on this phone are uploaded as a new row a moment later.
  // If anonymous sign-in is off or the phone is offline, the plan simply stays on the phone.
  function storeSession(j) {
    if (!j || !j.access_token || !j.user) return null;
    state.session = { access_token: j.access_token, refresh_token: j.refresh_token, user_id: j.user.id, expires_at: Date.now() + (j.expires_in || 3600) * 1000 };
    save();
    return state.session;
  }

  let sessionPromise = null;
  function getSession() {
    if (!sessionPromise) sessionPromise = fetchSession().finally(() => { sessionPromise = null; });
    return sessionPromise;
  }

  async function fetchSession() {
    if (!SUPABASE) return null;
    const s = state.session;
    if (s && s.expires_at > Date.now() + 60000) return s;
    if (s && s.refresh_token) {
      const r = await fetch(SUPABASE.url + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', headers: { apikey: SUPABASE.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: s.refresh_token }),
      });
      if (r.ok) return storeSession(await r.json());
    }
    const r = await fetch(SUPABASE.url + '/auth/v1/signup', {
      method: 'POST', headers: { apikey: SUPABASE.key, 'Content-Type': 'application/json' }, body: '{}',
    });
    if (!r.ok) return null;
    return storeSession(await r.json());
  }

  function authHeaders(s) {
    return { apikey: SUPABASE.key, Authorization: 'Bearer ' + s.access_token };
  }

  // Loads this phone's plans for the next four weeks. The active plan opens by itself when it changes; any other plan is picked from the Plans row.
  async function loadLatestPlan() {
    if (!SUPABASE || !index) return;
    const s = await getSession();
    if (!s) return;
    const r = await fetch(SUPABASE.url + '/rest/v1/workout_plans?select=id,plan,created_at&user_id=eq.' + s.user_id + '&order=created_at.desc&limit=50', {
      headers: authHeaders(s),
    });
    if (!r.ok) return;
    const rows = await r.json();
    // The active plan is the one with the latest start date that has already begun. Plans with no start date count as the beginning.
    const today = todayISO();
    const startOf = (x) => (x.plan && x.plan.starts) || '0000-00-00';
    // A plan's week runs Monday to Sunday. A plan with no start date counts from the week it was saved in.
    const weekEnd = (x) => addDaysISO(mondayOf((x.plan && x.plan.starts) || x.created_at.slice(0, 10)), 6);
    const live = (x) => weekEnd(x) >= today;
    // Plans whose week has passed drop off the list and are never loaded again.
    const active = rows
      .filter((x) => startOf(x) <= today && live(x))
      .sort((a, b) => (startOf(a) !== startOf(b) ? startOf(b).localeCompare(startOf(a)) : b.created_at.localeCompare(a.created_at)))[0];
    const horizon = addDaysISO(today, 28);
    const upcoming = rows
      .filter((x) => startOf(x) > today && startOf(x) <= horizon)
      .sort((a, b) => startOf(a).localeCompare(startOf(b)));
    const before = JSON.stringify([state.planChoices, state.planId, state.workoutPlan]);
    state.planChoices = [active, ...upcoming].filter(Boolean).map(choiceOf);
    if (active && active.id !== state.autoPlanId) {
      state.autoPlanId = active.id;
      if (active.id !== state.planId && usePlan(choiceOf(active))) toast('New workout plan loaded.', 'ok');
    }
    save();
    if (JSON.stringify([state.planChoices, state.planId, state.workoutPlan]) !== before) render();
  }

  // Loads the meal plan for this week (or the next one) from the account. Imported plans on the phone are replaced only when a new account plan arrives.
  async function loadLatestMealPlan() {
    if (!SUPABASE || !index) return;
    const s = await getSession();
    if (!s) return;
    const r = await fetch(SUPABASE.url + '/rest/v1/meal_plans?select=id,plan,starts,created_at&user_id=eq.' + s.user_id + '&order=created_at.desc&limit=20', { headers: authHeaders(s) });
    if (!r.ok) return;
    const rows = await r.json();
    const today = todayISO();
    const startOf = (x) => x.starts || (x.plan && x.plan.starts) || x.created_at.slice(0, 10);
    const weekEnd = (x) => addDaysISO(mondayOf(startOf(x)), 6);
    const current = rows.filter((x) => startOf(x) <= today && weekEnd(x) >= today)
      .sort((a, b) => startOf(b).localeCompare(startOf(a)) || b.created_at.localeCompare(a.created_at))[0]
      || rows.filter((x) => startOf(x) > today).sort((a, b) => startOf(a).localeCompare(startOf(b)))[0];
    if (!current) return;
    // Reload when the plan is new, or when the same saved plan was edited.
    const stamp = JSON.stringify(current.plan);
    if (current.id === state.autoMealId && stamp === state.autoMealStamp) return;
    state.autoMealId = current.id;
    state.autoMealStamp = stamp;
    state.mealPlan = current.plan;
    save();
    render();
    loadWeekLogs();
  }

  function choiceOf(x) {
    return { id: x.id, starts: (x.plan && x.plan.starts) || null, plan: x.plan };
  }

  // Makes a saved plan the one on this phone. Changes made to it are saved back to the same row.
  function usePlan(c) {
    const v = L.validateWorkoutPlan(c.plan, index);
    if (!v.ok) return false;
    state.workoutPlan = v.plan;
    state.planId = c.id;
    state.planStarts = c.starts;
    state.syncedPlan = JSON.stringify(v.plan);
    selectedDay = Math.max(0, nextUnloggedDay());
    return true;
  }

  function choosePlan(id) {
    const c = (state.planChoices || []).find((x) => x.id === id);
    if (!c || !usePlan(c)) { toast('That plan could not be loaded.', 'err'); return; }
    save();
    render();
  }

  // Uploads the plan on this phone when it differs from the last one saved to the account.
  function schedulePlanSync() {
    if (!window.SUPABASE_CONFIG || !state.workoutPlan) return;
    clearTimeout(planSyncTimer);
    planSyncTimer = setTimeout(syncPlan, 1500);
  }

  async function syncPlan() {
    if (!SUPABASE || !index || !state.workoutPlan) return;
    const json = JSON.stringify(state.workoutPlan);
    if (json === state.syncedPlan) return;
    const s = await getSession();
    if (!s) return;
    const typed = Object.assign({ type: 'workout_plan', version: 1 }, state.workoutPlan);
    if (state.planId) {
      // Edits go back into the same saved plan and keep its start date.
      const plan = state.planStarts ? Object.assign(typed, { starts: state.planStarts }) : typed;
      const u = await fetch(SUPABASE.url + '/rest/v1/workout_plans?id=eq.' + state.planId, {
        method: 'PATCH',
        headers: Object.assign({ 'Content-Type': 'application/json', Prefer: 'return=representation' }, authHeaders(s)),
        body: JSON.stringify({ name: state.workoutPlan.name || 'Workout plan', plan }),
      });
      if (!u.ok) return;
      const updated = await u.json();
      if (updated.length) { state.syncedPlan = json; save(); return; }
    }
    // A new plan on this phone starts today, so it becomes the active plan.
    const today = todayISO();
    const r = await fetch(SUPABASE.url + '/rest/v1/workout_plans', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', Prefer: 'return=representation' }, authHeaders(s)),
      body: JSON.stringify({ user_id: s.user_id, name: state.workoutPlan.name || 'Workout plan', plan: Object.assign(typed, { starts: today }) }),
    });
    if (!r.ok) return;
    const rows = await r.json();
    state.planId = rows[0].id;
    state.planStarts = today;
    state.syncedPlan = json;
    save();
  }

  // Soreness entered by hand is saved to the account, so the weekly plan can use it.
  // Entries wait in a queue until they are saved, so an offline entry is not lost.
  function queueSoreness(date, region, level) {
    state.sorenessQueue = (state.sorenessQueue || []).filter((x) => !(x.date === date && x.region === region));
    state.sorenessQueue.push({ date, region, level });
    save();
    flushSoreness();
  }

  async function flushSoreness() {
    if (!SUPABASE || !(state.sorenessQueue || []).length) return;
    const s = await getSession();
    if (!s) return;
    const pending = state.sorenessQueue.slice();
    const r = await fetch(SUPABASE.url + '/rest/v1/soreness_logs', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }, authHeaders(s)),
      body: JSON.stringify(pending.map((x) => ({ user_id: s.user_id, date: x.date, region: x.region, level: x.level }))),
    });
    if (!r.ok) return;
    state.sorenessQueue = state.sorenessQueue.filter((x) => !pending.includes(x));
    save();
  }

  // ---- boot ----------------------------------------------------------------
  setupTimerBar();
  flushUploads();
  flushSoreness();
  fetch('data/exercises.json')
    .then((r) => r.json())
    .then((data) => {
      exercises = data;
      index = L.buildLibraryIndex(exercises);
      loadLatestMealPlan().catch(() => {});
      loadLatestPlan().then(() => schedulePlanSync()).catch(() => schedulePlanSync());
      // First open with no workout plan: load the starter plan once. Plans already on the device are never replaced.
      if (!state.workoutPlan && !state.starterSeen) {
        fetch('data/starter_plan.json')
          .then((r) => r.json())
          .then((obj) => {
            state.starterSeen = true;
            const r = L.validateWorkoutPlan(obj, index);
            if (r.ok && !state.workoutPlan) { state.workoutPlan = r.plan; selectedDay = 0; toast('Starter workout loaded. Replace or import your own in Import.', 'ok'); }
            save();
            render();
          })
          .catch(() => { render(); });
        return;
      }
      selectedDay = Math.max(0, nextUnloggedDay());
      render();
    })
    .catch(() => { view.innerHTML = '<div class="msg err">Could not load the exercise library.</div>'; });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support optional */ });
  }
  const startTab = (location.hash || '').replace('#', '');
  setTab(TITLES[startTab] ? startTab : 'workout');
})();
