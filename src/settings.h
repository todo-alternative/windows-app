// What the shell remembers between runs, in HKCU\Software\Todo Alternative.
// None of it is the user's data: that is in the WebView's storage.
#pragma once

#include <windows.h>

#include <cstdint>
#include <optional>
#include <string>

namespace settings {

std::optional<WINDOWPLACEMENT> windowPlacement();
void setWindowPlacement(const WINDOWPLACEMENT& placement);

// The reminders' "shown through" time (see reminders.h).
std::optional<int64_t> shownThrough();
void setShownThrough(int64_t ms);

// Whether the user has been told that closing the window leaves the app
// running in the notification area.
bool toldAboutTray();
void setToldAboutTray();

// Starting when the user signs in: an entry in the Run key, which also
// appears in Task Manager's Startup apps, where the user can turn it off.
bool startsAtSignIn();
void setStartsAtSignIn(bool on, const std::wstring& exePath);

// Remove everything above.
void clear();

}  // namespace settings
