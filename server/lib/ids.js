// Patient ID: PAT-000123-7 (last digit is a Luhn check digit). Appointment ID: APT-000001.
const pad = (n, w = 6) => String(n).padStart(w, '0');

function checkDigit(digits) {
  let sum = 0;
  let double = true; // the digit next to the check digit is doubled
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    double = !double;
  }
  return (10 - (sum % 10)) % 10;
}

const patientCode = (id) => `PAT-${pad(id)}-${checkDigit(pad(id))}`;
const appointmentCode = (id) => `APT-${pad(id)}`;

function isValidPatientCode(code) {
  const m = /^PAT-(\d{6})-(\d)$/.exec(code || '');
  return !!m && checkDigit(m[1]) === Number(m[2]);
}

module.exports = { patientCode, appointmentCode, isValidPatientCode };
