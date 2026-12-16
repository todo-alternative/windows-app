// The "Import from Microsoft To Do" part of the Your data dialog.

import { importMsTodo, listMsTodoAccounts, addDays, localDate, MSTODO_DUMP_SNIPPET } from '@todo-alternative/store';
import { $, h, setText } from './dom.js';
import { formatDate } from './format.js';

const count = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
// 'a', 'a and b', 'a, b and c'
const series = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

// What an import did, in words.
export function describeImport(r) {
  const added = r.groups.added + r.lists.added + r.tasks.added + r.steps.added;
  const existing = r.groups.existing + r.lists.existing + r.tasks.existing + r.steps.existing;
  const parts = [];
  if (!added) {
    parts.push(existing ? 'Nothing new: everything in that file is already here.' : 'There was nothing in that file to import.');
  } else {
    const what = [count(r.tasks.added, 'task')];
    if (r.lists.added) what.unshift(count(r.lists.added, 'list'));
    if (r.groups.added) what.unshift(count(r.groups.added, 'group'));
    if (r.steps.added) what.push(count(r.steps.added, 'step'));
    parts.push(`Imported ${series(what)}.`);
    if (existing) parts.push(`${count(existing, 'item')} already here ${existing === 1 ? 'was' : 'were'} left as ${existing === 1 ? 'it is' : 'they are'}.`);
  }
  if (r.skippedOldCompleted) parts.push(`${count(r.skippedOldCompleted, 'older completed task')} ${r.skippedOldCompleted === 1 ? 'was' : 'were'} left behind.`);
  if (r.reminders) parts.push(`${count(r.reminders, 'reminder')} still to come ${r.reminders === 1 ? 'was' : 'were'} brought across: the phone apps will notify you.`);
  if (r.repeating) parts.push(`${count(r.repeating, 'repeating task')} ${r.repeating === 1 ? 'was' : 'were'} brought across.`);
  if (r.keptForLater.repeating) {
    const several = r.keptForLater.repeating > 1;
    parts.push(`${count(r.keptForLater.repeating, 'repeating task')} came across as ${several ? 'ordinary tasks' : 'an ordinary task'}: To Do repeats ${several ? 'them' : 'it'} in a way not supported here, but ${several ? 'their' : 'its'} settings have been kept.`);
  }
  if (r.keptForLater.reminders) {
    const several = r.keptForLater.reminders > 1;
    parts.push(`${count(r.keptForLater.reminders, 'reminder')} not set for a time (for a place, say) ${several ? 'were' : 'was'} left out: only reminders at a time are supported.`);
  }
  if (added && r.notImported.attachments) parts.push(`${count(r.notImported.attachments, 'file attachment')} ${r.notImported.attachments === 1 ? 'was' : 'were'} not imported.`);
  return parts.join(' ');
}

export function createMsImportUi({ store }) {
  const options = $('ms-options');
  const result = $('ms-result');
  const account = options.elements.account;
  let dump = null;
  let accounts = []; // in the dump: see listMsTodoAccounts

  const reset = () => {
    dump = null;
    options.hidden = true;
    options.reset();
  };

  // What the chosen account has in it.
  const showSummary = () => {
    const s = accounts.find((a) => a.id === account.value);
    const span = s.completed && s.oldestCompleted ? `, going back to ${formatDate(s.oldestCompleted, store.today())}` : '';
    setText($('ms-summary'), `${accounts.length > 1 ? 'This account' : 'This file'} has ${count(s.lists, 'list')}, ${count(s.open, 'open task')} and ${count(s.completed, 'completed task')}${span}. Open tasks are always imported.`);
  };
  account.addEventListener('change', showSummary);

  // To Do does not say whose an account is: go by what is in it.
  const describeAccount = (a) => {
    const changed = a.lastChanged === null ? '' : `, last changed ${formatDate(localDate(a.lastChanged), store.today())}`;
    return `${count(a.lists, 'list')}, ${count(a.open + a.completed, 'task')}${changed}`;
  };

  $('ms-snippet').value = MSTODO_DUMP_SNIPPET;
  $('btn-ms-copy').addEventListener('click', async () => {
    $('ms-snippet').select();
    try {
      await navigator.clipboard.writeText(MSTODO_DUMP_SNIPPET);
      setText($('btn-ms-copy'), 'Copied');
      setTimeout(() => setText($('btn-ms-copy'), 'Copy'), 2000);
    } catch { /* no clipboard access: the text is selected for copying by hand */ }
  });

  $('btn-ms-choose').addEventListener('click', () => $('ms-file').click());
  $('ms-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    reset();
    setText(result, '');
    try {
      const data = JSON.parse(await file.text());
      accounts = listMsTodoAccounts(data);
      if (!accounts.length) throw new Error('This is not a Microsoft To Do export file');
      dump = data;
      account.replaceChildren(...accounts.map((a) => h('option', { value: a.id }, describeAccount(a))));
      $('ms-account-part').hidden = accounts.length < 2;
      showSummary();
      options.hidden = false;
    } catch (err) {
      setText(result, err instanceof SyntaxError ? 'Could not read that file: it is not a Microsoft To Do export file.' : `Could not read that file: ${err.message}`);
    }
  });

  options.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!dump) return;
    const history = new FormData(options).get('history');
    const today = store.today();
    // 'none': nothing completed before tomorrow, which is everything.
    const completedSince = history === 'all' ? null : addDays(today, history === 'none' ? 1 : -Number(history));
    const button = options.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      setText(result, describeImport(await importMsTodo(store, dump, { account: account.value, completedSince })));
      reset();
    } catch (err) {
      setText(result, `Could not import: ${err.message}`);
    } finally {
      button.disabled = false;
    }
  });
  options.querySelector('[data-cancel]').addEventListener('click', reset);

  return {
    // The dialog is being opened.
    opened() {
      reset();
      setText(result, '');
    },
  };
}
