// The views a user can look at: the built-in ones, and their own lists.

import { INBOX } from '@todo-alternative/store';

export const BUILT_IN = [
  { id: 'myday', name: 'My Day', icon: 'sun', empty: 'Nothing in My Day yet. Add tasks here to focus on them today; the list starts fresh each morning.' },
  { id: 'important', name: 'Important', icon: 'star', empty: 'Star a task to see it here.' },
  { id: 'planned', name: 'Planned', icon: 'calendar', empty: 'Tasks with a due date show up here.' },
  { id: INBOX, name: 'Tasks', icon: 'home', empty: 'No tasks yet.' },
];

const SEARCH = { id: 'search', name: 'Search', icon: 'search', empty: '' };
const builtIn = new Map(BUILT_IN.map((v) => [v.id, v]));

// { id, name, icon, empty, custom } or null if there is no such view.
export function viewInfo(store, viewId) {
  if (viewId === 'search') return SEARCH;
  if (builtIn.has(viewId)) return builtIn.get(viewId);
  const list = store.getList(viewId);
  return list && { id: list.id, name: list.name, icon: 'list', empty: 'No tasks in this list yet.', custom: true };
}

export function listName(store, listId) {
  return listId === INBOX ? builtIn.get(INBOX).name : store.getList(listId)?.name ?? '';
}

// Views where the user arranges tasks by hand: the lists, and My Day, which
// has an order of its own.
export function isManualOrder(viewId) {
  return viewId !== 'search' && (viewId === INBOX || viewId === 'myday' || !builtIn.has(viewId));
}
