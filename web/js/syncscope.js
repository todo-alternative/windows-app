// The sync scope: a look at what sync is doing under the covers, for those
// who want one. With no server between the devices there is nowhere else to
// look, and what is in the bucket is unreadable by design.
//
// It shows what this device has on record, what a listing finds in the
// storage (only when asked, since that costs requests), and what sync has
// asked of the storage since the tab was opened. It only looks: there is
// nothing here that changes how sync behaves. What it shows comes from the
// sync library's inspect(), which is a description and may change with it.

import { $, h, setText, syncList } from './dom.js';
import { formatAgo } from './format.js';
import { facts, storageRows, storageNotes, groupSummary, requestCells, reportText, formatBytes, shortId, shortKey } from './scopelog.js';

const timeOfDay = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const time = (ms) => timeOfDay.format(new Date(ms));
const fullDate = (ms) => new Date(ms).toLocaleString();

// log: the record of requests (scopelog.js).
// lock: as sync uses, so that only one tab works on sync at a time.
// current() -> { device, status }: the DeviceSync in use, if any, and the
//   state of sync in words.
// describeError(err): what went wrong, in words.
export function createSyncScope({ log, lock, current, describeError }) {
  const dialog = $('scope');
  const lookButton = $('btn-scope-look');
  const report = $('scope-text');
  let of = null; // the device that what follows is about
  let info = null; // its inspect(), as last read
  let inventory = null; // what the last look in the storage found
  let lookedAt = null;
  let names = new Map();
  let reading = false;
  let stale = false;
  let unsubscribe = null;

  const cell = (text, props = {}) => h('td', props, text);

  function renderFacts() {
    setText($('scope-status'), current().status);
    $('scope-facts').replaceChildren(...facts(info, names).flatMap(([label, text]) => [h('dt', {}, label), h('dd', {}, text)]));
  }

  function renderStorage() {
    const box = $('scope-storage');
    lookButton.disabled = !info?.setUp;
    if (!inventory || !info?.setUp) return box.replaceChildren();
    const now = Date.now();
    const rows = storageRows(info, inventory, names).map((row) => h('tr', {},
      h('th', { scope: 'row', title: row.id }, row.name ?? shortId(row.id)),
      cell(String(row.objects)),
      cell(formatBytes(row.bytes)),
      cell(row.lastModified === null ? '' : formatAgo(row.lastModified, now), { title: row.lastModified === null ? null : fullDate(row.lastModified) }),
      cell(row.merged)));
    box.replaceChildren(
      h('table', { class: 'scope-table' },
        h('thead', {}, h('tr', {}, ...['Device', 'Objects', 'Size', 'Last wrote', 'Merged here'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, rows)),
      ...storageNotes(inventory).map((note) => h('p', {}, note)),
      h('p', { class: 'hint' }, `As listed ${formatAgo(lookedAt, now)}.`));
  }

  function renderLog() {
    const groups = log.groups();
    $('scope-log-empty').hidden = groups.length > 0;
    syncList($('scope-log'), groups, {
      key: (group) => String(group.id),
      create: () => h('li', {}, h('details', {}, h('summary', {}), h('p', { class: 'hint' }), h('table', { class: 'scope-table' }, h('tbody', {})))),
      update(el, group) {
        const summary = el.querySelector('summary');
        setText(summary, groupSummary(group, time));
        summary.classList.toggle('error', !!group.error);
        setText(el.querySelector('p'), group.count > group.requests.length ? `The last ${group.requests.length} requests${group.repeats > 1 ? ', which are the last round’s' : ''}:` : '');
        // The rows are made again only when they would differ.
        const lines = group.requests.map((entry) => requestCells(entry, shortKey));
        const mark = JSON.stringify(lines);
        if (el.dataset.mark === mark) return;
        el.dataset.mark = mark;
        el.querySelector('tbody').replaceChildren(...lines.map((cells, i) => h('tr', { class: group.requests[i].error || group.requests[i].status >= 400 ? 'error' : null },
          ...cells.map((text, n) => cell(text, n === 1 ? { class: 'scope-key', title: group.requests[i].key } : {})))));
      },
    });
  }

  function forget() {
    of = info = inventory = lookedAt = null;
    names = new Map();
    report.hidden = true;
  }

  // Read again what the device has on record. Changes come in bursts, and
  // one reading at a time is enough.
  async function refresh() {
    renderLog();
    stale = true;
    if (reading) return;
    reading = true;
    try {
      while (stale && dialog.open) {
        stale = false;
        const { device } = current();
        if (device !== of) forget();
        of = device;
        const read = device ? await lock(() => device.inspect()).catch(() => null) : null;
        if (device !== current().device) {
          stale = true;
          continue;
        }
        info = read;
        renderFacts();
        renderStorage();
      }
    } finally {
      reading = false;
    }
  }

  lookButton.addEventListener('click', async () => {
    const { device } = current();
    if (!device) return;
    lookButton.disabled = true;
    setText(lookButton, 'Looking…');
    setText($('scope-storage-error'), '');
    try {
      const found = await lock(async () => ({
        // The names are a help, not a need: a device that has been removed
        // cannot read them, and can still look.
        devices: await device.devices().catch(() => []),
        info: await device.inspect({ inventory: true }),
      }));
      if (device !== current().device) return;
      of = device;
      names = new Map(found.devices.map((d) => [d.id, d.name || 'Unnamed device']));
      ({ inventory, ...info } = found.info);
      lookedAt = Date.now();
    } catch (err) {
      setText($('scope-storage-error'), describeError(err));
    } finally {
      setText(lookButton, 'Look in the storage');
      renderFacts();
      renderStorage();
    }
  });

  $('btn-scope-copy').addEventListener('click', async () => {
    report.value = reportText({ at: Date.now(), status: current().status, info, inventory, lookedAt, names, groups: log.groups() });
    report.hidden = false;
    report.select();
    try {
      await navigator.clipboard.writeText(report.value);
      setText($('btn-scope-copy'), 'Copied');
      setTimeout(() => setText($('btn-scope-copy'), 'Copy as text'), 2000);
    } catch { /* no clipboard access: the text is selected for copying by hand */ }
  });

  $('btn-scope-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    unsubscribe?.();
    unsubscribe = null;
    report.hidden = true;
    report.value = '';
  });

  return {
    open() {
      if (dialog.open) return;
      dialog.showModal();
      unsubscribe = log.subscribe(refresh);
      refresh();
    },
  };
}
