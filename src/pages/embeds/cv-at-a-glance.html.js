// CV at a glance (shown in an iframe on /cv-at-a-glance). Made when the site is built,
// so the publication and lecture figures follow the Content Desk sheets: every push and
// the daily rebuild recount them. The page itself is src/embeds/cv-at-a-glance.html.
import page from '../../embeds/cv-at-a-glance.html?raw';
import meta from '../../data/cv-meta.json';
import pubs from '../../data/publications-snapshot.json';
import lectures from '../../data/lectures-snapshot.json';
import { loadSheets, glanceCounts, fillGlance } from '../../../tools/cv/from-sheets.mjs';

export async function GET() {
  const sheets = await loadSheets({ pubs, lectures });
  const counts = { ...glanceCounts(sheets.pubs, sheets.lectures),
    month: new Date(meta.updated).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
  return new Response(fillGlance(page, counts), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
