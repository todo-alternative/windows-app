# todo-alternative: Windows app

The Windows app: a small native program, in C++ on Win32, that shows the
[web app](../web-app) in a WebView2 window and adds what a browser cannot do,
chiefly reminders delivered as Windows notifications. It has no port of the
store or sync code: the web app's own JavaScript runs in it. Why it is built
this way is [decision 23](../overview/docs/decisions.md); start with the
[overview](../overview) for how the system fits together.

![The app's window on Windows 11: the lists, My Day, and the details of a task](screenshots/task.png)

## What it does

- Shows the web app, served to the WebView from files on disk at
  `https://app.todoalternative.com/` (see below). Nothing is fetched from the
  network except by sync, which goes straight to the user's bucket as it does
  in a browser. WebView2 enforces CORS as a browser does, and the page's
  origin is `https://app.todoalternative.com`, so the bucket's CORS settings
  must allow that origin as well as the web app's (`https://app.todo-alternative.com`).
  Without it, setting up sync fails with "Could not reach the storage".
- **Reminders** become Windows notifications, with **Complete** and **Snooze 1
  hour**, by the rules of decision 21 and formats section 5.6, which are the
  Android app's too: a reminder is shown when its time comes; one that came
  while the computer was off or asleep, or that arrived by sync after its
  time, is shown late, up to a day late; and a notification is taken down
  when its task is completed, deleted or given another time, here or on
  another device once that has synced. The task's details say whether this
  computer will notify, and say so if Windows has notifications from the app
  turned off.
- **Stays running in the notification area** when its window is closed, so
  that it keeps syncing and reminders set on other devices still come. It
  says so the first time. **Quit** is in the menu of its icon there, which
  also has **Start when I sign in** (it then starts without showing its
  window; Task Manager's Startup apps lists it too).
- Behaves as a desktop app: one copy at a time (starting it again shows the
  window), a remembered window position, a title bar that follows Windows'
  light or dark setting, links opening in the user's browser, and none of a
  browser's own keys (F5, Ctrl+P) or menu items (Back, Print, Inspect).

Not yet: the shell keeping the sync keys in Windows' own key storage
(decision 23).

## Building

It is built with clang for Windows ([llvm-mingw](https://github.com/mstorsjo/llvm-mingw)),
from Linux or WSL. Nothing needs installing beyond a shell, `curl`, `unzip`
and `xz`:

```sh
./tools/get-deps.sh   # once: the WebView2 SDK and the compiler, into .deps/
./build.sh            # build/x64/ and build/arm64/
```

Each of those folders is then the whole app, for PCs with Intel or AMD
processors (x64) and with ARM ones: `TodoAlternative.exe`,
`WebView2Loader.dll` (Microsoft's, from the SDK, meant to be shipped with
apps), `web/` and `THIRD-PARTY-NOTICES.txt`. Copy the right one anywhere on a
Windows machine and run the program. From WSL, copy it under `/mnt/c/` first.
`./build.sh x64` builds only that one. The versions of the SDK and the compiler are fixed
in `tools/get-deps.sh`, with each download's checksum.

`THIRD-PARTY-NOTICES.txt` (written by `tools/notices.sh`) has the notices of
the code from others in the app, which their licenses ask to go with it
([overview decision 28](../overview/docs/decisions.md)): WebView2's loader
(Microsoft's BSD-style license), and in the program LLVM's C++ runtime and
parts of the MinGW-w64 C runtime, which `-static` links in. The first two
come from what `tools/get-deps.sh` downloads; the MinGW-w64 runtime's are a
copy in `notices/`, as llvm-mingw does not include them. Whoever adds a
library, or another DLL beside the program, adds its notice there too.

The program needs the WebView2 Runtime, which is part of Windows 11 and comes
with Windows 10's updates; if it is missing, the program says so and offers
the download page.

CI (`.github/workflows/ci.yml`) runs the tests, builds the app and the
installer, and keeps both as artifacts of the run.

The version is the one in `package.json`, and nowhere else: the builds take it
from there, for the program and for the installer.

### The installer

```sh
sudo apt install nsis   # once: 3.08 or later
./build.sh
./installer.sh          # dist/TodoAlternative-Setup-<version>.exe
```

It is made with [NSIS](https://nsis.sourceforge.io/), from
`installer/installer.nsi`. It installs for the current user, in
`%LOCALAPPDATA%\Programs\Todo Alternative`, so it needs no administrator
rights, and adds a Start menu shortcut and an entry in Installed apps. There
is one installer, with the program for both x64 and ARM64 in it: it installs
the one for the computer it is run on.

- Installing over an older version upgrades it. A running copy is first asked
  to quit (`TodoAlternative.exe --quit`), which lets it finish writing. If it
  does not quit, nothing is changed.
- If the WebView2 Runtime is missing, it offers to download it from Microsoft
  and install it.
- Uninstalling runs `--unregister` and **leaves the user's tasks**, unless
  they tick the box to delete them too.
- `/S` installs or uninstalls without showing anything (as winget will). It
  then installs a missing WebView2 Runtime without asking, starts the app
  again if an upgrade had to stop it, and never deletes the tasks. The exit
  code is 0 if it worked.

To sign, set `SIGN` to a program that signs the one file it is given, in
place; `installer.sh` runs it for both programs, the uninstaller and the
installer. `tools/sign.sh` is that program for releases ("Signing", below);
other builds are not signed.

### In CI

| Job | What |
|---|---|
| Test and build | `npm test` (without web-app, so the check that `web/` matches it is skipped), then the build, for x64 and ARM64, and the installer. |
| Installer on Windows | On an x64 machine (Windows Server) and an ARM64 one (Windows 11), runs `test/installer.ps1` with the installer just built: installs, checks that the program is the one for the processor, starts the app and waits for its page, upgrades and uninstalls it while it runs, installs again, and checks that a task added on the way is still there. |
| web/ matches the web app | Checks out `web-app` beside this repository and runs `node tools/vendor.mjs --check`, which fails if `web/` differs from it. It checks `web-app` out with a secret, `SIBLINGS_TOKEN`: a fine-grained token that can read its contents, so that this works whether or not `web-app` is public. Without it the job still passes, with a warning that the check was left out. |

### Releasing

Releases are published in [releases](https://github.com/todo-alternative/releases),
a repository with nothing but the apps' downloads.

1. Set the version in `package.json`, and write what is new under a heading
   for it in `CHANGELOG.md`. That becomes the release's notes, so write it for
   the people who use the app. Merge both to `main`.
2. Tag that commit with the version and push the tag:

   ```sh
   git tag v1.2.3 && git push origin v1.2.3
   ```

`.github/workflows/release.yml` then checks that the tag, the version and the
notes agree, runs all of CI, makes a signed installer from the programs CI
built, tests that one on Windows too, and publishes it with its SHA-256
checksum, as `windows-v1.2.3` (other platforms' downloads may come
to share the repository). A release is never replaced: if something is wrong
with one, release another version.

It needs a secret, `RELEASES_TOKEN`: a fine-grained token with read and write
access to the contents of `releases`, and to nothing else.

### Signing

Releases are signed as BOZEMAN PASS INCORPORATED with Azure Artifact Signing,
by [jsign](https://ebourg.github.io/jsign/) (`tools/sign.sh`). The key never
leaves Azure, and there is no secret for it in GitHub: Azure trusts the `sign`
job of `release.yml` by its environment, `release`. So whoever can push a `v*`
tag can sign, and these settings are what limits that:

- In GitHub, the environment `release`, which only tags `v*` can deploy to.
  Make it before the first release: GitHub would otherwise create it without
  that limit. A ruleset limits who can make `v*` tags.
- In Azure, an identity for this alone, without a client secret. Its only role
  is "Artifact Signing Certificate Profile Signer", on the one certificate
  profile. Its federated credential has the issuer
  `https://token.actions.githubusercontent.com`, the audience
  `api://AzureADTokenExchange`, and the subject
  `repo:todo-alternative@360919160/windows-app@1484888608:environment:release`.
- In GitHub, these repository variables, none of them secret:
  `AZURE_CLIENT_ID` and `AZURE_TENANT_ID` (of that identity),
  `SIGNING_ENDPOINT` (such as `eus.codesigning.azure.net`, for the account's
  region), `SIGNING_ACCOUNT` and `SIGNING_PROFILE`.

If something is signed that should not have been, revoke its certificate in
the Azure portal, under the certificate profile. Each lasts 3 days, so that
affects only what was signed around then.

Windows can still warn about a new release: SmartScreen trusts a publisher
only after enough people have installed its programs.

## Tests

```sh
npm test    # nothing to install
```

- The shell's portable C++ (the JSON reader and the reminder rules), compiled
  with this machine's `c++` and run (`test/native_test.cpp`).
- That `web/` matches the web app (skipped if `web-app` is not checked out
  next to this repository).

The page's side of the messages is tested in web-app (`e2e/shell.spec.mjs`),
with a stand-in for the shell.

The installer is tested on Windows in CI (`test/installer.ps1`, above). That
script installs and uninstalls the app for whoever runs it, so it refuses to
run elsewhere without `-Force`. Not covered there: the installer's pages, the
box that deletes the tasks (both tried by hand under Wine), installing a
missing WebView2 Runtime, SmartScreen, and an account without administrator
rights, as CI's has them.

Not automated yet: the rest of what the program does on Windows.

The program was run by hand on Windows 11 in December 2026. It loaded the web
app from disk with the secure context it needs; showed a reminder at its time
and took it down when the task was completed; did not show one typed in for a
time already past; closed to the notification area; showed the one copy when
started again; and took Complete and open from a notification both while
running and when Windows had to start it (driven through the toast activator as
Windows does). Not yet tried by hand: the tray menu, Quit, sign-in start,
sleep, many hours in the background, a second monitor at another scale, Windows
10. Whether the web app's Playwright tests can drive the shell is still to be
tried (decision 23).

Trying the program by hand from WSL: the page can be inspected with
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` set on
the Windows side, or with `--devtools`, which allows F12.

## Screenshots

`screenshots/` holds pictures of the app for this README and the web site.
After a change that alters how the app looks, take them again and commit them.
From WSL on a Windows 11 machine, signed in and with the screen unlocked:

```sh
./tools/make-screenshots.sh
```

It shows the real window, with the demo tasks of
[store-js](../store-js/demo/README.md), of which `test/demo-backup.json` is a
copy (`npm run vendor` refreshes it, and `npm test` checks it). The app's
window opens behind the others for some seconds. An installed copy of the app
and its tasks are not touched, even if it is running: the program is a build
with names and a data folder of its own (`src/identity.h`), which are removed
afterwards. The pictures' size depends on the display's scale, so use one of
200% or more.

## The web app's files

`web/` is a committed copy of the web app: the files it deploys (those its
`.dockerignore` lets into its container). Do not edit it:

```sh
npm run vendor    # refresh web/ from ../web-app, and the demo tasks from ../store-js
```

Run that after the web app changes, then build. `npm test` fails if the copy
is out of date. Then if the web app's icon changed, `tools/make-icon.sh`
makes `res/app.ico` and the installer's picture from it (with ImageMagick).

The page learns of the shell through one module, `web-app/js/shell.js`, which
does nothing in a browser. It lists the messages the two pass; there are no
others.

## Where things are kept

| | |
| --- | --- |
| The user's tasks and sync set-up | The WebView's storage (IndexedDB) for `https://app.todoalternative.com`, in `%LOCALAPPDATA%\Todo Alternative\` |
| Window position, the reminders' "shown through" time | `HKCU\Software\Todo Alternative` |
| The app's name and icon for notifications, and its toast activator | `HKCU\Software\Classes\AppUserModelId\com.todoalternative.app` and `HKCU\Software\Classes\CLSID\{BB2F3041-C107-4CA4-BA9C-86A2913DF6CC}`, written at every start |
| Start when I sign in | a `Todo Alternative` value in `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` |

`TodoAlternative.exe --unregister` removes the registry entries. It leaves
the tasks, as removing the app must not remove them without asking (decision
23).

**Never change** the host name `app.todoalternative.com`, the app id
`com.todoalternative.app` or the activator's class id. The browser keeps the
tasks by origin, so a new host name would start every user with none, and
Windows keeps notifications and their settings under the app id. The host
name follows WebView2's advice for such names: a subdomain reserved for the
app, of a domain the project owns (decision 15), never used for a real site;
not `.local`, which delays navigation. WebView2 does no DNS lookup for it.

## Layout

| | |
| --- | --- |
| `src/main.cpp` | The program: the window, the notification area icon, the WebView, and the messages to and from the page |
| `src/reminders.cpp` | Which reminders to show and when: portable, and tested |
| `src/notify.cpp` | Windows notifications (WinRT, called from plain C++), the app's registration, and the toast activator |
| `src/identity.h` | The app's permanent names in Windows, and the screenshots build's |
| `src/settings.cpp` | What the shell keeps in the registry |
| `src/json.cpp` | Enough JSON for the page's messages: portable, and tested |
| `src/com.h`, `src/util.h` | Small helpers: WebView2 callbacks, strings, time |
| `src/compat/` | A header the Windows SDK spells differently from llvm-mingw |
| `res/` | The icon, the manifest (per-monitor DPI, UTF-8, present-day controls) and version information |
| `installer/` | The installer's NSIS script and picture |
| `web/` | The copy of the web app. Do not edit; see above |
| `screenshots/` | Pictures of the app; see above |
| `tools/` | Downloading the SDK and compiler, copying the web app, making the icon, writing the third-party notices, taking the screenshots |
| `notices/` | The MinGW-w64 runtime's notices, for `THIRD-PARTY-NOTICES.txt` |
| `test/` | `npm test` |

## License

Copyright (c) 2026 Bozeman Pass, Inc. The source is available to read, review
and test, and to host for yourself or within your own organization, but it is
not open source: it may not be offered to others as a service, redistributed,
or used to make another product. Using the app we publish is allowed for any
purpose. The terms are in [LICENSE.txt](LICENSE.txt), the same one as the
[web app](../web-app)'s: change them together (a test fails if they differ).
The app is installed with a copy, in its `web` folder. What it contains from
others is under the licenses in its `THIRD-PARTY-NOTICES.txt`, and so is
`notices/`. The reasons are in decisions 33 and 36 in
[the overview](../overview/docs/decisions.md).
