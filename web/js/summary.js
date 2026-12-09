// The optional daily summary: once a day, at a time the user picks, a
// notification that lists the open tasks due that day, and nothing on days
// with none. A setting of this browser only, off unless asked for. The iOS
// app's DailySummary and ReminderNotifier, for a browser's way of notifying
// (overview decision 29).
//
// There is no server to wake a closed page, and browsers have no way to show
// a notification at a set time without one. So the page itself looks, while
// it is open in some tab or window, and a summary whose time passed with the
// app closed is shown when it is next opened that day. The setting says so.

import { $, setText } from './dom.js';

const KEY = 'todo-alternative.summary';
const LOCK = 'todo-alternative-summary';

// 9:00, in minutes after midnight.
export const DEFAULT_TIME = 9 * 60;

// How many titles the notification lists; the rest are counted.
export const TITLES_SHOWN = 8;

const CHECK_EVERY = 30_000;

// How long a due summary waits for a sync, so that it does not list what was
// completed on another device while this one was asleep or closed.
const SYNC_WAIT = 10_000;

// What the notification says, or null if nothing is due today.
// planned: store.tasksIn('planned').open, the open tasks with a due date.
export function summaryNotice(planned, today) {
  const titles = planned.filter((t) => !t.completed && t.dueDate === today).map((t) => t.title);
  if (titles.length === 0) return null;
  const lines = titles.slice(0, TITLES_SHOWN);
  if (titles.length > TITLES_SHOWN) lines.push(`and ${titles.length - TITLES_SHOWN} more`);
  return { title: titles.length === 1 ? '1 task due today' : `${titles.length} tasks due today`, body: lines.join('\n') };
}

// The setting is { on, time, doneFor }: time in minutes after midnight, and
// doneFor the last day whose summary has been dealt with.

// Whether today's summary is still to be shown, and its time has come.
export function summaryDue({ on, time, doneFor }, today, minute) {
  return on && minute >= time && doneFor !== today;
}

// The setting as just chosen. A time already past today starts tomorrow.
export function chooseSummary(on, time, today, minute) {
  return { on, time, doneFor: minute >= time ? today : null };
}

// Minutes after midnight as the value of an <input type="time">, and back.
export function toTimeInput(time) {
  const p2 = (n) => String(n).padStart(2, '0');
  return `${p2(Math.floor(time / 60))}:${p2(time % 60)}`;
}

export function fromTimeInput(value) {
  const m = /^(\d{2}):(\d{2})/.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// Read afresh each time: another tab may have changed it.
function load() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* unreadable: use defaults */ }
  const time = Number.isInteger(saved?.time) && saved.time >= 0 && saved.time < 24 * 60 ? saved.time : DEFAULT_TIME;
  return { on: saved?.on === true, time, doneFor: saved?.doneFor ?? null };
}

// Whether it could be saved. If not, the summary must not be shown: it would
// be shown again at every look.
function save(setting) {
  try {
    localStorage.setItem(KEY, JSON.stringify(setting));
    return true;
  } catch {
    return false;
  }
}

// Notifications, and the lock that keeps two tabs from both showing one, are
// only there in a secure context (https, or localhost).
const supported = () => 'Notification' in globalThis && !!navigator.locks;
const allowed = () => supported() && Notification.permission === 'granted';

// Through the service worker where there is one: Chrome on Android and
// installed apps on iOS allow no other way, and a click on it still works
// once the page is closed (sw.js).
async function notify({ title, body }, today, open) {
  const options = { body, icon: 'icons/icon-192.png', tag: `summary.${today}` };
  const registration = await navigator.serviceWorker?.getRegistration();
  if (registration?.active) return registration.showNotification(title, options);
  const notification = new Notification(title, options);
  notification.onclick = () => {
    window.focus();
    open();
    notification.close();
  };
}

// store: the TodoStore. sync(): brings the store up to date, if sync is set
// up. open(): show the Planned view, where the tasks due are.
export function createSummary({ store, sync, open }) {
  const onBox = $('summary-on');
  const timeInput = $('summary-time');
  const minute = () => {
    const d = new Date(store.now());
    return d.getHours() * 60 + d.getMinutes();
  };

  function show(setting, problem = '') {
    onBox.checked = setting.on;
    timeInput.value = toTimeInput(setting.time);
    $('summary-time-row').hidden = !setting.on;
    setText($('summary-problem'), problem);
  }

  function problem() {
    if (!supported()) return 'This browser cannot show notifications here. On an iPhone or iPad, add the app to the Home Screen first.';
    return allowed() ? '' : 'Notifications are not allowed for this site, so it cannot send the summary. They can be allowed in the browser\'s settings for this site.';
  }

  function choose(on, time) {
    const setting = chooseSummary(on, time, store.today(), minute());
    if (save(setting)) show(setting);
    else show(load(), 'This browser would not save the setting.');
  }

  onBox.addEventListener('change', async () => {
    const { time } = load();
    if (onBox.checked && supported() && Notification.permission === 'default') {
      await Notification.requestPermission().catch(() => {});
    }
    // Asking can take a while, and the box may have been cleared meanwhile.
    const on = onBox.checked;
    choose(on && allowed(), time);
    if (on && !allowed()) setText($('summary-problem'), problem());
  });

  timeInput.addEventListener('change', () => {
    const time = fromTimeInput(timeInput.value);
    if (time === null) show(load());
    else choose(load().on, time);
  });

  let looking = false;
  async function look() {
    const due = () => allowed() && summaryDue(load(), store.today(), minute());
    if (looking || !due()) return;
    looking = true;
    try {
      await Promise.race([sync(), new Promise((resolve) => { setTimeout(resolve, SYNC_WAIT); })]);
      await navigator.locks.request(LOCK, async () => {
        // Another tab may have shown it, or the setting changed, meanwhile.
        if (!due()) return;
        const today = store.today();
        if (!save({ ...load(), doneFor: today })) return;
        const notice = summaryNotice(store.tasksIn('planned').open, today);
        if (notice) await notify(notice, today, open);
      });
    } catch (err) {
      console.warn('Daily summary not shown:', err);
    } finally {
      looking = false;
    }
  }

  // A click on one shown by the service worker.
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type === 'open-planned') open();
  });
  setInterval(look, CHECK_EVERY);
  document.addEventListener('visibilitychange', look);
  look();

  return {
    // The dialog is being opened.
    opened() {
      const setting = load();
      show(setting, setting.on ? problem() : '');
    },
  };
}
