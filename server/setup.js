// npm run setup  ->  recreates the database from schema.sql and loads demo data.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const fs2 = require('fs');
const { config, envPath } = require('./db');
const { patientCode, appointmentCode } = require('./lib/ids');
const { formatDate, fromMin, toMin } = require('./lib/booking');

const DOCTORS = [
  // name, specialization, department, experience_years, qualifications, location
  ['Dr. Meenakshi Sundaram', 'Cardiology', 'Cardiac Care', 24, 'MBBS, MD, DM, FACC', 'Helix Heart Centre, Chennai'],
  ['Dr. Ramesh Balaji',       'Cardiology', 'Cardiac Care', 18, 'MBBS, MD, DNB (Cardiology)', 'Helix Heart Centre, Chennai'],
  ['Dr. Arun Kumar',          'General Medicine', 'Outpatient', 16, 'MBBS, MD (Internal Med)', 'Helix Main Tower, Chennai'],
  ['Dr. Nirmala Devi',        'General Medicine', 'Outpatient', 12, 'MBBS, DNB (Family Med)', 'Helix Main Tower, Chennai'],
  ['Dr. Priya Raghavan',      'Paediatrics', "Children's Ward", 14, 'MBBS, MD (Paediatrics), DCH', "Helix Children's Pavilion, Chennai"],
  ['Dr. Karthik Venkatesh',   'Orthopaedics', 'Bone & Joint', 21, 'MBBS, MS (Ortho), MCh, FRCS', 'Helix Bone & Joint Institute, Chennai'],
  ['Dr. Suresh Pandian',      'Orthopaedics', 'Bone & Joint', 15, 'MBBS, MS (Ortho), DNB', 'Helix Bone & Joint Institute, Chennai'],
  ['Dr. Lakshmi Narayanan',   'Dermatology', 'Skin Clinic', 11, 'MBBS, MD (DVL), DVD', 'Helix Skin & Aesthetics, Chennai'],
  ['Dr. Vijay Shanmugam',     'Neurology', 'Neuro Sciences', 23, 'MBBS, MD, DM (Neurology)', 'Helix Neuro Institute, Chennai'],
  ['Dr. Kavitha Rajan',       'Gynaecology', "Women's Health", 17, 'MBBS, MS (OBG), DGO, FICOG', "Helix Women's Centre, Chennai"],
  ['Dr. Ananya Iyer', 'Endocrinology', 'Diabetes & Hormone Care', 13, 'MBBS, MD, DM', 'Helix Hospital, Chennai'],
  ['Dr. Vikram Menon', 'Endocrinology', 'Diabetes & Hormone Care', 16, 'MBBS, MD, DNB', 'Helix Hospital, Chennai'],
  ['Dr. Harini Krishnan', 'Gastroenterology', 'Digestive Health', 14, 'MBBS, MD, DM', 'Helix Hospital, Chennai'],
  ['Dr. Prakash Natarajan', 'Gastroenterology', 'Digestive Health', 19, 'MBBS, MD, DM', 'Helix Hospital, Chennai'],
  ['Dr. Deepa Reddy', 'Ophthalmology', 'Eye Care', 12, 'MBBS, MS (Ophthalmology)', 'Helix Hospital, Chennai'],
  ["Dr. Janani Subramanian","Pulmonology","Respiratory Care",12,"MBBS, MD (Pulmonary Medicine)","Helix Hospital, Chennai"],
  ["Dr. Ganesh Rao","Pulmonology","Respiratory Care",18,"MBBS, MD, DM","Helix Hospital, Chennai"],
  ["Dr. Nandhini Sekar","ENT","Ear, Nose & Throat",11,"MBBS, MS (ENT)","Helix Hospital, Chennai"],
  ["Dr. Ajay Ramachandran","ENT","Ear, Nose & Throat",15,"MBBS, MS (ENT), DNB","Helix Hospital, Chennai"],
  ["Dr. Rohit Seshadri","Ophthalmology","Eye Care",17,"MBBS, MS (Ophthalmology), DNB","Helix Hospital, Chennai"],
  ["Dr. Bhavna Suresh","Nephrology","Kidney Care",13,"MBBS, MD, DM","Helix Hospital, Chennai"],
  ["Dr. Arvind Narayan","Nephrology","Kidney Care",20,"MBBS, MD, DM","Helix Hospital, Chennai"],
  ["Dr. Nisha Balakrishnan","Paediatrics","Children's Ward",10,"MBBS, MD (Paediatrics)","Helix Hospital, Chennai"],
  ["Dr. Aditya Prasad","Cardiology","Cardiac Care",15,"MBBS, MD, DM","Helix Hospital, Chennai"],
];

const PATIENTS = [
  ['Ravi Shankar', 'ravi@example.com', '1990-04-12', 'male', '9840011111', 'O+'],
  ['Divya Balan', 'divya@example.com', '1996-09-30', 'female', '9840022222', 'A+'],
  ['Senthil Murugan', 'senthil@example.com', '1978-01-05', 'male', '9840033333', 'B+'],
];

async function seedDoctors(db) {
  const [existing] = await db.query("SELECT email FROM doctors WHERE email LIKE 'doctor%@helix.test'");
  const emails = new Set(existing.map(({ email }) => email));
  for (const [i, [name, spec, dept, exp, qual, loc]] of DOCTORS.entries()) {
    const email = `doctor${i + 1}@helix.test`;
    if (emails.has(email)) continue;
    const [result] = await db.query(
      'INSERT INTO doctors (name, specialization, department, experience_years, qualifications, location, phone, email) VALUES (?,?,?,?,?,?,?,?)',
      [name, spec, dept, exp, qual, loc, `98400${10000 + i}`, email]);
    const sessions = Array.from({ length: 6 }, (_, i) => [
      [result.insertId, i + 1, '09:00', '13:00', 20],
      [result.insertId, i + 1, '16:00', '18:00', 20],
    ]).flat();
    await db.query('INSERT INTO schedules (doctor_id, weekday, start_time, end_time, slot_minutes) VALUES ?', [sessions]);
  }
}

async function upgrade() {
  const { pool } = require('./db');
  const db = await pool.getConnection();
  try {
    const [[lock]] = await db.query("SELECT GET_LOCK(CONCAT(DATABASE(), ':demo-upgrade'), 10) AS acquired");
    if (lock.acquired !== 1) throw new Error('Could not acquire the database upgrade lock.');

    const [columns] = await db.query('SHOW COLUMNS FROM patients');
    const existing = new Set(columns.map(({ Field }) => Field));
    const fields = ['medical_conditions', 'past_surgeries', 'current_medications'];
    const missing = fields.filter((field) => !existing.has(field));
    if (missing.length) {
      await db.query(`ALTER TABLE patients ${missing.map((field) => `ADD COLUMN ${field} TEXT`).join(', ')}`);
    }

    await db.beginTransaction();
    try {
      await seedDoctors(db);
      await db.commit();
    } catch (error) {
      await db.rollback();
      throw error;
    }
    console.log('Medical history fields and demo doctor directory are ready.');
  } finally {
    await db.query("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':demo-upgrade'))").catch(() => {});
    db.release();
    await pool.end();
  }
}

async function seedDemo(db) {
  await db.query('INSERT INTO users (email, password_hash, role) VALUES (?,?,?)',
    ['admin@helix.test', await bcrypt.hash('Admin@123', 10), 'admin']);

  await seedDoctors(db);

  const hash = await bcrypt.hash('Patient@123', 10);
  for (const [name, email, dob, gender, phone, blood] of PATIENTS) {
    const [u] = await db.query('INSERT INTO users (email, password_hash, role) VALUES (?,?,?)', [email, hash, 'patient']);
    const [p] = await db.query(
      'INSERT INTO patients (user_id, name, dob, gender, phone, address, blood_group, emergency_contact, allergies) VALUES (?,?,?,?,?,?,?,?,?)',
      [u.insertId, name, dob, gender, phone, 'Kanchipuram, Tamil Nadu', blood, 'Family member, 9840099999', 'None']);
    await db.query('UPDATE patients SET patient_code = ? WHERE id = ?', [patientCode(p.insertId), p.insertId]);
  }

  // Demo appointments on the next two days that are not Sunday.
  const days = [];
  for (let n = 1; days.length < 2; n++) {
    const d = new Date(); d.setDate(d.getDate() + n);
    if (d.getDay() !== 0) days.push(formatDate(d));
  }
  const demo = [[1, 1, days[0], '09:00', 'Chest discomfort on climbing stairs'], [2, 2, days[0], '09:20', 'Fever for three days'],
                [3, 3, days[1], '10:00', 'Routine child check-up'], [1, 2, days[1], '16:00', 'Follow-up visit']];
  for (const [pat, doc, date, start, reason] of demo) {
    const [a] = await db.query(
      'INSERT INTO appointments (patient_id, doctor_id, appt_date, start_time, end_time, reason) VALUES (?,?,?,?,?,?)',
      [pat, doc, date, start, fromMin(toMin(start) + 20), reason]);
    await db.query('UPDATE appointments SET appointment_code = ? WHERE id = ?', [appointmentCode(a.insertId), a.insertId]);
  }
}

async function main() {
  const db = await mysql.createConnection({ ...config, multipleStatements: true });
  await db.query(fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8'));
  await db.query('USE helix_hospital');

  await seedDemo(db);
  console.log('Database ready.\n  Admin:   admin@helix.test / Admin@123\n  Patient: ravi@example.com / Patient@123');
  await db.end();
}

module.exports = { seedDemo };

if (require.main === module) (process.argv.includes('--upgrade') ? upgrade() : main()).catch((e) => {
  console.error('Setup failed:', e.message || e.code);
  if (e.code === 'ER_ACCESS_DENIED_ERROR') {
    console.error(fs2.existsSync(envPath)
      ? `\nMySQL rejected the login. Check DB_USER and DB_PASSWORD in:\n  ${envPath}\n(no quotes, no spaces around the = sign)`
      : `\nNo .env file found. It must be named exactly ".env" (not ".env.txt") and sit at:\n  ${envPath}`);
  }
  if (e.code === 'ECONNREFUSED') console.error('\nMySQL is not running. Start it from Laragon (Start All) and try again.');
  process.exit(1);
});
