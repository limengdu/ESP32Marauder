const paths = {
  back:'M14 5l-7 7 7 7', next:'M10 5l7 7-7 7', down:'M6 9l6 6 6-6',
  home:'M3 10l9-7 9 7v10h-6v-6H9v6H3z',
  minus:'M5 12h14', plus:'M5 12h14M12 5v14', close:'M6 6l12 12M6 18L18 6',
  reset:'M3 5v6h6M3 11a9 9 0 1 1 2 7',
  screen:'M4 4h16v14H4zM9 21h6', fit:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
  language:'M3 5h11M8 2v3m4 0c-1 6-4 10-10 12m3-9c1 3 3 5 6 7m1 6 5-12 5 12m-8-4h6',
  check:'M4 13l5 5L20 6', box:'M4 4h16v16H4z',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  gear:'M10 2h4l.5 1.6 1.6.7 2-1.2 2.8 2.8-1.2 2 .7 1.6L22 10v4l-1.6.5-.7 1.6 1.2 2-2.8 2.8-2-1.2-1.6.7L14 22h-4l-.5-1.6-1.6-.7-2 1.2-2.8-2.8 1.2-2-.7-1.6L2 14v-4l1.6-.5.7-1.6-1.2-2 2.8-2.8 2 1.2 1.6-.7zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
  save:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4', stop:'M6 6h12v12H6z',
  swipe:'M3 12h18m-5-5 5 5-5 5M8 7l-5 5 5 5',
  bt:'M5 6l13 11-6 5V2l6 5L5 18',
  edit:'M4 16L16 4l4 4L8 20H4zm9-9 4 4',
  erase:'M2 12l6-8h14v16H8zM12 9l6 6m0-6-6 6',
  up:'M5 13l7-8 7 8h-4v6H9v-6z', wait:'M12 3a9 9 0 1 1-9 9 9 9 0 0 1 9-9zm0 4v5l4 2',
  more:'M5 12h.2m6.8 0h.2m6.8 0h.2',
  menu:'M4 6h16M4 12h16M4 18h16',
  play:'M6 4v16l13-8z',
  history:'M5 5v5h5M5 10a8 8 0 1 1 1 7m6-9v5l3 1',
};
function icon(name, size = 18) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name === 'more' ? 3.8 : 1.9}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}

const tiles = [
  ['wifi','blue','<path d="M3 12Q18 0 33 12M8 18q10-8 20 0M13 24q5-4 10 0" stroke-width="4"/><circle cx="18" cy="30" r="2.5" fill="currentColor" stroke="none"/>'],
  ['dual','green','<g stroke="none" fill="currentColor"><rect x="2" y="19" width="6" height="12" rx="2"/><rect x="11" y="10" width="6" height="21" rx="2"/><rect x="20" y="14" width="6" height="17" rx="2" opacity=".68"/><rect x="29" y="4" width="6" height="27" rx="2" opacity=".68"/></g>'],
  ['map','orange','<path d="M3 9l10-4 10 4 10-4v22l-10 4-10-4-10 4z" fill="currentColor" opacity=".24"/><path d="M13 5 3 9v22l10-4 10 4 10-4V16M13 5v22m10-4v8"/><path d="M25 19q-7-6-7-11a7 7 0 0 1 14 0q0 5-7 11z" fill="currentColor" stroke="none"/><circle cx="25" cy="8" r="2.5" fill="var(--panel)" stroke="none"/>'],
  ['motion','purple','<path d="M2 19h6l4-12 6 23 6-26 4 15h6" stroke-width="3.6"/>'],
  ['ble','aqua','<rect x="6" y="1" width="24" height="34" rx="12" fill="currentColor" stroke="none" opacity=".18"/><path d="M10 11l15 13-7 6V6l7 6-15 13" stroke-width="3"/>'],
  ['tools','gray','<g fill="currentColor" stroke="none"><rect x="4" y="4" width="12" height="12" rx="4"/><rect x="20" y="4" width="12" height="12" rx="4"/><rect x="4" y="20" width="12" height="12" rx="4"/><rect x="20" y="20" width="12" height="12" rx="4"/></g>'],
  ['signal','green','<circle cx="18" cy="18" r="14"/><circle cx="18" cy="18" r="7" opacity=".6"/><path d="M18 18 30 6"/><circle cx="18" cy="18" r="2" fill="currentColor"/>'],
  ['lan','blue','<rect x="10" y="3" width="16" height="10" rx="2"/><path d="M18 13v6M8 25v-6h20v6"/><path fill="currentColor" d="M3 25h10v7H3zM23 25h10v7H23z"/>'],
  ['gps','orange','<circle cx="18" cy="18" r="12"/><path d="M18 2v7m0 18v7M2 18h7m18 0h7"/><circle cx="18" cy="18" r="4" fill="currentColor"/>'],
  ['capture','pink','<path d="M3 5h10M3 5v10m30-10H23m10 0v10M3 31h10M3 31V21m30 10H23m10 0V21"/><circle cx="18" cy="18" r="7" fill="currentColor"/>'],
  ['console','purple','<rect x="2" y="5" width="32" height="26" rx="5"/><path d="m9 13 5 5-5 5m9 0h8"/>'],
  ['device','gray','<rect x="7" y="7" width="22" height="22" rx="4"/><path d="M12 3v4m6-4v4m6-4v4m-12 22v4m6-4v4m6-4v4M3 12h4m-4 6h4m-4 6h4m22-12h4m-4 6h4m-4 6h4"/><rect x="13" y="13" width="10" height="10" rx="1" fill="currentColor"/>'],
];
function tileIcon(id, size = 32) {
  const [, tone, drawing] = tiles.find(tile => tile[0] === id);
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 36 36" fill="none" style="color:var(--${tone})" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${drawing}</svg>`;
}
