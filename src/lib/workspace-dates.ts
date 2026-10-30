function formatter(timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
  } catch {
    throw new Error("Choose a valid timezone before saving this date.");
  }
}

function parts(date: Date, format: Intl.DateTimeFormat) {
  const values = Object.fromEntries(format.formatToParts(date).map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

/** A datetime-local value in the explicitly selected zone, independent of the device zone. */
export function dateTimeInput(value: string | null, timeZone: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Choose a valid date and time.");
  return parts(date, formatter(timeZone));
}

/** Resolve a wall-clock time without silently shifting nonexistent or repeated DST times. */
export function dateTimeIso(value: string, timeZone: string): string | null {
  if (!value) return null;
  const format = formatter(timeZone);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error("Choose a valid date and time.");
  const [, year, month, day, hour, minute] = match.map(Number);
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const date = new Date(naive);
  if (year < 1900 || year > 2200 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || date.getUTCHours() !== hour || date.getUTCMinutes() !== minute) {
    throw new Error("Choose a valid calendar date and time.");
  }
  const offsets = new Set<number>();
  // Nearby instants cover both sides of a timezone transition, including half-hour shifts.
  for (let hours = -36; hours <= 36; hours += 6) {
    const instant = naive + hours * 3_600_000;
    const local = parts(new Date(instant), format);
    offsets.add(Date.parse(`${local}:00Z`) - instant);
  }
  const candidates = [...offsets].map((offset) => naive - offset)
    .filter((instant) => parts(new Date(instant), format) === value);
  if (!candidates.length) throw new Error("This local time does not exist because the clocks change. Choose another time.");
  if (candidates.length > 1) throw new Error("This time occurs twice when the clocks change. Select UTC and enter the intended time.");
  return new Date(candidates[0]).toISOString();
}

export function changeDateTimeZone(value: string, from: string, to: string): { value: string; needsReview: boolean } {
  try { return { value: dateTimeInput(dateTimeIso(value, from), to), needsReview: false }; }
  catch (error) {
    if (to === "UTC" && error instanceof Error && /does not exist|occurs twice/.test(error.message)) {
      return { value, needsReview: true };
    }
    throw error;
  }
}
