// Groups of lists: the dialog that makes, renames and deletes them, and the
// choice of group for the list being shown.

import { $, h, setText } from './dom.js';

const NONE = '';

export function createGroupUi({ store }) {
  const dialog = $('group-dialog');
  const form = $('group-form');
  const name = $('group-name');
  let editing = null; // the id of the group being edited, or null for a new one

  function open(id) {
    const group = id && store.getGroup(id);
    editing = group ? group.id : null;
    setText($('group-title'), group ? 'Edit group' : 'New group');
    setText($('group-save'), group ? 'Save' : 'Create');
    $('group-delete-part').hidden = !group;
    name.value = group ? group.name : '';
    dialog.showModal();
    name.focus();
    name.select();
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (editing) store.renameGroup(editing, name.value);
    else store.createGroup(name.value);
    dialog.close();
  });
  $('group-cancel').addEventListener('click', () => dialog.close());
  $('group-delete').addEventListener('click', () => {
    store.deleteGroup(editing);
    dialog.close();
  });
  $('btn-new-group').addEventListener('click', () => open(null));

  // The choice of group, in the heading of a list. It is a way to do without
  // dragging what dragging does.
  const choice = $('list-group');
  let listId = null;
  choice.addEventListener('change', () => {
    if (store.getList(listId)) store.moveList(listId, { groupId: choice.value || null });
  });

  return {
    edit: open,
    // view: the view being shown (see viewInfo).
    update(view) {
      const list = view.custom ? store.getList(view.id) : null;
      const groups = store.outline().flatMap((o) => (o.group ? [o.group] : []));
      $('list-group-part').hidden = !list || !groups.length;
      if (!list) return;
      listId = list.id;
      const options = [[NONE, 'No group'], ...groups.map((g) => [g.id, g.name])];
      const signature = JSON.stringify(options);
      if (choice.dataset.options !== signature) {
        choice.dataset.options = signature;
        choice.replaceChildren(...options.map(([value, label]) => h('option', { value }, label)));
      }
      choice.value = list.groupId ?? NONE;
    },
  };
}
