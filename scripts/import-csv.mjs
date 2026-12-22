#!/usr/bin/env node
// Bulk add or update team members from a spreadsheet (dot.Teams "bulk setup").
//
//   node scripts/import-csv.mjs team.csv          (preview – shows what would change)
//   node scripts/import-csv.mjs team.csv --write  (saves team.json)
//
// Columns (header row, any order; only first_name, last_name, email are required):
//   slug, first_name, last_name, title, email, mobile, office_phone, photo, bio,
//   linkedin, direct, notify_on_contact, active
// Existing members (matched by slug, else by email) are updated; blank cells leave a value alone.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const [file, flag] = process.argv.slice(2);
if (!file) { console.error('Usage: node scripts/import-csv.mjs <file.csv> [--write]'); process.exit(1); }

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell); if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-');
const bool = (v) => /^(y|yes|true|1)$/i.test(v.trim());

const teamPath = path.join(ROOT, 'team.json');
const team = JSON.parse(fs.readFileSync(teamPath, 'utf8'));
const [head, ...rows] = parseCsv(fs.readFileSync(file, 'utf8'));
const cols = head.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
const need = ['first_name', 'last_name', 'email'];
for (const n of need) if (!cols.includes(n)) { console.error(`Missing column: ${n}`); process.exit(1); }

let added = 0, updated = 0;
const log = [];
for (const r of rows) {
  const v = Object.fromEntries(cols.map((c, i) => [c, (r[i] || '').trim()]));
  if (!v.first_name || !v.last_name) { log.push(`skip: row without a name (${r.join(',')})`); continue; }
  const slug = v.slug ? slugify(v.slug) : slugify(`${v.first_name}-${v.last_name}`);
  let m = team.members.find((x) => x.slug === slug) || (v.email && team.members.find((x) => (x.email || '').toLowerCase() === v.email.toLowerCase()));
  const isNew = !m;
  if (isNew) {
    m = { slug, active: true, first_name: '', last_name: '', title: '', email: '', mobile: '', office_phone: team.company.phone || '',
      photo: '', bio: '', links: [], direct: 'off', notify_on_contact: true };
    team.members.push(m);
  }
  for (const k of ['first_name', 'last_name', 'title', 'email', 'mobile', 'office_phone', 'photo', 'bio']) if (v[k]) m[k] = v[k];
  if (v.direct) m.direct = v.direct;
  if (v.notify_on_contact) m.notify_on_contact = bool(v.notify_on_contact);
  if (v.active) m.active = bool(v.active);
  if (v.linkedin) {
    m.links = (m.links || []).filter((l) => l.icon !== 'linkedin');
    m.links.unshift({ label: 'LinkedIn', url: v.linkedin, icon: 'linkedin' });
  }
  isNew ? added++ : updated++;
  log.push(`${isNew ? 'add   ' : 'update'} ${m.slug}  ${m.first_name} ${m.last_name}${m.title ? ' – ' + m.title : ''}`);
}

console.log(log.join('\n'));
console.log(`\n${added} new, ${updated} updated.`);
if (flag === '--write') {
  fs.writeFileSync(teamPath, JSON.stringify(team, null, 2) + '\n');
  console.log('Saved team.json. Run `npm run check` then `npm run build`.');
} else console.log('Preview only – add --write to save.');
