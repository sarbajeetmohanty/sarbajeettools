// One consistent line-icon set, drawn on a 24px grid.
import { html, raw } from './ui.js';

const paths = {
  studio: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m14 8 3 3"/><path d="M5 3v4M3 5h4"/>',
  history: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  library: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  add: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>',
  chart: '<path d="M4 4v16h16"/><path d="M8 16v-4M12.5 16V8M17 16v-6"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c.6-3.4 3-5 6-5s5.4 1.600 6 5"/><path d="M16 4.800a3.500 3.500 0 0 1 0 6.400M18 15.400c1.700.700 2.700 2.200 3 4.600"/>',
  tag: '<path d="M4 4h7.500L20 12.500 12.500 20 4 11.500V4Z"/><circle cx="8.500" cy="8.500" r="1.200"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.500 20.500c.8-4 3.800-6 7.500-6s6.700 2 7.500 6"/>',
  out: '<path d="M10 4H5.500A1.500 1.500 0 0 0 4 5.500v13A1.500 1.500 0 0 0 5.500 20H10"/><path d="m15 8 4 4-4 4M19 12H9.500"/>',
  trend: '<path d="M4 17.500 9.500 12l3.500 3.500L20 8.500"/><path d="M15 8.500h5v5"/>',
  layers: '<path d="m12 3.500 8.500 4.500L12 12.500 3.500 8 12 3.500Z"/><path d="m3.500 12.500 8.500 4.500 8.500-4.500M3.500 16.500 12 21l8.500-4.500"/>',
  wave: '<path d="M3 12h2M7.5 8v8M12 4.500v15M16.500 8v8M21 11v2"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  copy: '<rect x="8.500" y="8.500" width="11" height="11" rx="2"/><path d="M15.500 5.500v-0A1.500 1.500 0 0 0 14 4H6a2 2 0 0 0-2 2v8a1.500 1.500 0 0 0 1.500 1.500"/>',
  eye: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12Z"/><circle cx="12" cy="12" r="3"/>',
  arrow: '<path d="M4.500 12h15M13 5.500l6.500 6.500-6.500 6.500"/>',
  spark: '<path d="M12 3.500 14 10l6.500 2-6.500 2-2 6.500-2-6.500-6.500-2L10 10l2-6.500Z"/>',
};

export const icon = (name) => html`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${raw(paths[name] || '')}</svg>`;
