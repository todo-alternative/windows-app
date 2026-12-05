// COM helpers for WebView2's interfaces.
//
// WebView2.h gives each interface's id as a constant (IID_ICoreWebView2 and
// so on) rather than attached to the type, so the usual __uuidof and WRL's
// Callback<> are not used for them; these take the id instead.
#pragma once

#include <windows.h>
#include <wrl/client.h>

#include <functional>
#include <utility>

using Microsoft::WRL::ComPtr;

// `from` as interface T, or null.
template <typename T>
ComPtr<T> query(IUnknown* from, REFIID iid) {
  ComPtr<T> out;
  if (from) from->QueryInterface(iid, reinterpret_cast<void**>(out.GetAddressOf()));
  return out;
}

// An object implementing a one-method handler interface I (an event or
// completion handler) by calling a std::function.
template <typename I, typename Sig = decltype(&I::Invoke)>
class Handler;

template <typename I, typename C, typename... A>
class Handler<I, HRESULT (STDMETHODCALLTYPE C::*)(A...)> final : public I {
 public:
  Handler(REFIID iid, std::function<HRESULT(A...)> fn) : iid_(iid), fn_(std::move(fn)) {}

  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** out) override {
    if (riid == IID_IUnknown || riid == iid_) {
      *out = static_cast<I*>(this);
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
  HRESULT STDMETHODCALLTYPE Invoke(A... args) override { return fn_(args...); }

 private:
  IID iid_;
  std::function<HRESULT(A...)> fn_;
  LONG refs_ = 1;
};

// callback<ICoreWebView2NavigationStartingEventHandler>(IID_..., [](...) { ... })
template <typename I, typename F>
ComPtr<I> callback(REFIID iid, F&& fn) {
  ComPtr<I> p;
  p.Attach(new Handler<I>(iid, std::forward<F>(fn)));
  return p;
}

// A string the callee allocated with CoTaskMemAlloc, freed when this goes.
class CoString {
 public:
  CoString() = default;
  CoString(const CoString&) = delete;
  CoString& operator=(const CoString&) = delete;
  ~CoString() { CoTaskMemFree(p_); }
  LPWSTR* put() { return &p_; }
  const wchar_t* get() const { return p_ ? p_ : L""; }

 private:
  LPWSTR p_ = nullptr;
};
