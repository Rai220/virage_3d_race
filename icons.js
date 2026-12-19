// Stroke icons, on a common 24-unit grid.
const glyph={
  speed:'M3 18a10 10 0 1 1 18 0H3Zm9-3 5-7m-5-2v1M6 9l1 1m-3 4h1m14 0h1',
  usb:'M12 21V4m-3 2 3-4 3 4M5 10v4l7 4m6-8v2l-6 3M7 9a2 2 0 1 0-4 0 2 2 0 0 0 4 0Zm9-3h4v4h-4ZM14 20a2 2 0 1 0-4 0 2 2 0 0 0 4 0Z',
  cube:'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5',
  pit:'M20 5l-4 4-2-2 4-4a6 6 0 0 0-8 7L3 17a2.8 2.8 0 0 0 4 4l7-7a6 6 0 0 0 6-9Z',

  flag:'M4 22V4q4-3 8-1t8 0v12q-4 2-8 0t-8 1M4 9q4-3 8-1t8 0M9 3v5m6 1v6',
  pad:'M9 6h6C21 3 22 12 22 17c0 3-3 3-5 1l-2-2H9l-2 2c-2 2-5 2-5-1C2 12 3 3 9 6ZM6 11h4m-2-2v4m7-1h.1M18 10h.1',
  trophy:'M7 3h10v5c0 9-10 9-10 0ZM7 5H3q0 6 5 6m9-6h4q0 6-5 6m-4 4v5m-4 1h8',
  settings:'M10 2h4l.6 2.5 2 .9 2.3-1.1 2 3.5-2 1.9.2 2.5 2 1.8-1.8 4-2.7-.6-2 1.2L14 22h-4l-.7-3-2.2-1.2-2.6.6-2-3.8 2.2-2v-2.4L2.6 8l2-3.5 2.6.9 2-.9ZM15.5 12a3.5 3.5 0 1 0-7 0 3.5 3.5 0 0 0 7 0Z',
  volume:'M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8m3-11q6 7 0 14',
  mute:'M3 9h4l5-5v16l-5-5H3Zm13 0 6 6m0-6-6 6',
  expand:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  right:'m9 5 7 7-7 7', left:'m15 5-7 7 7 7',fast:'m4 5 6 7-6 7m8-14 6 7-6 7',
  tune:'M4 6h5m4 0h7M4 18h8m4 0h4M4 12h10m4 0h2M9 4h4v4H9zm5 6h4v4h-4zm-2 6h4v4h-4Z',
  drive:'M4 2h4v6H4zM16 2h4v6h-4zM4 16h4v6H4zM16 16h4v6h-4zM8 5h8M8 19h8M12 5v14m-2-9h4v4h-4Z',
  clock:'M20.5 13.5a8.5 8.5 0 1 0-17 0 8.5 8.5 0 0 0 17 0ZM12 13.5l3-4M10 2h4m4.5 5 2-2',
  bot:'M5 7h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V9q0-2 2-2Zm7 0V3H9m-1 9v3m8-3v3M1 12v3m22-3v3',
  users:'M13 8a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM2 21q0-6 6-6h2q6 0 6 6m0-17q6 4 0 8m2 3q4 1 4 6',
  loop:'M20 9a8 8 0 0 0-14-3L3 9m0-5v5h5m-4 6a8 8 0 0 0 14 3l3-3m0 5v-5h-5',
  cars:'M3 12l2-6h14l2 6v7H3zM3 12h18m-15 3h2m8 0h2M5 19v2m14-2v2M1 10l2 1m20-1-2 1',
  level:'M4 20v-4h2v4zm7 0V10h2v10zm7 0V4h2v16Z',
  camera:'M3 6h4l2-3h6l2 3h4v14H3zM16 13a4 4 0 1 0-8 0 4 4 0 0 0 8 0Z',
  path:'M3 20 9 4m6 0 6 16M12 5v3m0 4v6',
  reset:'M4 6v5h5M4 11a8 8 0 1 1 1 6',
  pause:'M7 5h3v14H7zm7 0h3v14h-3z',x:'M5 5l14 14M5 19 19 5',
  check:'M4 12l5 5L20 6'
}
export const icon=name=>'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+glyph[name]+'"/></svg>'
export function icons(){document.querySelectorAll('[data-icon]').forEach(e=>e.innerHTML=icon(e.dataset.icon))}
