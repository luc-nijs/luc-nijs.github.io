// Turns the Word CV into the /cv web page, the downloadable PDF and the counts on
// CV at a glance.
//
//   node tools/cv/build-cv.mjs "/path/to/CV.docx"
//   node tools/cv/build-cv.mjs "/path/to/cv-folder"   (takes the newest .docx in it)
//   npm run cv -- "/path/to/cv-folder"
//
// Writes:
//   src/data/cv.html            the CV content shown on www.lucnijs.be/cv
//   src/data/cv-meta.json       date of the Word file the page was made from
//   public/files/Luc_Nijs_CV.pdf  the same content as a PDF (the download button)
//
// The Word file is the only thing to maintain. Section titles in capitals
// (PERSONAL DETAILS, EDUCATION, ...) become the sections of the page.
import { loadSheets, publicationsHtml, invitedHtml, conferenceHtml, glanceCounts } from './from-sheets.mjs';
import { readFileSync, writeFileSync, statSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import mammoth from 'mammoth';
import * as cheerio from 'cheerio';

let docx = process.argv[2];
if (!docx) { console.error('Usage: node tools/cv/build-cv.mjs <CV.docx or folder>'); process.exit(1); }
// A folder: take the newest dated CV file in it.
if (statSync(docx).isDirectory()) {
  // Only CV files named with their date first, like 20261110_NIJS_CV.docx; newest date wins.
  const files = readdirSync(docx).filter((f) => /^\d{8}.*cv.*\.docx$/i.test(f) && !f.startsWith('~$'))
    .sort((a, b) => b.localeCompare(a)).map((f) => path.join(docx, f));
  if (!files.length) { console.error(`No Word file named like 20261110_NIJS_CV.docx in ${docx}`); process.exit(1); }
  docx = files[0];
}
console.log(`Using ${path.basename(docx)}`);
const root = new URL('../../', import.meta.url).pathname;

// Main sections of the CV, in capitals as in the Word file. Other short titles in
// capitals become sub-sections.
const MAIN = ['PERSONAL DETAILS', 'RESEARCH PROFILE', 'CURRENT AFFILIATIONS', 'DISCIPLINES & RESEARCH TOPICS',
  'EDUCATION', 'EXPERIENCE', 'OUTREACH', 'VOLUNTEERING', 'AWARDS', 'SKILLS', 'MEMBERSHIPS'];
// Parts within a section (capitals in Word); other short titles in capitals become sub-groups.
const PARTS = ['ACADEMIC', 'EDUCATIONAL', 'ON STAGE', 'DIPLOMAS'];
// Group titles that have no Word bookmark (most group titles have one).
const GROUPS = [/^Guidance of BA\/MA students/i];
// Left out of the web page and the PDF.
const HIDE = [/Mobile:\s*[+\d][\d\s()+-]*\s*-\s*/i];
// Website lines left out of Personal details (a paragraph holding only this address).
const HIDE_SITES = ['www.musicpaintmachine.be', 'www.kimupe.education', 'www.embodiedmusicpedagogy.org'];

const { value: raw } = await mammoth.convertToHtml({ path: docx }, {
  ignoreEmptyParagraphs: true,
  convertImage: mammoth.images.imgElement(() => ({ src: '' })),
  styleMap: ["p[style-name='heading 6'] => p.cv-year:fresh"],
});

const $ = cheerio.load(`<div id="cv">${raw}</div>`, null, false);
const text = (el) => $(el).text().replace(/\s+/g, ' ').trim();
const isCaps = (t) => t.length > 2 && t.length < 60 && t === t.toUpperCase() && /[A-Z]/.test(t);

// Word bookmarks mark the main group titles (Affiliations, Scholarly service, Publications, ...);
// remember them before the bookmarks are removed.
$('p').each((_, p) => { if ($(p).find('a[id]').length) $(p).attr('data-bm', '1'); });
// Clean up what Word leaves behind.
$('img, a[id]:empty').remove();
$('a[href]').each((_, a) => {
  const href = ($(a).attr('href') || '').split('"')[0].trim();
  $(a).attr('href', href).attr('target', '_blank').attr('rel', 'noopener');
});
$('h1').each((_, h) => { $(h).replaceWith(`<p><strong>${text(h)}</strong></p>`); });

// Turn each table into plain blocks: a row with a short first cell (a year, a date)
// becomes a two-column entry; other rows are kept as their content.
$('table').each((_, table) => {
  const out = [];
  $(table).find('> tr, > tbody > tr').each((_, tr) => {
    // Cells holding only "_" are layout placeholders in Word.
    const cells = $(tr).children('td').toArray().filter((td) => text(td) !== '' && text(td) !== '_');
    if (!cells.length) return;
    const first = text(cells[0]);
    if (cells.length >= 2 && /^\d+\.$/.test(first)) cells.shift();
    if (cells.length >= 2 && first.length <= 25 && !/^\d+\.$/.test(first)) {
      out.push(`<div class="cv-item"><div class="cv-when">${$(cells[0]).text().trim()}</div><div class="cv-what">${cells.slice(1).map((c) => $(c).html()).join('')}</div></div>`);
    } else {
      out.push(cells.map((c) => $(c).html()).join(''));
    }
  });
  $(table).replaceWith(out.join('\n'));
});

// Headings: a paragraph (not inside an entry) that is only a title.
//   capitals                    -> h2 main section (if in MAIN) or h3 part (ACADEMIC, DIPLOMAS)
//   bold italic with bookmark   -> h4 group (Affiliations, Scholarly service, Publications, ...)
//   other bold italic           -> h5 sub-group (Editor, a university under a group, ...)
//   bold                        -> stays a bold line (names of institutions)
// A bookmarked title straight after another group title (nothing in between) is a sub-group.
// Without any group in the current part, bold italic titles are groups themselves.
// Bold italic straight after a bold line (an institution) stays a line of that institution.
let lastWasGroup = false, inGroup = false, prevBold = false;
$('#cv').children().each((_, el) => {
  const wasBold = prevBold; prevBold = false;
  if (el.tagName !== 'p') { lastWasGroup = false; return; }
  const p = el;
  const t = text(p);
  if (!t) { $(p).remove(); return; }
  const kids = $(p).children();
  const onlyBold = kids.length && kids.length === $(p).children('strong').length && $(p).find('strong').text().trim() === $(p).text().trim();
  const boldItalic = onlyBold && $(p).find('strong > em').text().trim() === $(p).text().trim();
  const bookmarked = $(p).attr('data-bm') === '1';
  // A title in capitals, possibly followed by a note in brackets: "UNIVERSITIES (Conservatoires)".
  const [, capsPart, note = ''] = t.match(/^(.*?)(\s*\([^()]*\))?$/);
  // (Only inside a group, so the ADDITIONAL STUDIES (...) lines under Education stay as they are.)
  const caps = isCaps(capsPart) && capsPart.split(' ').length <= 6 && (!note || inGroup);
  if (MAIN.includes(t.toUpperCase()) && (onlyBold || isCaps(t))) { $(p).replaceWith(`<h2>${t}</h2>`); lastWasGroup = inGroup = false; return; }
  if (caps && PARTS.includes(t.toUpperCase())) { $(p).replaceWith(`<h3>${t.charAt(0) + t.slice(1).toLowerCase()}</h3>`); lastWasGroup = inGroup = false; return; }
  if (caps) { $(p).replaceWith(`<h5>${capsPart.length <= 4 ? capsPart : capsPart.charAt(0) + capsPart.slice(1).toLowerCase()}${note}</h5>`); lastWasGroup = false; return; }
  if (onlyBold && /^\d{4}$/.test(t)) { $(p).replaceWith(`<h5 class="cv-yearhead">${t}</h5>`); lastWasGroup = false; return; }
  if (boldItalic && t.length < 70 && !wasBold) {
    const named = GROUPS.some((re) => re.test(t));
    const group = named || (bookmarked && !lastWasGroup) || (!inGroup && !bookmarked);
    $(p).replaceWith(group ? `<h4>${t}</h4>` : `<h5>${t}</h5>`);
    lastWasGroup = group && bookmarked;
    if (group && (bookmarked || named)) inGroup = true;
    return;
  }
  // An institution's bold line, and the bold italic lines right under it, keep the next
  // bold italic line with the institution too.
  prevBold = (onlyBold && !boldItalic) || (boldItalic && wasBold);
  lastWasGroup = false;
});
$('[data-bm]').removeAttr('data-bm');

// Institution names (a line that starts in bold) in Current affiliations and under
// Academic > Affiliations get their own colour (class cv-inst).
let instArea = false;
$('#cv').children().each((_, el) => {
  const t = text(el);
  if (el.tagName === 'h2') instArea = /^current affiliations$/i.test(t);
  else if (el.tagName === 'h3' || el.tagName === 'h4') instArea = /^affiliations$/i.test(t);
  else if (instArea && el.tagName === 'p' && $(el).children().first().is('strong') && $(el).html().trim().startsWith('<strong>')) $(el).addClass('cv-inst');
});

// Text fixes: tabs, hidden details, bare web addresses become links.
let html = $('#cv').html().replace(/\t+/g, ' ').replace(/\u200B/g, '');
for (const re of HIDE) html = html.replace(re, '');
// Links that Word shows as an arrow (➛) get a small link icon instead.
const LINK_ICON = '<svg class="cv-link-icon" viewBox="0 0 24 24" width="15" height="15" role="img" aria-label="link"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
html = html.replace(/(<a [^>]*>)\s*[\u2190-\u21ff\u2794-\u27bf]\s*(<\/a>)/g, `$1${LINK_ICON}$2`);
for (const site of HIDE_SITES) html = html.replace(new RegExp(`<p>(?:<a [^>]*>)?${site.replace(/\./g, '\\.')}(?:</a>)?\\s*</p>`, 'g'), '');
const $$ = cheerio.load(`<div id="cv">${html}</div>`, null, false);
$$('#cv p, #cv li, #cv .cv-what').contents().each((_, node) => {
  if (node.type !== 'text' || $$(node).closest('a').length) return;
  const t = node.data;
  if (!/(https?:\/\/|www\.)\S/.test(t)) return;
  const linked = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/((?:https?:\/\/|www\.)[^\s,;()]+[^\s,;().])/g, (u) => `<a href="${u.startsWith('http') ? u : 'https://' + u}" target="_blank" rel="noopener">${u}</a>`);
  $$(node).replaceWith(linked);
});

// Group into sections, one per main title, each with an id for the menu.
const slug = (t) => t.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const parts = [];
let current = null;
const intro = [];
$$('#cv').children().each((_, el) => {
  if (el.tagName === 'h2') {
    const t = text$$(el);
    current = { id: slug(t), title: t.charAt(0) + t.slice(1).toLowerCase(), body: [] };
    parts.push(current);
  } else if (current) current.body.push($$.html(el));
  else intro.push(text$$(el));
});
function text$$(el) { return $$(el).text().replace(/\s+/g, ' ').trim(); }

// Parts that are only in the PDF, not on the web page: the publications list (the site has
// its own Publications page). On the page a short note takes its place.
const pdfLink = '<a href="/files/Luc_Nijs_CV.pdf" download="Luc_Nijs_CV.pdf">PDF version of this CV</a>';
// The lists themselves come from the Google Sheets kept through Content Desk (the same
// source as the Publications and Agenda pages), not from the Word file.
const saved = (f) => JSON.parse(readFileSync(path.join(root, 'src/data', f), 'utf8'));
const sheets = await loadSheets({ pubs: saved('publications-snapshot.json'), lectures: saved('lectures-snapshot.json') });
console.log(`Sheets: ${sheets.pubs.length} publications, ${sheets.lectures.length} lectures`);
const PDF_ONLY = [
  { re: /^Publications\b/i, title: 'Publications', list: publicationsHtml(sheets.pubs),
    note: `The full list of publications is in the ${pdfLink}. See also the <a href="/lucnijspublications">Publications page</a>.` },
  { re: /^Invited Lectures/i, title: 'Invited lectures, keynotes &amp; workshops', list: invitedHtml(sheets.lectures),
    note: `The full list of invited lectures and workshops is in the ${pdfLink}. See also the <a href="/agenda">Agenda page</a>.` },
  { re: /^Presentations\b/i, title: 'Presentations at conferences &amp; symposia', list: conferenceHtml(sheets.lectures),
    note: `The full list of conference presentations is in the ${pdfLink}. See also the <a href="/agenda">Agenda page</a>.` },
];
for (const s of parts) {
  const out = []; let hiding = false;
  for (const html of s.body) {
    const m = html.match(/^<h([2-4])>([^<]*)/);
    if (m) {
      const rule = m[1] === '4' && PDF_ONLY.find((r) => r.re.test(m[2].trim()));
      const start = Boolean(rule);
      if (hiding) { out.push('</div><!--/pdf-only-->'); hiding = false; }
      if (start) { out.push(`<h4>${rule.title}</h4>`, `<p class="cv-web-only cv-note">${rule.note}</p>`, '<div class="cv-pdf-only">', rule.list); hiding = true; continue; }
    }
    if (!hiding) out.push(html);   // the Word version of these lists is replaced by the sheets
  }
  if (hiding) out.push('</div><!--/pdf-only-->');
  s.body = out;
}

const sections = parts.map((s) => `<section class="cv-section" id="${s.id}"><h2>${s.title}</h2>\n${s.body.join('\n')}\n</section>`).join('\n');
const menu = `<nav class="cv-menu" aria-label="CV sections">${parts.map((s) => `<a href="#${s.id}">${s.title}</a>`).join('')}</nav>`;
// The web page leaves out the PDF-only parts entirely; the PDF keeps them.
const webSections = sections.replace(/<div class="cv-pdf-only">[\s\S]*?<\/div><!--\/pdf-only-->/g, '');
writeFileSync(path.join(root, 'src/data/cv.html'), `${menu}\n${webSections}\n`);

// Date of the CV: from a file name like 20261110_NIJS_CV.docx, otherwise the file's save date.
const named = path.basename(docx).match(/(20\d\d)(\d\d)(\d\d)/);
const updated = named ? new Date(Date.UTC(+named[1], +named[2] - 1, +named[3])) : statSync(docx).mtime;
const meta = { source: path.basename(docx), updated: updated.toISOString().slice(0, 10), sections: parts.map((s) => s.title) };
writeFileSync(path.join(root, 'src/data/cv-meta.json'), JSON.stringify(meta, null, 2) + '\n');

// CV at a glance: counted again from the sheets every time the site is built
// (src/pages/embeds/cv-at-a-glance.html.js); shown here as a check.
const glance = glanceCounts(sheets.pubs, sheets.lectures);
const total = (o) => Object.values(o).reduce((x, y) => x + y, 0);
console.log(`CV at a glance: ${glance.pubTotal} publications (${glance.peer} journal articles), ${total(glance.inv)} invited lectures, ${total(glance.conf)} conference presentations`);
console.log(`Wrote src/data/cv.html (${parts.length} sections: ${meta.sections.join(', ')})`);

// PDF: the same content, printed by Chrome with a light print layout.
const css = readFileSync(new URL('./print.css', import.meta.url), 'utf8');
const dateText = updated.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const doc = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Luc Nijs – Curriculum Vitae</title><style>${css}</style></head><body>
<header class="cv-head"><h1>Prof. dr. Luc Nijs</h1><p>Curriculum Vitae · ${dateText} · www.lucnijs.be/cv</p></header>
${sections}</body></html>`;
const tmp = mkdtempSync(path.join(tmpdir(), 'cv-'));
const htmlFile = path.join(tmp, 'cv.html');
writeFileSync(htmlFile, doc);
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
execFileSync(chrome, ['--headless=new', '--disable-gpu', `--user-data-dir=${path.join(tmp, 'profile')}`, '--no-first-run',
  '--no-pdf-header-footer', `--print-to-pdf=${path.join(root, 'public/files/Luc_Nijs_CV.pdf')}`, `file://${htmlFile}`], { stdio: 'ignore' });
rmSync(tmp, { recursive: true, force: true });
console.log('Wrote public/files/Luc_Nijs_CV.pdf');
