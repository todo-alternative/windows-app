#include "notify.h"

#include <notificationactivationcallback.h>
#include <propsys.h>
#include <roapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <windows.data.xml.dom.h>
#include <windows.ui.notifications.h>
#include <wrl/client.h>
#include <wrl/wrappers/corewrappers.h>

#include "util.h"

using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Wrappers::HString;
using Microsoft::WRL::Wrappers::HStringReference;
namespace dom = ABI::Windows::Data::Xml::Dom;
namespace toast = ABI::Windows::UI::Notifications;

namespace notify {

const wchar_t kAppId[] = L"com.todoalternative.app";

namespace {

// The toast activator's class id. Never change it: it is in the registry of
// everyone who has run the app.
// {BB2F3041-C107-4CA4-BA9C-86A2913DF6CC}
const CLSID kActivatorClsid = {0xbb2f3041, 0xc107, 0x4ca4, {0xba, 0x9c, 0x86, 0xa2, 0x91, 0x3d, 0xf6, 0xcc}};
const wchar_t kActivatorClsidString[] = L"{BB2F3041-C107-4CA4-BA9C-86A2913DF6CC}";

const wchar_t kGroup[] = L"reminders";

// Windows limits a notification's tag to 64 characters.
constexpr size_t kMaxTag = 64;

// A shortcut's System.AppUserModel.ID and .ToastActivatorCLSID.
const PROPERTYKEY kShortcutAppId = {{0x9f4c2855, 0x9f79, 0x4b39, {0xa8, 0xd0, 0xe1, 0xd4, 0x2d, 0xe1, 0xd5, 0xf3}}, 5};
const PROPERTYKEY kShortcutActivator = {{0x9f4c2855, 0x9f79, 0x4b39, {0xa8, 0xd0, 0xe1, 0xd4, 0x2d, 0xe1, 0xd5, 0xf3}}, 26};

std::wstring appIdKey() { return std::wstring(L"Software\\Classes\\AppUserModelId\\") + kAppId; }
std::wstring clsidKey() { return std::wstring(L"Software\\Classes\\CLSID\\") + kActivatorClsidString; }

void setString(const std::wstring& key, const wchar_t* name, const std::wstring& value) {
  RegSetKeyValueW(HKEY_CURRENT_USER, key.c_str(), name, REG_SZ, value.c_str(),
                  static_cast<DWORD>((value.size() + 1) * sizeof(wchar_t)));
}

std::wstring xmlEscape(const std::wstring& s) {
  std::wstring out;
  for (wchar_t c : s) {
    switch (c) {
      case L'&': out += L"&amp;"; break;
      case L'<': out += L"&lt;"; break;
      case L'>': out += L"&gt;"; break;
      case L'"': out += L"&quot;"; break;
      case L'\'': out += L"&apos;"; break;
      default:
        // Characters XML does not allow at all.
        if (c < 0x20 && c != L'\t' && c != L'\n' && c != L'\r') out += L' ';
        else out += c;
    }
  }
  return out;
}

FILETIME fileTimeOf(int64_t ms) {
  ULARGE_INTEGER t;
  t.QuadPart = static_cast<ULONGLONG>(ms) * 10000 + 116444736000000000ULL;
  FILETIME ft;
  ft.dwLowDateTime = t.LowPart;
  ft.dwHighDateTime = t.HighPart;
  return ft;
}

// "15:00", or "05/12/2026 15:00" if not today, in the user's own formats.
std::wstring formatWhen(int64_t ms) {
  FILETIME ft = fileTimeOf(ms);
  SYSTEMTIME utc, local, nowLocal;
  FileTimeToSystemTime(&ft, &utc);
  SystemTimeToTzSpecificLocalTime(nullptr, &utc, &local);
  GetLocalTime(&nowLocal);
  wchar_t time[64] = L"", date[64] = L"";
  GetTimeFormatEx(LOCALE_NAME_USER_DEFAULT, TIME_NOSECONDS, &local, nullptr, time, 64);
  if (local.wYear == nowLocal.wYear && local.wMonth == nowLocal.wMonth && local.wDay == nowLocal.wDay) return time;
  GetDateFormatEx(LOCALE_NAME_USER_DEFAULT, DATE_SHORTDATE, &local, nullptr, date, 64, nullptr);
  return std::wstring(date) + L" " + time;
}

// ISO 8601 in UTC, for the notification's own timestamp.
std::wstring isoTime(int64_t ms) {
  FILETIME ft = fileTimeOf(ms);
  SYSTEMTIME st;
  FileTimeToSystemTime(&ft, &st);
  wchar_t buf[32];
  swprintf(buf, 32, L"%04u-%02u-%02uT%02u:%02u:%02uZ", st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond);
  return buf;
}

ComPtr<toast::IToastNotificationManagerStatics> manager() {
  ComPtr<toast::IToastNotificationManagerStatics> statics;
  RoGetActivationFactory(HStringReference(RuntimeClass_Windows_UI_Notifications_ToastNotificationManager).Get(),
                         IID_PPV_ARGS(&statics));
  return statics;
}

ComPtr<toast::IToastNotifier> notifier() {
  ComPtr<toast::IToastNotifier> n;
  if (auto m = manager()) m->CreateToastNotifierWithId(HStringReference(kAppId).Get(), &n);
  return n;
}

ComPtr<toast::IToastNotificationHistory> history() {
  ComPtr<toast::IToastNotificationManagerStatics2> statics;
  RoGetActivationFactory(HStringReference(RuntimeClass_Windows_UI_Notifications_ToastNotificationManager).Get(),
                         IID_PPV_ARGS(&statics));
  ComPtr<toast::IToastNotificationHistory> h;
  if (statics) statics->get_History(&h);
  return h;
}

bool show(const std::wstring& xml, const std::wstring& tag) {
  ComPtr<IInspectable> inspectable;
  if (FAILED(RoActivateInstance(HStringReference(RuntimeClass_Windows_Data_Xml_Dom_XmlDocument).Get(), &inspectable))) return false;
  ComPtr<dom::IXmlDocumentIO> io;
  ComPtr<dom::IXmlDocument> doc;
  if (FAILED(inspectable.As(&io)) || FAILED(inspectable.As(&doc))) return false;
  HString text;
  text.Set(xml.c_str(), static_cast<unsigned>(xml.size()));
  if (FAILED(io->LoadXml(text.Get()))) return false;

  ComPtr<toast::IToastNotificationFactory> factory;
  if (FAILED(RoGetActivationFactory(HStringReference(RuntimeClass_Windows_UI_Notifications_ToastNotification).Get(),
                                    IID_PPV_ARGS(&factory)))) return false;
  ComPtr<toast::IToastNotification> notification;
  if (FAILED(factory->CreateToastNotification(doc.Get(), &notification))) return false;
  if (!tag.empty()) {
    ComPtr<toast::IToastNotification2> tagged;
    if (SUCCEEDED(notification.As(&tagged))) {
      HString t;
      t.Set(tag.c_str(), static_cast<unsigned>(tag.size()));
      tagged->put_Tag(t.Get());
      tagged->put_Group(HStringReference(kGroup).Get());
    }
  }
  auto n = notifier();
  return n && SUCCEEDED(n->Show(notification.Get()));
}

// ---- the activator: a COM class that Windows calls when a notification is clicked.

std::function<void(const std::wstring&)> g_onActivate;
DWORD g_registration = 0;

class Activator final : public INotificationActivationCallback {
 public:
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** out) override {
    if (riid == IID_IUnknown || riid == __uuidof(INotificationActivationCallback)) {
      *out = static_cast<INotificationActivationCallback*>(this);
      AddRef();
      return S_OK;
    }
    *out = nullptr;
    return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&refs_); }
  ULONG STDMETHODCALLTYPE Release() override {
    ULONG n = InterlockedDecrement(&refs_);
    if (n == 0) delete this;
    return n;
  }
  HRESULT STDMETHODCALLTYPE Activate(LPCWSTR, LPCWSTR args, const NOTIFICATION_USER_INPUT_DATA*, ULONG) override {
    if (g_onActivate) g_onActivate(args ? args : L"");
    return S_OK;
  }

 private:
  LONG refs_ = 1;
};

class Factory final : public IClassFactory {
 public:
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** out) override {
    if (riid == IID_IUnknown || riid == IID_IClassFactory) {
      *out = static_cast<IClassFactory*>(this);
      AddRef();
      return S_OK;
    }
    *out = nullptr;
    return E_NOINTERFACE;
  }
  // The one factory lives as long as the program.
  ULONG STDMETHODCALLTYPE AddRef() override { return 2; }
  ULONG STDMETHODCALLTYPE Release() override { return 1; }
  HRESULT STDMETHODCALLTYPE CreateInstance(IUnknown* outer, REFIID riid, void** out) override {
    *out = nullptr;
    if (outer) return CLASS_E_NOAGGREGATION;
    auto* activator = new Activator();
    HRESULT hr = activator->QueryInterface(riid, out);
    activator->Release();
    return hr;
  }
  HRESULT STDMETHODCALLTYPE LockServer(BOOL) override { return S_OK; }
};

Factory g_factory;

}  // namespace

void registerApp(const std::wstring& exe, const std::wstring& iconPath) {
  setString(appIdKey(), L"DisplayName", L"Todo Alternative");
  setString(appIdKey(), L"IconUri", iconPath);
  setString(appIdKey(), L"CustomActivator", kActivatorClsidString);
  setString(clsidKey(), nullptr, L"Todo Alternative notifications");
  setString(clsidKey() + L"\\LocalServer32", nullptr, L"\"" + exe + L"\"");
  SetCurrentProcessExplicitAppUserModelID(kAppId);
}

void unregisterApp() {
  RegDeleteTreeW(HKEY_CURRENT_USER, appIdKey().c_str());
  RegDeleteKeyW(HKEY_CURRENT_USER, appIdKey().c_str());
  RegDeleteTreeW(HKEY_CURRENT_USER, clsidKey().c_str());
  RegDeleteKeyW(HKEY_CURRENT_USER, clsidKey().c_str());
}

bool writeShortcut(const std::wstring& path, const std::wstring& exe) {
  if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return false;
  bool saved = false;
  {
    ComPtr<IShellLinkW> link;
    ComPtr<IPropertyStore> properties;
    ComPtr<IPersistFile> file;
    if (SUCCEEDED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&link)))) {
      link->SetPath(exe.c_str());
      link->SetWorkingDirectory(dirName(exe).c_str());
      link->SetIconLocation(exe.c_str(), 0);
      if (SUCCEEDED(link.As(&properties))) {
        // The store copies the values, so they need no freeing here.
        PROPVARIANT id{};
        id.vt = VT_LPWSTR;
        id.pwszVal = const_cast<wchar_t*>(kAppId);
        properties->SetValue(kShortcutAppId, id);
        CLSID clsid = kActivatorClsid;
        PROPVARIANT activator{};
        activator.vt = VT_CLSID;
        activator.puuid = &clsid;
        properties->SetValue(kShortcutActivator, activator);
        properties->Commit();
      }
      saved = SUCCEEDED(link.As(&file)) && SUCCEEDED(file->Save(path.c_str(), TRUE));
    }
  }
  CoUninitialize();
  return saved;
}

bool startActivator(std::function<void(const std::wstring&)> onActivate) {
  g_onActivate = std::move(onActivate);
  return SUCCEEDED(CoRegisterClassObject(kActivatorClsid, &g_factory, CLSCTX_LOCAL_SERVER, REGCLS_MULTIPLEUSE,
                                         &g_registration));
}

void stopActivator() {
  if (g_registration) CoRevokeClassObject(g_registration);
  g_registration = 0;
  g_onActivate = nullptr;
}

bool enabled() {
  auto n = notifier();
  if (!n) return false;
  toast::NotificationSetting setting;
  if (FAILED(n->get_Setting(&setting))) return true;  // cannot tell: assume so
  return setting == toast::NotificationSetting_Enabled;
}

bool showReminder(const std::string& taskId, const std::string& title, int64_t reminderTime) {
  std::wstring id = xmlEscape(widen(taskId));
  std::wstring name = title.empty() ? L"Untitled task" : widen(title);
  std::wstring xml =
      L"<toast scenario=\"reminder\" launch=\"open:" + id + L"\" displayTimestamp=\"" + isoTime(reminderTime) + L"\">"
      L"<visual><binding template=\"ToastGeneric\">"
      L"<text hint-maxLines=\"2\">" + xmlEscape(name) + L"</text>"
      L"<text>Reminder \x00B7 " + xmlEscape(formatWhen(reminderTime)) + L"</text>"
      L"</binding></visual>"
      L"<actions>"
      L"<action content=\"Complete\" arguments=\"complete:" + id + L"\" activationType=\"foreground\"/>"
      L"<action content=\"Snooze 1 hour\" arguments=\"snooze:" + id + L"\" activationType=\"foreground\"/>"
      L"</actions>"
      L"</toast>";
  std::wstring tag = widen(taskId);
  return show(xml, tag.size() <= kMaxTag ? tag : L"");
}

bool showMessage(const std::wstring& title, const std::wstring& text) {
  std::wstring xml =
      L"<toast launch=\"show\"><visual><binding template=\"ToastGeneric\">"
      L"<text>" + xmlEscape(title) + L"</text><text>" + xmlEscape(text) + L"</text>"
      L"</binding></visual></toast>";
  return show(xml, L"");
}

void removeAllExcept(const std::set<std::string>& keep) {
  auto h = history();
  ComPtr<toast::IToastNotificationHistory2> h2;
  if (!h || FAILED(h.As(&h2))) return;
  ComPtr<ABI::Windows::Foundation::Collections::IVectorView<toast::ToastNotification*>> shown;
  if (FAILED(h2->GetHistoryWithId(HStringReference(kAppId).Get(), &shown)) || !shown) return;
  unsigned count = 0;
  shown->get_Size(&count);
  for (unsigned i = 0; i < count; ++i) {
    ComPtr<toast::IToastNotification> n;
    ComPtr<toast::IToastNotification2> n2;
    if (FAILED(shown->GetAt(i, &n)) || FAILED(n.As(&n2))) continue;
    HString group, tag;
    n2->get_Group(group.GetAddressOf());
    n2->get_Tag(tag.GetAddressOf());
    unsigned len = 0;
    const wchar_t* g = WindowsGetStringRawBuffer(group.Get(), &len);
    if (std::wstring(g, len) != kGroup) continue;
    const wchar_t* t = WindowsGetStringRawBuffer(tag.Get(), &len);
    std::wstring taskTag(t, len);
    if (!keep.count(narrow(taskTag))) h->RemoveGroupedTagWithId(tag.Get(), HStringReference(kGroup).Get(), HStringReference(kAppId).Get());
  }
}

}  // namespace notify
