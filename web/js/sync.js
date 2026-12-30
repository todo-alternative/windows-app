// Sync between devices: holds the storage configuration, runs the sync, and
// drives the "Sync between devices" part of the Your data dialog.
//
// Each device has keys of its own, and the user holds a recovery kit that no
// device keeps, with which a lost device is removed. How that works is in
// the overview repository's docs/device-revocation.md; the library does it.
// Here are the screens: set up (and save the kit), join with a setup code,
// recover with the kit, the device list, removing a device, and changing the
// storage's access key afterwards. And, for those who want to see how sync
// is getting on, the way in to the sync scope (syncscope.js).

import {
  createDeviceSync, AutoSync, S3Error, MembershipError, normalizeStorage, decodeSetup, decodeRecoveryKit,
} from '@todo-alternative/sync-s3';
import { $, h, setText } from './dom.js';
import { formatAgo } from './format.js';
import { qrSvg } from './qr.js';
import { createScopeLog } from './scopelog.js';
import { createSyncScope } from './syncscope.js';

const STORAGE_KEY = 'sync.storage'; // kept with the task data, in the store's storage
const OLD_CONFIG_KEY = 'sync.config'; // from before devices had keys of their own
const LOCK = 'todo-alternative-sync';
const CHANNEL = 'todo-alternative-sync';

const refused = (err) => err instanceof S3Error && (err.status === 403 || err.status === 401);
const removed = (err) => err instanceof MembershipError && err.reason === 'removed';

// What went wrong, in words for the person setting it up.
export function describeError(err) {
  if (err instanceof S3Error) {
    if (err.code === 'NoSuchBucket') return 'There is no bucket with that name at that address.';
    if (refused(err)) return 'The storage refused the access key or secret key, or they do not allow access to this bucket.';
    return `The storage reported a problem: ${err.message}`;
  }
  if (err instanceof TypeError) {
    return 'Could not reach the storage. Check the address and your connection, and that the bucket accepts requests from this site (its CORS settings).';
  }
  return err.message;
}

// A first guess at a name for this device, for the user to change.
export function guessDeviceName(userAgent = navigator.userAgent) {
  const browser = /Edg\//.test(userAgent) ? 'Edge' : /Firefox\//.test(userAgent) ? 'Firefox' : /Chrome\//.test(userAgent) ? 'Chrome' : /Safari\//.test(userAgent) ? 'Safari' : 'Browser';
  const system = /Android/.test(userAgent) ? 'Android' : /iPhone|iPad/.test(userAgent) ? 'iOS' : /Windows/.test(userAgent) ? 'Windows' : /Mac OS X/.test(userAgent) ? 'Mac' : /Linux/.test(userAgent) ? 'Linux' : '';
  return system ? `${browser} on ${system}` : browser;
}

const nameOf = (device) => device.name || 'Unnamed device';
// Oldest first. (The library gives devices that joined since the last removal
// in the order of their ids, which means nothing to the user.)
const inOrder = (devices) => [...devices].sort((a, b) => (a.addedAt ?? 0) - (b.addedAt ?? 0) || (a.id < b.id ? -1 : 1));
const listNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export async function createSyncUi({ store }) {
  const { replica } = store;
  // Only one tab works on sync at a time; they share storage, and so
  // sequence numbers and the device's keys.
  const lock = navigator.locks ? (fn) => navigator.locks.request(LOCK, fn) : (fn) => fn();
  const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel(CHANNEL) : null;

  let storage = null; // the stored configuration, when sync is set up
  let device = null; // the DeviceSync for it
  let auto = null;
  let info = null; // device.status(), as last read
  let outdated = false; // sync was set up the old way, and has to be set up again
  let pendingKit = null; // a recovery kit the user has yet to say they saved
  let pending = null; // a removal or recovery under way: { recovery, storage, name, devices }
  let afterAsk = null;

  // For the sync scope: every request to the storage is noted, and every
  // round. `why` is what brought the next round on, when that is known.
  const log = createScopeLog();
  const connect = (s) => createDeviceSync({ replica, storage: s, fetch: log.fetchFor(s) });
  let why = null;
  const syncBecause = (reason) => {
    if (!auto) return undefined;
    why = reason;
    return auto.trigger();
  };

  const panels = Object.fromEntries([
    'off', 'setup', 'join', 'recover', 'kit', 'on', 'out', 'devices', 'ask', 'keep', 'done', 'key', 'key-done',
  ].map((name) => [name, $(`sync-${name}`)]));
  const codeBox = $('sync-code-box');
  // The code is as good as a password: not left in the page once out of sight.
  const hideCode = () => {
    codeBox.hidden = true;
    $('sync-code').value = '';
    $('sync-qr').replaceChildren();
  };

  const isOut = () => removed(auto?.status.error);
  const home = () => show(pendingKit ? 'kit' : !device ? 'off' : isOut() ? 'out' : 'on');

  // The state of sync, in words.
  function statusText() {
    if (!auto) return '';
    const { state, lastSyncedAt, error, warnings } = auto.status;
    const parts = [];
    if (state === 'syncing') parts.push('Syncing…');
    else if (state === 'error') parts.push(`Could not sync. ${describeError(error)}${error instanceof MembershipError ? '' : ' It will try again by itself.'}`);
    else if (lastSyncedAt) parts.push(`Synced ${formatAgo(lastSyncedAt, Date.now())}.`);
    if (state !== 'error') parts.push(...warnings);
    return parts.join(' ');
  }

  function renderStatus() {
    $('btn-settings').classList.toggle('attention', auto?.status.state === 'error' || (outdated && !device));
    if (!auto) return;
    const { state, error } = auto.status;
    setText($('sync-status'), statusText());
    $('sync-status').classList.toggle('error', state === 'error');
    // Locked out of the storage: its key was changed while this device was
    // away. A setup code from another device has the new one.
    $('btn-sync-rejoin').hidden = !(state === 'error' && refused(error));
    setText($('sync-old-key'), info?.oldCredentialsWork
      ? 'The old storage key still works. Check Devices for confirmations, then revoke the old key at your storage provider. If a device was stolen, you can revoke it now. Devices still waiting may need a new setup code.'
      : '');
    setText($('sync-out-why'), isOut() ? describeError(error) : '');
    if (!panels.on.hidden && isOut()) show('out');
    else if (!panels.out.hidden && !isOut()) show('on');
  }

  async function onStatus(status) {
    renderStatus();
    if (status.state === 'syncing' || !device) return;
    const of = device;
    const read = await of.status().catch(() => null);
    if (of !== device) return;
    info = read;
    renderStatus();
  }

  function show(name) {
    for (const [n, el] of Object.entries(panels)) el.hidden = n !== name;
    hideCode();
    for (const el of document.querySelectorAll('#settings .error')) if (!el.id) setText(el, '');
    if (name === 'off') {
      setText($('sync-notice'), outdated
        ? 'Sync has changed, so that a lost or stolen device can be removed, and has to be set up again. Your tasks are all still here. On one device choose “Set up sync”, with a new folder in the bucket, then add your other devices with setup codes from it.'
        : '');
    }
    if (name === 'on' || name === 'out') {
      const url = new URL(storage.endpoint);
      setText($('sync-where'), `Storage: ${url.host}, bucket ${storage.bucket}${storage.prefix ? `, folder ${storage.prefix}` : ''}. Encrypted on this device.${info?.name ? ` This device is “${info.name}”.` : ''}`);
      renderStatus();
    }
    for (const form of [panels.setup, panels.join, panels.recover]) {
      if (form === panels[name] && !form.elements.name.value) form.elements.name.value = info?.name || guessDeviceName();
    }
  }

  function stop() {
    auto?.stop();
    auto = null;
    renderStatus();
  }

  function start(newStorage, newDevice) {
    stop();
    storage = newStorage;
    device = newDevice;
    info = null;
    why = 'at start';
    const round = () => {
      const reason = why ?? 'by itself';
      why = null;
      return log.round(reason, () => newDevice.sync());
    };
    auto = new AutoSync({ engine: { sync: round }, replica, lock, onStatus });
    auto.start();
  }

  // Begin syncing with this storage, by `begin` (set up, join or recover).
  // It is kept only if a first sync then works.
  function adopt(candidateStorage, begin) {
    const s = normalizeStorage(candidateStorage);
    const candidate = connect(s);
    return lock(async () => {
      const fresh = !(await candidate.status()).setUp;
      let result;
      try {
        result = await begin(candidate);
        await log.round('setting up', () => candidate.sync());
      } catch (err) {
        if (fresh) await candidate.leave();
        throw err;
      }
      await replica.setMeta(STORAGE_KEY, s);
      await replica.setMeta(OLD_CONFIG_KEY, null);
      outdated = false;
      start(s, candidate);
      channel?.postMessage('changed');
      return { result, candidate };
    });
  }

  async function disconnect() {
    stop();
    await lock(async () => {
      await device?.leave();
      await replica.setMeta(STORAGE_KEY, null);
    });
    storage = device = info = pendingKit = pending = null;
    channel?.postMessage('changed');
  }

  // Start from what is stored (at load, and when another tab changes it).
  async function load() {
    const stored = (await replica.getMeta(STORAGE_KEY)) ?? null;
    outdated = !stored && !!(await replica.getMeta(OLD_CONFIG_KEY));
    if (JSON.stringify(stored) !== JSON.stringify(storage)) {
      stop();
      storage = device = info = null;
      if (stored) {
        try {
          const s = normalizeStorage(stored);
          const d = connect(s);
          if ((await d.status()).setUp) start(s, d);
        } catch (err) {
          console.error('Sync configuration could not be used:', err);
        }
      }
      if (['off', 'on', 'out'].some((n) => !panels[n].hidden)) home();
    }
    renderStatus();
  }

  // Run a form's action, with its button disabled and any failure shown.
  function submit(form, action) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const button = form.querySelector('[type="submit"]');
      const error = form.querySelector('.error');
      setText(error, '');
      button.disabled = true;
      try {
        await action(new FormData(form));
      } catch (err) {
        setText(error, describeError(err));
      } finally {
        button.disabled = false;
      }
    });
  }

  // --- Setting up, joining, recovering ---

  submit(panels.setup, async (data) => {
    const name = data.get('name').trim();
    const { result: recovery, candidate } = await adopt({
      endpoint: data.get('endpoint'),
      region: data.get('region'),
      bucket: data.get('bucket'),
      prefix: data.get('prefix'),
      accessKeyId: data.get('accessKeyId'),
      secretAccessKey: data.get('secretAccessKey'),
      addressing: data.get('virtual') ? 'virtual' : 'path',
    }, (d) => d.setUp({ name }));
    panels.setup.reset();
    showKit(await candidate.recoveryKit(recovery));
  });

  submit(panels.join, async (data) => {
    const decoded = decodeSetup(data.get('code'));
    const name = data.get('name').trim();
    await adopt(decoded.storage, (d) => d.join(decoded.setup, { name }));
    panels.join.reset();
    show('on');
  });

  submit(panels.recover, async (data) => {
    const kit = decodeRecoveryKit(data.get('kit'));
    const candidate = connect(normalizeStorage(kit.storage));
    const devices = inOrder(await lock(() => candidate.devices({ recovery: kit.recovery })));
    pending = { ...kit, name: data.get('name').trim(), devices, recovering: true };
    panels.recover.reset();
    showKeep();
  });

  function showKit(text) {
    pendingKit = text;
    $('sync-kit-text').value = text;
    $('sync-kit-saved').checked = false;
    $('btn-kit-done').disabled = true;
    show('kit');
  }
  $('sync-kit-saved').addEventListener('change', (e) => { $('btn-kit-done').disabled = !e.target.checked; });
  $('btn-kit-done').addEventListener('click', () => {
    pendingKit = null;
    $('sync-kit-text').value = '';
    home();
  });
  $('btn-kit-download').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([`${pendingKit}\n`], { type: 'text/plain' }));
    h('a', { href: url, download: 'todo-alternative-recovery-kit.txt' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });

  function copyButton(button, textarea) {
    button.addEventListener('click', async () => {
      textarea.select();
      try {
        await navigator.clipboard.writeText(textarea.value);
        setText(button, 'Copied');
        setTimeout(() => setText(button, 'Copy'), 2000);
      } catch { /* no clipboard access: the text is selected for copying by hand */ }
    });
  }
  copyButton($('btn-kit-copy'), $('sync-kit-text'));
  copyButton($('btn-sync-copy'), $('sync-code'));

  // --- Devices, and removing one ---

  const deviceLine = (d, all) => {
    const notes = [];
    if (d.self) notes.push('this device');
    if (d.rotation) notes.push({
      storage: 'Synced with the new storage key',
      vault: 'New vault key confirmed',
      pending: 'Waiting for confirmation',
    }[d.rotation]);
    if (d.addedAt) notes.push(`added ${formatAgo(d.addedAt, Date.now())}`);
    const by = all.find((o) => o.id === d.via[0]);
    if (by) notes.push(`by ${by.self ? 'this device' : nameOf(by)}`);
    return [h('span', {}, nameOf(d)), notes.length ? h('span', { class: 'hint' }, ` (${notes.join(', ')})`) : null];
  };

  async function showDevices() {
    show('devices');
    const list = $('sync-device-list');
    const refresh = $('btn-devices-refresh');
    refresh.disabled = true;
    setText(panels.devices.querySelector('.error'), '');
    list.replaceChildren(h('li', { class: 'hint' }, 'Looking…'));
    try {
      const devices = inOrder(await lock(() => device.devices()));
      list.replaceChildren(...devices.map((d) => h('li', {}, deviceLine(d, devices))));
    } catch (err) {
      list.replaceChildren();
      setText(panels.devices.querySelector('.error'), describeError(err));
    } finally {
      refresh.disabled = false;
    }
  }
  for (const id of ['btn-sync-devices', 'btn-key-devices', 'btn-devices-refresh']) {
    $(id).addEventListener('click', showDevices);
  }

  // Ask for the recovery kit, check it is the one for this storage, and go on.
  function ask(why, then) {
    afterAsk = then;
    setText($('sync-ask-why'), why);
    show('ask');
  }
  submit(panels.ask, async (data) => {
    const { recovery } = decodeRecoveryKit(data.get('kit'));
    const devices = inOrder(await lock(() => device.devices({ recovery })));
    panels.ask.reset();
    await afterAsk({ recovery, devices });
  });

  $('btn-devices-remove').addEventListener('click', () => {
    ask('Removing a device needs your recovery kit: the text you saved when you set sync up.', ({ recovery, devices }) => {
      pending = { recovery, storage, name: info?.name ?? '', devices, recovering: false };
      showKeep();
    });
  });

  function showKeep() {
    const others = pending.devices.filter((d) => !d.self);
    setText($('sync-keep-why'), pending.recovering
      ? (others.length ? 'These devices sync your tasks now. Untick any that you have lost or no longer use; the rest carry on, with this device.' : 'This device will start syncing your tasks.')
      : 'Untick the devices to remove.');
    $('sync-keep-list').replaceChildren(...pending.devices.map((d) => h('li', {}, h('label', { class: 'check-row' },
      h('input', { type: 'checkbox', name: 'keep', value: d.id, checked: true, disabled: d.self }),
      h('span', {}, deviceLine(d, pending.devices))))));
    setText($('btn-keep-go'), pending.recovering ? 'Start syncing' : 'Remove');
    show('keep');
  }

  submit(panels.keep, async (data) => {
    const { recovery, name, devices, recovering } = pending;
    const keep = data.getAll('keep');
    const going = devices.filter((d) => !d.self && !keep.includes(d.id)).map(nameOf);
    if (!recovering && !going.length) throw new Error('Untick the device to remove.');
    if (going.length && !confirm(`Remove ${listNames(going)}? ${going.length > 1 ? 'They stop' : 'It stops'} syncing and cannot be put back, only added again with a new setup code.`)) return;
    const replace = (d) => d.replaceSecret({ recovery, keep, name });
    const done = recovering ? (await adopt(pending.storage, replace)).result : await lock(() => replace(device));
    pending = null;
    auto?.trigger();
    if (!going.length) return show('on');
    setText($('sync-done-what'), [`Removed: ${listNames(going)}.`, ...done.warnings].join(' '));
    setText($('sync-done-next'), `${going.length > 1 ? 'They get' : 'It gets'} nothing more from your other devices. ${going.length > 1 ? 'They' : 'It'} may still hold the key to your storage, though, and could damage what is kept there. To shut ${going.length > 1 ? 'them' : 'it'} out, make a new access key at your storage provider, enter it here, and then delete the old one.`);
    show('done');
  });

  // --- The storage's access key ---

  submit(panels.key, async (data) => {
    const credentials = { accessKeyId: data.get('accessKeyId').trim(), secretAccessKey: data.get('secretAccessKey').trim() };
    if (!credentials.accessKeyId || !credentials.secretAccessKey) throw new Error('Enter the access key and secret key for the storage');
    await lock(() => device.changeCredentials(credentials));
    panels.key.reset();
    auto?.trigger();
    show('key-done');
  });

  $('btn-kit-update').addEventListener('click', () => {
    ask('Paste the recovery kit you saved before. You will get one to save in its place, with the new storage key.', async ({ recovery }) => {
      showKit(await device.recoveryKit(recovery));
    });
  });

  // --- Buttons ---

  $('btn-sync-setup').addEventListener('click', () => show('setup'));
  $('btn-sync-join').addEventListener('click', () => show('join'));
  $('btn-sync-recover').addEventListener('click', () => show('recover'));
  $('btn-sync-rejoin').addEventListener('click', () => show('join'));
  $('btn-out-join').addEventListener('click', () => show('join'));
  $('btn-sync-key').addEventListener('click', () => show('key'));
  $('btn-done-key').addEventListener('click', () => show('key'));
  $('btn-sync-now').addEventListener('click', () => syncBecause('asked for'));
  const scope = createSyncScope({ log, lock, describeError, current: () => ({ device, status: statusText() }) });
  $('btn-sync-scope').addEventListener('click', () => scope.open());
  for (const button of document.querySelectorAll('#settings [data-cancel], #settings [data-back]')) {
    button.addEventListener('click', () => {
      pending = null;
      home();
    });
  }
  $('btn-sync-code').addEventListener('click', async () => {
    if (!codeBox.hidden) return void hideCode();
    // A new code each time: each is for one device.
    try {
      const code = await lock(() => device.setupCode());
      $('sync-code').value = code;
      // The same text, for a phone's camera. (Our own markup, with no text in it.)
      $('sync-qr').innerHTML = qrSvg(code);
      codeBox.hidden = false;
    } catch (err) {
      setText($('sync-status'), describeError(err));
    }
  });
  for (const id of ['btn-sync-stop', 'btn-out-stop']) {
    $(id).addEventListener('click', async () => {
      if (!confirm('Stop syncing on this device? Your tasks stay here, and what is in the storage stays there. To sync again later, this device will need a setup code from another device, or your recovery kit.')) return;
      await disconnect();
      show('off');
    });
  }

  // Catch up promptly when the device comes back online or the app back into view.
  addEventListener('online', () => syncBecause('back online'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && auto && Date.now() - (auto.status.lastSyncedAt ?? 0) > 15_000) syncBecause('back in view');
  });
  if (channel) channel.onmessage = () => load();

  await load();

  return {
    // The dialog is being opened.
    opened: () => home(),
    get status() { return auto?.status ?? null; },
    get enabled() { return !!auto; },
    syncNow: (why = 'asked for') => syncBecause(why),
  };
}
