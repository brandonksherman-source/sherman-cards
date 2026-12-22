// Live card page (used when the site runs on Supabase). GitHub Pages serves 404.html for any card address,
// e.g. /sherman-cards/brandon/, and this script loads that person's card from the database and draws it.
// Everything from the database is set with textContent; only https/mailto/tel links are used.
(function () {
  var C = window.SC_CONFIG;
  var ICONS = __ICONS__;
  var basePath = new URL(C.base).pathname.replace(/\/$/, '');
  var path = location.pathname;
  if (path.indexOf(basePath) === 0) path = path.slice(basePath.length);
  var slug = (path.split('/').filter(Boolean)[0] || '').toLowerCase();
  var params = new URLSearchParams(location.search);
  var source = (params.get('s') || 'link').replace(/[^a-z0-9_-]/gi, '').slice(0, 10) || 'link';
  var root = document.getElementById('root');

  function rpc(fn, body) {
    return fetch(C.url + '/rest/v1/rpc/' + fn, {
      method: 'POST', keepalive: true,
      headers: { apikey: C.key, Authorization: 'Bearer ' + C.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  }
  function track(ev, detail) { rpc('log_event', { p_slug: slug, p_event: ev, p_detail: detail || '', p_source: source }).catch(function () {}); }

  function h(tag, attrs) {
    var el = document.createElement(tag);
    for (var k in attrs || {}) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k === 'icon') el.insertAdjacentHTML('afterbegin', ICONS[v] || ICONS.link); // icons are our own SVG
      else if (k === 'on') for (var e in v) el.addEventListener(e, v[e]);
      else el.setAttribute(k, v);
    }
    var add = function (c) { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c); };
    for (var i = 2; i < arguments.length; i++) add(arguments[i]);
    return el;
  }
  var okUrl = function (u) { return /^(https:\/\/|mailto:|tel:|sms:)/i.test(u || '') ? u : ''; };
  var digits = function (s) { return String(s || '').replace(/[^\d+]/g, ''); };

  function notFound() {
    document.title = 'Card not found';
    root.replaceChildren(h('div', { class: 'card', style: 'margin-top:40px;padding-top:20px' },
      h('h1', { text: 'Card not found' }),
      h('p', { class: 'title', text: 'Check the link, or ask the person to share their card again.' })));
  }

  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) return notFound();

  rpc('get_card', { p_slug: slug }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
    if (!d) return notFound();
    render(d);
  }).catch(function () {
    root.replaceChildren(h('div', { class: 'card', style: 'margin-top:40px;padding-top:20px' },
      h('h1', { text: 'Could not load this card' }), h('p', { class: 'title', text: 'Check your connection and try again.' })));
  });

  function vcard(d, photoB64) {
    var e = function (s) { return String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1'); };
    var t = d.team || {};
    var L = ['BEGIN:VCARD', 'VERSION:3.0', 'N:' + e(d.last_name) + ';' + e(d.first_name) + ';;;',
      'FN:' + e((d.first_name + ' ' + d.last_name).trim())];
    if (d.company) L.push('ORG:' + e(d.company));
    if (d.title) L.push('TITLE:' + e(d.title));
    if (d.mobile) L.push('TEL;TYPE=CELL,VOICE:' + d.mobile);
    if (d.office_phone) L.push('TEL;TYPE=WORK,VOICE:' + d.office_phone);
    else if (t.phone) L.push('TEL;TYPE=WORK,VOICE:' + t.phone);
    if (t.fax) L.push('TEL;TYPE=WORK,FAX:' + t.fax);
    if (d.email) L.push('EMAIL;TYPE=INTERNET:' + d.email);
    if (t.street) L.push('ADR;TYPE=WORK:;;' + e(t.street) + ';' + e(t.city) + ';' + e(t.state) + ';' + e(t.zip) + ';');
    else if (d.address) L.push('ADR:;;' + e(d.address) + ';;;;');
    var site = okUrl(d.website) || okUrl(t.website);
    if (site) L.push('URL;TYPE=WORK:' + site);
    L.push('URL:' + C.base + '/' + d.slug + '/');
    (d.links || []).forEach(function (l) {
      if (okUrl(l.url) && /^(linkedin|facebook|instagram|youtube|x|tiktok)$/.test(l.icon || '')) L.push('X-SOCIALPROFILE;TYPE=' + l.icon + ':' + l.url);
    });
    var note = [d.tagline, d.bio, (d.services || []).length ? 'Services: ' + d.services.join(', ') : ''].filter(Boolean).join('\n');
    if (note) L.push('NOTE:' + e(note));
    if (photoB64) L.push('PHOTO;ENCODING=b;TYPE=JPEG:' + photoB64);
    L.push('END:VCARD');
    return L.map(function (line) { return line.length <= 75 ? line : line.match(/.{1,74}/g).join('\r\n '); }).join('\r\n') + '\r\n';
  }

  function photoBase64(url) {
    if (!okUrl(url)) return Promise.resolve('');
    return fetch(url).then(function (r) { return r.blob(); }).then(function (b) {
      return new Promise(function (res) {
        var fr = new FileReader();
        fr.onload = function () { res(String(fr.result).split(',')[1] || ''); };
        fr.onerror = function () { res(''); };
        fr.readAsDataURL(b);
      });
    }).catch(function () { return ''; });
  }

  function saveContact(d) {
    track('save_contact');
    photoBase64(d.photo_url).then(function (b64) {
      var blob = new Blob([vcard(d, b64)], { type: 'text/vcard;charset=utf-8' });
      var a = h('a', { href: URL.createObjectURL(blob), download: (d.first_name + ' ' + d.last_name).trim() + '.vcf' });
      document.body.append(a); a.click(); a.remove();
    });
  }

  function render(d) {
    var t = d.team || null;
    var name = (d.first_name + ' ' + d.last_name).trim();
    var url = C.base + '/' + d.slug + '/';
    document.documentElement.setAttribute('data-theme', d.theme || 'light');
    document.title = name + (d.company ? ' – ' + d.company : '');

    if (d.direct === 'contact') { track('view', 'direct'); saveContact(d); }
    else if (okUrl(d.direct) && /^https:/.test(d.direct)) { track('view', 'direct'); location.replace(d.direct); return; }
    else track('view');

    var initials = ((d.first_name[0] || '') + (d.last_name[0] || '')).toUpperCase() || '•';
    var logo = t && okUrl(t.logo_url);
    var tel = d.mobile || d.office_phone;
    var action = function (href, ic, label, ev) { return href ? h('a', { href: href, 'data-track': ev, icon: ic }, label) : null; };
    var links = (d.links || []).concat(t ? t.links || [] : []).filter(function (l) { return okUrl(l.url) && l.label; });

    var exch = d.show_exchange ? h('button', { class: 'btn btn-accent', type: 'button', icon: 'exchange', on: { click: openExchange } }, 'Send ' + d.first_name + ' your info') : null;

    var card = h('div', { class: 'card' },
      h('div', { class: 'avatar' }, okUrl(d.photo_url) ? h('img', { src: d.photo_url, alt: name }) : initials),
      h('h1', { text: name }),
      d.title ? h('p', { class: 'title', text: d.title }) : null,
      d.company ? h('p', { class: 'company', text: d.company }) : null,
      d.tagline ? h('p', { class: 'tagline', text: d.tagline }) : null,
      h('div', { class: 'actions' },
        action(tel ? 'tel:' + digits(tel) : '', 'phone', 'Call', 'call'),
        action(d.mobile ? 'sms:' + digits(d.mobile) : '', 'sms', 'Text', 'text'),
        action(d.email ? 'mailto:' + d.email : '', 'email', 'Email', 'email')),
      h('button', { class: 'btn btn-primary', type: 'button', icon: 'save', on: { click: function () { saveContact(d); } } }, 'Save contact'),
      exch,
      d.bio ? h('section', {}, h('h2', { text: 'About me' }), h('p', { class: 'about', text: d.bio })) : null,
      links.length ? h('section', { class: 'links' }, h('h2', { text: 'Links' }),
        links.map(function (l) {
          return h('a', { href: l.url, target: '_blank', rel: 'noopener', 'data-track': 'link', 'data-detail': l.label, icon: l.icon },
            h('span', { text: l.label }));
        })) : null,
      (d.services || []).length ? h('section', {}, h('h2', { text: t ? 'What we do' : 'Services' }),
        h('div', { class: 'chips' }, d.services.map(function (s) { return h('span', { class: 'chip', text: s }); }))) : null,
      t && t.about ? h('section', {}, h('h2', { text: t.name }), h('p', { class: 'about', text: t.about }),
        (t.certifications || []).length ? h('div', { class: 'certs', text: t.certifications.join(' · ') + ' Certified' }) : null) : null,
      h('section', { class: 'qrbox' }, h('h2', { text: 'Share this card' }),
        h('div', { id: 'qr', class: 'qrimg' }),
        h('p', { text: 'Have them scan this with their phone camera.' }),
        h('div', { class: 'row' },
          h('button', { class: 'btn btn-ghost', type: 'button', icon: 'share', 'data-track': 'share', on: { click: function () {
            if (navigator.share) navigator.share({ title: name, url: url }).catch(function () {}); else copy();
          } } }, 'Share'),
          h('button', { class: 'btn btn-ghost', type: 'button', icon: 'copy', 'data-track': 'copy', on: { click: copy } }, 'Copy link'))));

    var foot = [];
    if (t) {
      if (t.phone) foot.push(h('a', { href: 'tel:' + digits(t.phone), text: t.phone }));
      var addr = [t.street, [t.city, t.state].filter(Boolean).join(', '), t.zip].filter(Boolean).join(' ');
      if (addr) { if (foot.length) foot.push(' · '); foot.push(addr); }
      if (okUrl(t.website)) { foot.push(h('br')); foot.push(h('a', { href: t.website, text: t.website.replace(/^https?:\/\//, '') })); }
    } else {
      if (d.address) foot.push(d.address);
      if (okUrl(d.website)) { if (foot.length) foot.push(h('br')); foot.push(h('a', { href: d.website, text: d.website.replace(/^https?:\/\//, '') })); }
    }

    root.replaceChildren(...[
      h('div', { class: 'band' }, logo ? h('a', { class: 'logo', href: okUrl(t.website) || url, 'aria-label': t.name },
        h('img', { src: t.logo_url, alt: '' })) : null),
      card, foot.length ? h('footer', {}, foot) : null].filter(Boolean));
    var img = card.querySelector('.avatar img');
    if (img) img.addEventListener('error', function () { img.parentNode.textContent = initials; });

    document.addEventListener('click', function (e) {
      var a = e.target.closest('[data-track]');
      if (a && a.tagName === 'A') track(a.getAttribute('data-track'), a.getAttribute('data-detail') || '');
      else if (a) track(a.getAttribute('data-track'));
    });

    // QR code for the "share this card" box (drawn on the phone, so it is never out of date)
    if (window.QRCode) window.QRCode.toString(url + '?s=qr', { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }, function (err, svg) {
      if (!err) document.getElementById('qr').innerHTML = svg; // svg comes from the QR library, not the database
    });

    function copy() {
      if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { toast('Link copied'); });
      else prompt('Copy this link:', url);
    }

    // contact exchange
    var dlg = document.getElementById('exchange');
    dlg.querySelector('#xh').textContent = 'Send ' + d.first_name + ' your info';
    dlg.querySelector('.sub').textContent = d.first_name + ' gets your contact right away.';
    function openExchange() { track('exchange_open'); if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); }
    dlg.querySelector('[data-close]').addEventListener('click', function () { dlg.close(); });
    var form = dlg.querySelector('form'), msg = dlg.querySelector('.msg');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = new FormData(form);
      if (f.get('website')) return; // honeypot
      var p = { p_slug: d.slug, p_name: (f.get('name') || '').trim(), p_phone: (f.get('phone') || '').trim(), p_email: (f.get('email') || '').trim(),
        p_company: (f.get('company') || '').trim(), p_note: (f.get('note') || '').trim(), p_source: source };
      if (!p.p_name || (!p.p_phone && !p.p_email)) { msg.textContent = 'Please add your name and a phone or email.'; return; }
      var btn = form.querySelector('button[type=submit]');
      btn.disabled = true; msg.textContent = 'Sending…';
      function go() {
        rpc('send_contact', p).then(function (r) { return r.ok ? r.json() : false; }).then(function (ok) {
          msg.textContent = ok ? 'Sent – thanks! ' + d.first_name + ' will be in touch.' : 'That did not go through. Please try again in a minute.';
          if (ok) { form.reset(); setTimeout(function () { dlg.close(); msg.textContent = ''; }, 1800); }
          btn.disabled = false;
        }).catch(function () { msg.textContent = 'No connection. Please try again.'; btn.disabled = false; });
      }
      if (f.get('where') && navigator.geolocation) navigator.geolocation.getCurrentPosition(function (pos) {
        p.p_lat = pos.coords.latitude; p.p_lon = pos.coords.longitude; go();
      }, go, { timeout: 6000, maximumAge: 600000 });
      else go();
    });
  }

  function toast(text) {
    var el = document.querySelector('.toast');
    el.textContent = text; el.classList.add('show');
    setTimeout(function () { el.classList.remove('show'); }, 2200);
  }
})();
