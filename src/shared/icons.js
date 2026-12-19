const paths = {
  branch: 'M12 2l7 7-7 7-7-7z M12 16v5 M5 9H2m17 0h3',
  join: 'M3 5h5v5h5m-10 9h5v-5h5 M14 5v14m3-14v14m0-7h5',
  cycle: 'M5 10a7 7 0 0 1 12-5l2 2 M19 3v5h-5 M19 14a7 7 0 0 1-12 5l-2-2 M5 21v-5h5',
  subflow: 'M3 4h13v12H3z M8 19h12V9 M6 10h7m-4-3 3 3-3 3',
  classify: 'M2 12h7m0 0 5-7h7 M9 12h12 M9 12l5 7h7',
  extract: 'M8 3H4v18h4m8-18h4v18h-4 M8 10h8m-8 4h5',
  template: 'M8 4c-5 0 0 7-5 8 5 1 0 8 5 8 M16 4c5 0 0 7 5 8-5 1 0 8-5 8',
  assign: 'M3 5l7 12m0-12L3 17m10-7h8m-8 4h8',
  http: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0 M3 12h18m-9-9c-5 5-5 13 0 18m0-18c5 5 5 13 0 18',
  list: 'M8 6h13M8 12h10M8 18h7M3 6h1m-1 6h1m-1 6h1',
  approve: 'M5 3h14v18H5z M8 12l3 3 5-7',

  spark: 'm12 2 2.1 6.2L20 11l-5.9 2.8L12 20l-2.1-6.2L4 11l5.9-2.8z M20 3v4m-2-2h4',
  orbit: 'M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M3 16c-2-4 13-14 17-10s-11 15-16 13',
  layers: 'M12 3 2.5 8l9.5 5 9.5-5z M3 12l9 5 9-5 M3 16l9 5 9-5',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  moon: 'M20 14.4A8.5 8.5 0 0 1 9.6 4a8.6 8.6 0 1 0 10.4 10.4Z',
  diagram: 'M3 10h5v5H3z M16 3h5v5h-5z M16 16h5v5h-5z M8 12.5h4V5.5h4 M12 12.5v6h4',
  play: 'm8 5 11 7-11 7z',
  pause: 'M8 5v14m8-14v14',
  cursor: 'm4 3 7 17 2-7 7-2z',
  hand: 'M6 13V8a1.5 1.5 0 0 1 3 0v4-7a1.5 1.5 0 1 1 3 0v7-8a1.5 1.5 0 1 1 3 0v8-6a1.5 1.5 0 1 1 3 0v5l1-2c1-2 3-1 2 1l-3 7c-1 2-2 3-5 3h-2c-2 0-3-1-4-3l-3-4c-1-2 0-3 2-2z',
  scissors: 'M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M8 8l12 12M8 16 20 4',
  undo: 'M4 10h9c4 0 6 2 6 5s-2 5-5 5 M4 10l5-5m-5 5 5 5',
  redo: 'M20 10h-9c-4 0-6 2-6 5s2 5 5 5 M20 10l-5-5m5 5-5 5',
  minus: 'M5 12h14',
  plus: 'M5 12h14m-7-7v14',
  fit: 'M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5',
  sliders: 'M3 6h8m4 0h6M3 12h2m4 0h12M3 18h11m4 0h3 M11 4v4m-5 2v4m9 2v4',
  wave: 'M2 12c3-9 5-9 7 0s4 9 6 0 4-9 7 0',
  magnet: 'M4 5v8a8 8 0 0 0 16 0V5h-5v8a3 3 0 0 1-6 0V5z M4 9h5m6 0h5',
  splice: 'M2 12h6m8 0h6 M8 8h8v8H8z M12 2v4m-2-2 2 2 2-2',
  pointer: 'm4 3 6 16 2-6 6-2z M17 3v3m4 1-2 2',
  reset: 'M4 6v6h6 M5 11a7.5 7.5 0 1 1 .5 5',
  external: 'M6 18 18 6 M8 6h10v10',
  close: 'M5 5l14 14M19 5 5 19',
  message: 'M4 4h16v12H9l-5 4z M8 8h8m-8 4h5',
  brain:
    'M10 4c-3-2-5 1-5 3-3 1-3 5-1 7-1 3 1 6 4 6l2-2z M14 4c3-2 5 1 5 3 3 1 3 5 1 7 1 3-1 6-4 6l-2-2z M6 9l3 2m9-2-3 2',
  book: 'M3 5c4-1 7 0 9 2 2-2 5-3 9-2v14c-4-1-7 0-9 2-2-2-5-3-9-2z M12 7v14',
  database: 'M4 6c0-4 16-4 16 0s-16 4-16 0z M4 6v12c0 4 16 4 16 0V6 M4 12c0 4 16 4 16 0',
  send: 'm3 10 18-7-7 18-3-8z M11 13l10-10',
  question: 'M4 4h16v12h-9l-5 4v-4H4z M10 8c0-2 5-2 5 0 0 2-2 2-2 4 M13 14h.01',
};
export function icon(name) {
  return (
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
    (paths[name] || paths.diagram) +
    '"/></svg>'
  );
}
