-- Helix Hospital schema. Run by `npm run setup` (drops and recreates everything).
DROP DATABASE IF EXISTS helix_hospital;
CREATE DATABASE helix_hospital CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE helix_hospital;

CREATE TABLE users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  email         VARCHAR(120) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  role          ENUM('admin','patient') NOT NULL,
  staff_sections JSON NULL
);

CREATE TABLE patients (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  user_id           INT NOT NULL UNIQUE,
  patient_code      VARCHAR(16) UNIQUE,            -- PAT-000123-7 (set after insert)
  name              VARCHAR(100) NOT NULL,
  dob               DATE NOT NULL,                 -- age is calculated, never stored
  gender            ENUM('male','female','other') NOT NULL,
  phone             VARCHAR(20) NOT NULL,
  address           VARCHAR(255),
  blood_group       VARCHAR(5),
  emergency_contact VARCHAR(100),
  allergies         VARCHAR(255),
  medical_conditions TEXT,
  past_surgeries      TEXT,
  current_medications TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE doctors (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  name             VARCHAR(100) NOT NULL,
  specialization   VARCHAR(80)  NOT NULL,
  department       VARCHAR(80)  NOT NULL,
  experience_years INT NOT NULL DEFAULT 10,
  qualifications   VARCHAR(150) NOT NULL DEFAULT 'MBBS, MD',
  location         VARCHAR(150) NOT NULL DEFAULT 'Helix Hospital, Main Campus',
  phone            VARCHAR(20),
  email            VARCHAR(120),
  active           TINYINT(1) NOT NULL DEFAULT 1,
  public_bookable  TINYINT(1) DEFAULT NULL
);

-- One row per session. A doctor can have several sessions on the same weekday.
CREATE TABLE homepage_doctors (
  id TINYINT PRIMARY KEY,
  doctor_ids JSON NOT NULL
);

CREATE TABLE schedules (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  doctor_id    INT NOT NULL,
  weekday      TINYINT NOT NULL,                   -- 0 = Sunday ... 6 = Saturday
  start_time   TIME NOT NULL,
  end_time     TIME NOT NULL,
  slot_minutes SMALLINT NOT NULL DEFAULT 20,
  FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE
);

CREATE TABLE appointments (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  appointment_code VARCHAR(12) UNIQUE,             -- APT-000001 (set after insert)
  patient_id       INT NOT NULL,
  doctor_id        INT NOT NULL,
  appt_date        DATE NOT NULL,
  start_time       TIME NOT NULL,
  end_time         TIME NOT NULL,
  status           ENUM('booked','cancelled','completed') NOT NULL DEFAULT 'booked',
  reason           VARCHAR(255),
  -- Only a booked slot has a key, so a cancelled slot can be booked again,
  -- while two booked rows for the same doctor/date/time are impossible.
  slot_key         VARCHAR(40) AS (IF(status = 'booked', CONCAT(doctor_id, '|', appt_date, '|', start_time), NULL)) STORED,
  UNIQUE KEY uq_slot (slot_key),
  FOREIGN KEY (patient_id) REFERENCES patients(id),
  FOREIGN KEY (doctor_id)  REFERENCES doctors(id)
);
