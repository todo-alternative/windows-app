// What is behind the sync scope: a record of what sync has asked of the
// storage since this tab was opened, and the words for it and for what the
// sync library says of itself (its inspect()). The scope's part of the page
// is in syncscope.js; nothing here touches the page, so it is tested in Node.
//
// The record is a list of groups, oldest first:
//
//   { id, kind: 'round', at, ms, trigger, result, error, repeats, firstAt, ... }
//       one round of sync: `result` is what it resolved to, or `error` says
//       why it failed, and both are null while it is going on. Rounds with
//       nothing to do come one a minute, so a run of them is kept as one
//       group: `repeats` of them, from `firstAt`, with the last one's requests.
//   { id, kind: 'other', at, ... }
//       requests made outside a round: listing the devices, a setup code,
//       the scope's own look in the storage.
//
// and each has { requests, count, up, down }: its requests (the last few
// hundred, if there were more), how many there were, and the bytes sent and
// received. A request is
//
//   { at, ms, what: 'GET' | 'PUT' | 'DELETE' | 'LIST', key, after, status, error, up, down }
//
// with the object's key in the bucket, or for a listing the prefix listed
// and where it started. Only that is taken from a request: never its
// headers, which carry the signature, nor its body.
//
// It is kept in memory only. A record of sync that itself piled up in
// storage would be a poor answer to "is sync piling things up?".

const MAX_GROUPS = 100;
const MAX_REQUESTS = 300; // in one group: a compaction can make hundreds

export function errorText(err) {
  const tags = [err?.name && err.name !== 'Error' ? err.name : null, err?.status, err?.code, err?.reason].filter(Boolean);
  return `${tags.join(' ')}${tags.length ? ': ' : ''}${err?.message ?? String(err)}`;
}

// Which object a request is for, from its address.
function describeRequest(url, method, addressing) {
  try {
    const { pathname, searchParams } = new URL(url);
    if (searchParams.get('list-type')) {
      return { what: 'LIST', key: searchParams.get('prefix') ?? '', after: searchParams.get('start-after') ?? (searchParams.has('continuation-token') ? '(next page)' : null) };
    }
    const path = decodeURIComponent(pathname.slice(1));
    // The bucket comes first in the path, unless it is in the host name.
    return { what: method, key: addressing === 'virtual' ? path : path.slice(path.indexOf('/') + 1), after: null };
  } catch {
    return { what: method, key: '?', after: null };
  }
}

const isQuiet = (g) => g.kind === 'round' && !!g.result && !g.result.pulled && !g.result.pushed && !g.result.compacted && !g.result.warnings.length;

export function createScopeLog({ now = Date.now, fetch = (...args) => globalThis.fetch(...args), maxGroups = MAX_GROUPS } = {}) {
  const groups = [];
  const listeners = new Set();
  let active = null; // the round going on
  let nextId = 1;
  const changed = () => {
    for (const fn of listeners) fn();
  };

  function open(kind, extra = {}) {
    const group = { id: nextId++, kind, at: now(), ms: null, requests: [], count: 0, up: 0, down: 0, ...extra };
    groups.push(group);
    if (groups.length > maxGroups) groups.splice(0, groups.length - maxGroups);
    return group;
  }

  // A fetch to give the storage client, that notes each request as it goes.
  // `addressing` as in the storage configuration.
  function fetchFor({ addressing = 'path' } = {}) {
    return async (url, init = {}) => {
      const group = active ?? (groups.at(-1)?.kind === 'other' ? groups.at(-1) : open('other'));
      const entry = { at: now(), ms: null, ...describeRequest(url, init.method ?? 'GET', addressing), status: null, error: null, up: init.body?.byteLength ?? 0, down: null };
      group.requests.push(entry);
      if (group.requests.length > MAX_REQUESTS) group.requests.shift();
      group.count++;
      group.up += entry.up;
      changed();
      try {
        const res = await fetch(url, init);
        entry.status = res.status;
        // The size of what came back, by reading a copy of it: storage does
        // not always say beforehand (a listing comes in pieces). The caller
        // would wait for the whole of it anyway, and its own reading of the
        // response is not disturbed.
        entry.down = await res.clone().arrayBuffer().then((body) => body.byteLength, () => null);
        group.down += entry.down ?? 0;
        return res;
      } catch (err) {
        entry.error = errorText(err);
        throw err;
      } finally {
        entry.ms = now() - entry.at;
        changed();
      }
    };
  }

  // Run one round of sync, `run`, and note how it went. `trigger` says what
  // brought it on. Resolves or rejects as `run` does.
  async function round(trigger, run) {
    const group = open('round', { trigger, result: null, error: null, repeats: 1 });
    group.firstAt = group.at;
    active = group;
    changed();
    try {
      const result = await run();
      group.result = { pulled: result?.pulled ?? 0, pushed: result?.pushed ?? 0, compacted: !!result?.compacted, warnings: [...(result?.warnings ?? [])], epoch: result?.epoch ?? null };
      return result;
    } catch (err) {
      group.error = errorText(err);
      throw err;
    } finally {
      group.ms = now() - group.at;
      if (active === group) active = null;
      // One more round with nothing to do: add it to the run of them. The
      // older group stays, so that whoever is looking at it does not lose it.
      const at = groups.indexOf(group);
      const before = groups[at - 1];
      if (at > 0 && isQuiet(group) && isQuiet(before)) {
        groups.splice(at, 1);
        Object.assign(before, {
          at: group.at, ms: group.ms, trigger: group.trigger, result: group.result, requests: group.requests,
          repeats: before.repeats + 1, count: before.count + group.count, up: before.up + group.up, down: before.down + group.down,
        });
      }
      changed();
    }
  }

  return {
    fetchFor,
    round,
    // Newest first.
    groups: () => [...groups].reverse(),
    // fn() is called whenever anything in the record changes. -> unsubscribe
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

// ---------------------------------------------------------------- in words

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function formatBytes(n) {
  if (n === null || n === undefined) return 'size not known';
  if (n < 1000) return plural(n, 'byte');
  if (n < 1e6) return `${(n / 1000).toFixed(1)} kB`;
  return `${(n / 1e6).toFixed(1)} MB`;
}

// Ids are long, and their first few characters tell them apart.
export const shortId = (id) => (id.length > 12 ? `${id.slice(0, 8)}…` : id);
export const shortKey = (key) => key.split('/').map((part) => (/^[0-9a-f-]{32,36}$/.test(part) ? shortId(part) : part)).join('/');

// A group in a line: how the round went, or what the requests were.
// `time(ms)` gives an instant as text.
export function groupSummary(group, time) {
  const traffic = `${plural(group.count, 'request')}, ${formatBytes(group.up)} sent, ${formatBytes(group.down)} received`;
  if (group.kind === 'other') return `${time(group.at)}  Outside a round: ${traffic}`;
  if (group.repeats > 1) return `${time(group.firstAt)} to ${time(group.at)}  ${group.repeats} rounds with nothing to do: ${traffic}`;
  const head = `${time(group.at)}  Round (${group.trigger})`;
  if (group.error) return `${head} failed: ${group.error} After ${traffic}`;
  if (!group.result) return `${head} going on…`;
  const { pulled, pushed, compacted, warnings } = group.result;
  const did = [
    pulled ? `${plural(pulled, 'change')} received` : null,
    pushed ? `${plural(pushed, 'change')} sent` : null,
    compacted ? 'compacted' : null,
    ...warnings.map((w) => `warning: ${w}`),
  ].filter(Boolean);
  return `${head}: ${did.length ? did.join(', ') : 'nothing to do'}; ${traffic}, ${group.ms} ms`;
}

// A request as cells: what, which object, how it went, how big, how long.
export function requestCells(entry, key = (k) => k) {
  return [
    entry.what,
    `${key(entry.key)}${entry.what === 'LIST' ? '*' : ''}${entry.after ? ` after ${key(entry.after)}` : ''}`,
    entry.error ?? (entry.status === null ? '…' : String(entry.status)),
    entry.what === 'PUT' ? formatBytes(entry.up) : entry.down === null ? '' : formatBytes(entry.down),
    entry.ms === null ? '' : `${entry.ms} ms`,
  ];
}

// What the library's inspect() returned, as [label, text] pairs.
// names: device id -> name, for the devices whose names are known.
export function facts(info, names = new Map()) {
  if (!info?.setUp) return [['Sync', 'Not set up on this device.']];
  const named = (id) => (names.has(id) ? `${names.get(id)} (${shortId(id)})` : id);
  const unread = (list) => (list.length ? list.join('; ') : 'Nothing');
  const left = Math.max(info.compactAfter - info.since, 0);
  return [
    ['This device', `${info.name ? `“${info.name}”, ` : ''}${info.deviceId}`],
    ...(info.removed ? [['Removed', 'This device has been removed from sync, and gets nothing more.']] : []),
    ['Storage', info.where],
    ['Tasks are kept in', info.vault],
    ['Device records are in', info.root],
    ['Epoch', `${info.epoch}. It goes up each time a device is removed.`],
    ['Waiting to be sent', info.outbox ? plural(info.outbox, 'change') : 'Nothing'],
    ['Has everything in the storage', info.complete === null
      ? 'Not known until a round has run in this tab.'
      : info.complete ? 'Yes, as of the last round.' : 'Not yet: something there could not be fetched or read.'],
    ['Written by this device', `${plural(info.seq, 'object')} so far, counting those since tidied away.`],
    ['Merged from other devices', Object.keys(info.cursors).length
      ? Object.entries(info.cursors).map(([id, n]) => `${named(id)}: up to its object ${n}`).join('; ')
      : 'Nothing yet'],
    ['Next compaction', `After ${plural(left, 'more object')} (${info.since} of ${info.compactAfter} gone by). One device then replaces everything in the storage with a single object.`],
    ['Could not be read, being tried again', unread(info.retry.map((r) => `${r.key} (${plural(r.tries, 'try', 'tries')} since ${new Date(r.since).toISOString()})`))],
    ['Could not be read, given up on', unread(info.ignored)],
    ...(info.oldCredentialsWork ? [['Old storage key', 'Still works. Delete it at your storage provider once your other devices have synced.']] : []),
  ];
}

// What a listing found in the storage (inspect()'s inventory), device by
// device: [{ id, name, self, objects, bytes, first, last, lastModified, merged }].
// `merged` says how much of the device's objects this one has taken in.
// Devices that belong but have nothing there are included.
export function storageRows(info, inventory, names = new Map()) {
  const found = new Map(inventory.devices.map((d) => [d.id, d]));
  const ids = [...new Set([info.deviceId, ...names.keys(), ...found.keys()])];
  return ids.map((id) => {
    const d = found.get(id) ?? { objects: 0, bytes: 0, first: null, last: null, lastModified: null };
    const self = id === info.deviceId;
    const cursor = info.cursors[id] ?? 0;
    const waiting = info.retry.filter((r) => r.key.startsWith(`${info.vault}${id}/`)).length;
    return {
      ...d,
      id,
      self,
      name: names.get(id) ?? (self ? info.name : null) ?? null,
      merged: self ? 'This device' : !d.objects ? 'Nothing to merge' : cursor < d.last ? `Up to ${cursor} of ${d.last}` : waiting ? `All but ${waiting} that cannot be read` : 'All of it',
    };
  });
}

// The rest of what the listing found, as sentences.
export function storageNotes(inventory) {
  const sum = (s) => `${plural(s.objects, 'object')}, ${formatBytes(s.bytes)}`;
  const vault = inventory.devices.reduce((t, d) => ({ objects: t.objects + d.objects, bytes: t.bytes === null || d.bytes === null ? null : t.bytes + d.bytes }), { objects: 0, bytes: 0 });
  return [
    `Tasks: ${sum(vault)}, encrypted.`,
    `Records of which devices belong: ${sum(inventory.membership)}.`,
    ...(inventory.other.objects ? [`Also with the tasks, and not sync’s: ${sum(inventory.other)}.`] : []),
    ...inventory.elsewhere.map((e) => `Beside them, ${e.folder}: ${sum(e)}. This is an older copy that could not be cleared away, or belongs to other devices that share this folder.`),
  ];
}

// Everything the scope shows, as text to copy: for keeping, or for sending
// to someone who is helping. There are no keys or tasks in it.
export function reportText({ at, status, info, inventory, lookedAt, names, groups }) {
  const iso = (ms) => new Date(ms).toISOString();
  const clock = (ms) => iso(ms).slice(11, 19);
  const lines = [`todo-alternative sync scope, ${iso(at)} (times are UTC)`, `Status: ${status || 'not syncing'}`, '', 'This device'];
  for (const [label, text] of facts(info, names)) lines.push(`  ${label}: ${text}`);
  if (inventory) {
    lines.push('', `In the storage, as listed at ${iso(lookedAt)}`);
    for (const row of storageRows(info, inventory, names)) {
      lines.push(`  ${row.name ? `${row.name}, ` : ''}${row.id}: ${plural(row.objects, 'object')}, ${formatBytes(row.bytes)}`
        + `${row.objects ? `, numbered ${row.first} to ${row.last}` : ''}${row.lastModified === null ? '' : `, last written ${iso(row.lastModified)}`}. Merged here: ${row.merged}.`);
    }
    for (const note of storageNotes(inventory)) lines.push(`  ${note}`);
  }
  lines.push('', 'Activity since this tab was opened, newest first');
  if (!groups.length) lines.push('  Nothing yet.');
  for (const group of groups) {
    lines.push(`  ${groupSummary(group, clock)}`);
    if (group.count > group.requests.length) lines.push(`    (the last ${group.requests.length} requests${group.repeats > 1 ? ', of the last round' : ''})`);
    for (const entry of group.requests) lines.push(`    ${requestCells(entry).filter(Boolean).join('  ')}`);
  }
  return `${lines.join('\n')}\n`;
}
