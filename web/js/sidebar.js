// The list of views: built-in ones on top, the user's lists below, some of
// them in groups. The lists in a group are rows like the rest, after the row
// of the group itself, and are left out while it is collapsed.

import { h, syncList, setText } from './dom.js';
import { icon } from './icons.js';
import { BUILT_IN } from './views.js';
import { viewHref } from './routes.js';
import { TASK_TYPE, LIST_TYPE, GROUP_TYPE, dropSide, dropThird, dropZone, dragSource } from './dnd.js';

// The row after everything else. It is there when the last thing is a group's
// list, as a place to drop what is to go after the group and not in it.
const END = '';

// prefs: which groups are collapsed on this device. editGroup(id): the user
// wants to rename or delete a group.
export function createSidebar({ store, smartEl, userEl, prefs, editGroup }) {
  let shown = null; // the state last drawn

  const collapsed = (id) => (prefs.get('collapsedGroups') ?? []).includes(id);
  function toggle(id) {
    // Groups that are gone are dropped from the setting along the way.
    const others = (prefs.get('collapsedGroups') ?? []).filter((g) => g !== id && store.getGroup(g));
    prefs.set('collapsedGroups', collapsed(id) ? others : [...others, id]);
    update(shown);
  }

  function createView(view) {
    const link = h('a', { class: 'nav-item', draggable: 'false' },
      icon(view.icon), h('span', { class: 'nav-name' }), h('span', { class: 'nav-count' }));
    return h('li', { draggable: view.custom ? 'true' : null }, link);
  }

  function createGroup({ id }) {
    // Not a <button>: Firefox does not drag a row by one.
    const head = h('div', {
      class: 'nav-item', role: 'button', tabindex: '0',
      onclick: () => toggle(id),
      onkeydown: (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        toggle(id);
      },
    }, icon('chevron'), h('span', { class: 'nav-name' }));
    const edit = h('button', { class: 'icon-btn small', title: 'Edit group', onclick: () => editGroup(id) }, icon('more'));
    return h('li', { class: 'nav-group', draggable: 'true' }, head, edit);
  }

  function updateView(li, view, state, counts) {
    const link = li.firstChild;
    const count = counts[view.id] || 0;
    li.dataset.id = view.id;
    li.classList.toggle('in-group', !!view.groupId);
    link.setAttribute('href', viewHref(view.id));
    if (view.id === state.viewId) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
    setText(link.children[1], view.name);
    setText(link.children[2], count ? String(count) : '');
    link.children[2].setAttribute('aria-label', count ? `${count} open` : '');
  }

  function updateGroup(li, { id, name }) {
    const [head, edit] = li.children;
    li.dataset.id = id;
    head.setAttribute('aria-expanded', String(!collapsed(id)));
    setText(head.children[1], name);
    edit.setAttribute('aria-label', `Edit group: ${name}`);
  }

  function render(el, rows, state, counts) {
    syncList(el, rows, {
      key: (r) => r.id,
      create: (r) => (r.id === END ? h('li', { class: 'nav-end', 'data-id': END, 'aria-hidden': 'true' }) : r.group ? createGroup(r) : createView(r)),
      update(li, row) {
        if (row.group) updateGroup(li, row);
        else if (row.id !== END) updateView(li, row, state, counts);
      },
    });
  }

  function userRows() {
    const view = (l) => ({ id: l.id, name: l.name, groupId: l.groupId, icon: 'list', custom: true });
    const outline = store.outline();
    const rows = outline.flatMap(({ list, group, lists }) => (group
      ? [{ id: group.id, name: group.name, group: true }, ...(collapsed(group.id) ? [] : lists.map(view))]
      : [view(list)]));
    if (rows.at(-1)?.groupId) rows.push({ id: END });
    return rows;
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

  // What is after a list in its group, or after a group or a list in no
  // group: an id, or null if it is last.
  function after(id) {
    const outline = store.outline();
    const groupId = store.getList(id)?.groupId;
    const ids = groupId
      ? outline.find((o) => o.group?.id === groupId).lists.map((l) => l.id)
      : outline.map((o) => (o.group ?? o.list).id);
    return ids[ids.indexOf(id) + 1] ?? null;
  }

  // Whether a group's lists are showing below it.
  const isOpen = (groupId) => !collapsed(groupId) && store.lists().some((l) => l.groupId === groupId);

  // Where a list or a group would go if dropped over a row of the user's lists.
  function overUserRow(type, id, li, y) {
    if (id === END) return 'before';
    const group = store.getGroup(id);
    if (type === LIST_TYPE) {
      if (!group) return dropSide(y, li);
      const third = dropThird(y, li);
      return third === 'after' && isOpen(id) ? 'into' : third;
    }
    // A group goes before or after another, not among its lists.
    if (group) return isOpen(id) ? 'before' : dropSide(y, li);
    const groupId = store.getList(id)?.groupId;
    if (!groupId) return dropSide(y, li);
    return after(id) === null ? 'after' : null;
  }

  function dropOnUserRow(type, dragged, id, side) {
    const list = store.getList(id);
    if (type === LIST_TYPE) {
      if (side === 'into') store.moveList(dragged, { groupId: id });
      else store.moveList(dragged, { before: side === 'before' ? id || null : after(id), groupId: list?.groupId ?? null });
    } else {
      store.moveGroup(dragged, { before: side === 'before' ? id || null : after(list?.groupId ?? id) });
    }
  }

  // A task dropped on a view; a list or a group dropped among the lists.
  for (const el of [smartEl, userEl]) {
    dropZone(el, {
      over(type, li, y) {
        const { id } = li.dataset;
        if (type === TASK_TYPE) return el === userEl && !store.getList(id) ? null : 'into';
        return el === userEl ? overUserRow(type, id, li, y) : null;
      },
      drop(type, id, li, side) {
        if (type === TASK_TYPE) dropTask(id, li.dataset.id);
        else dropOnUserRow(type, id, li.dataset.id, side);
      },
    });
  }
  dragSource(userEl, (li) => (store.getGroup(li.dataset.id) ? GROUP_TYPE : LIST_TYPE), (li) => li.dataset.id !== END);

  function update(state) {
    shown = state;
    const counts = store.counts();
    render(smartEl, BUILT_IN, state, counts);
    render(userEl, userRows(), state, counts);
  }

  return { update };
}
