// web/ is a copy of the web app (tools/vendor.mjs): check it is current.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { differences } from '../tools/vendor.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('web/ matches the web app', async (t) => {
  const diff = await differences();
  if (diff === null) return t.skip('web-app is not checked out next to this repository');
  assert.deepEqual(diff, [], 'run: npm run vendor');
});

test('web/ has the files the shell relies on', () => {
  // The page itself, the module through which it talks to the shell, and the
  // icon the shell gives Windows for its notifications.
  for (const f of ['index.html', 'js/shell.js', 'icons/icon-192.png']) assert.ok(existsSync(`${root}web/${f}`), f);
});
