# MGI booking Worker

Server side of the MGI live booking widget. PRD: `booking-form-prd-2026-12-12/` in the MGI project files (v3.1). Build plan: same folder, 2026-12-14.

**Status:** scaffold. Runs against tests and mocks only. Not deployed, no routes, no production credentials.

## What it does

- `GET /api/booking/availability?need=&zip=` reads ServiceTitan Dispatch capacity (cached 5 minutes) and returns only the windows the office's exposure rules allow.
- `POST /api/booking/book` validates, checks Turnstile, and hands the submission to one Durable Object (`BookingLedger`) that serializes all bookings.
  - **Job path (live booking):** re-check the window, create customer + location, create the job with its appointment.
  - **Booking path (request):** create a CRM booking for the office to confirm.
  - A config switch picks the path per need (decision D1, Dec 14: both built, choose before the live test).
- `GET /api/booking/status?token=` returns state only.
- A 15-minute alarm reconciles UNKNOWN outcomes by lookup (never by re-sending), applies retention, and flags stuck records.

## Rules the code enforces

- Writes to ServiceTitan are sent once. Timeouts, 5xx, 429 and unreadable 2xx are **unknown**, not failure, and are reconciled, not retried.
- A double tap with the same token waits and returns the first result. Same token with different data is a 409.
- Attribution runs after acceptance and never changes the booking state.
- The browser never receives ServiceTitan ids.
- Retention: customer data 30 days; ServiceTitan ids 24 hours (API terms §5.2), except records still unknown.
- No ServiceTitan API content goes to any AI tool (API terms §3.4(32)).

## VERIFY before step 5

Every field and path marked `VERIFY` in `src/st-client.mjs` and `src/booking.mjs` comes from public mirrors. Replace with the OpenAPI export from the developer portal (build-plan step 2).

## Test

```
npm test
```
