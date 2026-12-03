// Each run owns a fresh, uniquely named schema on the configured MySQL host.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const mysql = require('mysql2/promise');
const B = require('../lib/booking');

const database = 'helix_test_' + randomUUID().replaceAll('-', '');
process.env.DB_NAME = database;
const { pool, config } = require('../db');
const { seedDemo } = require('../setup');
let base, server, db, created = false;
test.before(async () => {
  db = await mysql.createConnection(config);
  await db.query('CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci', [database]);
  created = true;
  await db.changeUser({ database });
  const schema = fs.readFileSync(path.join(__dirname, '../../database/schema.sql'), 'utf8');
  const statements = schema.replace(/--[^\n]*/g, '').split(';').map(sql => sql.trim());
  for (const sql of statements.filter(sql => /^CREATE TABLE /i.test(sql))) await db.query(sql);
  await seedDemo(db);
  server = require('../server').listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await pool.end();
  try {
    if (created) await db.query('DROP DATABASE ??', [database]);
  } finally {
    if (db) await db.end();
  }
});

const call = async (method, url, body, token) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const login = async (email, password) => (await call('POST', '/api/auth/login', { email, password })).body.token;
const dayOffset = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
// first date from +2..+7 days that is not a Sunday (seed schedules are Mon-Sat)
const workday = (from = 2) => { for (let n = from; n <= 7; n++) if (dayOffset(n).getDay() !== 0) return B.formatDate(dayOffset(n)); };

test('login: wrong password rejected, roles enforced', async () => {
  assert.strictEqual((await call('POST', '/api/auth/login', { email: 'ravi@example.com', password: 'nope' })).status, 401);
  const patient = await login('ravi@example.com', 'Patient@123');
  assert.strictEqual((await call('GET', '/api/admin/stats', null, patient)).status, 403);
  assert.strictEqual((await call('GET', '/api/admin/stats')).status, 401);
});

test('registration: weak password and duplicate email are rejected, patient ID has check digit', async () => {
  const body = { email: 'new@example.com', password: 'Strong@123', name: 'New Person', dob: '2000-02-02', gender: 'female', phone: '9000000000' };
  assert.strictEqual((await call('POST', '/api/auth/register', { ...body, password: 'weak' })).status, 400);
  assert.strictEqual((await call('POST', '/api/auth/register', body)).status, 201);
  assert.strictEqual((await call('POST', '/api/auth/register', body)).status, 409);
  const me = await call('GET', '/api/me', null, await login('new@example.com', 'Strong@123'));
  assert.match(me.body.patient_code, /^PAT-\d{6}-\d$/);
  assert.ok(me.body.age >= 20);
  const token = await login(body.email, body.password);
  for (const invalid of [{dob: '2999-01-01'}, {dob: '2000-02-30'}, {gender: 'invalid'}, {emergency_contact: 'x'.repeat(101)}]) {
    assert.equal((await call('PUT', '/api/me', {...body, ...invalid}, token)).status, 400);
  }
  assert.equal((await call('GET', '/api/me', null, token)).body.dob, body.dob);
});

test('booking: success, duplicate slot, patient overlap, window, past time', async () => {
  const ravi = await login('ravi@example.com', 'Patient@123');
  const divya = await login('divya@example.com', 'Patient@123');
  const date = workday(3);

  const ok = await call('POST', '/api/appointments', { doctor_id: 4, date, start_time: '10:00', reason: 'Knee pain' }, ravi);
  assert.strictEqual(ok.status, 201);
  assert.match(ok.body.appointment_code, /^APT-\d{6}$/);
  const patientSlots = await call('GET', '/api/me/booking-slots/5?date=' + date, null, ravi);
  assert.equal(patientSlots.status, 200);
  assert.equal(patientSlots.body.find(slot => slot.start === '10:00').available, false);
  const rescheduleSlots = await call('GET', '/api/appointments/' + ok.body.id + '/reschedule-slots?date=' + date, null, ravi);
  assert.equal(rescheduleSlots.status, 200);
  assert.equal(rescheduleSlots.body.find(slot => slot.start === '10:00').available, false);
  assert.equal((await call('GET', '/api/appointments/' + ok.body.id + '/reschedule-slots?date=' + date, null, divya)).status, 403);


  // same doctor + slot, different patient
  assert.strictEqual((await call('POST', '/api/appointments', { doctor_id: 4, date, start_time: '10:00' }, divya)).status, 409);
  // same patient, different doctor, overlapping time
  assert.strictEqual((await call('POST', '/api/appointments', { doctor_id: 5, date, start_time: '10:00' }, ravi)).status, 409);
  // outside the doctor's session, beyond 7 days, in the past
  assert.strictEqual((await call('POST', '/api/appointments', { doctor_id: 4, date, start_time: '14:00' }, divya)).status, 400);
  assert.strictEqual((await call('POST', '/api/appointments', { doctor_id: 4, date: B.formatDate(dayOffset(9)), start_time: '10:00' }, divya)).status, 400);
  assert.strictEqual((await call('POST', '/api/appointments', { doctor_id: 4, date: B.formatDate(dayOffset(-1)), start_time: '10:00' }, divya)).status, 400);

  // slot list shows it as taken
  const slots = (await call('GET', `/api/doctors/4/slots?date=${date}`)).body;
  assert.strictEqual(slots.find((s) => s.start === '10:00').available, false);
  assert.strictEqual(slots.find((s) => s.start === '10:20').available, true);
});

test('concurrent double booking: exactly one wins', async () => {
  const [a, b] = await Promise.all([login('divya@example.com', 'Patient@123'), login('senthil@example.com', 'Patient@123')]);
  const date = workday(4);
  const results = await Promise.all([
    call('POST', '/api/appointments', { doctor_id: 3, date, start_time: '11:00' }, a),
    call('POST', '/api/appointments', { doctor_id: 3, date, start_time: '11:00' }, b),
  ]);
  assert.deepStrictEqual(results.map((r) => r.status).sort(), [201, 409]);
});

test('cancel / reschedule: 24h cutoff, slot freed, ownership, admin override', async () => {
  const senthil = await login('senthil@example.com', 'Patient@123');
  const ravi = await login('ravi@example.com', 'Patient@123');
  const admin = await login('admin@helix.test', 'Admin@123');
  const date = workday(3);

  const far = (await call('POST', '/api/appointments', { doctor_id: 1, date, start_time: '09:00' }, senthil)).body;
  assert.strictEqual((await call('PATCH', `/api/appointments/${far.id}/cancel`, null, ravi)).status, 403); // not theirs
  assert.strictEqual((await call('PUT', `/api/appointments/${far.id}/reschedule`, { date, start_time: '09:20' }, senthil)).status, 200);
  assert.strictEqual((await call('PATCH', `/api/appointments/${far.id}/cancel`, null, senthil)).status, 200);
  // cancelled slot can be booked again
  assert.strictEqual((await call('POST', '/api/appointments', { doctor_id: 1, date, start_time: '09:20' }, ravi)).status, 201);

  // inside the 24h cutoff: insert directly a booking 2 hours from now
  const soon = new Date(Date.now() + 2 * 3600 * 1000);
  const [r] = await pool.query("INSERT INTO appointments (patient_id, doctor_id, appt_date, start_time, end_time) VALUES (3, 2, ?, ?, ?)",
    [B.formatDate(soon), `${String(soon.getHours()).padStart(2, '0')}:59:00`, `${String((soon.getHours() + 1) % 24).padStart(2, '0')}:19:00`]);
  assert.strictEqual((await call('PATCH', `/api/appointments/${r.insertId}/cancel`, null, senthil)).status, 400);
  assert.strictEqual((await call('PATCH', `/api/appointments/${r.insertId}/cancel`, null, admin)).status, 200);
});

test('admin: stats, pausing public bookings keeps doctor visible, schedule validation, patient search', async () => {
  const admin = await login('admin@helix.test', 'Admin@123');
  const stats = (await call('GET', '/api/admin/stats', null, admin)).body;
  assert.ok(stats.patients >= 3 && stats.doctors === 24);

  assert.strictEqual((await call('PATCH', '/api/doctors/5/status', { public_bookable: false }, admin)).status, 200);
  assert.strictEqual((await call('GET', '/api/doctors')).body.find((d) => d.id === 5).public_bookable, false);
  assert.strictEqual((await call('POST', '/api/appointments', { doctor_id: 5, date: workday(3), start_time: '09:00' }, await login('divya@example.com', 'Patient@123'))).status, 400);

  const bad = await call('PUT', '/api/doctors/1/schedules', { sessions: [{ weekday: 1, start_time: '12:00', end_time: '09:00', slot_minutes: 20 }] }, admin);
  assert.strictEqual(bad.status, 400);
  const good = await call('PUT', '/api/doctors/1/schedules', { sessions: [{ weekday: 1, start_time: '09:00', end_time: '10:00', slot_minutes: 30 }] }, admin);
  assert.strictEqual(good.status, 200);
  assert.strictEqual((await call('GET', '/api/doctors/1/schedules')).body.length, 1);

  const found = (await call('GET', '/api/admin/patients?q=ravi', null, admin)).body;
  assert.strictEqual(found.length, 1);
  assert.ok(found[0].age > 30);
});

test('concurrent bookings for one patient across doctors reserve one visit', async () => {
  const patient = await login('ravi@example.com', 'Patient@123');
  const date = workday(5);
  const results = await Promise.all([9, 10, 11, 12].map(doctor_id =>
    call('POST', '/api/appointments', { doctor_id, date, start_time: '11:40' }, patient)));
  assert.deepStrictEqual(results.map(r => r.status).sort(), [201, 409, 409, 409]);
});

test('an existing visit blocks overlapping starts after a schedule change', async () => {
  const first = await login('senthil@example.com', 'Patient@123');
  const second = await login('divya@example.com', 'Patient@123');
  const admin = await login('admin@helix.test', 'Admin@123');
  const date = workday(5);
  const visit = { doctor_id: 22, date, start_time: '10:00' };
  assert.equal((await call('POST', '/api/appointments', visit, first)).status, 201);
  const sessions = [{ weekday: B.parseDate(date).getDay(), start_time: '10:10', end_time: '11:10', slot_minutes: 20 }];
  assert.equal((await call('PUT', '/api/doctors/22/schedules', { sessions }, admin)).status, 200);
  assert.equal((await call('POST', '/api/appointments', { ...visit, start_time: '10:10' }, second)).status, 409);
  assert.equal((await call('POST', '/api/appointments', { ...visit, start_time: '10:30' }, second)).status, 201);
});

test('staff settings limit access and verify the current password before changing it', async () => {
  const admin = await login('admin@helix.test', 'Admin@123');
  const patient = await login('ravi@example.com', 'Patient@123');
  assert.equal((await call('GET', '/api/admin/access', null, patient)).status, 403);
  assert.deepEqual((await call('GET', '/api/admin/access', null, admin)).body.map(account => account.email), ['admin@helix.test']);
  const created = await call('POST', '/api/admin/access', { email: 'staff@helix.test', password: 'Initial@123', sections: ['schedules'] }, admin);
  assert.equal(created.status, 201);
  const staff = await login('staff@helix.test', 'Initial@123');
  const accounts = (await call('GET', '/api/admin/access', null, admin)).body;
  const accountId = accounts.find(account => account.email === 'staff@helix.test').id;
  assert.equal((await call('GET', '/api/appointments', null, staff)).status, 403);
  assert.equal((await call('GET', '/api/admin/access', null, staff)).status, 403);
  assert.equal((await call('PUT', '/api/admin/access/' + accountId, { sections: ['appointments'] }, admin)).status, 200);
  assert.equal((await call('GET', '/api/appointments', null, staff)).status, 200);
  assert.equal((await call('PUT', '/api/admin/password', { accountId, current: 'Admin@123', password: 'Reset@123' }, admin)).status, 200);
  assert.equal((await call('GET', '/api/admin/session', null, staff)).status, 401);
  assert.ok(await login('staff@helix.test', 'Reset@123'));
  const body = { current: 'Admin@123', password: 'Revised@456' };
  assert.equal((await call('PUT', '/api/admin/password', body, patient)).status, 403);
  assert.equal((await call('PUT', '/api/admin/password', { ...body, current: 'wrong' }, admin)).status, 400);
  assert.equal((await call('PUT', '/api/admin/password', body, admin)).status, 200);
  assert.ok(await login('admin@helix.test', body.password));
  assert.equal(await login('admin@helix.test', body.current), undefined);
});


test('patient can change their password with the current password', async () => {
  const email = 'password-test@example.com';
  const current = 'Current@123';
  const password = 'Updated@456';
  const account = { email, password: current, name: 'Password Test', dob: '2000-02-02', gender: 'female', phone: '9000000001' };
  assert.equal((await call('POST', '/api/auth/register', account)).status, 201);
  const token = await login(email, current);
  assert.equal((await call('PUT', '/api/me/password', {current: 'wrong', password}, token)).status, 400);
  assert.equal((await call('PUT', '/api/me/password', {current, password: 'weak'}, token)).status, 400);
  assert.equal((await call('PUT', '/api/me/password', {current, password}, token)).status, 200);
  assert.equal((await call('POST', '/api/auth/login', {email, password: current})).status, 401);
  assert.ok(await login(email, password));
});
