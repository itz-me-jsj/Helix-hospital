require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const path = require('path');
const { createHmac } = require('node:crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('./db');
const { patientCode, appointmentCode } = require('./lib/ids');
const B = require('./lib/booking');

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const app = express.Router();
app.use(express.json());

// ---------- helpers ----------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const need = (cond, status, message) => { if (!cond) throw new HttpError(status, message); };

const staffSections = ['appointments', 'doctors', 'schedules', 'homepage'];
const staffCredential = hash => createHmac('sha256', JWT_SECRET).update(hash).digest('hex');
let staffMigration;
function ensureStaffPermissions() {
  staffMigration ??= (async () => {
    const [columns] = await pool.query("SHOW COLUMNS FROM users LIKE 'staff_sections'");
    if (columns.length) return;
    try {
      await pool.query('ALTER TABLE users ADD COLUMN staff_sections JSON NULL');
    } catch (err) {
      if (err.code !== 'ER_DUP_FIELDNAME') throw err;
    }
  })().catch(err => {
    staffMigration = undefined;
    throw err;
  });
  return staffMigration;
}
const sectionsOf = value => typeof value === 'string' ? JSON.parse(value) : value;

function auth(...roles) {
  return wrap(async (req, res, next) => {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    try {
      req.user = jwt.verify(token, JWT_SECRET);
    } catch {
      throw new HttpError(401, 'Please log in.');
    }
    need(!roles.length || roles.includes(req.user.role), 403, 'Not allowed.');
    if (req.user.role === 'admin') {
      await ensureStaffPermissions();
      const [[account]] = await pool.query("SELECT password_hash, staff_sections FROM users WHERE id = ? AND role = 'admin'", [req.user.userId]);
      need(account && req.user.credential === staffCredential(account.password_hash), 401, 'Please sign in again.');
      req.staffSections = sectionsOf(account.staff_sections);
    }
    next();
  });
}

function staff(...sections) {
  return (req, res, next) => {
    if (req.user.role !== 'admin' || req.staffSections === null ||
        sections.some(section => req.staffSections.includes(section))) return next();
    return next(new HttpError(403, 'Your account does not have access to this section.'));
  };
}

const age = (dob) => {
  const d = B.parseDate(dob), n = new Date();
  let a = n.getFullYear() - d.getFullYear();
  if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--;
  return a;
};
const patientOut = (p) => ({ ...p, age: age(p.dob) });
const apptOut = (a) => ({ ...a, start_time: B.hhmm(a.start_time), end_time: B.hhmm(a.end_time) });

const APPT_SELECT = `
  SELECT a.id, a.appointment_code, a.appt_date, a.start_time, a.end_time, a.status, a.reason,
         a.doctor_id, d.name AS doctor_name, d.specialization,
         a.patient_id, p.name AS patient_name, p.patient_code
  FROM appointments a
  JOIN doctors d ON d.id = a.doctor_id
  JOIN patients p ON p.id = a.patient_id`;

const MEDICAL_HISTORY_FIELDS = ['medical_conditions', 'past_surgeries', 'current_medications'];
const PATIENT_FIELDS = ['name', 'dob', 'gender', 'phone', 'address', 'blood_group', 'emergency_contact', 'allergies'];

function validatePatientDetails(body) {
  for (const field of ['name', 'phone']) {
    need(typeof body[field] === 'string' && body[field].trim(), 400, 'Name and phone are required.');
  }
  need(['male', 'female', 'other'].includes(body.gender), 400, 'Gender must be male, female or other.');
  need(B.isCalendarDate(body.dob) && body.dob <= B.formatDate(new Date()), 400, 'Enter a valid date of birth.');
  for (const [field, limit] of Object.entries({name: 100, phone: 20, address: 255, blood_group: 5, emergency_contact: 100, allergies: 255})) {
    const value = body[field];
    need(value == null || (typeof value === 'string' && [...value].length <= limit),
      400, field.replaceAll('_', ' ') + ' must be ' + limit + ' characters or fewer.');
  }
}

// ---------- patient registration (used by sign-up and by admin "add patient") ----------
async function createPatient(body) {
  const { email, password } = body;
  need(/^\S+@\S+\.\S+$/.test(email || ''), 400, 'Enter a valid email address.');
  need(B.PASSWORD_RULE.test(password || ''), 400, 'Password needs 8+ characters with upper and lower case, a number and a symbol.');
  validatePatientDetails(body);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [u] = await conn.query('INSERT INTO users (email, password_hash, role) VALUES (?,?,?)',
      [email.toLowerCase(), await bcrypt.hash(password, 10), 'patient']);
    const values = PATIENT_FIELDS.map((f) => body[f] || null);
    const [p] = await conn.query(
      `INSERT INTO patients (user_id, ${PATIENT_FIELDS.join(',')}) VALUES (?,${PATIENT_FIELDS.map(() => '?').join(',')})`,
      [u.insertId, ...values]);
    await conn.query('UPDATE patients SET patient_code = ? WHERE id = ?', [patientCode(p.insertId), p.insertId]);
    await conn.commit();
    return p.insertId;
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'An account with this email already exists.');
    throw e;
  } finally {
    conn.release();
  }
}

// ---------- booking rules that need the database ----------
const acceptsPublicBookings = (doctor) => Boolean(doctor.public_bookable ?? doctor.active);

async function checkSlot(conn, doctorId, date, start, { existingAppointment = false } = {}) {
  const [[doctor]] = await conn.query('SELECT * FROM doctors WHERE id = ?', [doctorId]);
  need(doctor, 400, 'This doctor is not available.');
  need(existingAppointment || acceptsPublicBookings(doctor), 400, 'This doctor is not accepting new online bookings.');
  need(B.isBookableDate(date), 400, `Appointments can be booked from today up to ${B.MAX_DAYS_AHEAD} days ahead.`);
  const weekday = B.parseDate(date).getDay();
  const [sessions] = await conn.query('SELECT start_time, end_time, slot_minutes FROM schedules WHERE doctor_id = ? AND weekday = ?', [doctorId, weekday]);
  const slot = B.generateSlots(sessions).find((s) => s.start === start);
  need(slot, 400, 'That time is not in the doctor\'s schedule.');
  need(B.isInFuture(date, start), 400, 'That time has already passed.');
  return slot;
}

async function checkPatientOverlap(conn, patientId, date, slot, excludeId = 0) {
  const [rows] = await conn.query(
    "SELECT start_time, end_time FROM appointments WHERE patient_id = ? AND appt_date = ? AND status = 'booked' AND id <> ?",
    [patientId, date, excludeId]);
  need(!rows.some((r) => B.overlaps(slot.start, slot.end, B.hhmm(r.start_time), B.hhmm(r.end_time))), 409,
    'You already have another appointment at this time.');
}

const SLOT_TAKEN = 'That slot was just booked by someone else. Please pick another.';

// Serialize booking and rescheduling for either participant before reading availability.
async function lockParticipants(conn, patientId, doctorId) {
  await conn.query('SELECT id FROM patients WHERE id = ? FOR UPDATE', [patientId]);
  await conn.query('SELECT id FROM doctors WHERE id = ? FOR UPDATE', [doctorId]);
}

async function checkDoctorOverlap(conn, doctorId, date, slot, excludeId = 0) {
  const [conflicts] = await conn.query(
    "SELECT id FROM appointments WHERE doctor_id = ? AND appt_date = ? AND status = 'booked' AND id <> ? AND start_time < ? AND end_time > ? LIMIT 1",
    [doctorId, date, excludeId, slot.end, slot.start]);
  need(!conflicts.length, 409, SLOT_TAKEN);
}

async function bookAppointment({ patientId, doctorId, date, start, reason }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await lockParticipants(conn, patientId, doctorId);
    const slot = await checkSlot(conn, doctorId, date, start);
    await checkPatientOverlap(conn, patientId, date, slot);
    await checkDoctorOverlap(conn, doctorId, date, slot);
    const [a] = await conn.query(
      'INSERT INTO appointments (patient_id, doctor_id, appt_date, start_time, end_time, reason) VALUES (?,?,?,?,?,?)',
      [patientId, doctorId, date, slot.start, slot.end, (reason || '').slice(0, 255) || null]);
    await conn.query('UPDATE appointments SET appointment_code = ? WHERE id = ?', [appointmentCode(a.insertId), a.insertId]);
    await conn.commit();
    return a.insertId;
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, SLOT_TAKEN);
    throw e;
  } finally {
    conn.release();
  }
}

async function loadAppointment(id, user) {
  const [[a]] = await pool.query(`${APPT_SELECT} WHERE a.id = ?`, [id]);
  need(a, 404, 'Appointment not found.');
  if (user.role === 'patient') need(a.patient_id === user.patientId, 403, 'Not your appointment.');
  return a;
}

// ---------- auth ----------
app.post('/api/auth/register', wrap(async (req, res) => {
  await createPatient(req.body);
  res.status(201).json({ message: 'Registered. You can log in now.' });
}));

const login = (role) => wrap(async (req, res) => {
  const { email, password } = req.body;
  const [[u]] = await pool.query('SELECT * FROM users WHERE email = ?', [(email || '').toLowerCase()]);
  need(u && (!role || u.role === role) && await bcrypt.compare(password || '', u.password_hash), 401, 'Wrong email or password.');
  let patient = null;
  if (u.role === 'patient') [[patient]] = await pool.query('SELECT * FROM patients WHERE user_id = ?', [u.id]);
  const token = jwt.sign({ userId: u.id, role: u.role, patientId: patient ? patient.id : null,
    ...(u.role === 'admin' && { credential: staffCredential(u.password_hash) }) }, JWT_SECRET, { expiresIn: '8h' });
  res.json({ token, role: u.role, name: patient ? patient.name : 'Administrator' });
});
app.post('/api/auth/login', login());
app.post('/api/auth/patient/login', login('patient'));
app.post('/api/auth/admin/login', login('admin'));

// ---------- patient: own profile ----------
app.get('/api/me', auth('patient'), wrap(async (req, res) => {
  const [[p]] = await pool.query('SELECT p.*, u.email FROM patients p JOIN users u ON u.id = p.user_id WHERE p.id = ?', [req.user.patientId]);
  res.json(patientOut(p));
}));

app.put('/api/me/password', auth('patient'), wrap(async (req, res) => {
  const { current, password } = req.body;
  validatePassword(password);
  const id = req.user.userId;
  const [[user]] = await pool.query("SELECT password_hash FROM users WHERE id = ? AND role = 'patient'", [id]);
  need(typeof current === 'string' && user && await bcrypt.compare(current, user.password_hash), 400, 'Current password is incorrect.');
  const [result] = await pool.query('UPDATE users SET password_hash = ? WHERE id = ? AND BINARY password_hash = ?',
    [await bcrypt.hash(password, 10), id, user.password_hash]);
  need(result.affectedRows === 1, 409, 'Your password changed. Try again.');
  res.json({ ok: true });
}));

app.put('/api/me', auth('patient'), wrap(async (req, res) => {
  const b = req.body;
  validatePatientDetails(b);
  const historyFields = MEDICAL_HISTORY_FIELDS.filter((field) => Object.hasOwn(b, field));
  for (const field of historyFields) {
    need(b[field] === null || (typeof b[field] === 'string' && b[field].length <= 2000), 400,
      'Medical history fields must be 2,000 characters or fewer.');
  }
  const fields = [...PATIENT_FIELDS, ...historyFields];
  await pool.query(`UPDATE patients SET ${fields.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`,
    [...fields.map((f) => b[f] || null), req.user.patientId]);
  res.json({ message: 'Profile updated.' });
}));

// Ensure rich doctor metadata columns exist (auto-migration if running existing DB)
async function ensureDoctorColumns() {
  try {
    const [cols] = await pool.query('SHOW COLUMNS FROM doctors');
    const names = cols.map((c) => c.Field);
    if (!names.includes('experience_years')) {
      await pool.query('ALTER TABLE doctors ADD COLUMN experience_years INT NOT NULL DEFAULT 12');
    }
    if (!names.includes('qualifications')) {
      await pool.query("ALTER TABLE doctors ADD COLUMN qualifications VARCHAR(150) NOT NULL DEFAULT 'MBBS, MD'");
    }
    if (!names.includes('location')) {
      await pool.query("ALTER TABLE doctors ADD COLUMN location VARCHAR(150) NOT NULL DEFAULT 'Helix Hospital, Main Campus, Chennai'");
    }
  } catch (e) {
    // DB might not be initialized yet
  }
}
ensureDoctorColumns();

let availabilityMigration;
function ensurePublicBookingColumn() {
  if (!availabilityMigration) {
    availabilityMigration = (async () => {
      const [columns] = await pool.query("SHOW COLUMNS FROM doctors LIKE 'public_bookable'");
      if (columns.length) return;
      try {
        await pool.query('ALTER TABLE doctors ADD COLUMN public_bookable TINYINT(1) DEFAULT NULL');
      } catch (error) {
        if (error.code !== 'ER_DUP_FIELDNAME') throw error;
      }
    })().catch((error) => {
      availabilityMigration = undefined;
      throw error;
    });
  }
  return availabilityMigration;
}

// ---------- doctors and slots (public) ----------
app.get('/api/homepage/doctors', wrap(async (_req, res) => {
  // The local homepage can read this public list from the separate admin listener.
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Cache-Control', 'no-store');
  let ids;
  try {
    const [[saved]] = await pool.query('SELECT doctor_ids FROM homepage_doctors WHERE id = 1');
    if (saved) ids = typeof saved.doctor_ids === 'string' ? JSON.parse(saved.doctor_ids) : saved.doctor_ids;
  } catch (error) {
    if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
  }
  if (ids === undefined) {
    const [rows] = await pool.query('SELECT id FROM doctors ORDER BY id LIMIT 12');
    ids = rows.map(({ id }) => id);
  }
  res.json(ids);
}));

app.put('/api/admin/homepage/doctors', auth('admin'), staff('homepage'), wrap(async (req, res) => {
  const ids = req.body.ids;
  need(Array.isArray(ids) && ids.length <= 12 && ids.every((id) => Number.isSafeInteger(id) && id > 0) &&
    new Set(ids).size === ids.length, 400, 'Choose up to 12 different doctors.');
  if (ids.length) {
    const [rows] = await pool.query('SELECT id FROM doctors WHERE id IN (?)', [ids]);
    need(rows.length === ids.length, 400, 'One of the selected doctors is no longer in the directory.');
  }
  await pool.query('CREATE TABLE IF NOT EXISTS homepage_doctors (id TINYINT PRIMARY KEY, doctor_ids JSON NOT NULL)');
  await pool.query('INSERT INTO homepage_doctors (id, doctor_ids) VALUES (1, ?) ON DUPLICATE KEY UPDATE doctor_ids = ?',
    [JSON.stringify(ids), JSON.stringify(ids)]);
  res.json({ message: 'Homepage doctor cards saved.' });
}));

app.get('/api/doctors', wrap(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM doctors ORDER BY name');
  res.json(rows.map((d) => ({
    id: d.id,
    name: d.name,
    specialization: d.specialization,
    department: d.department,
    experience_years: d.experience_years ?? 12,
    qualifications: d.qualifications || 'MBBS, MD',
    location: d.location || 'Helix Hospital, Main Campus, Chennai',
    public_bookable: acceptsPublicBookings(d),
    phone: d.phone,
    email: d.email,
  })));
}));

app.get('/api/doctors/:id/schedules', wrap(async (req, res) => {
  const [rows] = await pool.query('SELECT weekday, start_time, end_time, slot_minutes FROM schedules WHERE doctor_id = ? ORDER BY weekday, start_time', [req.params.id]);
  res.json(rows.map((r) => ({ ...r, start_time: B.hhmm(r.start_time), end_time: B.hhmm(r.end_time) })));
}));

async function availableSlots(doctorId, date, appointment) {
  need(B.isBookableDate(date), 400, `Pick a date from today up to ${B.MAX_DAYS_AHEAD} days ahead.`);
  const [sessions] = await pool.query('SELECT start_time, end_time, slot_minutes FROM schedules WHERE doctor_id = ? AND weekday = ?', [doctorId, B.parseDate(date).getDay()]);
  const [taken] = await pool.query(
    "SELECT start_time, end_time FROM appointments WHERE (doctor_id = ? OR patient_id = ?) AND appt_date = ? AND status = 'booked' AND id <> ?",
    [doctorId, appointment?.patient_id ?? 0, date, appointment?.id ?? 0]);
  return B.generateSlots(sessions).map((slot) => ({
    ...slot,
    available: B.isInFuture(date, slot.start) &&
      !taken.some((row) => B.overlaps(slot.start, slot.end, row.start_time, row.end_time)) &&
      !(date === appointment?.appt_date && slot.start === B.hhmm(appointment.start_time)),
  }));
}

app.get('/api/doctors/:id/slots', wrap(async (req, res) => {
  res.json(await availableSlots(req.params.id, req.query.date));
}));

app.get('/api/me/booking-slots/:id', auth('patient'), wrap(async (req, res) => {
  const [[doctor]] = await pool.query('SELECT * FROM doctors WHERE id = ?', [req.params.id]);
  need(doctor && acceptsPublicBookings(doctor), 400, 'This doctor is not accepting new online bookings. Choose another doctor.');
  res.set('Cache-Control', 'no-store');
  res.json(await availableSlots(doctor.id, req.query.date, { patient_id: req.user.patientId }));
}));

app.get('/api/appointments/:id/reschedule-slots', auth('patient'), wrap(async (req, res) => {
  const appointment = await loadAppointment(req.params.id, req.user);
  need(appointment.status === 'booked' && B.canModify(appointment.appt_date, appointment.start_time),
    400, 'This appointment can no longer be rescheduled online.');
  res.set('Cache-Control', 'no-store');
  res.json(await availableSlots(appointment.doctor_id, req.query.date, appointment));
}));

app.get('/api/admin/appointments/:id/reschedule-slots', auth('admin'), staff('appointments'), wrap(async (req, res) => {
  const appointment = await loadAppointment(req.params.id, req.user);
  need(appointment.status === 'booked', 400, 'Only a booked appointment can be rescheduled.');
  res.json(await availableSlots(appointment.doctor_id, req.query.date, appointment));
}));

// ---------- appointments ----------
app.post('/api/appointments', auth('patient'), wrap(async (req, res) => {
  const { doctor_id, date, start_time, reason } = req.body;
  const id = await bookAppointment({ patientId: req.user.patientId, doctorId: doctor_id, date, start: start_time, reason });
  const [[a]] = await pool.query(`${APPT_SELECT} WHERE a.id = ?`, [id]);
  res.status(201).json(apptOut(a));
}));

app.get('/api/appointments', auth(), staff('appointments'), wrap(async (req, res) => {
  const where = [], args = [];
  if (req.user.role === 'patient') { where.push('a.patient_id = ?'); args.push(req.user.patientId); }
  else {
    if (req.query.status) { where.push('a.status = ?'); args.push(req.query.status); }
    if (req.query.doctor_id) { where.push('a.doctor_id = ?'); args.push(req.query.doctor_id); }
    if (req.query.date) { where.push('a.appt_date = ?'); args.push(req.query.date); }
  }
  const [rows] = await pool.query(`${APPT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.appt_date DESC, a.start_time`, args);
  res.json(rows.map(apptOut));
}));

app.get('/api/appointments/:id', auth(), staff('appointments'), wrap(async (req, res) => res.json(apptOut(await loadAppointment(req.params.id, req.user)))));

app.patch('/api/appointments/:id/cancel', auth(), staff('appointments'), wrap(async (req, res) => {
  const a = await loadAppointment(req.params.id, req.user);
  need(a.status === 'booked', 400, 'Only a booked appointment can be cancelled.');
  if (req.user.role === 'patient') need(B.canModify(a.appt_date, a.start_time), 400, `Appointments can only be cancelled ${B.CUTOFF_HOURS} hours or more before the time.`);
  const [result] = await pool.query("UPDATE appointments SET status = 'cancelled' WHERE id = ? AND status = 'booked' AND appt_date = ? AND start_time = ?",
    [a.id, a.appt_date, a.start_time]);
  need(result.affectedRows, 409, 'The appointment changed. Refresh and try again.');
  res.json({ message: 'Appointment cancelled.' });
}));

app.put('/api/appointments/:id/reschedule', auth(), staff('appointments'), wrap(async (req, res) => {
  const a = await loadAppointment(req.params.id, req.user);
  need(a.status === 'booked', 400, 'Only a booked appointment can be rescheduled.');
  if (req.user.role === 'patient') need(B.canModify(a.appt_date, a.start_time), 400, `Appointments can only be rescheduled ${B.CUTOFF_HOURS} hours or more before the time.`);
  const { date, start_time } = req.body;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await lockParticipants(conn, a.patient_id, a.doctor_id);
    const slot = await checkSlot(conn, a.doctor_id, date, start_time, { existingAppointment: true });
    need(date !== a.appt_date || slot.start !== B.hhmm(a.start_time), 400, 'Select a different appointment time.');
    await checkPatientOverlap(conn, a.patient_id, date, slot, a.id);
    await checkDoctorOverlap(conn, a.doctor_id, date, slot, a.id);
    const [result] = await conn.query(
      "UPDATE appointments SET appt_date = ?, start_time = ?, end_time = ? WHERE id = ? AND status = 'booked' AND appt_date = ? AND start_time = ?",
      [date, slot.start, slot.end, a.id, a.appt_date, a.start_time]);
    need(result.affectedRows, 409, 'The appointment changed. Refresh and try again.');
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, SLOT_TAKEN);
    throw e;
  } finally { conn.release(); }
  res.json({ message: 'Appointment rescheduled.' });
}));

app.patch('/api/appointments/:id/complete', auth('admin'), staff('appointments'), wrap(async (req, res) => {
  const a = await loadAppointment(req.params.id, req.user);
  need(a.status === 'booked', 400, 'Only a booked appointment can be completed.');
  const [result] = await pool.query("UPDATE appointments SET status = 'completed' WHERE id = ? AND status = 'booked' AND appt_date = ? AND start_time = ?",
    [a.id, a.appt_date, a.start_time]);
  need(result.affectedRows, 409, 'The appointment changed. Refresh and try again.');
  res.json({ message: 'Marked as completed.' });
}));

// ---------- admin ----------
app.get('/api/admin/session', auth('admin'), (req, res) => {
  res.json({ id: req.user.userId, sections: req.staffSections ?? staffSections, managesAccess: req.staffSections === null });
});

app.get('/api/admin/access', auth('admin'), staff(), wrap(async (_req, res) => {
  const [accounts] = await pool.query("SELECT id, email, staff_sections FROM users WHERE role = 'admin' ORDER BY email");
  res.json(accounts.map(({ id, email, staff_sections }) => ({ id, email, sections: sectionsOf(staff_sections) })));
}));

function validateSections(sections) {
  need(Array.isArray(sections) && sections.length > 0 && new Set(sections).size === sections.length &&
    sections.every(section => staffSections.includes(section)), 400, 'Choose at least one section.');
}

function validatePassword(password) {
  need(typeof password === 'string' && B.PASSWORD_RULE.test(password) && Buffer.byteLength(password) <= 72,
    400, 'Use uppercase, lowercase, a number and a symbol (8 characters minimum, 72 bytes maximum).');
}

app.post('/api/admin/access', auth('admin'), staff(), wrap(async (req, res) => {
  const { email, password, sections } = req.body;
  need(typeof email === 'string' && email.trim().length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()),
    400, 'Enter a valid email address.');
  validatePassword(password);
  validateSections(sections);
  try {
    await pool.query("INSERT INTO users (email, password_hash, role, staff_sections) VALUES (?, ?, 'admin', ?)",
      [email.trim().toLowerCase(), await bcrypt.hash(password, 10), JSON.stringify(sections)]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'An account already uses this email.');
    throw err;
  }
  res.status(201).json({ message: 'Staff account created.' });
}));

app.put('/api/admin/access/:id', auth('admin'), staff(), wrap(async (req, res) => {
  const { sections } = req.body;
  validateSections(sections);
  const [result] = await pool.query("UPDATE users SET staff_sections = ? WHERE id = ? AND role = 'admin' AND staff_sections IS NOT NULL",
    [JSON.stringify(sections), req.params.id]);
  need(result.affectedRows, 404, 'Staff account not found or has full administrator access.');
  res.json({ message: 'Access updated.' });
}));

app.put('/api/admin/password', auth('admin'), wrap(async (req, res) => {
  const { current, password, accountId = req.user.userId } = req.body;
  need(Number.isSafeInteger(accountId) && accountId > 0, 400, 'Choose a staff account.');
  const ownAccount = accountId === req.user.userId;
  need(ownAccount || req.staffSections === null, 403, 'Only full administrators can reset another account.');
  validatePassword(password);
  const [[user]] = await pool.query("SELECT password_hash FROM users WHERE id = ? AND role = 'admin'", [req.user.userId]);
  need(typeof current === 'string' && user && await bcrypt.compare(current, user.password_hash), 400, 'Current password is incorrect.');
  const [[target]] = ownAccount ? [[user]] : await pool.query("SELECT password_hash FROM users WHERE id = ? AND role = 'admin'", [accountId]);
  need(target, 404, 'Staff account not found.');
  const [result] = await pool.query("UPDATE users SET password_hash = ? WHERE id = ? AND role = 'admin' AND BINARY password_hash = ?",
    [await bcrypt.hash(password, 10), accountId, target.password_hash]);
  need(result.affectedRows, 409, 'Password changed elsewhere. Try again.');
  res.json({ message: 'Password updated.' });
}));

app.get('/api/admin/stats', auth('admin'), staff('appointments'), wrap(async (req, res) => {
  const today = B.formatDate(new Date());
  const [[s]] = await pool.query(
    `SELECT (SELECT COUNT(*) FROM patients) AS patients,
            (SELECT COUNT(*) FROM doctors WHERE active = 1) AS doctors,
            (SELECT COUNT(*) FROM appointments WHERE appt_date = ? AND status = 'booked') AS today,
            (SELECT COUNT(*) FROM appointments WHERE appt_date > ? AND status = 'booked') AS upcoming`, [today, today]);
  const [todayList] = await pool.query(`${APPT_SELECT} WHERE a.appt_date = ? AND a.status = 'booked' ORDER BY a.start_time`, [today]);
  const [upcomingList] = await pool.query(`${APPT_SELECT} WHERE a.appt_date > ? AND a.status = 'booked' ORDER BY a.appt_date, a.start_time LIMIT 10`, [today]);
  res.json({ ...s, todayList: todayList.map(apptOut), upcomingList: upcomingList.map(apptOut) });
}));

app.get('/api/admin/doctors', auth('admin'), staff(...staffSections), wrap(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM doctors ORDER BY active DESC, name');
  res.json(rows);
}));

const doctorFields = (body) => {
  const required = ['name', 'specialization', 'department'];
  const fields = {};
  for (const [field, limit] of Object.entries({
    name: 100, specialization: 80, department: 80, phone: 20, email: 120, qualifications: 150, location: 150,
  })) {
    if (!required.includes(field) && !Object.hasOwn(body, field)) continue;
    const value = body[field] == null ? '' : body[field];
    need(typeof value === 'string' && value.trim().length <= limit, 400, `Invalid ${field}.`);
    const trimmed = value.trim();
    need(trimmed || !required.includes(field), 400, 'Name, specialization and department are required.');
    if (trimmed || field === 'phone' || field === 'email') fields[field] = trimmed || null;
  }
  if (Object.hasOwn(body, 'experience_years')) {
    need(Number.isInteger(body.experience_years) && body.experience_years >= 0 && body.experience_years <= 80,
      400, 'Experience must be between 0 and 80 years.');
    fields.experience_years = body.experience_years;
  }
  return fields;
};

app.post('/api/doctors', auth('admin'), staff('doctors'), wrap(async (req, res) => {
  const [r] = await pool.query('INSERT INTO doctors SET ?', doctorFields(req.body));
  res.status(201).json({ id: r.insertId });
}));

app.put('/api/doctors/:id', auth('admin'), staff('doctors'), wrap(async (req, res) => {
  const fields = doctorFields(req.body);
  if (Object.hasOwn(req.body, 'public_bookable')) {
    need(typeof req.body.public_bookable === 'boolean', 400, 'Choose a booking status.');
    await ensurePublicBookingColumn();
    fields.public_bookable = Number(req.body.public_bookable);
  }
  const [r] = await pool.query('UPDATE doctors SET ? WHERE id = ?', [fields, req.params.id]);
  need(r.affectedRows, 404, 'Doctor not found.');
  res.json({ message: 'Doctor updated.' });
}));

app.patch('/api/doctors/:id/status', auth('admin'), staff('doctors'), wrap(async (req, res) => {
  const available = req.body.public_bookable;
  need(typeof available === 'boolean', 400, 'Choose a public booking status.');
  await ensurePublicBookingColumn();
  const [result] = await pool.query('UPDATE doctors SET public_bookable = ? WHERE id = ?', [available ? 1 : 0, req.params.id]);
  need(result.affectedRows, 404, 'Doctor not found.');
  res.json({ message: available ? 'Public bookings opened.' : 'Public bookings paused.' });
}));

// Replaces the doctor's whole weekly schedule. Existing bookings are left untouched.
app.put('/api/doctors/:id/schedules', auth('admin'), staff('schedules'), wrap(async (req, res) => {
  const sessions = req.body.sessions;
  need(Array.isArray(sessions), 400, 'sessions must be a list.');
  const byDay = new Map();
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  for (const s of sessions) {
    need(s && Number.isInteger(s.weekday) && s.weekday >= 0 && s.weekday <= 6, 400, 'Weekday must be 0 (Sunday) to 6 (Saturday).');
    need(time.test(s.start_time) && time.test(s.end_time) && s.start_time < s.end_time, 400, 'Each session must end after it starts.');
    need(Number.isInteger(s.slot_minutes) && s.slot_minutes >= 5 && s.slot_minutes <= 120, 400, 'Appointment length must be between 5 and 120 minutes.');
    need(B.toMin(s.end_time) - B.toMin(s.start_time) >= s.slot_minutes, 400, 'Each session must have room for at least one appointment.');
    const day = byDay.get(s.weekday) || [];
    need(!day.some((other) => B.overlaps(s.start_time, s.end_time, other.start_time, other.end_time)), 400,
      'Sessions on the same day cannot overlap.');
    day.push(s);
    byDay.set(s.weekday, day);
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('SELECT id FROM doctors WHERE id = ? FOR UPDATE', [req.params.id]);
    await conn.query('DELETE FROM schedules WHERE doctor_id = ?', [req.params.id]);
    for (const s of sessions) {
      await conn.query('INSERT INTO schedules (doctor_id, weekday, start_time, end_time, slot_minutes) VALUES (?,?,?,?,?)',
        [req.params.id, s.weekday, s.start_time, s.end_time, s.slot_minutes]);
    }
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  res.json({ message: 'Schedule saved.' });
}));

app.get('/api/admin/patients', auth('admin'), staff(), wrap(async (req, res) => {
  const q = `%${req.query.q || ''}%`;
  const [rows] = await pool.query(
    `SELECT p.*, u.email FROM patients p JOIN users u ON u.id = p.user_id
     WHERE p.name LIKE ? OR p.patient_code LIKE ? OR p.phone LIKE ? OR u.email LIKE ? ORDER BY p.id DESC`, [q, q, q, q]);
  res.json(rows.map(patientOut));
}));

app.post('/api/admin/patients', auth('admin'), staff(), wrap(async (req, res) => {
  res.status(201).json({ id: await createPatient(req.body) });
}));

app.put('/api/admin/patients/:id', auth('admin'), staff(), wrap(async (req, res) => {
  const b = req.body;
  validatePatientDetails(b);
  await pool.query(`UPDATE patients SET ${PATIENT_FIELDS.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`,
    [...PATIENT_FIELDS.map((f) => b[f] || null), req.params.id]);
  res.json({ message: 'Patient updated.' });
}));

// ---------- errors ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((err, req, res, next) => {
  if (err.status) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

const patientSite = express();
const adminSite = express();
const adminPort = Number(process.env.ADMIN_PORT || 5001);
const adminHost = process.env.ADMIN_HOST || '127.0.0.1';
const adminUrl = process.env.ADMIN_SITE_URL || `http://localhost:${adminPort}/`;
patientSite.get('/admin/', (_req, res) => res.redirect(adminUrl));
patientSite.use(app, express.static(path.join(__dirname, '..', 'public')));
adminSite.use(app);
adminSite.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
adminSite.get('/admin.css', (_req, res) => res.sendFile(path.join(__dirname, 'admin.css')));
adminSite.get('/admin.js', (_req, res) => res.sendFile(path.join(__dirname, 'admin.js')));

function startAdmin() {
  return adminSite.listen(adminPort, adminHost, () => console.log(`Helix Admin running at ${adminUrl}`));
}

if (require.main === module) {
  if (!process.argv.includes('--admin-only')) {
    const port = process.env.PORT || 5000;
    patientSite.listen(port, () => console.log(`Helix Patient running at http://localhost:${port}/`));
  }
  startAdmin();
}
module.exports = patientSite;
module.exports.adminSite = adminSite;
module.exports.api = app;
