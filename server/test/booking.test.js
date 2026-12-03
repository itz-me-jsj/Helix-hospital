const test = require('node:test');
const assert = require('node:assert');
const b = require('../lib/booking');
const { patientCode, appointmentCode, isValidPatientCode } = require('../lib/ids');

const now = new Date(2026, 10, 25, 10, 0); // 25 Nov 2026, 10:00

test('generateSlots splits sessions and handles several sessions in a day', () => {
  const slots = b.generateSlots([
    { start_time: '16:00:00', end_time: '17:00:00', slot_minutes: 30 },
    { start_time: '09:00:00', end_time: '10:00:00', slot_minutes: 20 },
  ]);
  assert.deepStrictEqual(slots.map((s) => s.start), ['09:00', '09:20', '09:40', '16:00', '16:30']);
  assert.strictEqual(slots[2].end, '10:00');
});

test('generateSlots drops a slot that would run past the session end', () => {
  const slots = b.generateSlots([{ start_time: '09:00', end_time: '09:50', slot_minutes: 20 }]);
  assert.strictEqual(slots.length, 2);
});

test('booking window: today to 7 days ahead only', () => {
  assert.ok(b.isBookableDate('2026-11-25', now));
  assert.ok(b.isBookableDate('2026-12-02', now));
  assert.ok(!b.isBookableDate('2026-12-03', now));
  assert.ok(!b.isBookableDate('2026-11-24', now));
  assert.ok(!b.isBookableDate('garbage', now));
  assert.ok(!b.isBookableDate('2026-11-31', now));
  assert.ok(b.isCalendarDate('2024-02-29'));
  assert.ok(!b.isCalendarDate('2025-02-29'));
});

test('past slots today are not bookable', () => {
  assert.ok(!b.isInFuture('2026-11-25', '09:40', now));
  assert.ok(b.isInFuture('2026-11-25', '10:20', now));
});

test('24 hour cancel / reschedule cutoff', () => {
  assert.ok(b.canModify('2026-11-26', '10:00', now));   // exactly 24h
  assert.ok(!b.canModify('2026-11-26', '09:40', now));  // 23h40m
  assert.ok(!b.canModify('2026-11-25', '15:00', now));
});

test('overlap detection (touching slots do not overlap)', () => {
  assert.ok(b.overlaps('09:00', '09:20', '09:10', '09:30'));
  assert.ok(!b.overlaps('09:00', '09:20', '09:20', '09:40'));
});

test('password rule', () => {
  assert.ok(b.PASSWORD_RULE.test('Patient@123'));
  assert.ok(!b.PASSWORD_RULE.test('patient123'));
  assert.ok(!b.PASSWORD_RULE.test('Pat@1'));
});

test('IDs: formats and check digit', () => {
  assert.strictEqual(appointmentCode(1), 'APT-000001');
  assert.strictEqual(patientCode(123), 'PAT-000123-' + patientCode(123).slice(-1));
  assert.ok(isValidPatientCode(patientCode(123)));
  assert.ok(isValidPatientCode(patientCode(1)));
  const good = patientCode(123);
  const bad = good.slice(0, -1) + ((Number(good.slice(-1)) + 1) % 10);
  assert.ok(!isValidPatientCode(bad));
});
