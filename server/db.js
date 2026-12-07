const path = require('path');
const envPath = path.join(__dirname, '.env'); // always the .env next to this file, whatever folder you run from
require('dotenv').config({ path: envPath });
const mysql = require('mysql2/promise');

const config = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
...(process.env.DB_SSL === 'true' && {
  ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
}),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  dateStrings: true, // DATE/TIME come back as plain strings, not JS Dates
};

const pool = mysql.createPool({ ...config, database: process.env.DB_NAME || 'helix_hospital', connectionLimit: Number(process.env.DB_POOL_LIMIT || 10)});

module.exports = { pool, config, envPath };
