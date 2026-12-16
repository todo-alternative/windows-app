// The tasks of the current view.

import { dueBucket } from '@todo-alternative/store';
import { h, syncList, setText } from './dom.js';
import { icon } from './icons.js';
import { taskHref } from './routes.js';
import { formatDate, formatDateTime, formatRepeat } from './format.js';
import { viewInfo, listName, isManualOrder } from './views.js';
import { TASK_TYPE, dropSide, dropZone, dragSource } from './dnd.js';

const BUCKETS = { overdue: 'Earlier', today: 'Today', tomorrow: 'Tomorrow', later: 'Later' };

// The small line under a task's title: [text, class, icon name, label] parts.
// The label is for a part shown only as an icon.
export function metaParts(store, task, state) {
  const parts = [];
  const view = viewInfo(store, state.viewId);
  if (!view?.custom && state.viewId !== task.listId) parts.push([listName(store, task.listId)]);
  if (task.myDay && state.viewId !== 'myday') parts.push(['My Day', '', 'sun']);
  if (task.steps.length) parts.push([`${task.steps.filter((s) => s.completed).length} of ${task.steps.length}`]);
  if (task.dueDate) {
    const overdue = task.dueDate < state.today && !task.completed;
    parts.push([formatDate(task.dueDate, state.today), overdue ? 'overdue' : '', 'calendar']);
  }
  // A task that repeats: only the open occurrence, as the completed ones have
  // done their repeating. Its rule is in the details.
  if (task.repeat && !task.completed) parts.push(['', 'repeats', 'repeat', `Repeats: ${formatRepeat(task.repeat)}`]);
  // A reminder still to come. One whose time has passed has done its work.
  if (task.reminder !== null && !task.completed && task.reminder > store.now()) parts.push([formatDateTime(task.reminder, state.today), '', 'bell']);
  if (task.note.trim()) parts.push(['Note', '', 'note']);
  return parts;
}

// Years of completed tasks would be thousands of rows. Draw this many, and
// more on request.
const COMPLETED_STEP = 50;

export function createTaskList({ store, el, emptyEl, prefs }) {
  let state = null;
  let completedShown = COMPLETED_STEP;

  function items() {
    const { open, completed } = state.viewId === 'search' ? store.search(state.query) : store.tasksIn(state.viewId);
    const out = [];
    let bucket = null;
    for (const task of open) {
      if (state.viewId === 'planned' && bucket !== (bucket = dueBucket(task.dueDate, state.today))) {
        out.push({ key: `h:${bucket}`, header: BUCKETS[bucket] });
      }
      out.push({ key: `t:${task.id}`, task });
    }
    if (completed.length) {
      const collapsed = prefs.get('hideCompleted');
      out.push({ key: 'h:completed', header: 'Completed', count: completed.length, collapsed });
      if (!collapsed) {
        for (const task of completed.slice(0, completedShown)) out.push({ key: `t:${task.id}`, task });
        const more = completed.length - completedShown;
        if (more > 0) out.push({ key: 'h:more', more });
      }
    }
    return out;
  }

  function create(item) {
    if ('more' in item) return h('li', { class: 'group' }, h('button', { class: 'group-more' }));
    if (!item.task) {
      return 'collapsed' in item
        ? h('li', { class: 'group' }, h('button', { class: 'group-toggle' }, icon('chevron'), h('span'), h('span', { class: 'group-count' })))
        : h('li', { class: 'group' }, h('span', { class: 'group-label' }));
    }
    return h('li', { class: 'task' },
      h('button', { class: 'check', role: 'checkbox' }, icon('check')),
      h('a', { class: 'task-body', draggable: 'false' }, h('span', { class: 'task-title' }), h('span', { class: 'task-meta' })),
      h('button', { class: 'star' }, icon('star')));
  }

  function update(li, item) {
    if ('more' in item) {
      setText(li.firstChild, `Show ${Math.min(item.more, COMPLETED_STEP * 2)} more of ${item.more.toLocaleString()} older completed tasks`);
      return;
    }
    if (!item.task) {
      if ('collapsed' in item) {
        const btn = li.firstChild;
        btn.setAttribute('aria-expanded', String(!item.collapsed));
        setText(btn.children[1], item.header);
        setText(btn.children[2], String(item.count));
      } else {
        setText(li.firstChild, item.header);
      }
      return;
    }
    const { task } = item;
    const [check, body, star] = li.children;
    li.dataset.id = task.id;
    li.classList.toggle('completed', task.completed);
    li.classList.toggle('selected', task.id === state.taskId);
    li.draggable = !task.completed;
    check.setAttribute('aria-checked', String(task.completed));
    check.setAttribute('aria-label', `${task.completed ? 'Mark as not completed' : 'Mark as completed'}: ${task.title}`);
    star.setAttribute('aria-pressed', String(task.important));
    star.setAttribute('aria-label', `${task.important ? 'Remove importance' : 'Mark as important'}: ${task.title}`);
    body.setAttribute('href', taskHref(state.viewId, task.id));
    setText(body.children[0], task.title);
    const meta = metaParts(store, task, state);
    const signature = JSON.stringify(meta);
    if (body.dataset.meta !== signature) {
      body.dataset.meta = signature;
      body.children[1].replaceChildren(...meta.map(([text, cls, ic, label]) => h('span', { class: cls || null, title: label, 'aria-label': label, role: label && 'img' }, ic && icon(ic), text)));
    }
  }

  function render() {
    const list = items();
    syncList(el, list, { key: (i) => i.key, create, update });
    const view = viewInfo(store, state.viewId);
    const message = state.viewId === 'search'
      ? (state.query.trim() ? 'No tasks match your search.' : 'Type to search task titles, notes and steps.')
      : view?.empty ?? '';
    emptyEl.hidden = list.length > 0;
    setText(emptyEl, message);
  }

  el.addEventListener('click', (e) => {
    if (e.target.closest('.group-more')) {
      completedShown += COMPLETED_STEP * 2;
      render();
      return;
    }
    if (e.target.closest('.group-toggle')) {
      prefs.set('hideCompleted', !prefs.get('hideCompleted'));
      render();
      return;
    }
    const task = store.getTask(e.target.closest('li.task')?.dataset.id);
    if (!task) return;
    if (e.target.closest('.check')) store.setCompleted(task.id, !task.completed);
    else if (e.target.closest('.star')) store.setImportant(task.id, !task.important);
  });

  // Drag a task: onto a list in the sidebar (see sidebar.js), or up and down
  // to reorder it in views that are in manual order.
  dragSource(el, () => TASK_TYPE, (li) => li.matches('li.task:not(.completed)'));
  dropZone(el, {
    over: (type, li, y) => type === TASK_TYPE && isManualOrder(state.viewId) && li.matches('li.task:not(.completed)')
      ? dropSide(y, li) : null,
    drop(type, id, li, side) {
      let before = li.dataset.id;
      if (side === 'after') {
        const next = li.nextElementSibling;
        before = next?.matches('li.task:not(.completed)') ? next.dataset.id : null;
      }
      // My Day has an order of its own, apart from each task's place in its list.
      if (state.viewId === 'myday') store.moveInMyDay(id, { before });
      else store.moveTask(id, { before });
    },
  });

  return {
    update(next) {
      if (next.viewId !== state?.viewId || next.query !== state?.query) completedShown = COMPLETED_STEP;
      state = next;
      render();
    },
  };
}
