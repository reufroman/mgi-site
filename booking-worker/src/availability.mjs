// Turns a ServiceTitan capacity response into the short list of windows the form may show.
// PRD v3.1 Section 6.4 and decision D3: never show a time we cannot honor; office controls exposure.

export const TZ = 'America/Denver';

/** Local calendar parts for an instant in America/Denver. */
export function localParts(date, tz = TZ) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: parts.weekday,
  };
}

/** Whole local days between two local YYYY-MM-DD dates. */
function dayDiff(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Capacity slots as a flat list, whether the response is flat (current API) or nested timeslots[]. */
export function flattenSlots(capacity) {
  const out = [];
  for (const a of capacity?.availabilities ?? []) {
    if (Array.isArray(a?.timeslots)) out.push(...a.timeslots);
    else if (a) out.push(a);
  }
  return out;
}

/**
 * @typedef {{
 *   horizonDays:number, initialDays:number, maxPerDay:number, minLeadMinutes:number,
 *   sameDayCutoffHour:number|null, blackoutDates:string[], excludeOverIdeal:boolean,
 *   allowedStartHours?:number[]|null
 * }} ExposureRules
 */

/**
 * @param {any} capacity ServiceTitan capacity response. Verified Dec 14 2026 against the integration tenant:
 *   {timeStamp, availabilities:[{start, end, startUtc, endUtc, businessUnitIds, totalAvailability,
 *   openAvailability, technicians:[{id,name,status,hasRequiredSkills}], isAvailable,
 *   isExceedingIdealBookingPercentage}]}. `start`/`end` are tenant-local clock times with a misleading
 *   trailing Z; only startUtc/endUtc are real instants. Older mirrors showed nested timeslots[]; both read.
 * @param {ExposureRules} rules effective rules for the chosen need
 * @param {Date} now
 * @returns {{start:string,end:string,date:string,startHour:number,initial:boolean}[]}
 */
export function selectWindows(capacity, rules, now) {
  const nowMs = now.getTime();
  const today = localParts(now).date;
  const seen = new Set();
  const out = [];
  for (const slot of flattenSlots(capacity)) {
    {
      if (!slot?.isAvailable) continue;
      if (!(Number(slot.totalAvailability) > 0)) continue;
      if (slot.openAvailability !== undefined && slot.openAvailability !== null && !(Number(slot.openAvailability) > 0)) continue;
      if (rules.excludeOverIdeal && slot.isExceedingIdealBookingPercentage) continue;
      const start = new Date(slot.startUtc ?? slot.start);
      const end = new Date(slot.endUtc ?? slot.end);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) continue;
      if (start.getTime() - nowMs < rules.minLeadMinutes * 60_000) continue;
      const local = localParts(start);
      const offset = dayDiff(today, local.date);
      if (offset < 0 || offset >= rules.horizonDays) continue;
      if (rules.blackoutDates.includes(local.date)) continue;
      if (offset === 0 && rules.sameDayCutoffHour !== null && localParts(now).hour >= rules.sameDayCutoffHour) continue;
      if (rules.allowedStartHours && !rules.allowedStartHours.includes(local.hour)) continue;
      const key = `${start.toISOString()}|${end.toISOString()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ start: start.toISOString(), end: end.toISOString(), date: local.date, startHour: local.hour, offset });
    }
  }
  out.sort((a, b) => a.start.localeCompare(b.start));
  const perDay = new Map();
  const capped = out.filter((w) => {
    const n = perDay.get(w.date) ?? 0;
    if (n >= rules.maxPerDay) return false;
    perDay.set(w.date, n + 1);
    return true;
  });
  const days = [...new Set(capped.map((w) => w.date))];
  const initialDays = new Set(days.slice(0, rules.initialDays));
  return capped.map(({ offset, ...w }) => ({ ...w, initial: initialDays.has(w.date) }));
}

/** True if the exact window is still offered by a fresh capacity read (slot race re-check). */
export function windowStillOpen(capacity, rules, now, window) {
  return selectWindows(capacity, { ...rules, maxPerDay: Number.MAX_SAFE_INTEGER }, now)
    .some((w) => w.start === new Date(window.start).toISOString() && w.end === new Date(window.end).toISOString());
}
