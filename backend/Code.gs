/**
 * Sherman Card – Google Apps Script backend (free, runs in your Google account).
 *
 * What it does
 *   - doPost: receives card events (views, taps, saves, link clicks) and "send my info"
 *     contact forms from the card pages, writes them to this Google Sheet, and emails the
 *     card owner when someone sends their info.
 *   - doGet:  serves the stats/contacts to the admin dashboard (needs a key).
 *
 * Setup (also in README.md, step 3)
 *   1. Make a new Google Sheet ("Sherman Card data"). Extensions > Apps Script. Paste this file.
 *   2. Run setup() once (approve the permissions). It makes the tabs and an admin key.
 *      The key is printed in the log and saved in Project Settings > Script properties.
 *   3. In Script properties set SITE_URL to the card site, e.g. https://brandonksherman-source.github.io/sherman-cards
 *   4. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 *      Copy the /exec URL into team.json > site.backend_url and rebuild.
 *
 * Keys
 *   ADMIN_KEY (script property) sees everyone. To give a teammate their own view, add a row
 *   on the Keys tab: slug | key (any long random text). They only see their own card.
 */

var MAX_FIELD = 500;
var SHEETS = {
  Events:   ['time', 'member', 'event', 'detail', 'source', 'page', 'ua'],
  Contacts: ['time', 'member', 'name', 'phone', 'email', 'company', 'note', 'lat', 'lon', 'source'],
  Keys:     ['slug', 'key', 'note']
};

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEETS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.appendRow(SHEETS[name]);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, SHEETS[name].length).setFontWeight('bold');
    }
  });
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ADMIN_KEY')) props.setProperty('ADMIN_KEY', Utilities.getUuid() + Utilities.getUuid().slice(0, 8));
  if (!props.getProperty('SITE_URL')) props.setProperty('SITE_URL', 'https://brandonksherman-source.github.io/sherman-cards');
  Logger.log('ADMIN_KEY = ' + props.getProperty('ADMIN_KEY'));
  Logger.log('SITE_URL  = ' + props.getProperty('SITE_URL') + '  (change it in Project Settings > Script properties if needed)');
}

/* ---------- helpers ---------- */

// Text from the internet goes into a spreadsheet: stop it from being run as a formula.
function clean(v) {
  if (v === undefined || v === null) return '';
  var s = String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, MAX_FIELD);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return s;
}
function num(v) { var n = Number(v); return isFinite(n) ? Math.round(n * 1e5) / 1e5 : ''; }
function okSlug(s) { return /^[a-z0-9-]{1,40}$/.test(s || ''); }
function out(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }

function roster() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('roster');
  if (hit) return JSON.parse(hit);
  var site = PropertiesService.getScriptProperties().getProperty('SITE_URL') || '';
  var list = [];
  try {
    var r = UrlFetchApp.fetch(site.replace(/\/$/, '') + '/members.json', { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) list = JSON.parse(r.getContentText()).members || [];
  } catch (e) {}
  cache.put('roster', JSON.stringify(list), 600);
  return list;
}

// Simple flood guard: at most 120 posts a minute overall, 5 contact forms a minute per card.
function allowed(bucket, limit) {
  var cache = CacheService.getScriptCache();
  var key = 'rl:' + bucket + ':' + Math.floor(Date.now() / 60000);
  var n = Number(cache.get(key) || 0);
  if (n >= limit) return false;
  cache.put(key, String(n + 1), 120);
  return true;
}

/* ---------- card pages post here ---------- */

function doPost(e) {
  var d;
  try { d = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return out({ ok: false }); }
  if (!okSlug(d.member) || !allowed('all', 120)) return out({ ok: false });
  var people = roster();
  var person = null;
  for (var i = 0; i < people.length; i++) if (people[i].slug === d.member) person = people[i];
  if (people.length && !person) return out({ ok: false }); // unknown card

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var now = new Date();
  var lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    if (d.type === 'contact') {
      if (!clean(d.name) || (!clean(d.phone) && !clean(d.email))) return out({ ok: false });
      if (!allowed('c:' + d.member, 5)) return out({ ok: false });
      ss.getSheetByName('Contacts').appendRow([now, d.member, clean(d.name), clean(d.phone), clean(d.email),
        clean(d.company), clean(d.note), num(d.lat), num(d.lon), clean(d.source)]);
      if (person && person.notify && person.email) notify(person, d);
    } else {
      ss.getSheetByName('Events').appendRow([now, d.member, clean(d.event), clean(d.detail), clean(d.source),
        clean(d.page), clean(d.ua)]);
    }
  } finally { lock.releaseLock(); }
  return out({ ok: true });
}

function notify(person, d) {
  var lines = [
    'Someone shared their contact info from your digital business card:', '',
    'Name:    ' + clean(d.name),
    'Phone:   ' + clean(d.phone),
    'Email:   ' + clean(d.email),
    'Company: ' + clean(d.company),
    'Note:    ' + clean(d.note),
    'How:     ' + (clean(d.source) || 'link')
  ];
  if (d.lat && d.lon) lines.push('Where:   https://maps.google.com/?q=' + num(d.lat) + ',' + num(d.lon));
  lines.push('', 'The contact card is attached – open it to save them to your phone.');
  var v = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:' + clean(d.name).replace(/^'/, '')];
  if (d.phone) v.push('TEL;TYPE=CELL:' + clean(d.phone).replace(/^'/, ''));
  if (d.email) v.push('EMAIL:' + clean(d.email).replace(/^'/, ''));
  if (d.company) v.push('ORG:' + clean(d.company).replace(/^'/, ''));
  if (d.note) v.push('NOTE:' + clean(d.note).replace(/^'/, '').replace(/\n/g, '\\n'));
  v.push('END:VCARD');
  var blob = Utilities.newBlob(v.join('\r\n'), 'text/vcard', clean(d.name).replace(/[^A-Za-z0-9 ]/g, '').trim().replace(/ /g, '_') + '.vcf');
  MailApp.sendEmail({
    to: person.email,
    subject: 'New contact from your card: ' + clean(d.name).replace(/^'/, ''),
    body: lines.join('\n'),
    replyTo: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email || '') ? String(d.email).trim() : undefined,
    attachments: [blob]
  });
}

/* ---------- admin dashboard reads here ---------- */

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action !== 'data') return out({ ok: true, service: 'sherman-card' });
  var scope = whoIs(p.key || '');
  if (!scope) return out({ ok: false, error: 'bad key' });
  var days = Math.min(Math.max(Number(p.days) || 90, 1), 730);
  var since = Date.now() - days * 86400000;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  function rows(name) {
    var sh = ss.getSheetByName(name);
    var vals = sh.getDataRange().getValues();
    var head = vals.shift();
    return vals.filter(function (r) {
      return r[0] instanceof Date && r[0].getTime() >= since && (scope === '*' || r[1] === scope);
    }).map(function (r) {
      var o = {};
      head.forEach(function (h, i) { o[h] = r[i] instanceof Date ? r[i].toISOString() : String(r[i]).replace(/^'/, ''); });
      return o;
    });
  }
  return out({ ok: true, scope: scope, days: days, events: rows('Events'), contacts: rows('Contacts'), members: roster() });
}

function whoIs(key) {
  if (!key || key.length < 16) return null;
  var admin = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (admin && key === admin) return '*';
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Keys');
  var vals = sh ? sh.getDataRange().getValues().slice(1) : [];
  for (var i = 0; i < vals.length; i++) if (String(vals[i][1]) === key && okSlug(String(vals[i][0]))) return String(vals[i][0]);
  return null;
}
