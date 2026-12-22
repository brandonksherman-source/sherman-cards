#!/usr/bin/env node
// Builds the whole site into dist/ from team.json.
//   node build.mjs            -> build
//   node build.mjs --check    -> only validate team.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { icon, icons } from './src/icons.mjs';
import { buildWalletPasses } from './scripts/wallet.mjs';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const DIST = path.join(ROOT, 'dist');
const team = JSON.parse(fs.readFileSync(path.join(ROOT, 'team.json'), 'utf8'));
const THEMES = ['ahrens', 'steel', 'safety', 'light', 'midnight', 'forest'];
// Live mode: cards are stored in Supabase and everyone edits their own at /app/. Off until both values are filled in.
const LIVE = !!(team.site.supabase_url && team.site.supabase_anon_key);

// ---------- helpers ----------
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const vesc = (s = '') => String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
const digits = (s = '') => String(s).replace(/[^\d+]/g, '');
const safeUrl = (u = '') => (/^(https?:|mailto:|tel:|sms:)/i.test(u) ? u : '');
const base = team.site.base_url.replace(/\/+$/, '');
const hash = (buf) => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 8);
const write = (rel, data) => { const f = path.join(DIST, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };

// ---------- validate & merge ----------
function validate() {
  const errs = [];
  if (!/^https:\/\//.test(team.site.base_url)) errs.push('site.base_url must start with https://');
  if (team.site.supabase_url && !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(team.site.supabase_url)) errs.push('site.supabase_url should look like https://abcdefgh.supabase.co (no slash at the end)');
  if (team.site.supabase_anon_key && !/^(eyJ[\w-]+\.[\w-]+\.[\w-]+|sb_publishable_[\w-]+)$/.test(team.site.supabase_anon_key)) errs.push('site.supabase_anon_key should be the anon / publishable key (never the service_role or secret key)');
  if (/service_role/.test(Buffer.from((team.site.supabase_anon_key || '').split('.')[1] || '', 'base64').toString())) errs.push('site.supabase_anon_key is the SECRET service_role key – use the anon / publishable key instead');
  if (team.site.backend_url && !/^https:\/\/script\.google\.com\//.test(team.site.backend_url)) errs.push('site.backend_url should be a https://script.google.com/... web app URL');
  const seen = new Set();
  for (const m of team.members) {
    const who = m.slug || '(no slug)';
    if (!/^[a-z0-9-]{2,40}$/.test(m.slug || '')) errs.push(`${who}: slug must be 2–40 lowercase letters, numbers or dashes`);
    if (seen.has(m.slug)) errs.push(`${who}: duplicate slug`);
    seen.add(m.slug);
    if (!m.first_name || !m.last_name) errs.push(`${who}: first_name and last_name are required`);
    if (!m.email && !m.mobile && !m.office_phone) errs.push(`${who}: needs at least an email or a phone`);
    if (m.photo && !fs.existsSync(path.join(ROOT, 'photos', m.photo))) errs.push(`${who}: photo photos/${m.photo} not found`);
    if (m.theme && !THEMES.includes(m.theme)) errs.push(`${who}: theme must be one of ${THEMES.join(', ')}`);
    const d = m.direct || 'off';
    if (!(d === 'off' || d === 'contact' || /^https:\/\//.test(d))) errs.push(`${who}: direct must be "off", "contact" or an https:// link`);
    if ((m.links || []).length > team.rules.max_member_links) errs.push(`${who}: more than ${team.rules.max_member_links} personal links`);
    for (const l of m.links || []) if (!safeUrl(l.url)) errs.push(`${who}: link "${l.label}" must start with https://`);
  }
  if (!THEMES.includes(team.company.theme)) errs.push(`company.theme must be one of ${THEMES.join(', ')}`);
  return errs;
}

function merged(m) {
  const c = team.company, r = team.rules;
  const memberLinks = r.allow_member_links ? (m.links || []) : [];
  const companyLinks = r.lock_company_links ? c.links : (m.company_links ?? c.links);
  return {
    ...m,
    name: `${m.first_name} ${m.last_name}`,
    theme: r.lock_theme ? c.theme : (m.theme || c.theme),
    services: r.lock_services ? c.services : (m.services || c.services),
    links: [...memberLinks, ...companyLinks].filter((l) => safeUrl(l.url)),
    url: `${base}/${m.slug}/`,
    direct: m.direct || 'off',
  };
}

// ---------- vCard ----------
function vcard(m, photoB64) {
  const c = team.company, a = c.address;
  const L = ['BEGIN:VCARD', 'VERSION:3.0',
    `N:${vesc(m.last_name)};${vesc(m.first_name)};;;`, `FN:${vesc(m.name)}`,
    `ORG:${vesc(c.name)}`];
  if (m.title) L.push(`TITLE:${vesc(m.title)}`);
  if (m.mobile) L.push(`TEL;TYPE=CELL,VOICE:${m.mobile}`);
  if (m.office_phone) L.push(`TEL;TYPE=WORK,VOICE:${m.office_phone}`);
  if (c.fax) L.push(`TEL;TYPE=WORK,FAX:${c.fax}`);
  if (m.email) L.push(`EMAIL;TYPE=INTERNET,WORK:${m.email}`);
  L.push(`ADR;TYPE=WORK:;;${vesc(a.street)};${vesc(a.city)};${vesc(a.state)};${vesc(a.zip)};${vesc(a.country)}`);
  L.push(`URL;TYPE=WORK:${c.website}`);
  L.push(`URL:${m.url}`);
  for (const l of m.links) {
    if (/linkedin|facebook|instagram|youtube/i.test(l.icon || '')) L.push(`X-SOCIALPROFILE;TYPE=${l.icon}:${l.url}`);
  }
  L.push(`NOTE:${vesc([c.tagline, 'Services: ' + m.services.join(', '), c.certifications.length ? 'Certified: ' + c.certifications.join(', ') : ''].filter(Boolean).join('\n'))}`);
  if (photoB64) L.push(`PHOTO;ENCODING=b;TYPE=JPEG:${photoB64}`);
  L.push(`REV:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`, 'END:VCARD');
  // fold long lines at 75 octets per RFC 2426
  return L.map((line) => line.length <= 75 ? line : line.match(/.{1,74}/g).join('\r\n ')).join('\r\n') + '\r\n';
}

// ---------- QR ----------
async function qrSvg(url, withLogo) {
  const svg = await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'H', margin: 2, color: { dark: '#0D2A85', light: '#FFFFFF' } });
  if (!withLogo) return svg;
  const vb = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  const size = +vb[1];
  const box = size * 0.24, x = (size - box) / 2;
  const logo = fs.readFileSync(path.join(ROOT, 'src', 'logo.svg'), 'utf8').replace(/<svg[^>]*>/, '').replace('</svg>', '');
  const lw = box * 0.78, lh = lw * 752 / 600;
  const overlay = `<rect x="${x}" y="${x}" width="${box}" height="${box}" rx="${box * 0.12}" fill="#FFFFFF"/>` +
    `<svg x="${(size - lw * 0.8) / 2}" y="${(size - lh * 0.8) / 2}" width="${lw * 0.8}" height="${lh * 0.8}" viewBox="0 0 600 752">${logo}</svg>`;
  return svg.replace('</svg>', overlay + '</svg>');
}

// ---------- page ----------
function page(m, assets, hasPhoto, wallet) {
  const c = team.company, a = c.address;
  const initials = (m.first_name[0] + m.last_name[0]).toUpperCase();
  const tel = m.mobile || m.office_phone;
  const cfg = {
    slug: m.slug, name: m.name, first: m.first_name, company: c.name, url: m.url,
    vcf: `${m.slug}.vcf`, backend: team.site.backend_url || '', direct: m.direct,
  };
  const action = (href, ic, label, track) => href ? `<a href="${esc(href)}" data-track="${track}">${icon(ic)}${label}</a>` : '';
  const links = m.links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener" data-track="link" data-detail="${esc(l.label)}">${icon(l.icon)}<span>${esc(l.label)}</span></a>`).join('');
  const walletBtns = [
    wallet.apple ? `<a class="btn btn-ghost" href="${m.slug}.pkpass" data-track="wallet" data-detail="apple">${icon('wallet')}Add to Apple Wallet</a>` : '',
    wallet.google ? `<a class="btn btn-ghost" href="${esc(wallet.google)}" target="_blank" rel="noopener" data-track="wallet" data-detail="google">${icon('wallet')}Add to Google Wallet</a>` : '',
  ].join('');
  const desc = `${m.title ? m.title + ' at ' : ''}${c.name} – ${c.services.slice(0, 3).join(', ')}`;
  return `<!doctype html>
<html lang="en" data-theme="${m.theme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(m.name)} – ${esc(c.name)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(m.name)} – ${esc(c.name)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(m.url)}">
<meta property="og:image" content="${esc(hasPhoto ? m.url + 'photo.jpg' : base + '/og.png')}">
<meta name="theme-color" content="#0D2A85">
<link rel="icon" href="../${assets.logo}" type="image/svg+xml">
<link rel="apple-touch-icon" href="../apple-touch-icon.png">
<link rel="stylesheet" href="../${assets.css}">
<script id="cfg" type="application/json">${JSON.stringify(cfg).replace(/</g, '\\u003c')}</script>
<script src="../${assets.js}" defer></script>
</head>
<body>
<main class="wrap">
  <div class="band"><a class="logo" href="${esc(c.website)}" aria-label="${esc(c.name)} website"><img src="../${assets.logo}" alt=""></a></div>
  <div class="card">
    <div class="avatar">${hasPhoto ? `<img src="photo.jpg" alt="${esc(m.name)}">` : initials}</div>
    <h1>${esc(m.name)}</h1>
    ${m.title ? `<p class="title">${esc(m.title)}</p>` : ''}
    <p class="company">${esc(c.name)}</p>
    ${c.tagline ? `<p class="tagline">${esc(c.tagline)}</p>` : ''}

    <div class="actions">
      ${action(tel ? 'tel:' + digits(tel) : '', 'phone', 'Call', 'call')}
      ${action(m.mobile ? 'sms:' + digits(m.mobile) : '', 'sms', 'Text', 'text')}
      ${action(m.email ? 'mailto:' + m.email : '', 'email', 'Email', 'email')}
    </div>

    <a class="btn btn-primary" href="${m.slug}.vcf" download="${esc(m.name)}.vcf" data-track="save_contact">${icon('save')}Save contact</a>
    <button class="btn btn-accent" id="open-exchange" type="button" data-track="exchange_open">${icon('exchange')}Send ${esc(m.first_name)} your info</button>
    ${walletBtns}

    ${m.bio ? `<section><h2>About me</h2><p class="about">${esc(m.bio)}</p></section>` : ''}

    ${links ? `<section class="links"><h2>Links</h2>${links}</section>` : ''}

    <section><h2>What we do</h2><div class="chips">${m.services.map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div></section>

    <section><h2>${esc(c.name)}</h2><p class="about">${esc(c.about)}</p>
      ${c.certifications.length ? `<div class="certs">${c.certifications.map(esc).join(' · ')} Certified</div>` : ''}
    </section>

    <section class="qrbox"><h2>Share this card</h2>
      <img src="qr.svg" alt="QR code for ${esc(m.name)}'s card" width="200" height="200">
      <p>Have them scan this with their phone camera.</p>
      <div class="row">
        <button class="btn btn-ghost" id="share" type="button" data-track="share">${icon('share')}Share</button>
        <button class="btn btn-ghost" id="copy" type="button" data-track="copy">${icon('copy')}Copy link</button>
      </div>
    </section>
  </div>
  <footer>
    <a href="tel:${digits(c.phone)}">${esc(c.phone)}</a> · ${esc(a.street)} ${esc(a.city)}, ${esc(a.state)} ${esc(a.zip)}<br>
    <a href="${esc(c.website)}">${esc(c.website.replace(/^https?:\/\//, ''))}</a>
  </footer>
</main>

<dialog id="exchange" aria-labelledby="xh">
  <form>
    <h3 id="xh">Send ${esc(m.first_name)} your info</h3>
    <p class="sub">${esc(m.first_name)} gets your contact right away.</p>
    <div class="hp" aria-hidden="true"><label>Website <input name="website" tabindex="-1" autocomplete="off"></label></div>
    <label for="x-name">Name *</label><input id="x-name" name="name" autocomplete="name" required maxlength="100">
    <label for="x-phone">Phone</label><input id="x-phone" name="phone" type="tel" autocomplete="tel" maxlength="40">
    <label for="x-email">Email</label><input id="x-email" name="email" type="email" autocomplete="email" maxlength="120">
    <label for="x-company">Company</label><input id="x-company" name="company" autocomplete="organization" maxlength="120">
    <label for="x-note">Note (project, address, what you need)</label><textarea id="x-note" name="note" maxlength="1000"></textarea>
    <label class="check"><input type="checkbox" name="where" value="1"> Add where we met (uses your location once)</label>
    <div class="msg" role="status"></div>
    <button class="btn btn-primary" type="submit">Send</button>
    <button class="btn btn-ghost" type="button" data-close>Cancel</button>
  </form>
</dialog>
<div class="toast" role="status"></div>
</body>
</html>
`;
}

function indexPage(members, assets) {
  const c = team.company;
  return `<!doctype html><html lang="en" data-theme="${c.theme}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(c.name)} – Team cards</title>
<meta name="robots" content="noindex"><link rel="icon" href="${assets.logo}" type="image/svg+xml">
<link rel="stylesheet" href="${assets.css}"></head><body><main class="wrap">
<div class="band"><a class="logo" href="${esc(c.website)}"><img src="${assets.logo}" alt=""></a></div>
<div class="card" style="padding-top:20px"><h1>${esc(c.name)}</h1><p class="tagline">${esc(c.tagline)}</p>
<section class="links"><h2>Our team</h2>
${members.map((m) => `<a href="${m.slug}/">${icon('save')}<span>${esc(m.name)}${m.title ? ' – ' + esc(m.title) : ''}</span></a>`).join('')}
</section></div></main></body></html>`;
}

// ---------- main ----------
const errs = validate();
if (errs.length) { console.error('team.json problems:\n - ' + errs.join('\n - ')); process.exit(1); }
if (process.argv.includes('--check')) { console.log('team.json OK'); process.exit(0); }

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

// fingerprinted shared assets so phones never show a stale design after an update
const assets = {};
for (const [key, file] of [['css', 'styles.css'], ['js', 'profile.js'], ['logo', 'logo.svg']]) {
  const buf = fs.readFileSync(path.join(ROOT, 'src', file));
  const ext = path.extname(file);
  assets[key] = `assets/${path.basename(file, ext)}.${hash(buf)}${ext}`;
  write(assets[key], buf);
}
const logoSvg = fs.readFileSync(path.join(ROOT, 'src', 'logo.svg'));
write('apple-touch-icon.png', await sharp(logoSvg, { density: 300 }).resize(180, 180, { fit: 'contain', background: '#9297C4' }).png().toBuffer());
write('og.png', await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#0D2A85' } })
  .composite([{ input: await sharp(logoSvg, { density: 300 }).resize(300, 376).png().toBuffer(), gravity: 'center' }]).png().toBuffer());

if (LIVE) {
  await buildLive();
  process.exit(0);
}

const active = team.members.filter((m) => m.active !== false).map(merged);
const roster = [];
for (const m of active) {
  const dir = m.slug;
  let photoB64 = '', hasPhoto = false;
  if (m.photo) {
    const src = path.join(ROOT, 'photos', m.photo);
    write(`${dir}/photo.jpg`, await sharp(src).rotate().resize(480, 480, { fit: 'cover' }).jpeg({ quality: 82 }).toBuffer());
    photoB64 = (await sharp(src).rotate().resize(256, 256, { fit: 'cover' }).jpeg({ quality: 75 }).toBuffer()).toString('base64');
    hasPhoto = true;
  }
  write(`${dir}/${m.slug}.vcf`, vcard(m, photoB64));

  // QR codes: printed codes carry ?s=qr so stats can tell a scan from a tap (?s=nfc) or a typed link.
  const qrUrl = `${m.url}?s=qr`;
  const svg = await qrSvg(qrUrl, true);
  write(`${dir}/qr.svg`, svg);
  write(`${dir}/qr-plain.svg`, await qrSvg(qrUrl, false));
  write(`${dir}/qr-print.png`, await sharp(Buffer.from(svg), { density: 1200 }).resize(2400, 2400).png().toBuffer());
  write(`${dir}/nfc.txt`, `Program the tap chip on ${m.name}'s card with this exact link:\n${m.url}?s=nfc\n\nPrinted QR code link:\n${qrUrl}\n`);

  const wallet = await buildWalletPasses(m, team, path.join(DIST, dir), ROOT);
  write(`${dir}/index.html`, page(m, assets, hasPhoto, wallet));
  roster.push({ slug: m.slug, name: m.name, title: m.title || '', email: m.email || '', notify: m.notify_on_contact !== false, direct: m.direct });
}

write('index.html', indexPage(active, assets));
// The Apps Script backend reads this to know who to email when someone sends their info.
write('members.json', JSON.stringify({ updated: new Date().toISOString(), members: roster }, null, 2));
write('404.html', `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found</title><link rel="stylesheet" href="${new URL(base).pathname.replace(/\/$/, '')}/${assets.css}"><main class="wrap"><div class="card" style="margin-top:40px;padding-top:20px"><h1>Card not found</h1><p class="title"><a href="${esc(team.company.website)}">${esc(team.company.name)}</a> · <a href="tel:${digits(team.company.phone)}">${esc(team.company.phone)}</a></p></div></main>`);

// admin dashboard
for (const f of fs.readdirSync(path.join(ROOT, 'src', 'admin'))) {
  let s = fs.readFileSync(path.join(ROOT, 'src', 'admin', f), 'utf8');
  s = s.replaceAll('__BACKEND__', team.site.backend_url || '').replaceAll('__CSS__', '../' + assets.css).replaceAll('__LOGO__', '../' + assets.logo);
  write(`admin/${f}`, s);
}

// custom domain for GitHub Pages
const host = new URL(base).host;
if (!host.endsWith('github.io')) write('CNAME', host + '\n');
write('.nojekyll', '');

console.log(`Built ${active.length} card(s) into dist/ for ${base}`);
for (const m of active) console.log(`  ${m.url}   (direct: ${m.direct})`);
if (!team.site.backend_url) console.log('  Note: backend_url is blank – contact exchange and stats are off until the Apps Script is set up.');

// ---------- live (Supabase) site ----------
async function buildLive() {
  const bp = new URL(base).pathname.replace(/\/$/, '');               // e.g. /sherman-cards
  const abs = (a) => `${bp}/${a}`;
  const cfg = JSON.stringify({ url: team.site.supabase_url, key: team.site.supabase_anon_key, base }).replace(/</g, '\\u003c');
  const iconsJson = JSON.stringify(icons);
  const put = (name, text) => { const a = `assets/${name}.${hash(Buffer.from(text))}.js`; write(a, text); return a; };
  const cardJs = put('card', fs.readFileSync(path.join(ROOT, 'src/live/card.js'), 'utf8').replace('__ICONS__', iconsJson));
  const appJs = put('app', fs.readFileSync(path.join(ROOT, 'src/live/app.js'), 'utf8').replace('__ICONS__', iconsJson));
  write('assets/ahrens-logo.svg', fs.readFileSync(path.join(ROOT, 'src', 'logo.svg')));  // stable address the database points at
  const qrLib = abs(put('qrcode', fs.readFileSync(path.join(ROOT, 'src/vendor/qrcode.js'), 'utf8')));  // our own copy, no outside scripts on cards

  // Every card address (/brandon/, /jane-doe/ …) is served this page by GitHub Pages, and card.js fills it in.
  write('404.html', `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Digital business card</title>
<meta name="theme-color" content="#0D2A85">
<link rel="apple-touch-icon" href="${abs('apple-touch-icon.png')}">
<link rel="stylesheet" href="${abs(assets.css)}">
<script>window.SC_CONFIG = ${cfg};</script>
<script src="${qrLib}" defer></script>
<script src="${abs(cardJs)}" defer></script>
</head>
<body>
<main class="wrap" id="root"><div class="band"></div><div class="card" style="min-height:300px"></div></main>
<dialog id="exchange" aria-labelledby="xh">
  <form>
    <h3 id="xh">Send your info</h3>
    <p class="sub"></p>
    <div class="hp" aria-hidden="true"><label>Website <input name="website" tabindex="-1" autocomplete="off"></label></div>
    <label for="x-name">Name *</label><input id="x-name" name="name" autocomplete="name" required maxlength="100">
    <label for="x-phone">Phone</label><input id="x-phone" name="phone" type="tel" autocomplete="tel" maxlength="40">
    <label for="x-email">Email</label><input id="x-email" name="email" type="email" autocomplete="email" maxlength="120">
    <label for="x-company">Company</label><input id="x-company" name="company" autocomplete="organization" maxlength="120">
    <label for="x-note">Note</label><textarea id="x-note" name="note" maxlength="1000"></textarea>
    <label class="check"><input type="checkbox" name="where" value="1"> Add where we met (uses your location once)</label>
    <div class="msg" role="status"></div>
    <button class="btn btn-primary" type="submit">Send</button>
    <button class="btn btn-ghost" type="button" data-close>Cancel</button>
  </form>
</dialog>
<div class="toast" role="status"></div>
</body>
</html>
`);

  write('app/index.html', fs.readFileSync(path.join(ROOT, 'src/live/app.html'), 'utf8')
    .replace('__CSS__', abs(assets.css)).replace('__CFG__', cfg).replace('__APPJS__', abs(appJs)).replace('__QRJS__', qrLib));

  write('index.html', `<!doctype html><html lang="en" data-theme="light"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Digital business cards</title>
<meta name="robots" content="noindex"><link rel="stylesheet" href="${abs(assets.css)}"></head><body><main class="wrap">
<div class="band"></div><div class="card" style="padding-top:24px"><h1>Digital business cards</h1>
<p class="title">Your card, your QR code, your tap card – and you can change it anytime.</p>
<section><a class="btn btn-primary" href="app/">Sign in / make my card</a></section>
<p class="hint" style="text-align:center;color:var(--muted);font-size:14px;margin-top:14px">Making a card needs an invite.</p>
</div></main></body></html>`);
  write('.nojekyll', '');
  const host = new URL(base).host;
  if (!host.endsWith('github.io')) write('CNAME', host + '\n');
  console.log(`Built the live site into dist/ for ${base}`);
  console.log(`  Editor: ${base}/app/`);
}
