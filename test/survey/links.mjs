/**
 * The survey's job links: the job URLs of romva.space's applications (a database export's
 * bids.json, or any JSON list of { jobUrl | url }), grouped by the job site (apply platform)
 * they are on, one per company and site, up to a cap per site. Job boards (LinkedIn,
 * Indeed, ZipRecruiter…) are left out: their own apply is never automated.
 *
 *   node test/survey/links.mjs <bids.json> <links.json> [--cap 25]
 *
 * Writes [{ url, platform, company }] (most common platforms first).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { platformOf, companyKey, BOARDS } from './platforms.mjs';

const [, , input, output] = process.argv;
if (!input || !output) {
  console.error('usage: node test/survey/links.mjs <bids.json> <links.json> [--cap 25]');
  process.exit(2);
}
const capAt = process.argv.indexOf('--cap');
const CAP = capAt > 0 ? Number(process.argv[capAt + 1]) : 25;
/** The biggest sites get more forms: their questions vary most from company to company. */
const CAPS = { greenhouse: 45, ashby: 40, lever: 30, workday: 12 };

const rows = JSON.parse(readFileSync(input, 'utf8'));
const list = Array.isArray(rows) ? rows : rows.rows || rows.data || [];
const byPlatform = new Map();
const seen = new Set();
// Newest first: the most recent jobs are the likeliest to be open still.
const sorted = [...list].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
for (const row of sorted) {
  const url = String(row.jobUrl || row.url || '').trim();
  if (!/^https?:\/\//i.test(url)) continue;
  const platform = platformOf(url);
  if (BOARDS.has(platform)) continue;
  const key = `${platform}|${companyKey(url, row.company)}`;
  if (seen.has(key)) continue;
  seen.add(key);
  if (!byPlatform.has(platform)) byPlatform.set(platform, []);
  byPlatform.get(platform).push({ url, platform, company: String(row.company || '').trim() });
}
const out = [];
for (const [platform, links] of [...byPlatform.entries()].sort((a, b) => b[1].length - a[1].length)) {
  out.push(...links.slice(0, CAPS[platform] ?? CAP));
}
writeFileSync(output, JSON.stringify(out, null, 1));
const counts = [...byPlatform.entries()].sort((a, b) => b[1].length - a[1].length).map(([p, l]) => `${p} ${Math.min(l.length, CAPS[p] ?? CAP)}/${l.length}`);
console.log(`${out.length} links → ${output}\n${counts.join(' · ')}`);
