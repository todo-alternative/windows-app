// Small DOM helpers. The UI is plain DOM: each part of the page is built once
// and then patched in place when the data changes.

export const $ = (id) => document.getElementById(id);

// h('li', { class: 'task', onclick: fn }, child, 'text', ...)
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (name === 'class') el.className = value;
    else if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if (name in el && typeof value !== 'string') el[name] = value;
    else el.setAttribute(name, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const keyed = new WeakMap();

// Make `parent`'s children match `items`, reusing the element for each key so
// focus, scroll position and transitions survive an update.
//   key(item) -> string    create(item) -> Element    update(el, item)
export function syncList(parent, items, { key, create, update }) {
  const old = keyed.get(parent) ?? new Map();
  const next = new Map();
  for (const item of items) {
    const k = key(item);
    next.set(k, old.get(k) ?? create(item));
  }
  for (const [k, el] of old) if (!next.has(k)) el.remove();
  let at = parent.firstChild;
  for (const item of items) {
    const el = next.get(key(item));
    update(el, item);
    if (el === at) at = at.nextSibling;
    else parent.insertBefore(el, at);
  }
  keyed.set(parent, next);
}

// Set a form control's value, unless the user is typing in it.
export function setValue(el, value, { force = false } = {}) {
  if ((force || document.activeElement !== el) && el.value !== value) el.value = value;
}

export function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

// Grow a textarea to fit its text.
export function autoGrow(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = `${textarea.scrollHeight}px`;
}
