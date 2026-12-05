#include "settings.h"

namespace settings {

namespace {

const wchar_t kKey[] = L"Software\\Todo Alternative";
const wchar_t kRunKey[] = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const wchar_t kRunValue[] = L"Todo Alternative";

bool read(const wchar_t* key, const wchar_t* name, DWORD flags, void* data, DWORD size) {
  DWORD got = size;
  return RegGetValueW(HKEY_CURRENT_USER, key, name, flags, nullptr, data, &got) == ERROR_SUCCESS && got == size;
}

void write(const wchar_t* key, const wchar_t* name, DWORD type, const void* data, DWORD size) {
  RegSetKeyValueW(HKEY_CURRENT_USER, key, name, type, data, size);
}

}  // namespace

std::optional<WINDOWPLACEMENT> windowPlacement() {
  WINDOWPLACEMENT wp{};
  if (!read(kKey, L"WindowPlacement", RRF_RT_REG_BINARY, &wp, sizeof wp) || wp.length != sizeof wp) return std::nullopt;
  return wp;
}

void setWindowPlacement(const WINDOWPLACEMENT& placement) {
  write(kKey, L"WindowPlacement", REG_BINARY, &placement, sizeof placement);
}

std::optional<int64_t> shownThrough() {
  int64_t ms = 0;
  if (!read(kKey, L"RemindersShownThrough", RRF_RT_REG_QWORD, &ms, sizeof ms)) return std::nullopt;
  return ms;
}

void setShownThrough(int64_t ms) { write(kKey, L"RemindersShownThrough", REG_QWORD, &ms, sizeof ms); }

bool toldAboutTray() {
  DWORD v = 0;
  return read(kKey, L"ToldAboutTray", RRF_RT_REG_DWORD, &v, sizeof v) && v;
}

void setToldAboutTray() {
  DWORD v = 1;
  write(kKey, L"ToldAboutTray", REG_DWORD, &v, sizeof v);
}

bool startsAtSignIn() {
  DWORD size = 0;
  return RegGetValueW(HKEY_CURRENT_USER, kRunKey, kRunValue, RRF_RT_REG_SZ, nullptr, nullptr, &size) == ERROR_SUCCESS;
}

void setStartsAtSignIn(bool on, const std::wstring& exePath) {
  if (on) {
    std::wstring command = L"\"" + exePath + L"\" --background";
    write(kRunKey, kRunValue, REG_SZ, command.c_str(), static_cast<DWORD>((command.size() + 1) * sizeof(wchar_t)));
  } else {
    RegDeleteKeyValueW(HKEY_CURRENT_USER, kRunKey, kRunValue);
  }
}

void clear() {
  RegDeleteKeyValueW(HKEY_CURRENT_USER, kRunKey, kRunValue);
  RegDeleteTreeW(HKEY_CURRENT_USER, kKey);
  RegDeleteKeyW(HKEY_CURRENT_USER, kKey);
}

}  // namespace settings
