// Optional Apple Wallet / Google Wallet passes. Skipped (returns {}) unless the account secrets are set.
//
// Apple (needs an Apple Developer account, $99/yr):
//   APPLE_PASS_TYPE_ID   e.g. pass.com.ahrenscontracting.card
//   APPLE_TEAM_ID        10-character team id
//   APPLE_PASS_CERT_PEM  the Pass Type ID certificate (PEM text)
//   APPLE_PASS_KEY_PEM   its private key (PEM text)
//   APPLE_PASS_KEY_PASSWORD  (optional) key password
//   APPLE_WWDR_PEM       Apple WWDR G4 intermediate certificate (PEM text)
// Google (free Google Wallet issuer account + a service account key):
//   GOOGLE_WALLET_ISSUER_ID
//   GOOGLE_WALLET_SA_JSON   the service account JSON key (text)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';

const env = process.env;

export async function buildWalletPasses(m, team, outDir, root) {
  const out = {};
  try { if (env.APPLE_PASS_TYPE_ID && env.APPLE_PASS_CERT_PEM) out.apple = await applePass(m, team, outDir, root); }
  catch (e) { console.warn(`  Apple Wallet pass skipped for ${m.slug}: ${e.message}`); }
  try { if (env.GOOGLE_WALLET_ISSUER_ID && env.GOOGLE_WALLET_SA_JSON) out.google = googleSaveUrl(m, team); }
  catch (e) { console.warn(`  Google Wallet link skipped for ${m.slug}: ${e.message}`); }
  return out;
}

async function applePass(m, team, outDir, root) {
  const c = team.company;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pass-'));
  const logo = fs.readFileSync(path.join(root, 'src', 'logo.svg'));
  const png = (w, h) => sharp(logo, { density: 300 }).resize(w, h, { fit: 'contain', background: '#0D2A85' }).png().toBuffer();
  const files = {
    'icon.png': await png(29, 29), 'icon@2x.png': await png(58, 58), 'icon@3x.png': await png(87, 87),
    'logo.png': await png(50, 50), 'logo@2x.png': await png(100, 100),
  };
  if (m.photo) {
    const src = path.join(root, 'photos', m.photo);
    files['thumbnail.png'] = await sharp(src).rotate().resize(90, 90, { fit: 'cover' }).png().toBuffer();
    files['thumbnail@2x.png'] = await sharp(src).rotate().resize(180, 180, { fit: 'cover' }).png().toBuffer();
  }
  const pass = {
    formatVersion: 1, passTypeIdentifier: env.APPLE_PASS_TYPE_ID, teamIdentifier: env.APPLE_TEAM_ID,
    serialNumber: `ahrens-${m.slug}`, organizationName: c.name, description: `${m.name} – business card`,
    logoText: c.name, foregroundColor: 'rgb(255,255,255)', backgroundColor: 'rgb(13,42,133)', labelColor: 'rgb(255,216,58)',
    generic: {
      primaryFields: [{ key: 'name', label: m.title || 'Contact', value: m.name }],
      secondaryFields: [m.mobile || m.office_phone ? { key: 'phone', label: 'Phone', value: m.mobile || m.office_phone } : null,
        m.email ? { key: 'email', label: 'Email', value: m.email } : null].filter(Boolean),
      backFields: [{ key: 'svc', label: 'Services', value: m.services.join(', ') },
        { key: 'web', label: 'Website', value: c.website }, { key: 'card', label: 'Digital card', value: m.url }],
    },
    barcodes: [{ format: 'PKBarcodeFormatQR', message: `${m.url}?s=wallet`, messageEncoding: 'iso-8859-1' }],
  };
  files['pass.json'] = Buffer.from(JSON.stringify(pass));
  const manifest = {};
  for (const [n, b] of Object.entries(files)) { fs.writeFileSync(path.join(tmp, n), b); manifest[n] = crypto.createHash('sha1').update(b).digest('hex'); }
  fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(tmp, '.cert.pem'), env.APPLE_PASS_CERT_PEM);
  fs.writeFileSync(path.join(tmp, '.key.pem'), env.APPLE_PASS_KEY_PEM);
  fs.writeFileSync(path.join(tmp, '.wwdr.pem'), env.APPLE_WWDR_PEM || '');
  const args = ['smime', '-binary', '-sign', '-certfile', '.wwdr.pem', '-signer', '.cert.pem', '-inkey', '.key.pem',
    '-in', 'manifest.json', '-out', 'signature', '-outform', 'DER'];
  if (env.APPLE_PASS_KEY_PASSWORD) args.push('-passin', 'env:APPLE_PASS_KEY_PASSWORD');
  execFileSync('openssl', args, { cwd: tmp });
  for (const f of ['.cert.pem', '.key.pem', '.wwdr.pem']) fs.rmSync(path.join(tmp, f));
  const dest = path.join(outDir, `${m.slug}.pkpass`);
  fs.mkdirSync(outDir, { recursive: true });
  execFileSync('zip', ['-q', '-X', '-r', dest, '.'], { cwd: tmp });
  fs.rmSync(tmp, { recursive: true, force: true });
  return true;
}

function googleSaveUrl(m, team) {
  const c = team.company;
  const sa = JSON.parse(env.GOOGLE_WALLET_SA_JSON);
  const issuer = env.GOOGLE_WALLET_ISSUER_ID;
  const base = team.site.base_url.replace(/\/+$/, '');
  const classId = `${issuer}.ahrens_business_card`;
  const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
  const claims = {
    iss: sa.client_email, aud: 'google', typ: 'savetowallet', origins: [base], iat: Math.floor(Date.now() / 1000),
    payload: {
      genericClasses: [{ id: classId }],
      genericObjects: [{
        id: `${issuer}.card_${m.slug}`, classId,
        hexBackgroundColor: '#0D2A85',
        logo: { sourceUri: { uri: `${base}/apple-touch-icon.png` } },
        cardTitle: { defaultValue: { language: 'en-US', value: c.name } },
        subheader: { defaultValue: { language: 'en-US', value: m.title || 'Contact' } },
        header: { defaultValue: { language: 'en-US', value: m.name } },
        textModulesData: [
          m.mobile || m.office_phone ? { id: 'phone', header: 'Phone', body: m.mobile || m.office_phone } : null,
          m.email ? { id: 'email', header: 'Email', body: m.email } : null,
        ].filter(Boolean),
        linksModuleData: { uris: [{ uri: m.url, description: 'Digital business card', id: 'card' }, { uri: c.website, description: 'Website', id: 'web' }] },
        barcode: { type: 'QR_CODE', value: `${m.url}?s=wallet` },
      }],
    },
  };
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(claims)}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key).toString('base64url');
  return `https://pay.google.com/gp/v/save/${unsigned}.${sig}`;
}
