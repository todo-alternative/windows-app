// My Day suggestions: tasks worth adding to today's My Day, chosen by the
// store (TodoStore.suggestions). Beside My Day on a wide screen; a sheet over
// it on a phone.

import { $, h, syncList, setText } from './dom.js';
import { icon } from './icons.js';
import { metaParts } from './tasklist.js';

const LABELS = {
  yesterday: 'Yesterday',
  overdue: 'Overdue',
  today: 'Due today',
  upcoming: 'Upcoming',
  recent: 'Recently added',
};

// Each group shows this many at first, like To Do's.
const SHOWN = 7;

export function createSuggestions({ store }) {
  const root = $('suggestions');
  const listEl = $('s-list');
  const emptyEl = $('s-empty');
  let state = null;
  let expanded = new Set();

  function items() {
    const out = [];
    for (const { group, tasks } of store.suggestions()) {
      out.push({ key: `h:${group}`, header: LABELS[group] });
      const shown = expanded.has(group) ? tasks : tasks.slice(0, SHOWN);
      for (const task of shown) out.push({ key: `t:${task.id}`, task });
      if (tasks.length > shown.length) out.push({ key: `m:${group}`, more: group, count: tasks.length - shown.length });
    }
    return out;
  }

  function create(item) {
    if (item.more) return h('li', { class: 'group' }, h('button', { class: 'group-more' }));
    if (item.header) return h('li', { class: 'group' }, h('span', { class: 'group-label' }));
    return h('li', { class: 'task suggestion' },
      h('button', { class: 'check', role: 'checkbox', 'aria-checked': 'false' }, icon('check')),
      h('div', { class: 'task-body' }, h('span', { class: 'task-title' }), h('span', { class: 'task-meta' })),
      h('button', { class: 'icon-btn add-myday' }, icon('plus')));
  }

  function update(li, item) {
    if (item.more) {
      li.firstChild.dataset.group = item.more;
      setText(li.firstChild, `Show ${item.count} more`);
      return;
    }
    if (item.header) {
      setText(li.firstChild, item.header);
      return;
    }
    const { task } = item;
    const [check, body, add] = li.children;
    li.dataset.id = task.id;
    check.setAttribute('aria-label', `Mark as completed: ${task.title}`);
    add.setAttribute('aria-label', `Add to My Day: ${task.title}`);
    add.title = 'Add to My Day';
    setText(body.children[0], task.title);
    const meta = metaParts(store, task, { viewId: 'suggestions', today: state.today });
    const signature = JSON.stringify(meta);
    if (body.dataset.meta !== signature) {
      body.dataset.meta = signature;
      body.children[1].replaceChildren(...meta.map(([text, cls, ic]) => h('span', { class: cls || null }, ic && icon(ic), text)));
    }
  }

  function render() {
    const list = items();
    syncList(listEl, list, { key: (i) => i.key, create, update });
    emptyEl.hidden = list.length > 0;
  }

  listEl.addEventListener('click', (e) => {
    const more = e.target.closest('.group-more');
    if (more) {
      expanded.add(more.dataset.group);
      render();
      return;
    }
    const li = e.target.closest('li.task');
    const task = store.getTask(li?.dataset.id);
    if (!task) return;
    const add = e.target.closest('.add-myday');
    if (!add && !e.target.closest('.check')) return;
    // The row goes away, so keep the keyboard focus in the list: on the
    // same button of the next row, once the list has been redrawn.
    const next = [...listEl.querySelectorAll('li.task')].find((el, i, all) => all[i - 1] === li)
      ?? [...listEl.querySelectorAll('li.task')].findLast((el) => el !== li);
    const nextId = next?.dataset.id;
    if (add) store.setMyDay(task.id, true);
    else store.setCompleted(task.id, true);
    queueMicrotask(() => {
      const row = nextId && listEl.querySelector(`li.task[data-id="${CSS.escape(nextId)}"]`);
      (row?.querySelector(add ? '.add-myday' : '.check') ?? $('s-close')).focus();
    });
  });

  return {
    update(next) {
      const opening = next.suggestions && !state?.suggestions;
      state = next;
      root.hidden = !state.suggestions;
      if (!state.suggestions) return;
      if (opening) expanded = new Set();
      render();
    },
  };
}
