# UniFlow — University Chaos Portal

A full-stack competition prototype for CITE 2026. Built with a dependency-free Node.js API and responsive HTML/CSS/JavaScript frontend so it can be installed and run quickly on a local machine.

## Requirements
- Node.js 18+
- Python 3 (for the static frontend server)
- No npm packages or paid services required.

## Run locally
From the project root, open three terminals:

```bash
npm run seed
npm start
npm run frontend
```

Open http://localhost:5173. API runs at http://localhost:4000.

If npm is unavailable, use:
```bash
node backend/seed.js
node backend/server.js
python3 -m http.server 5173 --directory frontend
```

## Demo accounts
- Student: `FA26-BAI-001` / `Student@123`
- Fee defaulter: `FA26-BAI-005` / `Student@123`
- Admin: `ADMIN-001` / `Admin@123`
- Teacher: `TCH-001` / `Teacher@123`

All data is synthetic competition data. Do not use real CNICs, phone numbers, payment details or production credentials.

## Implemented flows
- Login with role-aware protected routes and API checks; student sessions cannot access `/api/admin/*`.
- Student dashboard, current fee challan, simulated payment and one-time verification code.
- Public challan verification (number + code).
- Course registration checks fee paid, semester window, duplicate selection, course capacity and 18-credit maximum.
- Full courses accept waitlist registrations; dropping a course promotes the first waitlisted student.
- Student courses, published personalized date sheet and published result history.
- Admin dashboard, challan rejection, registration window controls, course view, exam schedule and clash-checked date-sheet publication.
- Admin registration report and CSV export.
- Synthetic data imported from the supplied UniversityChaos_Dataset.

## Registration concurrency
The API performs the capacity check and update synchronously in a single Node.js event loop; the check-and-insert operation has no asynchronous gap. For a multi-process production deployment, move this operation into a database transaction or conditional atomic update and enforce a unique `(student, course)` constraint.

To demonstrate the required 50 concurrent requests:
1. Run `npm run seed` to reset all demo data, including `LOAD501` (five seats).
2. Start the API.
3. Run `npm run loadtest`.
4. Expected output: `Successful registrations: 5`.

## Load-handling techniques
- Seeded staggered registration slots surfaced on the student dashboard.
- Lightweight JSON responses.
- Server-side role checks and eligibility validation.
- In-memory session tokens and synchronous single-process seat allocation.
- Search/filter in challan administration; CSV report export.
- Loading/error feedback and responsive UI.

## Grading scale from supplied dataset
| Grade | Grade points | Minimum marks |
|---|---:|---:|
| A | 4.00 | 85 |
| A- | 3.67 | 80 |
| B+ | 3.33 | 75 |
| B | 3.00 | 70 |
| B- | 2.67 | 65 |
| C+ | 2.33 | 60 |
| C | 2.00 | 55 |
| D | 1.00 | 50 |
| F | 0.00 | 0 |

## Team of three — hourly GitHub workflow
Create one GitHub repository and assign owners before coding:

| Member | Primary ownership | First-hour deliverable |
|---|---|---|
| Member 1 | Backend/API, authentication, seed and registration concurrency | API server, auth and seed command |
| Member 2 | Student frontend, fee and course flows | Login, student dashboard, registration and fee UI |
| Member 3 | Admin frontend, exams, QA and documentation | Admin views, test checklist, README and screenshots |

Use branches `feature/backend`, `feature/student-ui`, and `feature/admin-qa`. Merge into `main` at the end of each hour after a quick smoke test.

### Commit cadence
- Minute 0–15: repository, project skeleton, install/run check.
- Minute 15–60 (Hour 1): `feat: add seeded API, authentication and student portal`
- Minute 60–120 (Hour 2): `feat: complete fee, registration and admin workflows`
- Minute 120–180 (Hour 3): `test: add concurrency demo, polish responsive UI and docs`

Each member should push their own branch at least once per hour; one integrator merges tested work into `main`. Avoid all three editing the same files simultaneously.

## Known limitations / next improvements
This is a working competition prototype, not a production deployment. The JSON store is suitable for a local single-process demonstration only. For production, use PostgreSQL transactions, persistent hashed passwords, secure HTTP-only cookie sessions, CSRF protection, rate limiting, audit logs, server-side online-exam attempt persistence, countdown auto-submit and answer-key isolation. The current online-exam page lists seeded exams but does not yet implement the complete timed attempt lifecycle. Date-sheet clash detection is implemented for room and same-semester overlaps; the seed's demo clash notes should be reviewed by judges. Course management currently displays the seeded catalogue; add/edit course forms are a remaining extension.


## Cloud deployment
For a quick public demo, deploy the `backend/` directory as a Render Web Service and `frontend/` as a Vercel static project. Follow `VERCEL_DEPLOYMENT.md`. The backend JSON store is temporary on free cloud instances; use a managed database for persistent production data.
