// Compiles and runs test/native_test.cpp, the tests of the shell's portable
// C++, with this machine's own compiler (c++, or CXX if set).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const cxx = process.env.CXX || 'c++';

test('the portable C++ (JSON and the reminder rules)', (t) => {
  if (spawnSync(cxx, ['--version']).error) return t.skip(`no C++ compiler (${cxx})`);
  const dir = mkdtempSync(join(tmpdir(), 'windows-app-test-'));
  try {
    const exe = join(dir, process.platform === 'win32' ? 'native_test.exe' : 'native_test');
    execFileSync(cxx, ['-std=c++20', '-Wall', '-Wextra', '-o', exe,
      join(root, 'test/native_test.cpp'), join(root, 'src/json.cpp'), join(root, 'src/reminders.cpp')], { stdio: 'inherit' });
    const run = spawnSync(exe, { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
