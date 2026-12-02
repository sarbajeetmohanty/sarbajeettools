// Turns the server's cleaned cues into the text people copy and the files they download.
// A cue is { start, end, text } in seconds. Cues come from the server already tidied and in order.
// `lines` is an optional list with one translated line per cue (for Hinglish), so timestamps stay exact.

const pad = (n, size = 2) => String(Math.floor(n)).padStart(size, '0');

// Whole milliseconds, so rounding can never print "00:00:01,1000".
function clock(seconds, separator) {
  const total = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}${separator}${pad(total % 1000, 3)}`;
}

// Nearest second for both ends, so one line's end and the next line's start always show the same value.
function short(seconds) {
  const total = Math.max(0, Math.round(seconds));
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

const lineOf = (cues, i, lines) => (lines && lines.length === cues.length ? lines[i].trim() || cues[i].text : cues[i].text);

export const timestamped = (cues, lines) => cues.map((c, i) => `[${short(c.start)} - ${short(c.end)}] ${lineOf(cues, i, lines)}`).join('\n');

export const plain = (cues, lines) => cues.map((c, i) => lineOf(cues, i, lines)).join(' ');

export const srt = (cues, lines) =>
  cues.map((c, i) => `${i + 1}\n${clock(c.start, ',')} --> ${clock(c.end, ',')}\n${lineOf(cues, i, lines)}`).join('\n\n') + '\n';

export const vtt = (cues, lines) =>
  'WEBVTT\n\n' + cues.map((c, i) => `${clock(c.start, '.')} --> ${clock(c.end, '.')}\n${lineOf(cues, i, lines)}`).join('\n\n') + '\n';

export const span = (cue) => `${short(cue.start)} - ${short(cue.end)}`;

export const length = (cues) => (cues.length ? short(cues.at(-1).end) : '');

export function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const quote = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;

/** One row per reel. A leading apostrophe-free format that Excel and Sheets open directly. */
export const csv = (rows) =>
  '﻿' + [['url', 'length', 'script', 'hinglish', 'hook', 'cta'], ...rows].map((r) => r.map(quote).join(',')).join('\r\n');
