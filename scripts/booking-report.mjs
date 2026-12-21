import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { bookingEvents, bookingParameters } from '../src/scripts/booking-funnel.ts';

// Anonymized counts from exported events. Never output identifiers or raw parameters.
export function bookingReport(rows, now = Date.now()) {
  const attempts = new Map();
  for (const row of rows) {
    if (!bookingEvents.has(row.event_name)) continue;
    const time = Number(row.event_timestamp) / 1000;
    if (!Number.isFinite(time) || time <= 0 || time > now) continue;
    const params = bookingParameters(Object.fromEntries((row.event_params || [])
      .map(({ key, value }) => [key, value?.string_value])));
    if (!params) continue;
    const current = attempts.get(params.attempt_id);
    const terminal = ['booking_abandoned', 'booking_result'].includes(row.event_name);
    if (current && (current.time > time || (current.time === time && current.terminal && !terminal))) continue;
    attempts.set(params.attempt_id, { time, terminal, event: row.event_name, ...params });
  }
  const counts = {};
  for (const { event, booking_step: step, reason, time } of attempts.values()) {
    let result;
    if (event === 'booking_result') result = reason;
    else if (event === 'booking_abandoned') result = ['declined', 'unavailable'].includes(reason) ? reason : 'abandoned';
    else if (reason !== 'idle' && now - time < 30 * 60_000) result = 'active';
    else result = ['confirmation', 'payment', 'deposit'].includes(step) ? 'pending' : 'interrupted';
    const group = counts[step] ??= {};
    group[result] = (group[result] || 0) + 1;
  }
  return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lines = readFileSync(0, 'utf8').split(/\r?\n/).filter(line => line.trim());
  console.table(bookingReport(lines.map(line => JSON.parse(line))));
}
