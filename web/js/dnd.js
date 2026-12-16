// Drag and drop: tasks can be dragged to reorder them or onto a list in the
// sidebar, and lists and groups of lists can be dragged to arrange them.
//
// With a mouse this is the browser's own drag and drop. Touch screens mostly
// do not start that, and a long press brings up the browser's menu instead,
// so a touch is handled here: hold a row, then drag it (as the Android app
// does). Both end in the same place: a drop zone says what a row under the
// pointer would take (`over`), and does it (`drop`).

export const TASK_TYPE = 'application/x-todo-alternative-task';
export const LIST_TYPE = 'application/x-todo-alternative-list';
export const GROUP_TYPE = 'application/x-todo-alternative-group';
const TYPES = [TASK_TYPE, LIST_TYPE, GROUP_TYPE];

// Whether a point is over the top or the bottom half of an element.
export function dropSide(clientY, el) {
  const rect = el.getBoundingClientRect();
  return clientY < rect.top + rect.height / 2 ? 'before' : 'after';
}

// For an element that takes drops into it as well: the edges are before and
// after it, and the middle is into it.
export function dropThird(clientY, el) {
  const rect = el.getBoundingClientRect();
  const at = (clientY - rect.top) / rect.height;
  return at < 0.3 ? 'before' : at > 0.7 ? 'after' : 'into';
}

const MARKS = ['drop-before', 'drop-after', 'drop-into'];

function clearDropMarks() {
  for (const el of document.querySelectorAll('.drop-before, .drop-after, .drop-into')) el.classList.remove(...MARKS);
}

function markDrop(li, side) {
  if (li.classList.contains(`drop-${side}`)) return;
  clearDropMarks();
  li.classList.add(`drop-${side}`);
}

// ---- drop zones

// A zone is a list whose rows (li[data-id]) take drops:
//   over(type, li, clientY) -> 'before', 'after' or 'into', or null for no drop there
//   drop(type, id, li, side)
const zones = [];

const rowIn = (el, target) => {
  const li = target?.closest?.('li[data-id]');
  return li && el.contains(li) ? li : null;
};

export function dropZone(el, { over, drop }) {
  zones.push({ el, over, drop });
  const target = (e) => {
    const type = TYPES.find((t) => e.dataTransfer?.types.includes(t));
    const li = rowIn(el, e.target);
    const side = type && li ? over(type, li, e.clientY) : null;
    return side && { type, li, side };
  };
  el.addEventListener('dragover', (e) => {
    const t = target(e);
    if (!t) return;
    e.preventDefault();
    markDrop(t.li, t.side);
  });
  el.addEventListener('dragleave', (e) => {
    if (!el.contains(e.relatedTarget)) clearDropMarks();
  });
  el.addEventListener('drop', (e) => {
    const t = target(e);
    clearDropMarks();
    if (!t) return;
    e.preventDefault();
    drop(t.type, e.dataTransfer.getData(t.type), t.li, t.side);
  });
}

// Where a touch drag would drop, at a point on the screen.
function touchTarget(type, x, y) {
  const hit = document.elementFromPoint(x, y);
  for (const zone of zones) {
    const li = rowIn(zone.el, hit);
    const side = li && zone.over(type, li, y);
    if (side) return { zone, li, side };
  }
  return null;
}

// ---- drag sources

// The rows of `el` that canDrag(li) allows can be dragged, as typeOf(li).
export function dragSource(el, typeOf, canDrag) {
  el.addEventListener('dragstart', (e) => {
    const li = rowIn(el, e.target);
    if (!li) return;
    // A browser that starts its own drag from a long press: the touch drag
    // below has that press.
    if (press) { e.preventDefault(); return; }
    e.dataTransfer.setData(typeOf(li), li.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
    li.classList.add('dragging');
  });
  el.addEventListener('dragend', () => {
    clearDropMarks();
    el.querySelector('.dragging')?.classList.remove('dragging');
  });
  // Chrome on Android starts a drag of its own from a long press on a
  // draggable row, and from then on the list scrolls under a row that stays
  // put. So a row is draggable by the browser only for a mouse.
  el.addEventListener('pointerdown', (e) => {
    const li = rowIn(el, e.target);
    if (li) li.draggable = e.pointerType === 'mouse' && canDrag(li);
  }, { capture: true });
  // The browser decides when a touch starts whether the page may stop it
  // scrolling, by whether there is a listener that could. A listener added
  // once the touch has started (as startPress does) is too late, so this
  // one is here from the start; it does nothing itself.
  el.addEventListener('touchmove', () => {}, { passive: false });
  el.addEventListener('touchstart', (e) => {
    if (press) { if (!press.lifted) endPress(); return; }
    const li = rowIn(el, e.target);
    if (e.touches.length !== 1 || !li || !canDrag(li) || e.target.closest('input, textarea')) return;
    startPress(typeOf(li), li, e.target, e.touches[0]);
  }, { passive: true });
  // Holding a row brings up the browser's menu (as a right click would).
  el.addEventListener('contextmenu', (e) => {
    if (press && rowIn(el, e.target) === press.li) e.preventDefault();
  });
}

// ---- touch

const HOLD_MS = 400;     // how long to hold a row before it can be dragged
const SLOP_PX = 10;      // moving further than this first is scrolling, not holding
const EDGE_PX = 48;      // near the edge of a scrolling list, it scrolls
const MAX_SCROLL_PX = 14;

// The one touch that is holding or dragging a row.
let press = null;

function startPress(type, li, target, touch) {
  // Touch events go on to the element first touched even if it leaves the
  // page (the list may be drawn again under the finger), so listen there.
  const onMove = (e) => movePress(e);
  const onEnd = (e) => endPress(e);
  target.addEventListener('touchmove', onMove, { passive: false });
  target.addEventListener('touchend', onEnd);
  target.addEventListener('touchcancel', onEnd);
  press = {
    type, li, id: li.dataset.id, touchId: touch.identifier,
    x: touch.clientX, y: touch.clientY,
    lifted: false, ghost: null, target: null, frame: 0,
    timer: setTimeout(lift, HOLD_MS),
    unlisten() {
      target.removeEventListener('touchmove', onMove);
      target.removeEventListener('touchend', onEnd);
      target.removeEventListener('touchcancel', onEnd);
    },
  };
}

function lift() {
  const p = press;
  p.lifted = true;
  const rect = p.li.getBoundingClientRect();
  p.dx = p.x - rect.left;
  p.dy = p.y - rect.top;
  // A copy of the row follows the finger; the row itself stays, faded.
  p.ghost = p.li.cloneNode(true);
  p.ghost.removeAttribute('data-id');
  p.ghost.classList.remove('selected', ...MARKS);
  p.ghost.classList.add('drag-ghost');
  p.ghost.setAttribute('aria-hidden', 'true');
  p.ghost.style.width = `${rect.width}px`;
  document.body.append(p.ghost);
  p.li.classList.add('dragging');
  document.body.classList.add('touch-dragging');
  p.scroller = scrollParent(p.li);
  navigator.vibrate?.(10);
  follow();
  p.frame = requestAnimationFrame(autoScroll);
}

const touchOf = (e) => [...e.changedTouches].find((t) => t.identifier === press.touchId);

function movePress(e) {
  const t = touchOf(e);
  if (!t) return;
  if (!press.lifted) {
    // The page has started scrolling, or the finger is on its way somewhere.
    if (!e.cancelable || Math.hypot(t.clientX - press.x, t.clientY - press.y) > SLOP_PX) endPress();
    return;
  }
  e.preventDefault();
  press.x = t.clientX;
  press.y = t.clientY;
  follow();
}

// Put the copy under the finger and mark where it would go.
function follow() {
  const p = press;
  p.ghost.style.transform = `translate(${p.x - p.dx}px, ${p.y - p.dy}px)`;
  p.target = touchTarget(p.type, p.x, p.y);
  if (p.target) markDrop(p.target.li, p.target.side);
  else clearDropMarks();
}

function autoScroll() {
  const p = press;
  const el = p.scroller;
  if (el) {
    const rect = el.getBoundingClientRect();
    const by = p.y < rect.top + EDGE_PX ? -(rect.top + EDGE_PX - p.y)
      : p.y > rect.bottom - EDGE_PX ? p.y - (rect.bottom - EDGE_PX) : 0;
    if (by) {
      const before = el.scrollTop;
      el.scrollTop += Math.max(-MAX_SCROLL_PX, Math.min(MAX_SCROLL_PX, Math.round(by / 3)));
      if (el.scrollTop !== before) follow();
    }
  }
  p.frame = requestAnimationFrame(autoScroll);
}

function scrollParent(el) {
  for (let at = el.parentElement; at; at = at.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at;
  }
  return null;
}

// The touch ended (e) or stopped counting as a press (no e).
function endPress(e) {
  const p = press;
  if (!p || (e && !touchOf(e))) return;
  press = null;
  clearTimeout(p.timer);
  p.unlisten();
  if (!p.lifted) return;
  // No click on the row, now that it has been dragged.
  if (e?.cancelable) e.preventDefault();
  cancelAnimationFrame(p.frame);
  p.ghost.remove();
  p.li.classList.remove('dragging');
  document.body.classList.remove('touch-dragging');
  clearDropMarks();
  if (e?.type === 'touchend') {
    const target = touchTarget(p.type, p.x, p.y);
    if (target) target.zone.drop(p.type, p.id, target.li, target.side);
  }
}
