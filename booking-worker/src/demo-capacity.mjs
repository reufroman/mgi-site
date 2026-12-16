// Demo-only capacity. ServiceTitan's integration tenant has no technician shifts, so its capacity
// endpoint reports every slot closed. For the private demo we stand in a believable weekday schedule
// in the exact response shape verified Dec 14 2026, while every write (customer, job, booking) still
// goes to the real integration tenant. Never used when ST_ENV is production (see worker.mjs).

import { TZ } from './availability.mjs';

/** Arrival windows offered on weekdays, as Mountain local start hours (2-hour windows). */
export const DEMO_WINDOWS = [8, 10, 13, 15];

/** UTC instant for a wall-clock hour on a local date in a time zone (DST-safe). */
export function zonedToUtc(date, hour, tz = TZ) {
  const guess = new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
  const local = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(guess).reduce((o, p) => ({ ...o, [p.type]: p.value }), {});
  const asIfUtc = Date.UTC(+local.year, +local.month - 1, +local.day, +local.hour, +local.minute);
  return new Date(guess.getTime() - (asIfUtc - guess.getTime()));
}

/**
 * Synthetic capacity between two local dates (inclusive). Weekdays only. A fixed pattern marks some
 * windows full so the demo shows the form skipping them, the same way a busy real day would.
 * @param {{startsOnOrAfter:string, endsOnOrBefore:string, businessUnitIds?:number[]}} q
 */
export function syntheticCapacity(q) {
  const first = q.startsOnOrAfter.slice(0, 10);
  const last = q.endsOnOrBefore.slice(0, 10);
  const availabilities = [];
  for (let d = new Date(`${first}T12:00:00Z`); d.toISOString().slice(0, 10) <= last; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    for (const hour of DEMO_WINDOWS) {
      const full = (d.getUTCDate() + hour) % 4 === 0;
      const start = zonedToUtc(date, hour);
      const end = zonedToUtc(date, hour + 2);
      availabilities.push({
        start: `${date}T${String(hour).padStart(2, '0')}:00:00Z`, // mimics ServiceTitan's local-with-Z field
        end: `${date}T${String(hour + 2).padStart(2, '0')}:00:00Z`,
        startUtc: start.toISOString(),
        endUtc: end.toISOString(),
        businessUnitIds: q.businessUnitIds ?? [],
        totalAvailability: 2,
        openAvailability: full ? 0 : 2,
        technicians: [],
        isAvailable: !full,
        isExceedingIdealBookingPercentage: false,
      });
    }
  }
  return { timeStamp: new Date().toISOString(), availabilities, demo: true };
}
