// The list of views: built-in ones on top, the user's lists below.

import { h, syncList, setText } from './dom.js';
import { icon } from './icons.js';
import { BUILT_IN } from './views.js';
import { viewHref } from './routes.js';
import { TASK_TYPE, LIST_TYPE, dropSide, dropZone, dragSource } from './dnd.js';

export function createSidebar({ store, smartEl, userEl }) {
  function create(view) {
    const link = h('a', { class: 'nav-item', draggable: 'false' },
      icon(view.icon), h('span', { class: 'nav-name' }), h('span', { class: 'nav-count' }));
    return h('li', { draggable: view.custom ? 'true' : null }, link);
  }

  function render(el, views, state, counts) {
    syncList(el, views, {
      key: (v) => v.id,
      create,
      update(li, view) {
        const link = li.firstChild;
        const count = counts[view.id] || 0;
        li.dataset.id = view.id;
        link.setAttribute('href', viewHref(view.id));
        if (view.id === state.viewId) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
        setText(link.children[1], view.name);
        setText(link.children[2], count ? String(count) : '');
        link.children[2].setAttribute('aria-label', count ? `${count} open` : '');
      },
    });
  }

  // Dropping a task on a view puts it in that list, or gives it what the view
  // is about (in My Day, starred, due today).
  function dropTask(taskId, viewId) {
    const task = store.getTask(taskId);
    if (!task) return;
    if (viewId === 'myday') store.setMyDay(taskId, true);
    else if (viewId === 'important') store.setImportant(taskId, true);
    else if (viewId === 'planned') { if (!task.dueDate) store.updateTask(taskId, { dueDate: store.today() }); }
    else if (store.hasList(viewId)) store.updateTask(taskId, { listId: viewId });
  }

  // A task dropped on a view; a list dropped among the lists.
  for (const el of [smartEl, userEl]) {
    dropZone(el, {
      over(type, li, y) {
        if (type === TASK_TYPE) return 'into';
        return type === LIST_TYPE && el === userEl ? dropSide(y, li) : null;
      },
      drop(type, id, li, side) {
        if (type === TASK_TYPE) {
          dropTask(id, li.dataset.id);
        } else {
          const before = side === 'before' ? li.dataset.id : li.nextElementSibling?.dataset.id ?? null;
          store.moveList(id, { before });
        }
      },
    });
  }
  dragSource(userEl, LIST_TYPE, () => true);

  return {
    update(state) {
      const counts = store.counts();
      render(smartEl, BUILT_IN, state, counts);
      render(userEl, store.lists().map((l) => ({ id: l.id, name: l.name, icon: 'list', custom: true })), state, counts);
    },
  };
}

