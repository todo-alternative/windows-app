// The link to a native shell around this page, which does nothing in a
// browser. The Windows app (the windows-app repository; overview decision 23)
// shows this web app in a WebView2 window, and delivers its reminders as
// Windows notifications. The two talk only by passing messages:
//
// page to shell
//   { type: 'ready' }                         the page is ready for messages
//   { type: 'reminders', tasks: [{ id, title, reminder }] }
//                                             the open tasks with a reminder
//                                             (TodoStore.reminders()), sent at
//                                             start and whenever they change
//   { type: 'flushed' }                       the answer to 'flush'
// shell to page
//   { type: 'open', taskId }                  a notification was clicked
//   { type: 'complete', taskId }              its Complete button
//   { type: 'snooze', taskId }                its Snooze button
//   { type: 'notifications', enabled }        whether Windows will show them
//   { type: 'flush' }                         the app is quitting: answer once
//                                             every change is stored
//
// Which reminders to show, and when, is the shell's business (formats section
// 5.6): it is told every reminder, passed or to come. Completing and snoozing
// are writes made here, by the store, as if the user had done them in the
// page: that is what they are.

const webview = globalThis.chrome?.webview ?? null;

// True when the page is running inside the shell.
export const inShell = webview !== null;

// How far Snooze puts a reminder off, as the phone apps do.
export const SNOOZE = 3_600_000;

// store: the TodoStore. open(task): show that task. onNotifications(enabled):
// told whether the shell's notifications will be shown.
export function connectShell({ store, open, onNotifications = () => {} }) {
  if (!webview) return;

  let sent = null;
  const sendReminders = () => {
    const tasks = store.reminders().map((t) => ({ id: t.id, title: t.title, reminder: t.reminder }));
    const json = JSON.stringify(tasks);
    if (json === sent) return;
    sent = json;
    webview.postMessage({ type: 'reminders', tasks });
  };

  webview.addEventListener('message', (e) => {
    const msg = e.data;
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
    const task = typeof msg.taskId === 'string' ? store.getTask(msg.taskId) : null;
    switch (msg.type) {
      case 'open':
        if (task) open(task);
        break;
      case 'complete':
        if (task && !task.completed) store.setCompleted(task.id, true);
        break;
      case 'snooze':
        if (task) store.setReminder(task.id, store.now() + SNOOZE);
        break;
      case 'notifications':
        onNotifications(msg.enabled !== false);
        break;
      case 'flush':
        store.flushed().catch(() => {}).then(() => webview.postMessage({ type: 'flushed' }));
        break;
    }
  });

  // Several changes in one turn (a sync, say) need only one message.
  let queued = false;
  store.subscribe(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      sendReminders();
    });
  });

  webview.postMessage({ type: 'ready' });
  sendReminders();
}
