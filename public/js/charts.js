// Small drawings that stand in for paragraphs.
import { html } from './ui.js';

const SHORT = { stop_power: 'Stop', curiosity: 'Curiosity', clarity: 'Clarity', relatability: 'Relate', broad_appeal: 'Broad', specificity: 'Specific' };

/** Five-point score chart. */
export function radar(scores = {}) {
  const entries = Object.entries(scores).map(([key, v]) => [key, Math.max(0, Math.min(100, Number(v) || 0))]);
  if (entries.length < 3) return '';
  const point = (i, radius) => {
    const angle = (Math.PI * 2 * i) / entries.length - Math.PI / 2;
    return [140 + Math.cos(angle) * radius, 112 + Math.sin(angle) * radius].map((n) => n.toFixed(1)).join(' ');
  };
  const shape = (radius) => `M${entries.map((_, i) => point(i, typeof radius === 'function' ? radius(i) : radius)).join('L')}Z`;
  const label = (key) => SHORT[key] || key.replace(/_/g, ' ');
  return html`<svg class="radar" viewBox="0 0 280 230" role="img" aria-label="${entries.map(([k, v]) => `${label(k)} ${v}`).join(', ')}">
    <g class="radar-grid">${[78, 52, 26].map((r) => html`<path d="${shape(r)}"/>`)}</g>
    <path class="radar-area" d="${shape((i) => (entries[i][1] / 100) * 78)}"/>
    <g class="radar-text">${entries.map(([k, v], i) => {
      const [x, y] = point(i, 100).split(' ');
      return html`<text x="${x}" y="${y}">${label(k)} <tspan>${v}</tspan></text>`;
    })}</g>
  </svg>`;
}

/** The sentence with its working phrases marked in colour. */
export function highlight(sentence, words = []) {
  const found = [];
  const lower = sentence.toLowerCase();
  words.forEach((w, i) => {
    const phrase = String(w.phrase || '').toLowerCase();
    const start = phrase ? lower.indexOf(phrase) : -1;
    const end = start + phrase.length;
    if (start >= 0 && !found.some((f) => start < f.end && end > f.start)) found.push({ start, end, tone: (i % 3) + 1 });
  });
  found.sort((a, b) => a.start - b.start);
  const out = [];
  let at = 0;
  for (const f of found) {
    out.push(sentence.slice(at, f.start), html`<mark class="t${f.tone}">${sentence.slice(f.start, f.end)}</mark>`);
    at = f.end;
  }
  out.push(sentence.slice(at));
  return out;
}

/** The retention curve read from a screenshot, with the biggest drops numbered. */
export function retention(points = [], drops = [], length = 0) {
  const data = points.map((p) => ({ s: Math.max(0, Number(p.second) || 0), v: Math.max(0, Number(p.percent) || 0) })).sort((a, b) => a.s - b.s);
  if (data.length < 2) return '';
  const end = Math.max(Number(length) || 0, data.at(-1).s) || 1;
  const top = Math.max(100, ...data.map((p) => p.v));
  const x = (s) => 44 + (Math.min(s, end) / end) * 660;
  const y = (v) => 20 + (1 - v / top) * 220;
  const at = (s) => {
    const next = data.findIndex((p) => p.s >= s);
    if (next === 0) return data[0].v;
    if (next < 0) return data.at(-1).v;
    const a = data[next - 1];
    const b = data[next];
    return a.v + ((s - a.s) / (b.s - a.s || 1)) * (b.v - a.v);
  };
  const line = data.map((p, i) => `${i ? 'L' : 'M'}${x(p.s).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
  return html`<svg class="retention" viewBox="0 0 720 270" role="img" aria-label="Retention from ${Math.round(data[0].v)} percent to ${Math.round(data.at(-1).v)} percent over ${Math.round(end)} seconds">
    <g class="grid">${[0, 25, 50, 75, 100].map((v) => html`<path d="M44 ${y(v).toFixed(1)}H704"/><text x="36" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${v}%</text>`)}</g>
    <g class="axis">${[0, 0.25, 0.5, 0.75, 1].map((f) => html`<text x="${x(end * f).toFixed(1)}" y="262" text-anchor="middle">${Math.round(end * f)}s</text>`)}</g>
    <path class="area" d="${line}L${x(data.at(-1).s).toFixed(1)} 240L${x(data[0].s).toFixed(1)} 240Z"/>
    <path class="line" d="${line}"/>
    ${drops.map((d, i) => {
      const s = Math.max(0, Number(d.second) || 0);
      return html`<g class="mark-drop"><circle cx="${x(s).toFixed(1)}" cy="${y(at(s)).toFixed(1)}" r="11"/><text x="${x(s).toFixed(1)}" y="${(y(at(s)) + 4).toFixed(1)}" text-anchor="middle">${i + 1}</text></g>`;
    })}
  </svg>`;
}
