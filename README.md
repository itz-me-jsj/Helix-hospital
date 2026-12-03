# Helix Hospital

A full-stack college portfolio project for outpatient appointment booking. Patients can find a specialist, reserve a consultation, and print a visit slip. Hospital staff use a separate workspace to manage doctors, weekly schedules, and appointments. The project uses fictional patient and doctor records.

**Built with** JavaScript, HTML, CSS, Node.js, Express, and MySQL.

![Helix Hospital homepage with the outpatient booking action, a sample appointment slip, and the doctor directory](screenshots/homepage.png)

## Walk through the project

### Patient portal

A patient can search by specialty, select a doctor, and see available times for the next seven days. After booking, the dashboard brings the next visit to the top, with actions to print the slip or reschedule. The profile holds contact details, medical history, and password settings.

![Patient dashboard showing the next consultation, print and reschedule actions, and upcoming visit count](screenshots/patient-dashboard.png)

### Staff workspace

The doctor directory shows each physician’s department, specialty, and online booking status. Staff can work in the sections assigned to them. Administrators can also grant staff access, adjust recurring schedules, and choose which doctors appear on the public homepage.

![Admin doctor directory in dark mode showing search, departments, public booking availability, and edit controls](screenshots/admin-doctors.png)

## How booking works

The calendar shows availability, but two people can still select the same time before either confirms. The Express API checks availability again during the booking transaction. It locks the patient and doctor records, checks both calendars for overlaps, then writes the appointment. This covers two distinct conflicts: two patients requesting the same doctor, and one patient requesting overlapping visits with different doctors.

| Rule | Behavior |
| --- | --- |
| Booking window | Today through seven days ahead. Times that have already passed are excluded. |
| Changes to a visit | Patients can cancel or reschedule at least 24 hours before the visit. Authorized staff can override the cutoff. |
| Visit references | Each booking has an appointment code for its slip. Each patient has a separate ID with a check digit. |

## Run locally

You’ll need Node.js with npm and a running MySQL server. On Windows, Laragon can provide MySQL.

**1. Install the server dependencies** from the project root.

```powershell
cd server
npm ci
Copy-Item .env.example .env
```

**2. Configure the database.** In `server/.env`, set `DB_HOST`, `DB_USER`, and `DB_PASSWORD` for your MySQL instance. Use `helix_hospital` as the database name for the supplied seed script, and set `JWT_SECRET` to your own long random value. Keep this file local.

**3. Initialize a fresh demo and start both sites.** **`npm run setup` drops and recreates the `helix_hospital` database.** Use it only for a fresh installation or an intentional demo reset. For an existing installation whose records you want to keep, use `npm run upgrade` instead.

```powershell
npm run setup
npm start
```

| Local site | Demo email | Demo password |
| --- | --- | --- |
| [Patient site](http://localhost:5000/) | `ravi@example.com` | `Patient@123` |
| [Admin site](http://localhost:5001/) | `admin@helix.test` | `Admin@123` |

These accounts are created by the seed script. To try the booking flow with an empty appointment history, register a new patient on the public site.

## Tests

Run these commands from `server/`.

| Command | Coverage |
| --- | --- |
| `npm test` | Database-independent tests for slot generation, booking windows, cutoffs, overlaps, and patient IDs. |
| `npm run test:api` | Integration tests for login, registration, concurrent booking, rescheduling, staff permissions, and password changes. Each run creates and removes its own MySQL test database. |

The integration suite needs a MySQL user with permission to create and drop the temporary database.

## Source map

| Location | Contents |
| --- | --- |
| [public/](public/) | Public homepage, sign-in and registration, patient portal, and shared browser code |
| [server/server.js](server/server.js) | Express routes, authorization, booking transactions, and the two site listeners |
| [server/admin.js](server/admin.js) | Staff navigation, appointment filters, doctor directory, and schedule editors |
| [server/lib/](server/lib/) | Booking rules and reference ID generation |
| [database/schema.sql](database/schema.sql) | MySQL tables, relationships, and constraints |
| [server/test/](server/test/) | Unit and integration tests |

<details>
<summary>Local setup troubleshooting</summary>

- **MySQL refuses the connection.** Start MySQL in Laragon or your local service manager, then check `DB_HOST`.
- **MySQL reports access denied.** Verify the credentials in `server/.env` and check that Windows hasn’t named it `.env.txt`. Quote passwords containing a `#`.
- **Only the admin listener needs starting.** Run `npm run start:admin`. Use `ADMIN_PORT` for a different port or `ADMIN_SITE_URL` to configure the staff link behind a reverse proxy.

</details>
