// "My card" editor: sign in with an email code/link, claim a card with an invite, edit it, see stats and contacts.
// Company owners also edit their company's shared info; admins make invites and manage every card.
// Security is enforced by the database (row level security); this page only shows what the database allows.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

const C = window.SC_CONFIG;
const ICONS = __ICONS__;
const THEMES = [['light', 'Light'], ['ahrens', 'Navy'], ['steel', 'Dark'], ['safety', 'Safety'], ['midnight', 'Midnight'], ['forest', 'Forest']];
const LINK_ICONS = ['link', 'web', 'linkedin', 'facebook', 'instagram', 'youtube', 'x', 'tiktok', 'bid', 'map', 'star', 'calendar'];
const sb = createClient(C.url, C.key, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'implicit' } });
const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
if (params.get('invite')) { try { localStorage.setItem('sc_invite', params.get('invite')); } catch (e) {} }
const pendingInvite = () => { try { return localStorage.getItem('sc_invite') || ''; } catch (e) { return ''; } };

// ---------- tiny DOM helper (all text goes through textContent) ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'text') el.textContent = v;
    else if (k === 'icon') el.insertAdjacentHTML('afterbegin', ICONS[v] || ICONS.link);
    else if (k === 'on') for (const [e, f] of Object.entries(v)) el.addEventListener(e, f);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c); };
  kids.forEach(add);
  return el;
}
const field = (label, input, hint) => h('div', {}, h('label', { text: label }), input, hint ? h('p', { class: 'hint', text: hint }) : null);
const okUrl = (u) => /^https:\/\//i.test(u || '');
const cardUrl = (slug) => `${C.base}/${slug}/`;
function toast(t) {
  const el = document.querySelector('.toast');
  el.textContent = t; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2200);
}
function fail(e) { console.error(e); toast(e?.message || 'Something went wrong'); }
const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
function downloadText(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
}

// ---------- state ----------
let session = null, me = null, team = null, tab = 'edit';

sb.auth.onAuthStateChange((_e, s) => { session = s; });
init();

async function init() {
  const { data } = await sb.auth.getSession();
  session = data.session;
  if (!session) return signInView();
  await loadMe();
}

async function loadMe() {
  const { data, error } = await sb.from('cards').select('*').eq('id', session.user.id).maybeSingle();
  if (error) return fail(error);
  me = data;
  if (!me) return claimView();
  team = null;
  if (me.team_id) {
    const r = await sb.from('teams').select('*').eq('id', me.team_id).maybeSingle();
    team = r.data || null;
  }
  document.documentElement.setAttribute('data-theme', team?.lock_theme ? team.theme : me.theme || 'light');
  mainView();
}

// ---------- sign in ----------
function signInView() {
  const email = h('input', { type: 'email', autocomplete: 'email', required: true, placeholder: 'you@example.com' });
  const code = h('input', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 10, placeholder: '6-digit code' });
  const msg = h('p', { class: 'msg' });
  const step2 = h('div', { hidden: true }, field('Code from the email', code, 'Or just tap the link in the email.'),
    h('button', { class: 'btn btn-primary', type: 'button', text: 'Sign in', on: { click: verify } }));
  async function send(e) {
    e.preventDefault();
    msg.textContent = 'Sending…';
    const redirect = location.origin + location.pathname + (pendingInvite() ? '?invite=' + encodeURIComponent(pendingInvite()) : '');
    const { error } = await sb.auth.signInWithOtp({ email: email.value.trim(), options: { emailRedirectTo: redirect, shouldCreateUser: true } });
    if (error) { msg.textContent = error.message; return; }
    msg.textContent = 'Check your email for a sign-in link.';
    step2.hidden = false;
  }
  async function verify() {
    const { data, error } = await sb.auth.verifyOtp({ email: email.value.trim(), token: code.value.trim(), type: 'email' });
    if (error) { msg.textContent = error.message; return; }
    session = data.session; loadMe();
  }
  app.replaceChildren(h('div', { class: 'panel', style: 'margin-top:40px' },
    h('h2', { text: pendingInvite() ? 'You’re invited – make your card' : 'Sign in to your card' }),
    h('p', { class: 'hint', text: 'No password. We email you a sign-in link.' }),
    h('form', { on: { submit: send } }, field('Email', email), h('button', { class: 'btn btn-primary', type: 'submit', text: 'Email me a sign-in link', style: 'margin-top:12px' })),
    step2, msg));
}

async function signOut() { await sb.auth.signOut(); session = null; me = null; signInView(); }

// ---------- claim a card with an invite ----------
function claimView() {
  const code = h('input', { value: pendingInvite(), placeholder: 'Invite code', autocapitalize: 'off' });
  const first = h('input', { autocomplete: 'given-name', required: true, maxlength: 60 });
  const last = h('input', { autocomplete: 'family-name', required: true, maxlength: 60 });
  const slug = h('input', { required: true, maxlength: 40, autocapitalize: 'off', placeholder: 'jane-doe' });
  const preview = h('p', { class: 'hint' });
  const msg = h('p', { class: 'msg' });
  let touched = false;
  const clean = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const upd = () => { if (!touched) slug.value = clean(first.value + ' ' + last.value); preview.textContent = 'Your card: ' + cardUrl(slug.value || '…'); };
  first.addEventListener('input', upd); last.addEventListener('input', upd);
  slug.addEventListener('input', () => { touched = true; slug.value = clean(slug.value); upd(); });
  upd();
  async function claim(e) {
    e.preventDefault();
    msg.textContent = 'Making your card…';
    const { error } = await sb.rpc('redeem_invite', { p_code: code.value, p_slug: slug.value, p_first: first.value, p_last: last.value });
    if (error) { msg.textContent = error.message; return; }
    try { localStorage.removeItem('sc_invite'); } catch (_) {}
    toast('Card created'); loadMe();
  }
  app.replaceChildren(
    topBar(),
    h('div', { class: 'panel' }, h('h2', { text: 'Make your card' }),
      h('p', { class: 'hint', text: 'You need an invite code to make a card. Ask the person who sent you the link.' }),
      h('form', { on: { submit: claim } },
        field('Invite code', code),
        h('div', { class: 'grid2' }, field('First name', first), field('Last name', last)),
        field('Card link', slug, 'Lowercase letters, numbers and dashes. This goes in your QR code, so pick it carefully.'),
        preview,
        h('button', { class: 'btn btn-primary', type: 'submit', text: 'Create my card', style: 'margin-top:12px' })),
      msg));
}

function topBar() {
  return h('div', { class: 'top' }, h('strong', { text: me ? `${me.first_name} ${me.last_name}`.trim() || 'My card' : 'My card' }),
    me ? h('a', { class: 'small', href: cardUrl(me.slug), target: '_blank', rel: 'noopener', text: 'View card' }) : null,
    h('button', { type: 'button', text: 'Sign out', on: { click: signOut } }));
}

// ---------- main ----------
function mainView() {
  const owner = team && team.owner === session.user.id;
  const tabs = [['edit', 'Edit'], ['share', 'QR & link'], ['stats', 'Stats'], ['contacts', 'Contacts']];
  if (owner || me.is_admin) tabs.push(['company', 'Company']);
  if (me.is_admin) tabs.push(['admin', 'Admin']);
  const body = h('div');
  app.replaceChildren(topBar(),
    h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, label]) =>
      h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === tab), text: label, on: { click: () => { tab = k; mainView(); } } }))),
    body);
  ({ edit: editTab, share: shareTab, stats: statsTab, contacts: contactsTab, company: companyTab, admin: adminTab }[tab] || editTab)(body);
}

// ---------- Edit ----------
function linksEditor(list) {
  const box = h('div');
  const rows = [];
  function row(l = { label: '', url: '', icon: 'link' }) {
    const icon = h('select', { name: 'icon' }, LINK_ICONS.map((i) => h('option', { value: i, text: i, selected: i === l.icon })));
    const label = h('input', { name: 'label', value: l.label || '', placeholder: 'Label', maxlength: 40 });
    const url = h('input', { name: 'url', value: l.url || '', placeholder: 'https://…', inputmode: 'url', autocapitalize: 'off' });
    const r = h('div', { class: 'linkrow' }, icon, label, url, h('button', { type: 'button', title: 'Remove', text: '×', on: { click: () => { r.remove(); rows.splice(rows.indexOf(o), 1); } } }));
    const o = { r, get: () => ({ icon: icon.value, label: label.value.trim(), url: url.value.trim() }) };
    rows.push(o); box.append(r);
  }
  (list || []).forEach(row);
  return { el: h('div', {}, box, h('button', { type: 'button', class: 'small', text: '+ Add link', on: { click: () => row() } })),
    value: () => rows.map((o) => o.get()).filter((l) => l.label || l.url) };
}

function editTab(body) {
  const f = {};
  const inp = (k, attrs = {}) => (f[k] = h('input', { value: me[k] || '', ...attrs }));
  const bio = h('textarea', { maxlength: 1000 }); bio.value = me.bio || ''; f.bio = bio;
  const links = linksEditor(me.links);
  const services = h('input', { value: (me.services || []).join(', '), placeholder: 'Demolition, Excavation' });
  const locked = team && team.lock_theme;
  const themeBox = h('div', { class: 'themes' }, THEMES.map(([v, label]) =>
    h('label', {}, h('input', { type: 'radio', name: 'theme', value: v, checked: me.theme === v, disabled: locked }), label)));
  const direct = h('select', {},
    h('option', { value: 'off', text: 'Show my card (normal)', selected: me.direct === 'off' }),
    h('option', { value: 'contact', text: 'Go straight to “Save contact”', selected: me.direct === 'contact' }),
    h('option', { value: 'link', text: 'Go straight to one link…', selected: okUrl(me.direct) }));
  const directUrl = h('input', { value: okUrl(me.direct) ? me.direct : '', placeholder: 'https://…', hidden: !okUrl(me.direct) });
  direct.addEventListener('change', () => { directUrl.hidden = direct.value !== 'link'; });
  const exch = h('input', { type: 'checkbox', checked: me.show_exchange });
  const msg = h('p', { class: 'msg' });

  // photo
  const av = h('div', { class: 'avatar' });
  const ini = () => ((me.first_name[0] || '') + (me.last_name[0] || '')).toUpperCase();
  const drawAv = () => av.replaceChildren(me.photo_url ? h('img', { src: me.photo_url, alt: '', on: { error: () => av.replaceChildren(ini()) } }) : ini());
  drawAv();
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, on: { change: async () => {
    if (!file.files[0]) return;
    try {
      toast('Uploading…');
      me.photo_url = await uploadImage(file.files[0], 'photo', 600, true);
      await sb.from('cards').update({ photo_url: me.photo_url }).eq('id', me.id).throwOnError();
      drawAv(); toast('Photo saved');
    } catch (e) { fail(e); }
  } } });

  async function save(e) {
    e.preventDefault();
    const lk = links.value();
    for (const l of lk) if (!l.label || !okUrl(l.url)) { msg.textContent = `Each link needs a label and a web address starting with https:// ("${l.label || l.url}")`; return; }
    if (direct.value === 'link' && !okUrl(directUrl.value.trim())) { msg.textContent = 'The “go straight to” link must start with https://'; return; }
    const ws = f.website.value.trim();
    if (ws && !okUrl(ws)) { msg.textContent = 'Website must start with https://'; return; }
    const upd = {
      first_name: f.first_name.value.trim(), last_name: f.last_name.value.trim(), title: f.title.value.trim(),
      email: f.email.value.trim(), mobile: f.mobile.value.trim(), office_phone: f.office_phone.value.trim(),
      bio: bio.value.trim(), links: lk, services: services.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20),
      direct: direct.value === 'link' ? directUrl.value.trim() : direct.value, show_exchange: exch.checked, website: ws,
    };
    if (!team) Object.assign(upd, { company: f.company.value.trim(), tagline: f.tagline.value.trim(), address: f.address.value.trim() });
    if (!locked) upd.theme = (themeBox.querySelector('input:checked') || {}).value || me.theme;
    if (!upd.first_name) { msg.textContent = 'First name is required.'; return; }
    msg.textContent = 'Saving…';
    const { data, error } = await sb.from('cards').update(upd).eq('id', me.id).select().single();
    if (error) { msg.textContent = error.message; return; }
    me = data; msg.textContent = '';
    toast('Saved – your card is updated');
    document.documentElement.setAttribute('data-theme', locked ? team.theme : me.theme);
  }

  body.append(h('form', { on: { submit: save } },
    h('div', { class: 'panel' }, h('h2', { text: 'Photo' }),
      h('div', { class: 'photo' }, av, h('div', {},
        h('button', { type: 'button', class: 'small', text: me.photo_url ? 'Change photo' : 'Add photo', on: { click: () => file.click() } }), ' ',
        me.photo_url ? h('button', { type: 'button', class: 'small', text: 'Remove', on: { click: async () => {
          await sb.from('cards').update({ photo_url: '' }).eq('id', me.id); me.photo_url = ''; drawAv(); toast('Photo removed');
        } } }) : null,
        h('p', { class: 'hint', text: 'A square headshot works best. It’s resized on your phone before upload.' }), file))),
    h('div', { class: 'panel' }, h('h2', { text: 'About you' }),
      h('div', { class: 'grid2' }, field('First name', inp('first_name', { maxlength: 60 })), field('Last name', inp('last_name', { maxlength: 60 }))),
      field('Job title', inp('title', { maxlength: 100 })),
      team ? h('p', { class: 'hint', text: `Company info (name, logo, address, company links) comes from ${team.name}.` })
        : [field('Company', inp('company', { maxlength: 120 })), field('Tagline', inp('tagline', { maxlength: 160 })), field('Address', inp('address', { maxlength: 200 }))],
      field('About me', bio, 'A line or two. Optional.')),
    h('div', { class: 'panel' }, h('h2', { text: 'How to reach you' }),
      h('div', { class: 'grid2' }, field('Cell', inp('mobile', { type: 'tel', maxlength: 40 })), field('Office', inp('office_phone', { type: 'tel', maxlength: 40 }))),
      field('Email', inp('email', { type: 'email', maxlength: 200 })),
      field('Website', inp('website', { inputmode: 'url', placeholder: 'https://…', autocapitalize: 'off' }))),
    h('div', { class: 'panel' }, h('h2', { text: 'Links' }), h('p', { class: 'hint', text: 'LinkedIn, Instagram, a calendar link, anything. Shown above any company links.' }), links.el),
    h('div', { class: 'panel' }, h('h2', { text: 'Services' }), field('Services (comma separated)', services, team?.services?.length ? `Your company’s services are shown instead.` : null)),
    h('div', { class: 'panel' }, h('h2', { text: 'Look & behavior' }),
      h('label', { text: 'Color theme' }), themeBox, locked ? h('p', { class: 'hint', text: 'Your company sets the colors.' }) : null,
      field('When someone taps or scans', direct), directUrl,
      h('label', { class: 'check' }, exch, 'Show the “Send me your info” button')),
    h('div', { class: 'sticky' }, msg, h('button', { class: 'btn btn-primary', type: 'submit', text: 'Save changes' }))));
}

// resize to a square-ish JPEG/PNG on the phone, then upload into the person's own folder
async function uploadImage(fileObj, kind, max, square) {
  const bmp = await createImageBitmap(fileObj);
  let sw = bmp.width, sh = bmp.height, sx = 0, sy = 0;
  if (square) { const s = Math.min(sw, sh); sx = (sw - s) / 2; sy = (sh - s) / 2; sw = sh = s; }
  const scale = Math.min(1, max / Math.max(sw, sh));
  const cv = h('canvas', { width: Math.round(sw * scale), height: Math.round(sh * scale) });
  cv.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
  const png = kind === 'logo';
  const blob = await new Promise((r) => cv.toBlob(r, png ? 'image/png' : 'image/jpeg', 0.85));
  const path = `${session.user.id}/${kind}-${Date.now()}.${png ? 'png' : 'jpg'}`;
  const { error } = await sb.storage.from('photos').upload(path, blob, { contentType: png ? 'image/png' : 'image/jpeg', upsert: false });
  if (error) throw error;
  return sb.storage.from('photos').getPublicUrl(path).data.publicUrl;
}

// ---------- Share ----------
function qrSvg(text, color) {
  return new Promise((res, rej) => window.QRCode.toString(text, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: color || '#0D2A85', light: '#FFFFFF' } },
    (err, s) => (err ? rej(err) : res(s))));
}
function shareTab(body) {
  const url = cardUrl(me.slug);
  const qrBox = h('div', { class: 'qrimg' });
  const color = h('input', { type: 'color', value: '#0D2A85', style: 'width:60px;height:40px;padding:2px' });
  let svg = '';
  const draw = async () => { svg = await qrSvg(url + '?s=qr', color.value); qrBox.innerHTML = svg; }; // svg is generated by the QR library
  color.addEventListener('input', draw); draw();
  async function png() {
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const cv = h('canvas', { width: 2400, height: 2400 });
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 2400, 2400); g.drawImage(img, 0, 0, 2400, 2400);
    cv.toBlob((b) => { const a = h('a', { href: URL.createObjectURL(b), download: `${me.slug}-qr.png` }); document.body.append(a); a.click(); a.remove(); });
  }
  const copy = (t) => navigator.clipboard?.writeText(t).then(() => toast('Copied'));
  body.append(
    h('div', { class: 'panel' }, h('h2', { text: 'Your link' }), h('p', {}, h('a', { href: url, target: '_blank', rel: 'noopener', class: 'code', text: url })),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-ghost', icon: 'copy', on: { click: () => copy(url) } }, 'Copy link'),
        h('button', { type: 'button', class: 'btn btn-ghost', icon: 'share', on: { click: () => navigator.share ? navigator.share({ url }).catch(() => {}) : copy(url) } }, 'Share'))),
    h('div', { class: 'panel', style: 'text-align:center' }, h('h2', { text: 'QR code' }), qrBox,
      h('p', { class: 'hint', text: 'For printing on cards, stickers, hard hats or truck doors. It never changes, even when you edit your card.' }),
      h('div', { style: 'display:flex;gap:10px;justify-content:center;align-items:center;margin:10px 0' }, h('span', { text: 'Color' }), color),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-ghost', text: 'Download PNG', on: { click: png } }),
        h('button', { type: 'button', class: 'btn btn-ghost', text: 'Download SVG', on: { click: () => downloadText(`${me.slug}-qr.svg`, svg, 'image/svg+xml') } }))),
    h('div', { class: 'panel' }, h('h2', { text: 'Tap card (NFC)' }),
      h('p', { class: 'hint', text: 'Give this exact link to whoever programs your tap card or sticker. The “?s=nfc” lets your stats count taps.' }),
      h('p', {}, h('span', { class: 'code', text: url + '?s=nfc' })),
      h('button', { type: 'button', class: 'small', text: 'Copy tap link', on: { click: () => copy(url + '?s=nfc') } })));
}

// ---------- Stats ----------
async function statsTab(body) {
  const days = h('select', { style: 'width:auto' }, [7, 30, 90, 365].map((d) => h('option', { value: d, text: `Last ${d} days`, selected: d === 30 })));
  const out = h('div');
  body.append(h('div', { class: 'panel' }, h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:10px' }, h('h2', { text: 'Stats' }), days), out));
  async function load() {
    out.replaceChildren(h('p', { class: 'hint', text: 'Loading…' }));
    const since = new Date(Date.now() - days.value * 864e5).toISOString();
    const [ev, ct] = await Promise.all([
      sb.from('events').select('event,detail,source,created_at').eq('card_id', me.id).gte('created_at', since).order('created_at', { ascending: false }).limit(10000),
      sb.from('contacts').select('id', { count: 'exact', head: true }).eq('card_id', me.id).gte('created_at', since),
    ]);
    if (ev.error) return fail(ev.error);
    const rows = ev.data;
    const n = (f) => rows.filter(f).length;
    const views = n((r) => r.event === 'view');
    const saves = n((r) => r.event === 'save_contact');
    const kpi = (v, l) => h('div', { class: 'kpi' }, h('b', { text: String(v) }), h('span', { text: l }));
    const by = (f) => { const m = {}; rows.filter(f).forEach((r) => { const k = r.detail || r.event; m[k] = (m[k] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
    const EV = { call: 'Call', text: 'Text', email: 'Email', share: 'Share', copy: 'Copy link', exchange_open: 'Opened “send your info”', save_contact: 'Saved contact' };
    out.replaceChildren(
      h('div', { class: 'kpis' }, kpi(views, 'Card views'), kpi(saves, 'Saved your contact'), kpi(ct.count || 0, 'Sent you their info'),
        kpi(n((r) => r.event === 'view' && r.source === 'qr'), 'QR scans'), kpi(n((r) => r.event === 'view' && r.source === 'nfc'), 'Taps'),
        kpi(views ? Math.round((saves / views) * 100) + '%' : '–', 'Save rate')),
      h('h2', { text: 'Clicks', style: 'margin-top:18px;font-size:15px' }),
      h('table', {}, h('tbody', {}, by((r) => !['view'].includes(r.event)).map(([k, v]) =>
        h('tr', {}, h('td', { text: EV[k] || k }), h('td', { text: String(v) }))))),
      rows.length ? null : h('p', { class: 'hint', text: 'No activity yet. Share your link or QR code and check back.' }));
  }
  days.addEventListener('change', load); load();
}

// ---------- Contacts ----------
async function contactsTab(body) {
  const { data, error } = await sb.from('contacts').select('*').eq('card_id', me.id).order('created_at', { ascending: false }).limit(2000);
  if (error) return fail(error);
  const q = h('input', { type: 'search', placeholder: 'Search contacts' });
  const tbody = h('tbody');
  const draw = () => {
    const s = q.value.toLowerCase();
    tbody.replaceChildren(...data.filter((c) => !s || [c.name, c.email, c.phone, c.company, c.note].join(' ').toLowerCase().includes(s)).map((c) =>
      h('tr', {}, h('td', { text: new Date(c.created_at).toLocaleDateString() }),
        h('td', {}, h('b', { text: c.name }), c.company ? h('div', { class: 'hint', text: c.company }) : null),
        h('td', {}, c.phone ? h('div', {}, h('a', { href: 'tel:' + c.phone.replace(/[^\d+]/g, ''), text: c.phone })) : null,
          c.email ? h('div', {}, h('a', { href: 'mailto:' + c.email, text: c.email })) : null),
        h('td', { text: c.note }),
        h('td', {}, c.lat != null ? h('a', { href: `https://maps.google.com/?q=${c.lat},${c.lon}`, target: '_blank', rel: 'noopener', text: 'Map' }) : null),
        h('td', {}, h('button', { type: 'button', class: 'small', text: 'Delete', on: { click: async () => {
          if (!confirm(`Delete ${c.name}?`)) return;
          const r = await sb.from('contacts').delete().eq('id', c.id);
          if (r.error) return fail(r.error);
          data.splice(data.indexOf(c), 1); draw();
        } } })))));
  };
  q.addEventListener('input', draw); draw();
  const csv = () => downloadText(`${me.slug}-contacts.csv`, ['Date,Name,Company,Phone,Email,Note,Source,Latitude,Longitude']
    .concat(data.map((c) => [c.created_at, c.name, c.company, c.phone, c.email, c.note, c.source, c.lat ?? '', c.lon ?? ''].map(csvCell).join(','))).join('\r\n'), 'text/csv');
  body.append(h('div', { class: 'panel' },
    h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:10px' }, h('h2', { text: `Contacts (${data.length})` }),
      h('button', { type: 'button', class: 'small', text: 'Export CSV', on: { click: csv } })),
    h('p', { class: 'hint', text: 'People who tapped “Send me your info” on your card.' }), q,
    h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Date', 'Name', 'Phone / email', 'Note', 'Where', ''].map((t) => h('th', { text: t })))), tbody))));
}

// ---------- Company (team owner / admin) ----------
async function companyTab(body) {
  let teams = team ? [team] : [];
  if (me.is_admin) { const r = await sb.from('teams').select('*').order('name'); if (!r.error) teams = r.data; }
  const pick = h('select', {}, teams.map((t) => h('option', { value: t.id, text: t.name, selected: t.id === team?.id })));
  const box = h('div');
  pick.addEventListener('change', () => draw(teams.find((t) => t.id === pick.value)));
  body.append(teams.length > 1 ? h('div', { class: 'panel' }, field('Company', pick)) : null, box);
  if (teams.length) draw(teams.find((t) => t.id === pick.value) || teams[0]);
  else box.append(h('div', { class: 'panel' }, h('p', { text: 'No companies yet. Make one in the Admin tab.' })));

  function draw(t) {
    const f = {};
    const inp = (k, a = {}) => (f[k] = h('input', { value: t[k] || '', ...a }));
    const about = h('textarea', { maxlength: 1000 }); about.value = t.about || '';
    const certs = h('input', { value: (t.certifications || []).join(', ') });
    const services = h('input', { value: (t.services || []).join(', ') });
    const theme = h('select', {}, THEMES.map(([v, l]) => h('option', { value: v, text: l, selected: t.theme === v })));
    const lock = h('input', { type: 'checkbox', checked: t.lock_theme });
    const links = linksEditor(t.links);
    const logoImg = h('img', { src: t.logo_url || '', alt: '', style: 'height:60px;border-radius:6px;background:#fff', hidden: !t.logo_url });
    const logoFile = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, on: { change: async () => {
      try { toast('Uploading…'); t.logo_url = await uploadImage(logoFile.files[0], 'logo', 400, false); logoImg.src = t.logo_url; logoImg.hidden = false; toast('Logo uploaded – click Save'); } catch (e) { fail(e); }
    } } });
    const msg = h('p', { class: 'msg' });
    const invites = h('div');
    async function save(e) {
      e.preventDefault();
      const lk = links.value();
      for (const l of lk) if (!l.label || !okUrl(l.url)) { msg.textContent = 'Each link needs a label and an https:// address.'; return; }
      const split = (s) => s.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20);
      const upd = { name: f.name.value.trim(), tagline: f.tagline.value.trim(), about: about.value.trim(), phone: f.phone.value.trim(), fax: f.fax.value.trim(),
        website: f.website.value.trim(), street: f.street.value.trim(), city: f.city.value.trim(), state: f.state.value.trim(), zip: f.zip.value.trim(),
        logo_url: t.logo_url || '', theme: theme.value, lock_theme: lock.checked, certifications: split(certs.value), services: split(services.value), links: lk };
      const { data, error } = await sb.from('teams').update(upd).eq('id', t.id).select().single();
      if (error) { msg.textContent = error.message; return; }
      Object.assign(t, data); if (team && team.id === t.id) team = t;
      msg.textContent = ''; toast('Company saved – every card on this company is updated');
    }
    box.replaceChildren(h('form', { on: { submit: save } },
      h('div', { class: 'panel' }, h('h2', { text: 'Company info' }), h('p', { class: 'hint', text: 'Shown on every card in this company.' }),
        h('div', { class: 'photo' }, logoImg, h('button', { type: 'button', class: 'small', text: 'Upload logo', on: { click: () => logoFile.click() } }), logoFile),
        field('Name', inp('name', { maxlength: 120 })), field('Tagline', inp('tagline', { maxlength: 160 })), field('About', about),
        h('div', { class: 'grid2' }, field('Phone', inp('phone')), field('Fax', inp('fax'))),
        field('Website', inp('website', { placeholder: 'https://…' })), field('Street', inp('street')),
        h('div', { class: 'grid2' }, field('City', inp('city')), h('div', { class: 'grid2' }, field('State', inp('state')), field('ZIP', inp('zip')))),
        field('Certifications (comma separated)', certs), field('Services (comma separated)', services)),
      h('div', { class: 'panel' }, h('h2', { text: 'Company links' }), links.el),
      h('div', { class: 'panel' }, h('h2', { text: 'Colors' }), field('Theme', theme), h('label', { class: 'check' }, lock, 'Everyone in the company uses this theme')),
      h('div', { class: 'sticky' }, msg, h('button', { class: 'btn btn-primary', type: 'submit', text: 'Save company' }))),
      inviteMaker(t.id, `Invite people to ${t.name}`), invites);
  }
}

function inviteMaker(teamId, title) {
  const uses = h('input', { type: 'number', min: 1, max: 500, value: 1, style: 'width:90px' });
  const note = h('input', { placeholder: 'Who is it for? (just for you)', maxlength: 120 });
  const out = h('div');
  async function make() {
    const { data, error } = await sb.rpc('create_invite', { p_team: teamId, p_uses: +uses.value || 1, p_note: note.value });
    if (error) return fail(error);
    const link = `${C.base}/app/?invite=${data}`;
    out.replaceChildren(h('p', {}, 'Send them this link: ', h('span', { class: 'code', text: link })),
      h('button', { type: 'button', class: 'small', text: 'Copy invite link', on: { click: () => navigator.clipboard?.writeText(link).then(() => toast('Copied')) } }),
      h('p', { class: 'hint', text: `Code ${data} · works ${uses.value} time(s) · expires in 30 days` }));
  }
  return h('div', { class: 'panel' }, h('h2', { text: title }),
    h('p', { class: 'hint', text: 'They sign in with their email, pick their card link, and fill in their own info.' }),
    h('div', { class: 'grid2' }, field('How many people can use it', uses), field('Note', note)),
    h('button', { type: 'button', class: 'btn btn-primary', text: 'Make invite link', style: 'margin-top:10px', on: { click: make } }), out);
}

// ---------- Admin ----------
async function adminTab(body) {
  const [cards, teams, invs] = await Promise.all([
    sb.from('cards').select('id,slug,first_name,last_name,title,email,team_id,active,is_admin,updated_at').order('created_at'),
    sb.from('teams').select('id,name,owner').order('name'),
    sb.from('invites').select('*').order('created_at', { ascending: false }).limit(200),
  ]);
  for (const r of [cards, teams, invs]) if (r.error) return fail(r.error);
  const teamSel = (val) => h('select', {}, h('option', { value: '', text: '(no company)' }), teams.data.map((t) => h('option', { value: t.id, text: t.name, selected: t.id === val })));
  const newTeam = h('input', { placeholder: 'Company name' });
  const newOwner = h('input', { placeholder: 'Owner’s card link, e.g. jane-doe (optional)', autocapitalize: 'off' });
  const invTeam = teamSel(null);
  const invBox = h('div');
  body.append(
    h('div', { class: 'panel' }, h('h2', { text: `Cards (${cards.data.length})` }), h('div', { class: 'tablewrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Card', 'Company', 'On', ''].map((t) => h('th', { text: t })))),
      h('tbody', {}, cards.data.map((c) => {
        const sel = teamSel(c.team_id); const on = h('input', { type: 'checkbox', checked: c.active, style: 'width:auto' });
        return h('tr', {}, h('td', {}, h('a', { href: cardUrl(c.slug), target: '_blank', rel: 'noopener', text: `${c.first_name} ${c.last_name}`.trim() || c.slug }),
          h('div', { class: 'hint', text: `/${c.slug}/ · ${c.email}${c.is_admin ? ' · admin' : ''}` })),
          h('td', {}, sel), h('td', {}, on),
          h('td', {}, h('button', { type: 'button', class: 'small', text: 'Save', on: { click: async () => {
            const r = await sb.rpc('admin_set_card', { p_slug: c.slug, p_team: sel.value || null, p_active: on.checked });
            if (r.error) fail(r.error); else toast('Saved');
          } } })));
      }))))),
    (() => { const p = inviteMakerAdmin(invTeam, invBox); return p; })(),
    h('div', { class: 'panel' }, h('h2', { text: 'Invites' }), h('div', { class: 'tablewrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Code', 'For', 'Company', 'Used', 'Expires', ''].map((t) => h('th', { text: t })))),
      h('tbody', {}, invs.data.map((i) => h('tr', {}, h('td', {}, h('span', { class: 'code', text: i.code })), h('td', { text: i.note + (i.make_admin ? ' (admin)' : '') }),
        h('td', { text: teams.data.find((t) => t.id === i.team_id)?.name || '–' }), h('td', { text: `${i.uses}/${i.max_uses}` }),
        h('td', { text: new Date(i.expires_at).toLocaleDateString() }),
        h('td', {}, h('button', { type: 'button', class: 'small', text: 'Cancel', on: { click: async (e) => {
          const r = await sb.from('invites').delete().eq('code', i.code); if (r.error) return fail(r.error); e.target.closest('tr').remove();
        } } })))))))),
    h('div', { class: 'panel' }, h('h2', { text: 'New company' }),
      h('p', { class: 'hint', text: 'A company shares its name, logo, address, links and colors across its people’s cards. The owner can edit it and invite their own people.' }),
      field('Name', newTeam), field('Owner', newOwner),
      h('button', { type: 'button', class: 'btn btn-primary', text: 'Create company', style: 'margin-top:10px', on: { click: async () => {
        if (!newTeam.value.trim()) return;
        const r = await sb.rpc('create_team', { p_name: newTeam.value.trim(), p_owner_slug: newOwner.value.trim() || null });
        if (r.error) return fail(r.error);
        toast('Company created'); mainView();
      } } })));
}
function inviteMakerAdmin(teamSelect, out) {
  const uses = h('input', { type: 'number', min: 1, max: 500, value: 1 });
  const note = h('input', { placeholder: 'Who is it for?', maxlength: 120 });
  return h('div', { class: 'panel' }, h('h2', { text: 'Invite someone' }),
    h('p', { class: 'hint', text: 'Pick a company to put them on it (they get its logo and info), or none for a personal card – good for friends.' }),
    field('Company', teamSelect), h('div', { class: 'grid2' }, field('How many people can use it', uses), field('Note', note)),
    h('button', { type: 'button', class: 'btn btn-primary', text: 'Make invite link', style: 'margin-top:10px', on: { click: async () => {
      const { data, error } = await sb.rpc('create_invite', { p_team: teamSelect.value || null, p_uses: +uses.value || 1, p_note: note.value });
      if (error) return fail(error);
      const link = `${C.base}/app/?invite=${data}`;
      out.replaceChildren(h('p', {}, 'Send them: ', h('span', { class: 'code', text: link })),
        h('button', { type: 'button', class: 'small', text: 'Copy invite link', on: { click: () => navigator.clipboard?.writeText(link).then(() => toast('Copied')) } }));
    } } }), out);
}
