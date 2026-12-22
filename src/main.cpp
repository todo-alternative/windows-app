// Todo Alternative for Windows: a small native shell that shows the web app
// in a WebView2 window and delivers its reminders as Windows notifications
// (overview decision 23).
//
// The web app's files are in `web\` beside this program and are served to the
// WebView from disk under https://app.todoalternative.com/, a name that must
// never change: the browser keeps the user's tasks (IndexedDB) by origin.
// The page and the shell talk only by passing messages; web-app/js/shell.js
// is the page's side and lists them.
//
// The app stays running in the notification area after its window is closed,
// so that the page keeps syncing and reminders set on other devices are
// delivered. Quit is in the notification area icon's menu.
//
// Command line:
//   --background   start without showing the window (used at sign-in)
//   --devtools     allow the browser's developer tools and keys (F12)
//   --unregister   remove what the app keeps in the registry, and exit; the
//                  user's tasks are left where they are
//   --quit         have the running copy quit, as Quit in its menu does, and
//                  wait until it has. Exits with 0 if none was running, 1 if
//                  it has quit, 2 if it did not. For the installer
//   --shortcut P   write a shortcut to this program, with the app's identity,
//                  as the file P (a .lnk), and exit. For the installer
//   -Embedding     added by Windows when it starts the app to take a click
//                  on a notification: start without showing the window

#include <windows.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <windowsx.h>

#include <WebView2.h>

#include <algorithm>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "com.h"
#include "identity.h"
#include "json.h"
#include "notify.h"
#include "reminders.h"
#include "resource.h"
#include "settings.h"
#include "util.h"

namespace {

// The origin the web app is served from. Permanent: see above.
const wchar_t kHost[] = L"app.todoalternative.com";
const wchar_t kOrigin[] = L"https://app.todoalternative.com/";
const wchar_t kStartUrl[] = L"https://app.todoalternative.com/index.html";

const wchar_t kAppName[] = L"Todo Alternative";
using identity::kInstanceMutex;
using identity::kWindowClass;
const wchar_t kRuntimeDownload[] = L"https://go.microsoft.com/fwlink/p/?LinkId=2124703";

constexpr UINT WM_TRAY = WM_APP + 1;       // from the notification area icon
constexpr UINT WM_ACTIVATION = WM_APP + 2; // a notification was clicked; lParam: new std::wstring
constexpr UINT WM_QUIT_APP = WM_APP + 3;   // quit, once the message asking for it has been answered
// What another copy of the program asks of this one. The installer's copy may
// be newer than the one running, so do not change what these mean.
constexpr ULONG_PTR kCopyDataShow = 1;     // show the window
constexpr ULONG_PTR kCopyDataQuit = 2;     // quit (--quit)

constexpr UINT_PTR kTimerReminders = 1;
constexpr UINT_PTR kTimerQuit = 2;
constexpr UINT kMaxTimerWait = 60'000;     // look again at least this often while a reminder is to come
constexpr UINT kQuitWait = 3'000;          // how long to wait for the page to finish writing
constexpr DWORD kExitWait = 15'000;        // how long --quit waits for the running copy to be gone

constexpr UINT kTrayId = 1;
enum MenuId : UINT { kMenuOpen = 100, kMenuStartAtSignIn, kMenuQuit };

struct App {
  HINSTANCE instance = nullptr;
  HWND hwnd = nullptr;
  std::wstring exe, webDir, dataDir;
  bool devtools = false;
  bool quitting = false;
  UINT taskbarCreated = 0;
  HBRUSH background = nullptr;

  ComPtr<ICoreWebView2Environment> env;
  ComPtr<ICoreWebView2Controller> controller;
  ComPtr<ICoreWebView2> webview;

  bool pageReady = false;
  std::vector<std::wstring> toPage;  // messages waiting for the page to be ready

  // The open tasks with a reminder, as last reported by the page. Nothing is
  // decided about reminders until the page has said.
  std::optional<std::vector<reminders::Task>> tasks;
};

App g;

// ---------------------------------------------------------------- page messages

void postToPage(const std::string& json) {
  std::wstring message = widen(json);
  if (g.webview && g.pageReady) g.webview->PostWebMessageAsJson(message.c_str());
  else g.toPage.push_back(std::move(message));
}

void sendNotificationStatus() {
  postToPage(std::string("{\"type\":\"notifications\",\"enabled\":") + (notify::enabled() ? "true" : "false") + "}");
}

// ---------------------------------------------------------------- reminders

// Show what has come due, take down notifications that no longer apply, and
// set a timer for the next. See reminders.h.
void refreshReminders() {
  if (!g.tasks || !g.hwnd) return;
  const int64_t now = nowMs();
  // A clock set back must not hide the reminders between then and now.
  const int64_t through = std::min(settings::shownThrough().value_or(now), now);
  const reminders::Plan plan = reminders::plan(*g.tasks, through, now);

  notify::removeAllExcept(reminders::current(*g.tasks, now));
  if (notify::enabled()) {
    for (const reminders::Task& t : plan.due) notify::showReminder(t.id, t.title, reminders::timeOf(t.reminder));
  }
  settings::setShownThrough(now);

  KillTimer(g.hwnd, kTimerReminders);
  if (plan.next) {
    int64_t wait = std::clamp<int64_t>(*plan.next - now, 1, kMaxTimerWait);
    SetTimer(g.hwnd, kTimerReminders, static_cast<UINT>(wait), nullptr);
  }
}

// ---------------------------------------------------------------- window

bool darkMode() {
  if (identity::kAlwaysLight) return false;
  DWORD light = 1, size = sizeof light;
  RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
               L"AppsUseLightTheme", RRF_RT_REG_DWORD, nullptr, &light, &size);
  return light == 0;
}

// The title bar and the colour behind the page follow Windows' light or dark
// setting, as the page itself does (prefers-color-scheme).
void applyTheme() {
  const bool dark = darkMode();
  BOOL useDark = dark;
  DwmSetWindowAttribute(g.hwnd, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &useDark, sizeof useDark);
  // The page's --bg colours, so that nothing flashes white while it loads.
  const COLORREF bg = dark ? RGB(0x16, 0x18, 0x1d) : RGB(0xe9, 0xed, 0xf4);
  if (g.background) DeleteObject(g.background);
  g.background = CreateSolidBrush(bg);
  if (auto c2 = query<ICoreWebView2Controller2>(g.controller.Get(), IID_ICoreWebView2Controller2)) {
    c2->put_DefaultBackgroundColor({255, GetRValue(bg), GetGValue(bg), GetBValue(bg)});
  }
  InvalidateRect(g.hwnd, nullptr, TRUE);
}

void resizeWebView() {
  if (!g.controller) return;
  RECT r;
  GetClientRect(g.hwnd, &r);
  g.controller->put_Bounds(r);
}

void savePlacement() {
  WINDOWPLACEMENT wp{sizeof wp};
  if (IsWindowVisible(g.hwnd) && GetWindowPlacement(g.hwnd, &wp)) settings::setWindowPlacement(wp);
}

void showWindow() {
  if (!IsWindowVisible(g.hwnd)) {
    if (auto wp = settings::windowPlacement()) {
      if (wp->showCmd == SW_SHOWMINIMIZED || wp->showCmd == SW_MINIMIZE) wp->showCmd = SW_SHOWNORMAL;
      SetWindowPlacement(g.hwnd, &*wp);  // also shows it
    } else {
      ShowWindow(g.hwnd, SW_SHOWNORMAL);
    }
  } else if (IsIconic(g.hwnd)) {
    ShowWindow(g.hwnd, SW_RESTORE);
  }
  SetForegroundWindow(g.hwnd);
  if (g.controller) {
    g.controller->put_IsVisible(TRUE);
    g.controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
  }
  // The user may have changed the notification settings meanwhile.
  if (g.pageReady) sendNotificationStatus();
}

// Closing the window leaves the app running in the notification area.
void hideWindow() {
  savePlacement();
  ShowWindow(g.hwnd, SW_HIDE);
  if (g.controller) g.controller->put_IsVisible(FALSE);
  if (!settings::toldAboutTray()) {
    settings::setToldAboutTray();
    notify::showMessage(L"Todo Alternative is still running",
                        L"It stays in the notification area to keep your tasks in sync and to remind you. "
                        L"To quit, right-click its icon there.");
  }
}

// ---------------------------------------------------------------- notification area

void addTrayIcon() {
  if (!identity::kTrayIcon) return;
  NOTIFYICONDATAW nid{sizeof nid};
  nid.hWnd = g.hwnd;
  nid.uID = kTrayId;
  nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP;
  nid.uCallbackMessage = WM_TRAY;
  LoadIconMetric(g.instance, MAKEINTRESOURCEW(IDI_APP), LIM_SMALL, &nid.hIcon);
  wcscpy_s(nid.szTip, kAppName);
  Shell_NotifyIconW(NIM_ADD, &nid);
  nid.uVersion = NOTIFYICON_VERSION_4;
  Shell_NotifyIconW(NIM_SETVERSION, &nid);
  if (nid.hIcon) DestroyIcon(nid.hIcon);
}

void removeTrayIcon() {
  NOTIFYICONDATAW nid{sizeof nid};
  nid.hWnd = g.hwnd;
  nid.uID = kTrayId;
  Shell_NotifyIconW(NIM_DELETE, &nid);
}

void quit();

void showTrayMenu(int x, int y) {
  HMENU menu = CreatePopupMenu();
  AppendMenuW(menu, MF_STRING, kMenuOpen, L"&Open Todo Alternative");
  AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
  AppendMenuW(menu, MF_STRING | (settings::startsAtSignIn() ? MF_CHECKED : 0), kMenuStartAtSignIn,
              L"&Start when I sign in");
  AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
  AppendMenuW(menu, MF_STRING, kMenuQuit, L"&Quit");
  SetMenuDefaultItem(menu, kMenuOpen, FALSE);
  // Without this the menu does not go away when the user clicks elsewhere.
  SetForegroundWindow(g.hwnd);
  UINT flags = TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON |
               (GetSystemMetrics(SM_MENUDROPALIGNMENT) ? TPM_RIGHTALIGN : TPM_LEFTALIGN);
  UINT cmd = TrackPopupMenuEx(menu, flags, x, y, g.hwnd, nullptr);
  DestroyMenu(menu);
  switch (cmd) {
    case kMenuOpen: showWindow(); break;
    case kMenuStartAtSignIn: settings::setStartsAtSignIn(!settings::startsAtSignIn(), g.exe); break;
    case kMenuQuit: quit(); break;
  }
}

// ---------------------------------------------------------------- quitting

void finishQuit() {
  KillTimer(g.hwnd, kTimerQuit);
  removeTrayIcon();
  if (g.controller) g.controller->Close();
  g.controller.Reset();
  g.webview.Reset();
  DestroyWindow(g.hwnd);
}

// Give the page a moment to finish writing its last changes, then go.
void quit() {
  if (g.quitting) return;
  g.quitting = true;
  savePlacement();
  if (g.webview && g.pageReady) {
    postToPage("{\"type\":\"flush\"}");
    SetTimer(g.hwnd, kTimerQuit, kQuitWait, nullptr);
  } else {
    finishQuit();
  }
}

// ---------------------------------------------------------------- notifications clicked

// args: what was clicked, as notify::showReminder describes.
void onActivation(const std::wstring& args) {
  size_t colon = args.find(L':');
  std::wstring action = args.substr(0, colon);
  std::string taskId = colon == std::wstring::npos ? "" : narrow(args.substr(colon + 1));
  if (action == L"open") {
    showWindow();
    if (!taskId.empty()) postToPage("{\"type\":\"open\",\"taskId\":" + json::quote(taskId) + "}");
  } else if (action == L"complete" || action == L"snooze") {
    if (!taskId.empty()) postToPage("{\"type\":\"" + narrow(action) + "\",\"taskId\":" + json::quote(taskId) + "}");
  } else {
    showWindow();
  }
}

// ---------------------------------------------------------------- the web view

bool isOurs(const wchar_t* uri) { return wcsncmp(uri, kOrigin, wcslen(kOrigin)) == 0; }

// Links leave the app for the user's own browser.
void openExternally(const wchar_t* uri) {
  if (_wcsnicmp(uri, L"https://", 8) == 0 || _wcsnicmp(uri, L"http://", 7) == 0 || _wcsnicmp(uri, L"mailto:", 7) == 0) {
    ShellExecuteW(nullptr, L"open", uri, nullptr, nullptr, SW_SHOWNORMAL);
  }
}

void onPageMessage(const std::string& text) {
  auto message = json::parse(text);
  if (!message) return;
  auto type = (*message)["type"].str().value_or("");
  if (type == "ready") {
    g.pageReady = true;
    sendNotificationStatus();
    for (const std::wstring& m : g.toPage) g.webview->PostWebMessageAsJson(m.c_str());
    g.toPage.clear();
  } else if (type == "reminders") {
    g.tasks = reminders::fromMessage(*message);
    refreshReminders();
  } else if (type == "flushed") {
    if (g.quitting) finishQuit();
  }
}

// The browser's own menu items that make no sense in an app, from `items`
// and from the submenus in it (Edge puts Share under "More tools"). A submenu
// left with nothing in it goes too. `ourLink`: the menu is for a link to one
// of the app's own pages (a task row is one), whose address means nothing
// outside the app, so it is not offered for copying. Returns how many items
// are left.
UINT32 trimMenuItems(ICoreWebView2ContextMenuItemCollection* items, bool ourLink) {
  static const wchar_t* const kDrop[] = {
      L"back", L"forward", L"reload", L"saveAs", L"print", L"createQrCode", L"share", L"webCapture",
      L"copyLinkToHighlight", L"openLinkInNewWindow", L"saveLinkAs", L"saveImageAs", L"saveMediaAs",
      L"copyImageLocation", L"inspectElement",
  };
  UINT32 count = 0;
  items->get_Count(&count);
  for (UINT32 i = count; i-- > 0;) {
    ComPtr<ICoreWebView2ContextMenuItem> item;
    if (FAILED(items->GetValueAtIndex(i, &item))) continue;
    CoString name;
    item->get_Name(name.put());
    bool drop = std::any_of(std::begin(kDrop), std::end(kDrop), [&](const wchar_t* d) { return wcscmp(d, name.get()) == 0; });
    if (wcscmp(name.get(), L"inspectElement") == 0 && g.devtools) drop = false;
    if (wcscmp(name.get(), L"copyLinkLocation") == 0 && ourLink) drop = true;
    COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND kind;
    if (!drop && SUCCEEDED(item->get_Kind(&kind)) && kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU) {
      ComPtr<ICoreWebView2ContextMenuItemCollection> children;
      if (SUCCEEDED(item->get_Children(&children)) && children) drop = trimMenuItems(children.Get(), ourLink) == 0;
    }
    if (drop) items->RemoveValueAtIndex(i);
  }
  // Separators left at either end, or two together, once items are gone.
  items->get_Count(&count);
  COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND previous = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR;
  for (UINT32 i = 0; i < count;) {
    ComPtr<ICoreWebView2ContextMenuItem> item;
    items->GetValueAtIndex(i, &item);
    COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND kind;
    item->get_Kind(&kind);
    if (kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR &&
        (previous == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR || i == count - 1)) {
      items->RemoveValueAtIndex(i);
      --count;
      continue;
    }
    previous = kind;
    ++i;
  }
  return count;
}

void trimContextMenu(ICoreWebView2ContextMenuRequestedEventArgs* args) {
  bool ourLink = false;
  ComPtr<ICoreWebView2ContextMenuTarget> target;
  BOOL hasLink = FALSE;
  if (SUCCEEDED(args->get_ContextMenuTarget(&target)) && target && SUCCEEDED(target->get_HasLinkUri(&hasLink)) &&
      hasLink) {
    CoString link;
    target->get_LinkUri(link.put());
    ourLink = isOurs(link.get());
  }
  ComPtr<ICoreWebView2ContextMenuItemCollection> items;
  if (FAILED(args->get_MenuItems(&items))) return;
  // An empty menu is not shown at all.
  if (trimMenuItems(items.Get(), ourLink) == 0) args->put_Handled(TRUE);
}

void configureWebView() {
  ComPtr<ICoreWebView2Settings> s;
  g.webview->get_Settings(&s);
  s->put_AreDevToolsEnabled(g.devtools);
  s->put_IsStatusBarEnabled(FALSE);
  s->put_IsZoomControlEnabled(TRUE);
  s->put_AreDefaultScriptDialogsEnabled(TRUE);  // confirm() before deleting a list
  s->put_IsWebMessageEnabled(TRUE);
  // F5, Ctrl+P, Ctrl+F and the like belong to a browser. Editing keys still work.
  if (auto s3 = query<ICoreWebView2Settings3>(s.Get(), IID_ICoreWebView2Settings3)) {
    s3->put_AreBrowserAcceleratorKeysEnabled(g.devtools);
  }
  // Storage credentials are typed into the sync dialog: no offers to save them.
  if (auto s4 = query<ICoreWebView2Settings4>(s.Get(), IID_ICoreWebView2Settings4)) {
    s4->put_IsPasswordAutosaveEnabled(FALSE);
    s4->put_IsGeneralAutofillEnabled(FALSE);
  }

  // The app's files, from disk. Nothing else may reach them (DENY).
  auto w3 = query<ICoreWebView2_3>(g.webview.Get(), IID_ICoreWebView2_3);
  w3->SetVirtualHostNameToFolderMapping(kHost, g.webDir.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY);

  EventRegistrationToken token;

  g.webview->add_WebMessageReceived(
      callback<ICoreWebView2WebMessageReceivedEventHandler>(
          IID_ICoreWebView2WebMessageReceivedEventHandler,
          [](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
            CoString source, json;
            args->get_Source(source.put());
            if (!isOurs(source.get())) return S_OK;
            if (SUCCEEDED(args->get_WebMessageAsJson(json.put()))) onPageMessage(narrow(json.get()));
            return S_OK;
          })
          .Get(),
      &token);

  // The app is one page; anything else opens in the user's browser.
  g.webview->add_NavigationStarting(
      callback<ICoreWebView2NavigationStartingEventHandler>(
          IID_ICoreWebView2NavigationStartingEventHandler,
          [](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
            CoString uri;
            args->get_Uri(uri.put());
            if (isOurs(uri.get())) {
              g.pageReady = false;  // a new page: wait for it to say it is ready
              return S_OK;
            }
            args->put_Cancel(TRUE);
            openExternally(uri.get());
            return S_OK;
          })
          .Get(),
      &token);

  g.webview->add_NewWindowRequested(
      callback<ICoreWebView2NewWindowRequestedEventHandler>(
          IID_ICoreWebView2NewWindowRequestedEventHandler,
          [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
            CoString uri;
            args->get_Uri(uri.put());
            args->put_Handled(TRUE);
            openExternally(uri.get());
            return S_OK;
          })
          .Get(),
      &token);

  g.webview->add_DocumentTitleChanged(
      callback<ICoreWebView2DocumentTitleChangedEventHandler>(
          IID_ICoreWebView2DocumentTitleChangedEventHandler,
          [](ICoreWebView2* sender, IUnknown*) -> HRESULT {
            CoString title;
            sender->get_DocumentTitle(title.put());
            SetWindowTextW(g.hwnd, *title.get() ? title.get() : kAppName);
            return S_OK;
          })
          .Get(),
      &token);

  // The page asks for nothing that needs a permission; refuse what a page
  // could ask for, rather than have WebView2 prompt.
  g.webview->add_PermissionRequested(
      callback<ICoreWebView2PermissionRequestedEventHandler>(
          IID_ICoreWebView2PermissionRequestedEventHandler,
          [](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* args) -> HRESULT {
            COREWEBVIEW2_PERMISSION_KIND kind;
            args->get_PermissionKind(&kind);
            if (kind != COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ) args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
            return S_OK;
          })
          .Get(),
      &token);

  if (auto w11 = query<ICoreWebView2_11>(g.webview.Get(), IID_ICoreWebView2_11)) {
    w11->add_ContextMenuRequested(
        callback<ICoreWebView2ContextMenuRequestedEventHandler>(
            IID_ICoreWebView2ContextMenuRequestedEventHandler,
            [](ICoreWebView2*, ICoreWebView2ContextMenuRequestedEventArgs* args) -> HRESULT {
              trimContextMenu(args);
              return S_OK;
            })
            .Get(),
        &token);
  }

  // If the page's process dies, start it again.
  g.webview->add_ProcessFailed(
      callback<ICoreWebView2ProcessFailedEventHandler>(
          IID_ICoreWebView2ProcessFailedEventHandler,
          [](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
            COREWEBVIEW2_PROCESS_FAILED_KIND kind;
            args->get_ProcessFailedKind(&kind);
            if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED ||
                kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE) {
              g.pageReady = false;
              g.webview->Reload();
            } else if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) {
              MessageBoxW(g.hwnd, L"The browser engine that shows Todo Alternative stopped. The app will now close; "
                                  L"open it again to carry on.", kAppName, MB_ICONERROR);
              g.quitting = true;
              finishQuit();
            }
            return S_OK;
          })
          .Get(),
      &token);
}

void noRuntime(HRESULT hr) {
  wchar_t text[512];
  swprintf(text, 512,
           L"Todo Alternative needs Microsoft's WebView2 Runtime, which is part of Windows 11 and is installed "
           L"on Windows 10 by Windows Update, but was not found (error 0x%08lX).\n\nOpen the page to download it?",
           static_cast<unsigned long>(hr));
  if (MessageBoxW(g.hwnd, text, kAppName, MB_ICONERROR | MB_YESNO) == IDYES) openExternally(kRuntimeDownload);
  g.quitting = true;
  finishQuit();
}

void createWebView() {
  HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(
      nullptr, g.dataDir.c_str(), nullptr,
      callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
          IID_ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,
          [](HRESULT result, ICoreWebView2Environment* env) -> HRESULT {
            if (FAILED(result) || !env) {
              noRuntime(result);
              return S_OK;
            }
            g.env = env;
            return env->CreateCoreWebView2Controller(
                g.hwnd,
                callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                    IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,
                    [](HRESULT result, ICoreWebView2Controller* controller) -> HRESULT {
                      if (FAILED(result) || !controller) {
                        noRuntime(result);
                        return S_OK;
                      }
                      if (g.quitting) {
                        controller->Close();
                        return S_OK;
                      }
                      g.controller = controller;
                      g.controller->get_CoreWebView2(&g.webview);
                      applyTheme();
                      resizeWebView();
                      g.controller->put_IsVisible(IsWindowVisible(g.hwnd) && !IsIconic(g.hwnd));
                      configureWebView();
                      g.webview->Navigate(kStartUrl);
                      if (GetForegroundWindow() == g.hwnd) g.controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                      return S_OK;
                    })
                    .Get());
          })
          .Get());
  if (FAILED(hr)) noRuntime(hr);
}

// ---------------------------------------------------------------- window procedure

LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  if (msg == g.taskbarCreated && msg != 0) {  // Explorer restarted: the icon must be added again
    addTrayIcon();
    return 0;
  }
  switch (msg) {
    case WM_SIZE:
      if (g.controller) {
        if (wp == SIZE_MINIMIZED) {
          g.controller->put_IsVisible(FALSE);
        } else {
          resizeWebView();
          if (IsWindowVisible(hwnd)) g.controller->put_IsVisible(TRUE);
        }
      }
      return 0;

    case WM_MOVE:
    case WM_MOVING:
      if (g.controller) g.controller->NotifyParentWindowPositionChanged();
      break;

    case WM_DPICHANGED: {
      const RECT* r = reinterpret_cast<const RECT*>(lp);
      SetWindowPos(hwnd, nullptr, r->left, r->top, r->right - r->left, r->bottom - r->top,
                   SWP_NOZORDER | SWP_NOACTIVATE);
      return 0;
    }

    case WM_SETFOCUS:
      if (g.controller) g.controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
      return 0;

    case WM_ERASEBKGND: {
      RECT r;
      GetClientRect(hwnd, &r);
      FillRect(reinterpret_cast<HDC>(wp), &r, g.background);
      return 1;
    }

    case WM_SETTINGCHANGE:
      if (lp && wcscmp(reinterpret_cast<const wchar_t*>(lp), L"ImmersiveColorSet") == 0) applyTheme();
      break;

    case WM_CLOSE:
      if (g.quitting) break;
      hideWindow();
      return 0;

    case WM_TRAY:
      switch (LOWORD(lp)) {
        case NIN_SELECT:
        case NIN_KEYSELECT:
          showWindow();
          break;
        case WM_CONTEXTMENU:
          showTrayMenu(GET_X_LPARAM(wp), GET_Y_LPARAM(wp));
          break;
      }
      return 0;

    case WM_COPYDATA: {
      auto* data = reinterpret_cast<const COPYDATASTRUCT*>(lp);
      if (data->dwData == kCopyDataShow) showWindow();
      else if (data->dwData == kCopyDataQuit) PostMessageW(hwnd, WM_QUIT_APP, 0, 0);
      return TRUE;
    }

    case WM_QUIT_APP:
      quit();
      return 0;

    case WM_ACTIVATION: {
      std::unique_ptr<std::wstring> args(reinterpret_cast<std::wstring*>(lp));
      onActivation(*args);
      return 0;
    }

    case WM_TIMER:
      if (wp == kTimerReminders) refreshReminders();
      else if (wp == kTimerQuit) finishQuit();
      return 0;

    // A reminder may have come due while the computer slept, or the clock moved.
    case WM_POWERBROADCAST:
      if (wp == PBT_APMRESUMEAUTOMATIC) refreshReminders();
      return TRUE;
    case WM_TIMECHANGE:
      refreshReminders();
      return 0;

    case WM_QUERYENDSESSION:
      return TRUE;
    case WM_ENDSESSION:
      if (wp) {
        savePlacement();
        removeTrayIcon();
      }
      return 0;

    case WM_DESTROY:
      PostQuitMessage(0);
      return 0;
  }
  return DefWindowProcW(hwnd, msg, wp, lp);
}

// ---------------------------------------------------------------- start

bool hasArg(int argc, wchar_t** argv, const wchar_t* name) {
  for (int i = 1; i < argc; ++i) {
    if (_wcsicmp(argv[i], name) == 0) return true;
  }
  return false;
}

// What follows the option `name`, or null.
const wchar_t* argAfter(int argc, wchar_t** argv, const wchar_t* name) {
  for (int i = 1; i + 1 < argc; ++i) {
    if (_wcsicmp(argv[i], name) == 0) return argv[i + 1];
  }
  return nullptr;
}

// The running copy's window, or null. Waits a little for it, as that copy may
// still be starting.
HWND runningWindow() {
  for (int tries = 0; tries < 50; ++tries) {
    if (HWND other = FindWindowW(kWindowClass, nullptr)) return other;
    Sleep(100);
  }
  return nullptr;
}

// --quit: see the top of this file for what it returns.
int quitRunningCopy() {
  HANDLE mutex = OpenMutexW(SYNCHRONIZE, FALSE, kInstanceMutex);
  if (!mutex) return GetLastError() == ERROR_FILE_NOT_FOUND ? 0 : 2;
  CloseHandle(mutex);  // held open, it would look like a running copy

  HWND other = runningWindow();
  if (!other) {
    // It may have been quitting already, and be gone by now.
    mutex = OpenMutexW(SYNCHRONIZE, FALSE, kInstanceMutex);
    if (!mutex) return 1;
    CloseHandle(mutex);
    return 2;
  }
  DWORD pid = 0;
  GetWindowThreadProcessId(other, &pid);
  HANDLE process = OpenProcess(SYNCHRONIZE, FALSE, pid);
  if (!process) return IsWindow(other) ? 2 : 1;
  COPYDATASTRUCT data{kCopyDataQuit, 0, nullptr};
  DWORD_PTR answer = 0;
  SendMessageTimeoutW(other, WM_COPYDATA, 0, reinterpret_cast<LPARAM>(&data), SMTO_ABORTIFHUNG, 5'000, &answer);
  const bool gone = WaitForSingleObject(process, kExitWait) == WAIT_OBJECT_0;
  CloseHandle(process);
  return gone ? 1 : 2;
}

std::wstring localAppData() {
  PWSTR path = nullptr;
  std::wstring out;
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &path))) out = path;
  CoTaskMemFree(path);
  return out;
}

}  // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
  int argc = 0;
  wchar_t** argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  const bool background = hasArg(argc, argv, L"--background");
  const bool byNotification = hasArg(argc, argv, L"-Embedding") || hasArg(argc, argv, L"/Embedding");
  g.devtools = hasArg(argc, argv, L"--devtools");
  if (hasArg(argc, argv, L"--unregister")) {
    notify::unregisterApp();
    settings::clear();
    return 0;
  }
  if (hasArg(argc, argv, L"--quit")) return quitRunningCopy();
  if (hasArg(argc, argv, L"--shortcut")) {
    const wchar_t* path = argAfter(argc, argv, L"--shortcut");
    return path && notify::writeShortcut(path, exePath()) ? 0 : 1;
  }
  LocalFree(argv);

  // One copy at a time: a second one shows the first and goes.
  HANDLE mutex = CreateMutexW(nullptr, FALSE, kInstanceMutex);
  if (GetLastError() == ERROR_ALREADY_EXISTS) {
    if (!background && !byNotification) {
      if (HWND other = runningWindow()) {
        DWORD pid = 0;
        GetWindowThreadProcessId(other, &pid);
        AllowSetForegroundWindow(pid);
        COPYDATASTRUCT data{kCopyDataShow, 0, nullptr};
        SendMessageW(other, WM_COPYDATA, 0, reinterpret_cast<LPARAM>(&data));
      }
    }
    return 0;
  }

  if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return 1;

  g.instance = instance;
  g.exe = exePath();
  g.webDir = dirName(g.exe) + L"\\web";
  const std::wstring appData = localAppData();
  if (appData.empty() || GetFileAttributesW((g.webDir + L"\\index.html").c_str()) == INVALID_FILE_ATTRIBUTES) {
    MessageBoxW(nullptr, (L"The app's files were not found in " + g.webDir + L". Install Todo Alternative again.").c_str(),
                kAppName, MB_ICONERROR);
    return 1;
  }
  // The WebView keeps its data, the user's tasks included, here. Removing the
  // program does not remove it.
  g.dataDir = appData + identity::kDataFolder;

  notify::registerApp(g.exe, g.webDir + L"\\icons\\icon-192.png");
  // Calls come in on this thread, through its message loop; handle them from
  // the loop rather than inside the call.
  notify::startActivator([](const std::wstring& args) {
    PostMessageW(g.hwnd, WM_ACTIVATION, 0, reinterpret_cast<LPARAM>(new std::wstring(args)));
  });

  g.taskbarCreated = RegisterWindowMessageW(L"TaskbarCreated");
  g.background = CreateSolidBrush(darkMode() ? RGB(0x16, 0x18, 0x1d) : RGB(0xe9, 0xed, 0xf4));

  WNDCLASSEXW wc{sizeof wc};
  wc.lpfnWndProc = windowProc;
  wc.hInstance = instance;
  wc.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(IDI_APP));
  wc.hIconSm = static_cast<HICON>(LoadImageW(instance, MAKEINTRESOURCEW(IDI_APP), IMAGE_ICON,
                                             GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), 0));
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.lpszClassName = kWindowClass;
  RegisterClassExW(&wc);

  // A first size suited to the three panes side by side; afterwards, where
  // the user left it.
  const UINT dpi = GetDpiForSystem();
  g.hwnd = CreateWindowExW(0, kWindowClass, kAppName, WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT,
                           MulDiv(1200, dpi, 96), MulDiv(800, dpi, 96), nullptr, nullptr, instance, nullptr);
  if (!g.hwnd) return 1;
  applyTheme();
  addTrayIcon();
  if (!background && !byNotification) showWindow();

  createWebView();

  MSG msg;
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }

  notify::stopActivator();
  if (g.background) DeleteObject(g.background);
  CoUninitialize();
  CloseHandle(mutex);
  return 0;
}
