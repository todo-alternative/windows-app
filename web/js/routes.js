// The address bar is the navigation state, so the browser's back button (and
// the back gesture on a phone) work as expected.
//
//   #/                  the lists (on a wide screen, also shows My Day)
//   #/v/<view>          a view: myday, important, planned, inbox or a list id
//   #/v/<view>/t/<id>   that view with a task open
//   #/v/myday/suggestions   My Day with its suggestions showing
//   #/search            search, likewise with /t/<id>

export function parseRoute(hash) {
  const parts = hash.replace(/^#\/?/, '').split('/').map((p) => {
    try { return decodeURIComponent(p); } catch { return p; }
  });
  const taskAt = (i) => (parts[i] === 't' && parts[i + 1] ? parts[i + 1] : null);
  if (parts[0] === 'v' && parts[1]) return { viewId: parts[1], taskId: taskAt(2), suggestions: parts[1] === 'myday' && parts[2] === 'suggestions' };
  if (parts[0] === 'search') return { viewId: 'search', taskId: taskAt(1), suggestions: false };
  return { viewId: null, taskId: null, suggestions: false };
}

export const SUGGESTIONS_HREF = '#/v/myday/suggestions';

export function viewHref(viewId) {
  if (viewId == null) return '#/';
  return viewId === 'search' ? '#/search' : `#/v/${encodeURIComponent(viewId)}`;
}

export function taskHref(viewId, taskId) {
  return `${viewHref(viewId)}/t/${encodeURIComponent(taskId)}`;
}
