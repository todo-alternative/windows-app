// Copies the web app's files into web/, the committed copy that the Windows
// app serves (overview decision 23), as web-app keeps its copies of the
// libraries (decision 3).
//
//   node tools/vendor.mjs           refresh the copy
//   node tools/vendor.mjs --check   exit 1 if the copy differs from web-app
//
// It also refreshes test/demo-backup.json, the tasks in the screenshots, from
// store-js, if that is next to this repository too.
//
// What is copied is what web-app deploys: the files its .dockerignore lets
// into its container. web-app is expected next to this repository; set
// WEB_APP_DIR if it is somewhere else. Always change web-app and copy again;
// never edit web/.
import { cp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const webApp = resolve(process.env.WEB_APP_DIR || join(root, '..', 'web-app'));
const target = join(root, 'web');
export const demo = { source: join(root, '..', 'store-js/demo/demo-backup.json'), copy: join(root, 'test/demo-backup.json') };

// Why a copy might not match what others will get from the source repository:
// changes there to the copied paths that are not committed, or commits not
// pushed. Copying them is allowed (while working on both at once), but the
// copy then holds what only this machine has.
function unshared(repo, paths) {
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trimEnd();
  const out = [];
  try {
    const dirty = git('status', '--porcelain', '--', ...paths);
    if (dirty) out.push(`uncommitted changes:\n${dirty.replace(/^/gm, '    ')}`);
  } catch {
    return out; // not a git repository
  }
  try {
    const ahead = Number(git('rev-list', '--count', '@{upstream}..HEAD'));
    if (ahead) out.push(`${ahead} commit${ahead === 1 ? '' : 's'} not pushed`);
  } catch {
    // no upstream branch
  }
  return out;
}

// The top-level files and directories web-app deploys.
async function deployed() {
  const ignore = await readFile(join(webApp, '.dockerignore'), 'utf8');
  return ignore.split('\n').filter((l) => l.startsWith('!')).map((l) => l.slice(1).replace(/\/$/, ''));
}

async function files(dir, entries) {
  const out = [];
  for (const entry of entries) {
    const path = join(dir, entry);
    if (!existsSync(path)) continue;
    if ((await stat(path)).isFile()) {
      out.push(entry);
      continue;
    }
    for (const e of await readdir(path, { recursive: true, withFileTypes: true })) {
      if (e.isFile()) out.push(relative(dir, join(e.parentPath, e.name)).replaceAll('\\', '/'));
    }
  }
  return out.sort();
}

// Files that differ between web-app and the copy, as paths within web/.
// null if web-app is not there.
export async function differences() {
  if (!existsSync(join(webApp, '.dockerignore'))) return null;
  const a = await files(webApp, await deployed());
  const b = await files(target, await readdir(target).catch(() => []));
  const diff = [];
  for (const f of new Set([...a, ...b])) {
    const same = a.includes(f) && b.includes(f) && (await readFile(join(webApp, f))).equals(await readFile(join(target, f)));
    if (!same) diff.push(f);
  }
  return diff.sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const diff = await differences();
  if (diff === null) {
    console.error(`web-app not found at ${webApp}`);
    process.exit(1);
  }
  if (process.argv.includes('--check')) {
    if (diff.length) console.error(`web/ is out of date:\n  ${diff.join('\n  ')}\nRun: npm run vendor`);
    process.exit(diff.length ? 1 : 0);
  }
  const entries = await deployed();
  for (const w of unshared(webApp, entries)) console.warn(`warning: web-app has ${w}`);
  await rm(target, { recursive: true, force: true });
  for (const entry of entries) {
    if (existsSync(join(webApp, entry))) await cp(join(webApp, entry), join(target, entry), { recursive: true });
  }
  if (existsSync(demo.source)) await cp(demo.source, demo.copy);
  console.log(`web/ updated from ${webApp} (${diff.length} file${diff.length === 1 ? '' : 's'} changed)`);
}
