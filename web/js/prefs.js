// Settings for how this device shows things (not task data, so not part of
// the store, and they will not sync).

const KEY = 'todo-alternative.prefs';

export function loadPrefs() {
  let values = {};
  try { values = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* unreadable: use defaults */ }
  return {
    get: (name) => values[name],
    set(name, value) {
      values[name] = value;
      try { localStorage.setItem(KEY, JSON.stringify(values)); } catch { /* storage unavailable */ }
    },
  };
}
