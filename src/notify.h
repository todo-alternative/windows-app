// Windows notifications (toasts) for reminders, through the WinRT API that
// every app uses, called from plain C++.
//
// An app that is not installed as a package needs two things for its
// notifications to be shown and to come back to it when clicked, both kept in
// the user's registry and written at every start (so that they follow the
// program if it is moved):
//
// - an AppUserModelID, its name and icon in HKCU\Software\Classes\AppUserModelId;
// - a COM class that Windows calls when a notification or one of its buttons
//   is clicked: the "toast activator". If the app is not running, Windows
//   starts it (with -Embedding on the command line) to take the call.
#pragma once

#include <windows.h>

#include <cstdint>
#include <functional>
#include <set>
#include <string>

namespace notify {

// The app's identity to Windows. Never change it: notifications and their
// settings are kept under it.
extern const wchar_t kAppId[];

// Record the app's identity, icon and activator in the registry, for the
// program at exePath.
void registerApp(const std::wstring& exePath, const std::wstring& iconPath);
// Remove what registerApp wrote.
void unregisterApp();

// Write a shortcut to the program at exePath, as the file `path` (a .lnk),
// for the installer to put in the Start menu. It carries the app's identity
// and activator too: Windows' documented way for an app that is not a package
// to have notifications, along with the registry entries above.
bool writeShortcut(const std::wstring& path, const std::wstring& exePath);

// Start taking calls from notifications. onActivate gets the arguments of
// what was clicked (see showReminder), on the thread that called this, which
// must run a message loop.
bool startActivator(std::function<void(const std::wstring& args)> onActivate);
void stopActivator();

// Whether Windows will show this app's notifications (the user can turn them
// off in Settings).
bool enabled();

// A reminder's notification, tagged with the task's id. When clicked, the
// activator is given "open:<id>", "complete:<id>" or "snooze:<id>".
// reminderTime is the reminder, in ms since the epoch.
bool showReminder(const std::string& taskId, const std::string& title, int64_t reminderTime);

// A plain notification; when clicked the activator is given "show".
bool showMessage(const std::wstring& title, const std::wstring& text);

// Take down every reminder notification whose task is not in `keep`.
void removeAllExcept(const std::set<std::string>& keep);

}  // namespace notify
