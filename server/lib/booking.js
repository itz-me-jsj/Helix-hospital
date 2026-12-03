// Pure booking rules (no database), so they can be unit tested.
const MAX_DAYS_AHEAD = 7;
const CUTOFF_HOURS = 24;

const toMin = (t) => { const [h, m] = t.split(':'); return Number(h) * 60 + Number(m); };
const fromMin = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const hhmm = (t) => t.slice(0, 5);

// 'YYYY-MM-DD' as a local date (avoids UTC shifting the day)
function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
const formatDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function isCalendarDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && formatDate(parseDate(value)) === value;
}

function startOf(dateStr, time) {
  const d = parseDate(dateStr);
  const min = toMin(time);
  d.setHours(Math.floor(min / 60), min % 60, 0, 0);
  return d;
}

// sessions: [{ start_time, end_time, slot_minutes }] -> [{ start, end }] sorted by start
function generateSlots(sessions) {
  const slots = [];
  for (const s of sessions) {
    const end = toMin(s.end_time);
    for (let t = toMin(s.start_time); t + s.slot_minutes <= end; t += s.slot_minutes) {
      slots.push({ start: fromMin(t), end: fromMin(t + s.slot_minutes) });
    }
  }
  return slots.sort((a, b) => toMin(a.start) - toMin(b.start));
}

// Today up to 7 days ahead.
function isBookableDate(dateStr, now = new Date()) {
  if (!isCalendarDate(dateStr)) return false;
  const day = parseDate(dateStr);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const last = new Date(today); last.setDate(last.getDate() + MAX_DAYS_AHEAD);
  return day >= today && day <= last;
}

const isInFuture = (dateStr, start, now = new Date()) => startOf(dateStr, start) > now;

// Cancel / reschedule is allowed only if the appointment is at least 24h away.
const canModify = (dateStr, start, now = new Date()) =>
  startOf(dateStr, start) - now >= CUTOFF_HOURS * 3600 * 1000;

const overlaps = (aStart, aEnd, bStart, bEnd) => toMin(aStart) < toMin(bEnd) && toMin(bStart) < toMin(aEnd);

const PASSWORD_RULE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

module.exports = {
  MAX_DAYS_AHEAD, CUTOFF_HOURS, toMin, fromMin, hhmm, parseDate, formatDate, isCalendarDate,
  generateSlots, isBookableDate, isInFuture, canModify, overlaps, PASSWORD_RULE,
};
