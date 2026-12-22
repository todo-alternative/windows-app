#pragma once

// The names under which Windows, or another copy of the program, knows this
// one, and where it keeps things.
//
// The build that takes the screenshots (tools/make-screenshots.sh) has names
// of its own, so that it can run beside the installed app and touch neither
// that nor the user's tasks. It is never released.

#include <windows.h>

namespace identity {

#ifndef SCREENSHOTS

// Never change the app id or the class id: they are in the registry of
// everyone who has run the app.
constexpr wchar_t kAppId[] = L"com.todoalternative.app";
// The toast activator's class id.
constexpr CLSID kActivatorClsid = {0xbb2f3041, 0xc107, 0x4ca4, {0xba, 0x9c, 0x86, 0xa2, 0x91, 0x3d, 0xf6, 0xcc}};
constexpr wchar_t kActivatorClsidString[] = L"{BB2F3041-C107-4CA4-BA9C-86A2913DF6CC}";

constexpr wchar_t kWindowClass[] = L"TodoAlternativeWindow";
constexpr wchar_t kInstanceMutex[] = L"Local\\com.todoalternative.app";
constexpr wchar_t kSettingsKey[] = L"Software\\Todo Alternative";
constexpr wchar_t kRunValue[] = L"Todo Alternative";      // starting at sign-in
constexpr wchar_t kDataFolder[] = L"\\Todo Alternative";  // in %LOCALAPPDATA%
constexpr bool kTrayIcon = true;
constexpr bool kAlwaysLight = false;

#else

constexpr wchar_t kAppId[] = L"com.todoalternative.app.screenshots";
constexpr CLSID kActivatorClsid = {0x5d0c7a1e, 0x3f42, 0x4b8e, {0x9a, 0x61, 0x2c, 0x7e, 0x84, 0xd1, 0x0b, 0x35}};
constexpr wchar_t kActivatorClsidString[] = L"{5D0C7A1E-3F42-4B8E-9A61-2C7E84D10B35}";

constexpr wchar_t kWindowClass[] = L"TodoAlternativeScreenshotsWindow";
constexpr wchar_t kInstanceMutex[] = L"Local\\com.todoalternative.app.screenshots";
constexpr wchar_t kSettingsKey[] = L"Software\\Todo Alternative Screenshots";
constexpr wchar_t kRunValue[] = L"Todo Alternative Screenshots";
constexpr wchar_t kDataFolder[] = L"\\Todo Alternative Screenshots";
constexpr bool kTrayIcon = false;    // Windows would remember it in its settings
constexpr bool kAlwaysLight = true;  // whatever Windows is set to

#endif

}  // namespace identity
