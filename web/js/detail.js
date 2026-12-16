// The details of one task: title, steps, My Day, reminder, due date, repeat,
// list and note.

import { INBOX, addDays, toJsDate } from '@todo-alternative/store';
import { $, h, syncList, setValue, setText, autoGrow } from './dom.js';
import { icon } from './icons.js';
import { viewHref } from './routes.js';
import { formatDate, formatAgo, formatDateTime, formatRepeat, toLocalInput, fromLocalInput, WEEKDAYS } from './format.js';
import { viewInfo, listName } from './views.js';

const NOTE_SAVE_DELAY = 600;
const HOUR = 3_600_000;
const MORNING = 9; // the hour of a reminder set for a day without saying when

// The times the reminder shortcuts stand for, at the moment `now`:
// { later, tomorrow, week }. `later` is three hours on, at the start of that
// hour, or null if that is no longer today; the others are 9:00 on the day
// after and a week on.
export function reminderChoices(now) {
  const at = (days) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(MORNING, 0, 0, 0);
    return d.getTime();
  };
  const later = new Date(now + 3 * HOUR);
  later.setMinutes(0, 0, 0);
  return {
    later: later.getDate() === new Date(now).getDate() ? later.getTime() : null,
    tomorrow: at(1),
    week: at(7),
  };
}

// What the repeat shortcuts stand for, as given to store.setRepeat. Weekly
// with no days repeats on the due date's day of the week.
export const REPEAT_PRESETS = {
  daily: { every: 'day' },
  weekdays: { every: 'week', weekdays: [1, 2, 3, 4, 5] },
  weekly: { every: 'week' },
  monthly: { every: 'month' },
  yearly: { every: 'year' },
};

const weekdayOf = (date) => toJsDate(date).getDay();

// onMoved(task, listId): the task was moved to another list.
export function createDetail({ store, onMoved }) {
  const root = $('detail');
  const title = $('d-title');
  const check = $('d-check');
  const star = $('d-star');
  const stepsEl = $('d-steps');
  const newStep = $('d-new-step');
  const due = $('d-due');
  const remind = $('d-remind');
  const repeatForm = $('d-repeat-custom');
  const repeatInterval = $('d-repeat-interval');
  const repeatUnit = $('d-repeat-unit');
  const repeatDays = $('d-repeat-days');
  const listSelect = $('d-list');
  const note = $('d-note');
  check.append(icon('check'));
  star.append(icon('star'));

  let taskId = null;
  const current = () => store.getTask(taskId);

  // ---- title
  const commitTitle = () => {
    const task = current();
    if (!task) return;
    store.updateTask(task.id, { title: title.value.replace(/\s+/g, ' ') });
    setValue(title, current().title, { force: true });
    autoGrow(title);
  };
  title.addEventListener('blur', commitTitle);
  title.addEventListener('input', () => autoGrow(title));
  title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      title.blur();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      title.value = current()?.title ?? '';
      title.blur();
    }
  });
  check.addEventListener('click', () => { const t = current(); if (t) store.setCompleted(t.id, !t.completed); });
  star.addEventListener('click', () => { const t = current(); if (t) store.setImportant(t.id, !t.important); });

  // ---- steps
  stepsEl.addEventListener('click', (e) => {
    const id = e.target.closest('li')?.dataset.id;
    const step = current()?.steps.find((s) => s.id === id);
    if (!step) return;
    if (e.target.closest('.check')) store.updateStep(id, { completed: !step.completed });
    else if (e.target.closest('.step-delete')) store.deleteStep(id);
  });
  stepsEl.addEventListener('change', (e) => {
    const id = e.target.closest('li')?.dataset.id;
    if (!e.target.matches('.step-title') || !id) return;
    store.updateStep(id, { title: e.target.value });
    const step = current()?.steps.find((s) => s.id === id);
    if (step) e.target.value = step.title;
  });
  stepsEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('.step-title')) e.target.blur();
  });
  $('d-add-step').addEventListener('submit', (e) => {
    e.preventDefault();
    if (taskId && store.addStep(taskId, newStep.value)) newStep.value = '';
  });

  // ---- My Day
  $('d-myday').addEventListener('click', () => { const t = current(); if (t && !t.myDay) store.setMyDay(t.id, true); });
  $('d-myday-clear').addEventListener('click', () => { if (taskId) store.setMyDay(taskId, false); });

  // ---- reminder. The web app sets and shows it; the phone apps notify.
  const setReminder = (time) => { if (taskId) store.setReminder(taskId, time); };
  remind.addEventListener('change', () => setReminder(fromLocalInput(remind.value)));
  remind.addEventListener('click', () => { try { remind.showPicker(); } catch { /* not supported: the field still accepts typing */ } });
  $('d-remind-clear').addEventListener('click', () => setReminder(null));
  $('d-remind-chips').addEventListener('click', (e) => {
    const when = e.target.closest('button')?.dataset.when;
    const time = when && reminderChoices(store.now())[when];
    if (time) setReminder(time);
  });

  // ---- due date
  const setDue = (dueDate) => { if (taskId) store.updateTask(taskId, { dueDate }); };
  due.addEventListener('change', () => setDue(due.value || null));
  due.addEventListener('click', () => { try { due.showPicker(); } catch { /* not supported: the field still accepts typing */ } });
  $('d-due-clear').addEventListener('click', () => setDue(null));
  $('d-due-chips').addEventListener('click', (e) => {
    const days = e.target.closest('button')?.dataset.days;
    if (days !== undefined) setDue(addDays(store.today(), Number(days)));
  });

  // ---- repeat. Setting a rule on a task with no due date makes it due today,
  // and clearing the due date stops it repeating: the store does both.
  const setRepeat = (rule) => { if (taskId) store.setRepeat(taskId, rule); };
  $('d-repeat-clear').addEventListener('click', () => { closeCustom(); setRepeat(null); });
  $('d-repeat-chips').addEventListener('click', (e) => {
    const preset = e.target.closest('button')?.dataset.preset;
    if (preset === 'custom') openCustom();
    else if (REPEAT_PRESETS[preset]) setRepeat(REPEAT_PRESETS[preset]);
  });
  $('d-repeat').addEventListener('click', () => (repeatForm.hidden ? openCustom() : closeCustom()));

  // The Custom editor: every N days, weeks (on chosen days), months or years.
  repeatDays.append(...WEEKDAYS.map((name, day) => h('button', { type: 'button', 'data-day': String(day), 'aria-pressed': 'false' }, name)));
  const chosenDays = () => [...repeatDays.children].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => Number(b.dataset.day));
  const showUnits = () => {
    const plural = Number(repeatInterval.value) !== 1;
    for (const o of repeatUnit.options) setText(o, plural ? `${o.value}s` : o.value);
    repeatDays.hidden = repeatUnit.value !== 'week';
  };
  repeatInterval.addEventListener('input', showUnits);
  repeatUnit.addEventListener('change', showUnits);
  repeatDays.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
  });
  function openCustom() {
    const task = current();
    if (!task) return;
    // Start from the task's rule, or else weekly on the day it is due.
    const rule = task.repeat ?? { every: 'week', interval: 1, weekdays: [weekdayOf(task.dueDate ?? store.today())] };
    repeatInterval.value = String(rule.interval);
    repeatUnit.value = rule.every;
    for (const b of repeatDays.children) b.setAttribute('aria-pressed', String(!!rule.weekdays?.includes(Number(b.dataset.day))));
    showUnits();
    repeatForm.hidden = false;
    renderRepeat(task);
    repeatInterval.focus();
  }
  function closeCustom() {
    if (repeatForm.hidden) return;
    const hadFocus = repeatForm.contains(document.activeElement);
    repeatForm.hidden = true;
    const task = current();
    if (task) renderRepeat(task);
    if (hadFocus) $('d-repeat').focus();
  }
  repeatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const every = repeatUnit.value;
    const days = chosenDays();
    setRepeat({ every, interval: Number(repeatInterval.value), ...(every === 'week' && days.length ? { weekdays: days } : {}) });
    closeCustom();
  });
  $('d-repeat-cancel').addEventListener('click', closeCustom);
  repeatForm.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    closeCustom();
  });

  function renderRepeat(task) {
    const rule = task.repeat;
    const editing = !repeatForm.hidden;
    $('d-repeat').classList.toggle('set', !!rule);
    $('d-repeat').setAttribute('aria-expanded', String(editing));
    setText($('d-repeat-label'), rule ? formatRepeat(rule) : 'Repeat');
    $('d-repeat-clear').hidden = !rule;
    $('d-repeat-chips').hidden = !!rule || editing;
    const next = rule && !task.completed && !editing ? store.nextDueDate(task.id) : null;
    $('d-repeat-next').hidden = !next;
    const when = next && formatDate(next, store.today()).replace(/^(Today|Tomorrow)$/, (w) => w.toLowerCase());
    setText($('d-repeat-next'), next ? `Once this is completed, the next is due ${when}.` : '');
  }

  // ---- list
  listSelect.addEventListener('change', () => {
    const task = current();
    if (!task || !store.hasList(listSelect.value)) return;
    store.updateTask(task.id, { listId: listSelect.value });
    onMoved(task, listSelect.value);
  });

  // ---- note: saved shortly after typing stops, and when leaving the field
  let pendingNote = null; // { id, value, timer }
  const flushNote = () => {
    if (!pendingNote) return;
    clearTimeout(pendingNote.timer);
    const { id, value } = pendingNote;
    pendingNote = null;
    store.updateTask(id, { note: value });
  };
  note.addEventListener('input', () => {
    if (pendingNote) clearTimeout(pendingNote.timer);
    pendingNote = { id: taskId, value: note.value, timer: setTimeout(flushNote, NOTE_SAVE_DELAY) };
    autoGrow(note);
  });
  note.addEventListener('blur', flushNote);
  addEventListener('pagehide', flushNote);

  // ---- delete
  $('d-delete').addEventListener('click', () => {
    const task = current();
    if (task && confirm(`Delete "${task.title}"? This can't be undone.`)) store.deleteTask(task.id);
  });

  function renderSteps(task) {
    syncList(stepsEl, task.steps, {
      key: (s) => s.id,
      create: () => h('li', { class: 'step' },
        h('button', { class: 'check', role: 'checkbox' }, icon('check')),
        h('input', { class: 'step-title', maxlength: '500', 'aria-label': 'Step' }),
        h('button', { class: 'icon-btn small step-delete', title: 'Delete step' }, icon('close'))),
      update(li, step) {
        const [box, input, del] = li.children;
        li.dataset.id = step.id;
        li.classList.toggle('completed', step.completed);
        box.setAttribute('aria-checked', String(step.completed));
        box.setAttribute('aria-label', `${step.completed ? 'Mark as not completed' : 'Mark as completed'}: ${step.title}`);
        del.setAttribute('aria-label', `Delete step: ${step.title}`);
        setValue(input, step.title);
      },
    });
  }

  function renderLists(task) {
    const outline = [{ list: { id: INBOX, name: listName(store, INBOX) } }, ...store.outline().filter((o) => o.list || o.lists.length)];
    const signature = JSON.stringify(outline);
    if (listSelect.dataset.options !== signature) {
      listSelect.dataset.options = signature;
      const option = (l) => h('option', { value: l.id }, l.name);
      listSelect.replaceChildren(...outline.map(({ list, group, lists }) => (group ? h('optgroup', { label: group.name }, lists.map(option)) : option(list))));
    }
    setValue(listSelect, task.listId, { force: true });
  }

  return {
    // task: the task to show, or null to hide the panel.
    update(task, state) {
      const switched = (task?.id ?? null) !== taskId;
      if (switched) {
        flushNote();
        if (root.contains(document.activeElement)) document.activeElement.blur();
        taskId = task?.id ?? null;
        newStep.value = '';
        repeatForm.hidden = true;
      }
      root.hidden = !task;
      if (!task) return;

      $('d-close').setAttribute('href', viewHref(state.home ? null : state.viewId));
      const view = viewInfo(store, state.viewId);
      setText($('d-list-name'), view?.name ?? '');

      root.classList.toggle('completed', task.completed);
      check.setAttribute('aria-checked', String(task.completed));
      check.setAttribute('aria-label', task.completed ? 'Mark as not completed' : 'Mark as completed');
      star.setAttribute('aria-pressed', String(task.important));
      star.setAttribute('aria-label', task.important ? 'Remove importance' : 'Mark as important');
      setValue(title, task.title, { force: switched });
      autoGrow(title);

      renderSteps(task);
      newStep.placeholder = task.steps.length ? 'Next step' : 'Add step';

      $('d-myday').setAttribute('aria-pressed', String(task.myDay));
      setText($('d-myday-label'), task.myDay ? 'Added to My Day' : 'Add to My Day');
      $('d-myday-clear').hidden = !task.myDay;

      const hasReminder = task.reminder !== null;
      const passed = hasReminder && task.reminder <= store.now();
      const remindRow = $('d-remind-row');
      remindRow.classList.toggle('set', hasReminder && !passed && !task.completed);
      remindRow.classList.toggle('passed', hasReminder && (passed || task.completed));
      setText($('d-remind-label'), !hasReminder ? 'Remind me'
        : `${passed ? 'Reminder was' : 'Remind me'} ${formatDateTime(task.reminder, state.today)}`);
      setValue(remind, hasReminder ? toLocalInput(task.reminder) : '', { force: switched });
      $('d-remind-clear').hidden = !hasReminder;
      $('d-remind-chips').hidden = hasReminder;
      $('d-remind-chips').querySelector('[data-when="later"]').hidden = reminderChoices(store.now()).later === null;
      $('d-remind-note').hidden = !hasReminder || passed || task.completed;

      const overdue = task.dueDate && task.dueDate < state.today && !task.completed;
      const dueRow = $('d-due-row');
      dueRow.classList.toggle('set', !!task.dueDate);
      dueRow.classList.toggle('overdue', !!overdue);
      setText($('d-due-label'), task.dueDate ? `Due ${formatDate(task.dueDate, state.today)}` : 'Add due date');
      setValue(due, task.dueDate ?? '', { force: switched });
      $('d-due-clear').hidden = !task.dueDate;
      $('d-due-chips').hidden = !!task.dueDate;

      renderRepeat(task);

      renderLists(task);

      if (!pendingNote) setValue(note, task.note, { force: switched });
      autoGrow(note);

      setText($('d-created'), task.completed
        ? `Completed ${formatAgo(task.completedAt, store.now())}`
        : `Created ${formatAgo(task.createdAt, store.now())}`);
    },
  };
}
