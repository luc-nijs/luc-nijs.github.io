// Publications and lectures come from the site's Google Sheets (filled in through Content
// Desk), the same source as the Publications and Agenda pages. Used for the PDF lists and
// the CV at a glance counts. If a sheet can't be read, the site's saved copy is used.
import * as P from '../../src/lib/publications.js';
import * as L from '../../src/lib/lectures.js';

const esc = P.esc;
const PENDING = /^(forthcoming|in preparation|in review|submitted|accepted|invited|in press)$/i;
const INVITED = ['invited lecture', 'keynote', 'workshop'];

async function load(url, parse, saved, label) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const recs = parse(await res.text());
    if (!recs.length) throw new Error('no usable rows');
    return { recs, live: true };
  } catch (err) {
    console.warn(`  ${label}: sheet not readable (${err.message}), using the saved copy`);
    return { recs: saved, live: false };
  }
}

// saved: { pubs, lectures } — the site's saved copies, used when a sheet can't be read.
export async function loadSheets(saved) {
  const pubs = await load(P.SHEET_CSV_URL, P.recordsFromCSV, saved.pubs, 'Publications');
  const lects = await load(L.SHEET_CSV_URL, L.recordsFromCSV, saved.lectures, 'Lectures');
  return { pubs: pubs.recs, lectures: L.prepare(lects.recs) };
}

// ---- PDF lists ----
function pubItem(r) {
  const stamp = PENDING.test(r.status) ? r.status : (r.year || 'n.d.');
  let s = `${r.type === 'journal article' ? '* ' : ''}${esc(r.authors)} (${esc(stamp)}). ${esc(r.title)}.`;
  if (r.venue) s += ` <em>${esc(r.venue)}</em>.`;
  if (r.doi) s += ` <a href="https://doi.org/${encodeURI(r.doi)}">https://doi.org/${esc(r.doi)}</a>`;
  else if (r.url) s += ` <a href="${esc(r.url)}">${esc(r.url)}</a>`;
  if (r.isbn) s += ` ISBN ${esc(r.isbn)}`;
  return `<p class="cv-entry">${s}</p>`;
}

export function publicationsHtml(recs) {
  const groups = new Map();
  for (const r of recs) {
    const k = PENDING.test(r.status) ? 'Forthcoming and in press' : (P.ROLE_LABEL[r.role] || r.role || 'Other');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const order = ['Forthcoming and in press', ...P.ROLE_ORDER.map((k) => P.ROLE_LABEL[k])];
  const keys = [...groups.keys()].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  const out = ['<p class="cv-legend"><em>* = journal article</em></p>'];
  for (const k of keys) {
    const items = groups.get(k).sort((a, b) => (Number(b.year || 0) - Number(a.year || 0)) || String(a.authors).localeCompare(String(b.authors)));
    out.push(`<h5>${esc(k)} (${items.length})</h5>`, ...items.map(pubItem));
  }
  return out.join('\n');
}

function lectureItem(r) {
  const where = [r.city, r.country].filter(Boolean).join(', ') || (r.online ? 'Online' : '');
  const bits = [where && `${esc(where)}: `, `<strong>${esc(r.title)}</strong>`];
  const extra = [r.occasion, L.prettyDate(r), r.online && r.city ? 'online' : '', r.kind === 'keynote' ? 'keynote' : r.kind === 'workshop' ? 'workshop' : ''].filter(Boolean);
  if (extra.length) bits.push(` (${extra.map(esc).join(', ')})`);
  return `<li>${bits.filter(Boolean).join('')}</li>`;
}

function byYear(recs) {
  const years = new Map();
  for (const r of recs) { const y = L.yearOf(r) ?? 'Undated'; if (!years.has(y)) years.set(y, []); years.get(y).push(r); }
  return [...years.entries()].sort((a, b) => (b[0] === 'Undated' ? -1 : a[0] === 'Undated' ? 1 : b[0] - a[0]))
    .map(([y, items]) => `<h5 class="cv-yearhead">${y}</h5>\n<ul>${items.map(lectureItem).join('')}</ul>`).join('\n');
}

export const invitedHtml = (lects) => byYear(lects.filter((r) => INVITED.includes(String(r.kind).toLowerCase())));
export const conferenceHtml = (lects) => byYear(lects.filter((r) => !INVITED.includes(String(r.kind).toLowerCase())));

// ---- CV at a glance counts ----
export function glanceCounts(pubs, lects) {
  const add = (o, y) => { if (y) o[y] = (o[y] || 0) + 1; };
  const first = {}, co = {}, inv = {}, conf = {};
  for (const r of pubs) {
    if (PENDING.test(r.status) || !r.year) continue;
    if (r.role === 'first author') add(first, +r.year);
    else if (r.role === 'co-author') add(co, +r.year);
  }
  for (const r of lects) add(INVITED.includes(String(r.kind).toLowerCase()) ? inv : conf, L.yearOf(r));
  return {
    first, co, inv, conf,
    pubTotal: pubs.filter((r) => !PENDING.test(r.status)).length,
    peer: pubs.filter((r) => r.type === 'journal article' && !PENDING.test(r.status)).length,
  };
}

// Writes the counts into the CV at a glance page (between the CV-COUNTS markers).
export function fillGlance(page, counts) {
  const marked = /(\/\* CV-COUNTS:start[^\n]*\n)[\s\S]*?(\/\* CV-COUNTS:end \*\/)/;
  if (!marked.test(page)) throw new Error('CV at a glance: CV-COUNTS markers not found');
  return page.replace(marked, (_, a, b) => `${a}const CV = ${JSON.stringify(counts)};\n${b}`);
}
