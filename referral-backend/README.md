# Connection Cash referral backend (production candidate)

Source: copied unchanged from `mgi-connection-cash-referrals-dev` (Dropbox
`/Clients/MGI-Heating-Air/Handoffs/2026-11-02_Connection-Cash-Rebuild-Evidence/backend/`,
`worker.mjs` and `worker.test.mjs`). Only `wrangler.jsonc` differs: name, origin, hostname, and a
test-mode start.

Nothing here is deployed. Do not deploy without Reu's Yep.

Release order (each step needs its own Yep):
1. Create a managed Turnstile widget for `mgiheatingandair.com`. Store the secret and sitekey as encrypted bindings, never in a file.
2. Deploy this Worker (test mode, mail to Reu only).
3. Bind it to the Pages project `mgi-heating-and-air` as `REFERRAL_BACKEND`.
4. Deploy the site build that includes `/connection-cash/` and the `/api/referral/*` route in `public/_worker.js`.
5. Submit one clearly labeled test referral. Confirm it lands in Reu's inbox.
6. Change `REFERRAL_TO` to Jesse, `send_email.destination_address` to Jesse, `DELIVERY_MODE` to `live`. Redeploy. Confirm Jesse's address is a verified Email Routing destination first.
