import { TodoStore, IndexedDBBackend, MemoryBackend, isMsTodoDump } from '@todo-alternative/store';
import { $, setText, setValue } from './dom.js';
import { hydrateIcons } from './icons.js';
import { parseRoute, viewHref, taskHref, SUGGESTIONS_HREF } from './routes.js';
import { viewInfo } from './views.js';
import { formatLongDate } from './format.js';
import { loadPrefs } from './prefs.js';
import { createSidebar } from './sidebar.js';
import { createGroupUi } from './groups.js';
import { createTaskList } from './tasklist.js';
import { createDetail } from './detail.js';
import { createSuggestions } from './suggestions.js';
import { createSyncUi } from './sync.js';
import { createMsImportUi } from './msimport.js';
import { createSummary } from './summary.js';
import { inShell, connectShell } from './shell.js';

const CHANNEL = 'todo-alternative';
const HOME_VIEW = 'myday'; // what a wide screen shows beside the lists at #/

hydrateIcons();

// ---------------------------------------------------------------- banner

const banner = $('banner');
let bannerTimer = 0;

function showBanner(message, { sticky = false } = {}) {
  clearTimeout(bannerTimer);
  banner.textContent = message;
  banner.hidden = false;
  if (!sticky) bannerTimer = setTimeout(() => { banner.hidden = true; }, 6000);
}

// ---------------------------------------------------------------- store

async function openStore() {
  const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel(CHANNEL) : null;
  try {
    return await TodoStore.open({ backend: await IndexedDBBackend.open(), channel });
  } catch (err) {
    console.error(err);
    channel?.close();
    showBanner(`This browser would not open its storage (${err.message}). You can look around, but tasks will not be saved.`, { sticky: true });
    return TodoStore.open({ backend: new MemoryBackend() });
  }
}

const store = await openStore();
const prefs = loadPrefs();
store.onError((err) => {
  console.error(err);
  showBanner(`Could not save your last change: ${err.message}`, { sticky: true });
});

// Ask the browser not to evict the data under storage pressure. Some browsers
// show a prompt for this, so wait until the user has something worth keeping.
const stopAsking = store.subscribe(({ origin }) => {
  if (origin !== 'local') return;
  stopAsking();
  navigator.storage?.persist?.().catch(() => {});
});

// ---------------------------------------------------------------- state

let query = '';
let state = null;
let renameOnShow = null; // id of a list just created, until it is on screen

function go(hash, { replace = false } = {}) {
  if (replace) {
    history.replaceState(null, '', hash);
    render();
  } else {
    location.hash = hash;
  }
}

const groupUi = createGroupUi({ store });
const sidebar = createSidebar({ store, smartEl: $('smart-lists'), userEl: $('user-lists'), prefs, editGroup: groupUi.edit });
const taskList = createTaskList({ store, el: $('tasks'), emptyEl: $('empty'), prefs });
const detail = createDetail({
  store,
  // If the open task was moved out of the list being shown, follow it.
  onMoved(task, listId) {
    if (state.viewId === task.listId) go(taskHref(listId, task.id), { replace: true });
  },
});

const suggestions = createSuggestions({ store });

const viewTitle = $('view-title');
const searchInput = $('search-input');
const newTask = $('new-task');

function render() {
  const route = parseRoute(location.hash);
  if (route.viewId && !viewInfo(store, route.viewId)) return go('#/', { replace: true });
  const viewId = route.viewId ?? HOME_VIEW;
  const task = route.taskId ? store.getTask(route.taskId) : null;
  if (route.taskId && !task) return go(viewHref(route.viewId), { replace: true });

  const previous = state;
  const now = store.now();
  state = {
    viewId, taskId: task?.id ?? null, home: !route.viewId, query, today: store.today(), suggestions: route.suggestions && !task,
    // The next reminder to pass: what is shown about it changes then.
    nextReminder: store.reminders().find((t) => t.reminder > now)?.reminder ?? null,
  };
  document.body.dataset.pane = task ? 'detail' : route.viewId ? 'list' : 'nav';
  document.body.classList.toggle('suggesting', state.suggestions);

  const view = viewInfo(store, viewId);
  const searching = viewId === 'search';
  document.title = task ? `${task.title} – Todo Alternative` : `${view.name} – Todo Alternative`;
  viewTitle.hidden = searching;
  searchInput.hidden = !searching;
  viewTitle.readOnly = !view.custom;
  setValue(viewTitle, view.name, { force: previous?.viewId !== viewId });
  setText($('view-subtitle'), viewId === 'myday' ? formatLongDate(state.today) : '');
  $('btn-delete-list').hidden = !view.custom;
  const suggestBtn = $('btn-suggestions');
  suggestBtn.hidden = viewId !== 'myday';
  suggestBtn.setAttribute('href', state.suggestions ? viewHref('myday') : SUGGESTIONS_HREF);
  suggestBtn.setAttribute('aria-expanded', String(state.suggestions));
  // The moment suggestions help most: My Day is empty, as it is each morning.
  $('suggest-prompt').hidden = viewId !== 'myday' || state.suggestions
    || store.tasksIn('myday').open.length > 0 || store.suggestions().length === 0;
  $('add-task').hidden = searching;
  newTask.placeholder = viewId === 'planned' ? 'Add a task due today' : 'Add a task';
  if (searching && previous?.viewId !== 'search' && !task) searchInput.focus();

  sidebar.update(state);
  groupUi.update(view);
  taskList.update(state);
  detail.update(task, state);
  suggestions.update(state);

  if (renameOnShow && route.viewId === renameOnShow) {
    renameOnShow = null;
    viewTitle.focus();
    viewTitle.select();
  }
}

addEventListener('hashchange', render);

// Several changes in one turn (an import, say) need only one repaint.
let renderQueued = false;
store.subscribe(() => {
  if (renderQueued) return;
  renderQueued = true;
  queueMicrotask(() => {
    renderQueued = false;
    render();
  });
});

// My Day, "Today" and "overdue" all change at midnight, and a reminder is
// shown differently once its time has passed.
const checkDate = () => {
  if (state && (store.today() !== state.today || (state.nextReminder !== null && store.now() >= state.nextReminder))) render();
};
setInterval(checkDate, 60_000);
document.addEventListener('visibilitychange', checkDate);

// ---------------------------------------------------------------- header

viewTitle.addEventListener('change', () => {
  if (viewInfo(store, state.viewId)?.custom) store.renameList(state.viewId, viewTitle.value);
  setValue(viewTitle, viewInfo(store, state.viewId)?.name ?? '', { force: true });
});
viewTitle.addEventListener('keydown', (e) => { if (e.key === 'Enter') viewTitle.blur(); });

searchInput.addEventListener('input', () => {
  query = searchInput.value;
  render();
});

$('btn-delete-list').addEventListener('click', () => {
  const view = viewInfo(store, state.viewId);
  if (!view?.custom) return;
  const count = store.tasksIn(view.id).open.length + store.tasksIn(view.id).completed.length;
  const what = count ? ` and the ${count === 1 ? 'task' : `${count} tasks`} in it` : '';
  if (confirm(`Delete the list "${view.name}"${what}? This can't be undone.`)) store.deleteList(view.id);
});

$('btn-new-list').addEventListener('click', () => {
  // Show the new list with its name ready to be typed over. The focus is
  // moved by render(), once that list is the one showing: doing it here, or
  // on a timer, could act on the previous view's title instead.
  renameOnShow = store.createList('Untitled list');
  go(viewHref(renameOnShow));
});

// ---------------------------------------------------------------- add task

$('add-task').addEventListener('submit', (e) => {
  e.preventDefault();
  if (store.addTask({ title: newTask.value, ...store.defaultsFor(state.viewId) })) newTask.value = '';
  newTask.focus();
});

// ---------------------------------------------------------------- keyboard

addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  if (e.target.matches?.('input, textarea, select')) e.target.blur();
  else if (state.taskId) go(viewHref(state.home ? null : state.viewId));
  else if (state.suggestions) go(viewHref('myday'));
});

// ---------------------------------------------------------------- your data

const settings = $('settings');
const syncUi = await createSyncUi({ store });
const msImportUi = createMsImportUi({ store });

// Not in the Windows app: it allows the page no notifications of its own.
$('summary-setting').hidden = inShell;
const summary = inShell ? null : createSummary({
  store,
  sync: async () => syncUi.syncNow('daily summary'),
  open: () => go(viewHref('planned')),
});

$('btn-settings').addEventListener('click', async () => {
  setText($('import-result'), '');
  syncUi.opened();
  msImportUi.opened();
  summary?.opened();
  settings.showModal();
  const persisted = await navigator.storage?.persisted?.().catch(() => false);
  setText($('storage-status'), persisted
    ? 'This browser has agreed to keep the data until you remove it.'
    : 'The browser may clear this data if it runs short of space, or if you clear your browsing data. Sync or a backup keeps a copy elsewhere.');
});

$('btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(store.exportData())], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `todo-alternative-${store.today()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
});

$('btn-import').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (isMsTodoDump(data)) throw new Error('it is a Microsoft To Do export. Use "Import from Microsoft To Do" above for that.');
    const changed = store.importData(data);
    setText($('import-result'), changed
      ? `Imported: ${changed} ${changed === 1 ? 'item was' : 'items were'} added or updated.`
      : 'Nothing to import: everything in that file is already here.');
  } catch (err) {
    setText($('import-result'), `Could not import that file: ${err.message}`);
  }
});

// ---------------------------------------------------------------- start

render();
document.documentElement.classList.add('ready');

// In the Windows app, the shell around the page notifies of reminders.
connectShell({
  store,
  open: (task) => go(taskHref(task.listId, task.id)),
  onNotifications: (enabled) => setText($('d-remind-note'), enabled
    ? 'This computer will notify you, as will the phone apps.'
    : 'Notifications are off for this app, so this computer will not remind you. They can be turned on in Windows Settings, under System, Notifications.'),
});

// Offline use and installing need a service worker. Skip it on localhost,
// where a cache between you and the files you are editing is unhelpful,
// unless asked for with ?sw. The Windows app has the files on disk already.
if ('serviceWorker' in navigator && !inShell && (!['localhost', '127.0.0.1'].includes(location.hostname) || new URLSearchParams(location.search).has('sw'))) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker not registered:', err));
}

// For the browser tests.
window.__todo = { store, flushed: () => store.flushed(), sync: syncUi };
