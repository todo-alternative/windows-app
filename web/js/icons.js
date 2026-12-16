// Inline SVG icons, drawn on a 24 x 24 grid and coloured by the text colour.

const PATHS = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.6l5.9-.7z"/>',
  bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2H5z"/><path d="M10 20.5a2 2 0 0 0 4 0M12 3.5v2"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  repeat: '<path d="M4.5 11.5A7.5 7.5 0 0 1 17.6 6.6l1.9 1.9M19.5 4v4.5H15M19.5 12.5a7.5 7.5 0 0 1-13.1 4.9l-1.9-1.9M4.5 20v-4.5H9"/>',
  home: '<path d="M4 11l8-7 8 7v8.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M9 14.5l2.2 2.2 4-4.4"/>',
  list: '<path d="M8.5 6.5h11M8.5 12h11M8.5 17.5h11"/><path class="dots" d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>',
  group: '<path d="M3.5 18.5V6a1 1 0 0 1 1-1h4.7l2 2.5h8.3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.5h6.4a1.5 1.5 0 0 0 1.5-1.5l.8-12M10 11v5.5M14 11v5.5"/>',
  back: '<path d="M11 5l-7 7 7 7M4 12h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  note: '<path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M14 3.5v5h5M9 13h6M9 16.5h6"/>',
  more: '<path class="dots" d="M12 5h.01M12 12h.01M12 19h.01"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  bulb: '<path d="M9.5 18h5M10.5 21h3"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2h5c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/>',
  check: '<circle cx="12" cy="12" r="9.25"/><path d="M7.5 12.4l3 3 6-6.4"/>',
};

const template = document.createElement('template');

export function icon(name) {
  if (!PATHS[name]) throw new Error(`No icon: ${name}`);
  template.innerHTML = `<svg class="icon icon-${name}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
  return template.content.firstChild;
}

// Fill in <span data-icon="name"> placeholders in static markup.
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) el.replaceWith(icon(el.dataset.icon));
}
