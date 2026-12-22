# Sherman Card

Brandon Sherman's digital business card: a home-built version of dot.cards. It is set up for one person now, and more people can be added later. Each person gets:

- a mobile card page
- a printed QR code
- a tap (NFC) link
- a contact file
- optional Apple and Google Wallet passes

The admin dashboard shows views, taps, saves and the contacts people send. Everything is free to run:
- **GitHub Pages** hosts the site.
- **A Google Sheet with Apps Script** stores stats and contacts and sends the email alerts.

There are no monthly fees and no per-person charges.

```
team.json ──► npm run build ──► dist/              (pushed to GitHub → GitHub Pages publishes it)
                                  brandon/index.html   card page
                                  brandon/qr-print.png QR code for the printer
                                  brandon/nfc.txt      the link to write on the tap chip
                                  admin/               stats dashboard
card page ──► Google Apps Script ──► Google Sheet (Events, Contacts) + email to the card owner
```

## Features compared with dot.cards

| dot.cards | Here | Where |
|---|---|---|
| Profile with unlimited links, call/text/email buttons | Yes | `team.json` |
| Save contact (vCard with photo) | Yes | `brandon/brandon.vcf` |
| Personal link, QR code, NFC tap | Yes. Our logo in the QR; printed code and chip tagged so stats can tell a scan from a tap | `qr-print.png`, `nfc.txt` |
| Custom / downloadable QR | Yes. SVG for print, PNG, plain version without logo | `qr.svg`, `qr-plain.svg` |
| Two-way contact exchange ("send me your info") | Yes. Owner gets an email with the contact attached; optional location | card page → Sheet |
| Contacts list, CSV export, map view | Yes | `/admin/` |
| Insights (views, taps, scans, saves, link clicks) | Yes. Any period, per person or whole team | `/admin/` |
| dot.Direct (tap goes straight to one thing) | Yes. `"direct": "contact"` opens the contact save, or put any URL | `team.json` member |
| Themes | 4 company themes (`ahrens`, `steel`, `safety`, `light`) | `src/styles.css` |
| Company logo, no third-party branding | Yes. Our domain and logo only | |
| Apple / Google Wallet pass | Yes, once Apple/Google developer accounts are set up (step 6) | `scripts/wallet.mjs` |
| Teams: bulk setup | Yes. Import a spreadsheet | `npm run import` |
| Teams: templates, locked company info, dynamic updates | Yes. Company block + `rules` locks; edit once, every card updates | `team.json` |
| Teams: member contact management | Yes. Each person can get a key that only shows their own contacts | Sheet › Keys tab |
| AI business-card scanner, CRM sync | Not built. Can add later (CRM sync = Sheet → HubSpot/Salesforce via Zapier, or a script) | |

## Self-service editing – everyone edits their own card (Supabase)

This works like dot.cards. You invite people. Each person signs in with their email (no password), picks their card
link, and fills in their own info, photo, links and colors on their phone. Changes show up right away, with no GitHub
involved. Each person sees their own stats and the contacts people sent them.

- **Personal cards (friends):** invite them with no company. They type in their own company, address and colors.
- **Company cards (Ahrens):** invite them onto a company. They get the shared logo, address, company links, services
  and colors. The company owner (you, for Ahrens) edits that shared info once, for everyone.
- **Admins (you):** make invites, make companies, move a card to a company, and turn a card off.

Who can do what is enforced by the database itself, not only by the web page:
- people can only change their own card;
- only you and company owners can make invites;
- visitors can only view cards and send their info.

### Turn it on (about 15 minutes, free)
1. Make a free account at **supabase.com**, then **New project**. Name it `sherman-cards`, pick region **East US**, and
   save the database password somewhere safe (you won't need it here).
2. **SQL Editor › New query.** Paste in all of `supabase/schema.sql` and click **Run**. The results box at the bottom shows
   **your admin invite code**. Copy it.
3. **Authentication › URL Configuration:**
   - Site URL: `https://brandonksherman-source.github.io/sherman-cards/app/`
   - Redirect URLs: add `https://brandonksherman-source.github.io/sherman-cards/app/**`
4. Optional, so people can type a code instead of tapping the link: **Authentication › Emails › Magic Link**. Add the line
   `Your code: {{ .Token }}` to the email.
5. **Project Settings › API.** Copy the **Project URL** and the **anon / publishable** key (NOT the `service_role` / secret
   key). Put them in `team.json` as `site.supabase_url` and `site.supabase_anon_key`. Both are safe to be public. Commit.
   The site switches to live mode on its own about a minute later.
6. Open `https://brandonksherman-source.github.io/sherman-cards/app/?invite=YOUR-CODE`, sign in with your email, and
   pick `brandon` as your card link. That keeps the same address as now. You're the admin, and you own the Ahrens
   company.
7. Use **Admin › Invite someone** (friends) or **Company › Invite people** (Ahrens) and text them the link.

Notes:
- Supabase's built-in email sends only a few sign-in emails per hour for the whole project. That's fine for a handful
  of people. For more, connect a free email service under **Authentication › Emails › SMTP**.
- Free Supabase projects pause after a week with no activity. The **Keep the card database awake** workflow pings it
  once a day so that never happens.
- In live mode, `team.json` only holds the site settings. Cards, the Apps Script backend (step 3 below) and wallet
  passes (step 6) aren't used. Stats and contacts live in Supabase, and each person sees theirs at `/app/`.
- Email alerts when someone sends their info aren't built yet. New contacts show up in the **Contacts** tab.

## One-time setup (the simple version: one file, edited on GitHub)

### 1. GitHub
1. The repository must be **public** for free GitHub Pages (**Settings › General › Danger Zone › Change visibility**). Nothing secret is in it.
2. Repository **Settings › Pages › Build and deployment › Source: GitHub Actions**.

Every push to `main` builds and publishes the site automatically (`.github/workflows/pages.yml`).

### 2. The web address (decide BEFORE printing cards)
Every QR code and tap chip points at `site.base_url` in `team.json`. Once cards are printed, that address can't change. It is set to the free GitHub Pages address, `https://brandonksherman-source.github.io/sherman-cards`, which works as long as the repository keeps that name and stays public.

To use your own domain instead (e.g. `card.brandonsherman.com`):
1. Add a DNS record at your domain registrar: **CNAME `card` → `brandonksherman-source.github.io`**.
2. In GitHub, go to **Settings › Pages › Custom domain**, enter it, and tick **Enforce HTTPS**.
3. Put the same address in `team.json` › `site.base_url`.

The build writes the `CNAME` file automatically.


### 3. Stats and contact exchange (Google Sheet + Apps Script)
1. In your Google account, create a Google Sheet called "Sherman Card data", then open **Extensions › Apps Script**.
2. Paste in `backend/Code.gs` and save.
3. Select `setup` and click **Run**, then approve the permissions. This creates the Events, Contacts and Keys tabs and an **admin key**. The key is shown under **Execution log** and saved in **Project Settings › Script properties**.
4. In Script properties, check that `SITE_URL` is the address from step 2.
5. Deploy it: **Deploy › New deployment › Web app**, with **Execute as: Me** and **Who has access: Anyone**. Copy the `/exec` URL.
6. Paste that URL into `team.json` › `site.backend_url` and push.
7. Open `https://brandonksherman-source.github.io/sherman-cards/admin/` and enter the admin key.

To give someone their own view, add a row to the Keys tab: `slug | key` (any random text, 16+ characters). They'll only see their own card.

After changing `Code.gs`, use **Deploy › Manage deployments › Edit › New version** so the URL stays the same.

### 4. Fill in each person
In `team.json`, fill in these fields for each member:
- `mobile`
- `photo`: a square-ish JPG or PNG in `photos/`; write only the file name
- `bio`
- `links`: personal links such as LinkedIn

Then:
- **Check:** `npm run check`
- **Build:** `npm run build`
- **Preview:** `npm run serve`, then open `http://localhost:3000/brandon/`

Company info, services and company links live once in the `company` block and show on every card.

### 5. Order the physical cards
- **Card type:** order NFC cards with an **NTAG215 or NTAG216** chip. Most card printers offer this, e.g. "NFC business cards" in PVC or metal.
- **QR code:** send the printer `dist/<slug>/qr-print.png` (2400 px) or `qr.svg`. Keep it at least 0.8 in / 2 cm square, with a white border.
- **Program the chip:** use a free phone app (NFC Tools on iPhone or Android). Choose Write › Add record › URL, paste the link from `dist/<slug>/nfc.txt` (it ends in `?s=nfc`), write it, then **lock** the tag so nobody can overwrite it.
- **Test:** before handing a card out, tap it on an iPhone and an Android phone, and scan the QR code.

### 6. Wallet passes (optional)
- **Apple Wallet:** needs an Apple Developer account ($99/yr) and a Pass Type ID certificate.
- **Google Wallet:** needs a Google Wallet issuer account and a service account.

Put the values in **GitHub › Settings › Secrets and variables › Actions**, using the names in `.github/workflows/pages.yml`. The "Add to Wallet" buttons appear automatically once the secrets exist. Never commit certificates or keys; `.gitignore` blocks the usual file types.

## Adding people later
- **One person:** copy a member block in `team.json`, change it, and push.
- **Many people:** make a spreadsheet with these columns:

  `first_name,last_name,title,email,mobile,office_phone,photo,linkedin,direct,notify_on_contact,active`

  Save it as CSV, then:
  ```
  npm run import -- people.csv          # preview
  npm run import -- people.csv --write  # save to team.json
  ```
- **Someone leaves:** set `"active": false`. Their page stops being published (it shows "Card not found"), and their old printed cards stop working.

## Privacy and safety notes
- The card pages are public. Only put information there that you'd print on a paper card.
- `members.json` (published with the site) lists name, title, work email and alert settings so the backend knows who to email.
- Contact forms have a bot trap and are limited to 5 a minute per card. Anything that looks like a spreadsheet formula is neutralized before it's saved.
- Location is only shared when the visitor ticks the box.
- The admin key is the only thing protecting the dashboard. Keep it private; if it leaks, change `ADMIN_KEY` in Script properties.
