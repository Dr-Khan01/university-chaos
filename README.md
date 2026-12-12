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
- JWT login (HS256), hashed passwords, role-protected API routes and pages.
- Fee challan, simulated payment, unique verification code, public verification page.
- Registration with fee, window, duplicate, seat and 18-credit checks; waitlist with automatic promotion; drop and leave waitlist.
- Date sheet: add and edit entries, clash detection, publish, "Revised" flag with notifications, fee-blocked notice, print view.
- Online MCQ exams: server-side timer, saved answers, auto-submit, late submissions rejected, auto-grading, answers never sent to the browser.
- Results: publish per course, correct marks, semester GPA and CGPA weighted by credit hours, average/highest/lowest, CSV export.
- Admin: statistics, add courses and change seats, registration windows, student search, challan management, CSV reports.

## Registration concurrency
Node.js runs the seat check and the seat update in one step with no `await` between them, so two requests cannot take the same seat. This holds for a single server process.

Load test: `npm run seed`, `npm start`, then in a second terminal `npm run loadtest`. Expected: `Successful registrations: 5`. Run seed again (and restart) before repeating it.

## Load-handling techniques
- Staggered registration slots by roll number (admin can enforce them per semester).
- Pagination and filtering for students, challans and registrations.
- In-memory indexes on roll number and challan number.
- Rate limiting on login and registration.
- Loading states with retry.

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
- Data is kept in a JSON file and resets on redeploy; next step is PostgreSQL with transactions.
- Seat safety depends on running one server process.
- Password hashing uses one shared salt; the seed data files hold the demo passwords.
- No separate teacher screens; the admin manages exams and marks.
- Set `JWT_SECRET` in production, otherwise users are signed out when the server restarts.

## Cloud deployment
For a quick public demo, deploy the `backend/` directory as a Render Web Service and `frontend/` as a Vercel static project. Follow `VERCEL_DEPLOYMENT.md`. The backend JSON store is temporary on free cloud instances; use a managed database for persistent production data.
