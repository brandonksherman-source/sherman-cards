// Runs on every profile page: stats beacons, contact exchange form, share/copy, direct mode.
(function () {
  var cfg = JSON.parse(document.getElementById('cfg').textContent);
  var params = new URLSearchParams(location.search);
  // Where the visit came from: ?s=nfc on the tap chip, ?s=qr on printed QR codes, otherwise "link".
  var source = (params.get('s') || 'link').replace(/[^a-z0-9_-]/gi, '').slice(0, 20) || 'link';

  function send(payload) {
    if (!cfg.backend) return;
    payload.member = cfg.slug;
    payload.source = source;
    payload.page = location.pathname;
    var body = JSON.stringify(payload);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(cfg.backend, body)) return;
    } catch (e) {}
    try { fetch(cfg.backend, { method: 'POST', mode: 'no-cors', body: body, keepalive: true }); } catch (e) {}
  }
  function track(event, detail) { send({ type: 'event', event: event, detail: detail || '' }); }

  // Direct mode: skip the page and go straight to the contact download or one link.
  if (cfg.direct && cfg.direct !== 'off') {
    track('view_direct', cfg.direct);
    var target = cfg.direct === 'contact' ? cfg.vcf : cfg.direct;
    setTimeout(function () { location.replace(target); }, 150);
    return;
  }

  track('view');

  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-track]');
    if (a) track(a.getAttribute('data-track'), a.getAttribute('data-detail') || '');
  });

  var toastEl = document.querySelector('.toast');
  function toast(t) {
    if (!toastEl) return;
    toastEl.textContent = t; toastEl.classList.add('show');
    setTimeout(function () { toastEl.classList.remove('show'); }, 2200);
  }

  // Share / copy link
  var shareBtn = document.getElementById('share');
  if (shareBtn) shareBtn.addEventListener('click', function () {
    var data = { title: cfg.name + ' – ' + cfg.company, url: cfg.url };
    if (navigator.share) { navigator.share(data).catch(function () {}); }
    else copy();
  });
  var copyBtn = document.getElementById('copy');
  if (copyBtn) copyBtn.addEventListener('click', copy);
  function copy() {
    if (navigator.clipboard) navigator.clipboard.writeText(cfg.url).then(function () { toast('Link copied'); });
    else { prompt('Copy this link:', cfg.url); }
  }

  // Two-way contact exchange
  var dlg = document.getElementById('exchange');
  var openBtn = document.getElementById('open-exchange');
  if (!dlg || !openBtn) return;
  if (!cfg.backend) { openBtn.style.display = 'none'; return; }
  openBtn.addEventListener('click', function () {
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  });
  dlg.querySelector('[data-close]').addEventListener('click', function () { dlg.close(); });

  var form = dlg.querySelector('form');
  var msg = dlg.querySelector('.msg');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = new FormData(form);
    if (f.get('website')) return; // honeypot: bots fill hidden fields
    var name = (f.get('name') || '').trim();
    var phone = (f.get('phone') || '').trim();
    var email = (f.get('email') || '').trim();
    if (!name || (!phone && !email)) { msg.textContent = 'Please add your name and a phone or email.'; return; }
    var payload = {
      type: 'contact', name: name, phone: phone, email: email,
      company: (f.get('company') || '').trim(), note: (f.get('note') || '').trim()
    };
    var btn = form.querySelector('button[type=submit]');
    btn.disabled = true; msg.textContent = 'Sending…';
    function finish() {
      send(payload);
      msg.textContent = 'Sent – thanks! ' + cfg.first + ' will be in touch.';
      form.reset();
      setTimeout(function () { dlg.close(); msg.textContent = ''; btn.disabled = false; }, 1800);
    }
    if (f.get('where') && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(function (pos) {
        payload.lat = +pos.coords.latitude.toFixed(5);
        payload.lon = +pos.coords.longitude.toFixed(5);
        finish();
      }, finish, { timeout: 6000, maximumAge: 600000 });
    } else finish();
  });
})();
