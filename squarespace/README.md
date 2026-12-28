# Sospiri on Squarespace: step-by-step

Rebuild the Sospiri site in Squarespace with the same look, and connect the gift voucher system we built.

- **Squarespace** hosts the public site: Home, menus, private events, and the **Gift Cards** page (our purchase form, embedded).
- **Vercel + MongoDB Atlas** keep running the voucher backend and dashboards (no change):
  - API: `https://vouchers.sospiri.sg/api/...`
  - Customer voucher page: `https://vouchers.sospiri.sg/voucher.html?t=...`
  - Staff: `https://vouchers.sospiri.sg/staff/redeem.html`
  - Admin: `https://vouchers.sospiri.sg/admin/`

Files in this folder:

| File | Where it goes in Squarespace |
|---|---|
| `custom.css` | **Not pasted.** Vercel serves it as `/css/squarespace-site.css`; the Header injection loads it. Keep Custom CSS empty. |
| `header-injection.html` | Settings → Developer tools → Code Injection → **Header** |
| `footer-block.html` | A **Code Block** in the site **footer** (Edit → bottom of page → Edit Footer) |
| `gift-card-block.html` | A **Code Block** on the Gift Cards page |

> **Plan:** Code Injection and scripts in Code Blocks need the Squarespace **Core** plan (formerly Business) or higher. Custom CSS works on every plan.
> Until `vouchers.sospiri.sg` is connected, use `https://restarantsite.vercel.app` wherever this guide says `https://vouchers.sospiri.sg`.

---

## Step 0: Before you start (5 min)
1. Push the latest code to GitHub so Vercel deploys it. The Vercel build now also creates `css/gift-widget.css`.
2. Check that `https://restarantsite.vercel.app/css/gift-widget.css` opens and shows CSS.
3. Get access to Squarespace, the domain's DNS, Vercel and Atlas.

## Step 1: Voucher server address + allowed sites (10 min)
1. **Vercel → Settings → Domains → Add** `vouchers.sospiri.sg`. Add the CNAME record Vercel shows (host `vouchers`) in the domain's DNS: Squarespace → Settings → Domains → DNS settings, or wherever the domain is managed. Wait for "Valid Configuration".
2. **Vercel → Settings → Environment Variables**:
   - `PUBLIC_BASE_URL` = `https://vouchers.sospiri.sg`
   - `ALLOWED_ORIGINS` = `https://www.sospiri.sg,https://sospiri.sg,https://YOUR-SITE.squarespace.com`
     (the last one is the Squarespace built-in address, for testing before the domain is connected)
3. **Redeploy** (Deployments → ⋯ → Redeploy).

`ALLOWED_ORIGINS` is what lets the Squarespace page call the voucher API. If it is missing, the gift page shows "Cannot reach the voucher server".

## Step 2: Site styles (10 min)
Squarespace → **Website → Site Styles**:
1. **Colors**: add the palette: `#fdfbf7` (cream background), `#2b1d16` (ink text), `#e05a1a` (orange accent), `#5a0d3f` (plum), `#ffffff`.
   Make the main section theme cream background with ink text. Make one dark theme (plum or ink background, white text) for image or dark sections.
2. **Fonts**: Headings → any (the CSS switches them to *Italianno*). Paragraphs → *Lora* if available, otherwise Georgia (the CSS loads Lora anyway).
3. **Buttons**: square corners (radius 0).

## Step 3: Code (10 min)
1. **Custom CSS**: leave it **empty**. The site styles load from Vercel through the header injection (Squarespace's Custom CSS box runs code through LESS, which dropped the whole stylesheet).
2. **Header code injection**: paste `header-injection.html`. Edit the line `window.SOSPIRI_API_BASE = '...'` to your voucher server address.
3. **Footer code injection**: leave it **empty**. The footer, including "Made with ❤️ by Digital Heroes", is now `footer-block.html` (see Step 4, item 5).
4. Save.

How to use the styles while editing text:
- **Heading 1 / 2 / 3** → script titles (*Italianno*), like "What We Serve".
- **Heading 4** or **Paragraph 3** → the small orange uppercase label above a title, like "OUR STORY".
- **Paragraph 1** → larger lead text.
- **Buttons**: *Primary* = solid orange, *Secondary* = white outline (use on photos), *Tertiary* = orange outline.

## Step 4: Pages and navigation (time depends on content)
Create these in **Website → Pages** (Main Navigation):

| Nav item | Type | Target |
|---|---|---|
| Home | Page | (built below) |
| Experiences | Link | `https://www.sevenrooms.com/experiences/sospiri` (new tab) |
| Private Events | Link | the Private Events PDF (new tab) |
| Menus | Link | `/#menus` (anchor on Home) or a Menus page |
| Gift Cards | Page | Step 5 |

**Header button:** Edit site header → Button → "Reserve a Table" → link to the reservation page (SevenRooms).
**Announcement bar:** Pages → Announcement Bar → e.g. "Celebrate Valentine's Day at Sospiri – VIEW THE MENU" (styled plum by the CSS).

### Home page: custom code (recommended, exactly like the custom site)
1. Home → Edit → remove the template sections → **Add section → Blank**, Content width **Full**, smallest padding.
2. **Add block → Code**, paste all of `home-block.html`, turn off "Display Source", stretch the block to the full width.
3. Save. The hero, Our Story, Venues and Menus look exactly like the custom site (works in the editor too, no scripts).
Changes to text or images: edit `index.html`, run `node scripts/build-squarespace.js`, paste `home-block.html` again.
Set the "Reserve a Table" link with `RESERVE_URL=https://... node scripts/build-squarespace.js`.

### Home page sections with Squarespace blocks (alternative, client-editable)
1. **Hero**: section with background image `hero.jpg` (dark overlay). Image block `sospiri-logo.png`, text "South Italian Restaurant & Rooftop Bar · Singapore", buttons *Reserve a Table* (Primary) and *View Menus* (Secondary → `#menus`).
2. **Our Story**: Paragraph 3 "Our Story", Heading 2 "Fresh Southern Italian flavours…", two paragraphs, small "Part of the illido Group". Images `story-1/2/3.jpg`.
3. **Venues**: 3 columns (or Auto layout → Cards): image `venue-restaurant.jpg` / `venue-bar.jpg` / `venue-private.jpg`, label (Paragraph 3), Heading 3 title, text, Tertiary button (*View Menus ↗*, *Bar Menu ↗*, *Make an Enquiry ↗*).
4. **Menus** (anchor `menus`: Section → Anchor link): Paragraph 3 "Our Menus", Heading 2 "What We Serve", Auto layout → Cards with 5 items: Ala Carte, Set Lunch, Weekend Brunch, Bar, Set Menus (images `menu-*.jpg`, each linking to its menu PDF).
5. **Footer** (custom code, on every page): Edit → scroll to the bottom → **Edit Footer** → delete its blocks → **Add Block → Code** → paste all of `footer-block.html` → Display Source **off** → Save. It is the custom site's footer exactly: logo, Find Us, Contact, Hours, newsletter, footer links, legal line and the Digital Heroes credit.

## Step 5: Gift Cards page with the live purchase form (10 min)
1. **Pages → + → Blank page**, name it `Gift Cards` (URL slug `gift-cards`).
2. **Add section → Blank**. Edit section: **Content width = Full**, smallest padding.
3. **Add block → Code**. Paste the whole of `gift-card-block.html`. Turn **off** "Display Source". Stretch the block across the full width of the grid.
4. Save, then open the page **outside the editor**: Squarespace does not run scripts while editing ("Script disabled" is normal there).

What you get: the hero, the amount buttons (loaded live from admin Settings), the recipient/sender form with a live card preview, the checkout popup, and the success popup with the voucher, QR, customer link, downloads and sharing. Everything is saved in MongoDB, and staff and admin see it immediately.

> If you change `gift-cards.html` later, run `node scripts/build-squarespace.js` and paste the new `gift-card-block.html` into the Code Block again. CSS/JS changes need only a Vercel deploy: the block loads them live.

## Step 6: Staff and admin
Nothing to build in Squarespace. Give the team:
- Staff: `https://vouchers.sospiri.sg/staff/redeem.html`. On the restaurant tablet: Chrome → ⋮ → *Add to Home screen*.
- Admin: `https://vouchers.sospiri.sg/admin/`

Optional: footer link "Staff" → staff URL (as on the custom site).

## Step 7: Test (10 min)
| # | Test | Expected |
|---|---|---|
| 1 | Open the Squarespace site | Cream background, orange top line, script headings, orange square buttons, Digital Heroes credit at the bottom |
| 2 | Open Gift Cards (not in the editor) | Hero image and form appear, and the amounts match admin Settings |
| 3 | Change an amount in admin Settings, refresh the Gift Cards page | The new amount appears |
| 4 | Fill the form and pay | The checkout popup covers the whole page (above the Squarespace header), then the success popup with the voucher, QR and link |
| 5 | Copy link, open it | `vouchers.sospiri.sg/voucher.html…` shows the balance |
| 6 | Staff: look up the code, redeem SGD 10 | The balance goes down. Refresh the customer link and it shows the new balance |
| 7 | Admin: Overview / Audit | The purchase and redemption are listed |
| 8 | Phone | The form stacks in one column, and the popups fit the screen |
| 9 | Browser console (F12) on Gift Cards | No red CORS errors (if there are any, check `ALLOWED_ORIGINS` in Step 1) |

## Troubleshooting
| Problem | Fix |
|---|---|
| "Gift cards are not set up yet" | The header code injection is missing, or `SOSPIRI_API_BASE` is empty |
| "Cannot reach the voucher server" / CORS error | Add the exact site address (with https, no trailing slash) to `ALLOWED_ORIGINS`, then redeploy |
| Unstyled form | `…/css/gift-widget.css` returns 404: redeploy Vercel from the latest code |
| Popup hidden behind the header | Hard refresh. The widget CSS sets the popup z-index very high |
| Nothing happens in the editor | Normal: test on the live page or the preview URL |

## Before going live with real customers
- Connect real payments (Stripe). Payment is still **simulated**.
- Add `RESEND_API_KEY` + a verified sender so vouchers are emailed.
- Remove `DEMO_LOGIN_PREFILL`, `DEV_LOGIN_STAFF`, `DEV_LOGIN_ADMIN` in Vercel. Give each staff member their own login (`npm run create-user`).
- Vercel Hobby is non-commercial: move to Vercel Pro (or Render) for the live restaurant.
