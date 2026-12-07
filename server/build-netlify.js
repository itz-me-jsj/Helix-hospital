const fs = require('node:fs');
const path = require('node:path');

const output = path.join(__dirname, 'dist');

// Copy the public homepage and patient portal.
fs.cpSync(path.join(__dirname, '..', 'public'), output, { recursive: true });

// Make the staff sign-in page available at /admin/.
const admin = path.join(output, 'admin');
fs.mkdirSync(admin, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'admin.html'), path.join(admin, 'index.html'));

// The admin page loads its stylesheet and script from the site root.
for (const file of ['admin.css', 'admin.js']) {
  fs.copyFileSync(path.join(__dirname, file), path.join(output, file));
}