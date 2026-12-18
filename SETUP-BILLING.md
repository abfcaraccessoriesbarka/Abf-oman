# ABF Billing — Supabase setup (one site, email + password, any computer)

Billing page: `billing.html` on the same website
(https://abfcaraccessoriesbarka.github.io/Abf-oman/billing.html).
Data lives in Supabase (cloud), so Abu can sign in from any computer/phone.
Only two emails can ever read/write billing data — enforced by Row Level
Security in `supabase/schema.sql`, not just by the page:
`abufathimaoman@gmail.com` and `abf.barka@gmail.com`.

## 1. Create the Supabase project
1. Go to https://supabase.com → Sign in (use the shop Gmail `abf.barka@gmail.com`).
2. **New project** → name e.g. `abf-billing`, choose a strong database
   password (save it in a password manager — it is NOT the billing login
   password), region closest to Oman (e.g. Mumbai / Frankfurt).
3. Wait for the project to finish provisioning.

## 2. Create tables + security
1. Dashboard → **SQL Editor** → New query.
2. Paste the whole of `supabase/schema.sql` → **Run**.
   It creates: customers, products, invoices, invoice_items, payments,
   expenses, stock_movements, invoice_counters (ABF-YYYY-000001 annual
   numbering), RLS policies (allowed emails only), and transactional RPCs
   (create_invoice, issue_invoice with stock deduction, void_invoice with
   stock restore, record_payment, adjust_stock).

## 3. Lock down Auth (no public sign-up)
1. Dashboard → **Authentication → Sign In / Providers → Email**:
   keep Email enabled, and turn **OFF** "Allow new users to sign up".
2. **Authentication → Users → Add user** (or Invite):
   - `abufathimaoman@gmail.com`
   - `abf.barka@gmail.com`
   Set a **new site-only password** for each (never the Gmail password).
   If invited by email, Abu sets the password from the invite link.
3. **Authentication → URL Configuration**:
   - Site URL: `https://abfcaraccessoriesbarka.github.io/Abf-oman/`
   - Redirect URLs: add
     `https://abfcaraccessoriesbarka.github.io/Abf-oman/billing.html`
     (needed for password-reset links).

## 4. Put the two public config values in the website
Dashboard → **Project Settings → API**. Copy:
- **Project URL** → `SUPABASE_URL` in `billing-config.js`
- **anon / publishable key** → `SUPABASE_ANON_KEY` in `billing-config.js`

⚠️ Never copy the `service_role` / secret key into the website, GitHub, or
chat. The anon key is safe in the browser only because RLS blocks everyone
except the two allowed emails.

## 5. Publish + test
1. Push `billing.html`, `billing.js`, `billing-config.js` (and the Staff
   login footer link already added to index/app) to
   `abfcaraccessoriesbarka/Abf-oman`.
2. Open https://abfcaraccessoriesbarka.github.io/Abf-oman/billing.html
3. Sign in with one allowed email + its site password.
4. Test in order: add a customer → add a product with stock → create
   invoice (draft) → issue it (number ABF-YYYY-000001, stock deducted) →
   record part payment (status Partially Paid) → record balance (Paid) →
   Print. Then void a second test invoice and confirm stock is restored.
5. Confirm a different email cannot sign up / cannot see data.

## Notes
- Amounts are OMR with 3 decimals. Invoice numbers reset each January.
- Issuing an invoice with insufficient stock fails safely (nothing is
  half-saved — the RPCs run in one database transaction).
- Services (is_service) never deduct stock.
- No demo/seed data is loaded; the system starts empty.
