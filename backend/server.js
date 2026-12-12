// University Chaos API - dependency-free Node.js backend
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const DATA = path.join(__dirname, 'data'), STORE = path.join(__dirname, 'store.json');
const SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const PAGE_SIZE = 20, MAX_CREDITS = 18;
const read = n => JSON.parse(fs.readFileSync(path.join(DATA, n + '.json'), 'utf8'));
const seed = () => ({
  users: read('users'), courses: read('courses'), challans: read('challans'), registrations: read('registrations'),
  windows: read('registration_windows'), slots: read('registration_slots'), exams: read('date_sheet_exams'),
  onlineExams: read('online_exams'), history: read('results_history'), grading: read('grading_scale'),
  attempts: [], notifications: []
});

const db = fs.existsSync(STORE) ? JSON.parse(fs.readFileSync(STORE)) : seed();
const save = () => fs.writeFileSync(STORE, JSON.stringify(db));
const hash = p => crypto.scryptSync(p, 'university-chaos-salt', 64).toString('hex');

// Passwords are never kept in plain text in the running store
db.users.forEach(u => { if (u.password) { u.passwordHash = hash(u.password); delete u.password; } });
// Online exam windows are relative to the moment the data was first loaded
db.onlineExams.forEach(e => {
  if (!e.opensAt) {
    e.opensAt = Date.now() + e.opensInMinutes * 60000;
    e.closesAt = Date.now() + e.closesInMinutes * 60000;
  }
});

// In-memory indexes for frequently searched fields
const userIndex = new Map(db.users.map(u => [u.rollNumber.toUpperCase(), u]));
const challanIndex = new Map(db.challans.map(c => [c.challanNumber, c]));

/* ---------- JWT (HS256) ---------- */
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = data => crypto.createHmac('sha256', SECRET).update(data).digest('base64url');
const revoked = new Set();
function makeToken(u) {
  const data = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: u.rollNumber, exp: Date.now() / 1000 + 4 * 3600, jti: crypto.randomUUID() });
  return data + '.' + sign(data);
}
function userFromToken(t) {
  const [h, p, s] = String(t).split('.');
  if (!s || revoked.has(t)) return null;
  const good = sign(h + '.' + p);
  if (s.length !== good.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(good))) return null;
  const body = JSON.parse(Buffer.from(p, 'base64url'));
  return body.exp > Date.now() / 1000 ? userIndex.get(body.sub.toUpperCase()) : null;
}

/* ---------- rate limiting ---------- */
const hits = new Map();
const recent = (key, ms) => (hits.get(key) || []).filter(t => Date.now() - t < ms);
const hit = (key, ms) => hits.set(key, [...recent(key, ms), Date.now()]);

/* ---------- helpers ---------- */
class ApiError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }
const fail = (status, message, extra) => { throw new ApiError(status, message, extra); };
const safe = u => ({ name: u.name, rollNumber: u.rollNumber, email: u.email, role: u.role, semester: u.semester, department: u.department, program: u.program });
const challanOf = roll => db.challans.find(c => c.rollNumber === roll);
const feePaid = roll => challanOf(roll)?.status === 'paid';
const courseOf = code => db.courses.find(c => c.code === code);
const regsOf = roll => db.registrations.filter(r => r.rollNumber === roll);
const credits = roll => regsOf(roll).filter(r => r.status === 'registered').reduce((n, r) => n + (courseOf(r.courseCode)?.creditHours || 0), 0);
const notify = (rollNumber, message) => db.notifications.push({ rollNumber, message, at: new Date().toISOString() });
const paginate = (list, q) => {
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(q.get('page')) || 1));
  return { items: list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), page, pages, total: list.length };
};
const whole = (v, min, max, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name} must be a whole number from ${min} to ${max}.`);
  return n;
};

/* ---------- seats and waitlist ---------- */
function promoteWaitlist(course) {
  for (const r of db.registrations) {
    if (course.enrolledCount >= course.totalSeats) return;
    if (r.courseCode !== course.code || r.status !== 'waitlisted') continue;
    if (!feePaid(r.rollNumber) || credits(r.rollNumber) + course.creditHours > MAX_CREDITS) continue;
    r.status = 'registered';
    course.enrolledCount++;
    notify(r.rollNumber, `A seat opened in ${course.code}. You have been enrolled automatically.`);
  }
}

/* ---------- date sheet ---------- */
const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const overlaps = (a, b) => a.date === b.date && mins(a.startTime) < mins(b.startTime) + b.durationMinutes && mins(b.startTime) < mins(a.startTime) + a.durationMinutes;
const clashes = (a, b) => overlaps(a, b) && (a.room === b.room || a.semester === b.semester);
function allClashes() {
  const out = [];
  db.exams.forEach((a, i) => db.exams.slice(i + 1).forEach(b => { if (clashes(a, b)) out.push([a.courseCode, b.courseCode]); }));
  return out;
}
function examInput(b, base) {
  const e = { ...base, date: b.date, startTime: b.startTime, room: String(b.room || '').trim().slice(0, 20), durationMinutes: whole(b.durationMinutes, 15, 300, 'Duration') };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(e.startTime) || !e.room) fail(400, 'Enter a valid date (YYYY-MM-DD), time (HH:MM) and room.');
  return e;
}

/* ---------- results and GPA ---------- */
function gradeFor(marks, total) {
  const pct = marks / total * 100;
  return db.grading.slice().sort((a, b) => b.minMarks - a.minMarks).find(g => pct >= g.minMarks);
}
function setResult(student, course, marks, total, title, isPublished) {
  let row = db.history.find(r => r.rollNumber === student.rollNumber && r.courseCode === course.code && r.semester === student.semester);
  if (!row) db.history.push(row = { rollNumber: student.rollNumber, courseCode: course.code, semester: student.semester, creditHours: course.creditHours, isPublished });
  const g = gradeFor(marks, total);
  Object.assign(row, { marks, totalMarks: total, grade: g.grade, gradePoints: g.gradePoints, title });
  return row;
}
function gpaReport(roll) {
  const rows = db.history.filter(r => r.rollNumber === roll && r.isPublished);
  const gpa = list => { const ch = list.reduce((n, r) => n + r.creditHours, 0); return ch ? +(list.reduce((n, r) => n + r.gradePoints * r.creditHours, 0) / ch).toFixed(2) : 0; };
  const semesters = [...new Set(rows.map(r => r.semester))].sort((a, b) => a - b).map(s => {
    const results = rows.filter(r => r.semester === s);
    return { semester: s, results, gpa: gpa(results), cgpa: gpa(rows.filter(r => r.semester <= s)) };
  });
  return { semesters, cgpa: gpa(rows), grading: db.grading };
}

/* ---------- online exams ---------- */
const examId = e => e.courseCode;
const attemptOf = (roll, code) => db.attempts.find(a => a.rollNumber === roll && a.courseCode === code);
function finalize(a, status) {
  const exam = db.onlineExams.find(e => examId(e) === a.courseCode);
  a.score = exam.questions.reduce((n, q, i) => n + (a.answers[i] === q.correctIndex ? q.marks : 0), 0);
  a.status = status;
  a.submittedAt = new Date().toISOString();
  const total = exam.questions.reduce((n, q) => n + q.marks, 0);
  setResult(userIndex.get(a.rollNumber.toUpperCase()), courseOf(a.courseCode), a.score, total, exam.title, false);
  save();
}
const finalizeExpired = () => db.attempts.filter(a => a.status === 'in progress' && Date.now() > a.deadline + 2000).forEach(a => finalize(a, 'auto-submitted'));
setInterval(finalizeExpired, 5000).unref();

function examAccess(user, code) {
  const exam = db.onlineExams.find(e => examId(e) === code);
  if (!exam) fail(404, 'Exam not found.');
  if (!regsOf(user.rollNumber).some(r => r.courseCode === code && r.status === 'registered')) fail(403, 'You are not registered in this course.');
  if (!feePaid(user.rollNumber)) fail(403, 'Exam entry blocked: fee unpaid.');
  return exam;
}
const cleanAnswers = (raw, n) => Array.from({ length: n }, (_, i) => Number.isInteger(raw?.[i]) ? raw[i] : null);

/* ---------- routes ---------- */
function handle(method, p, q, b, user, token) {
  if (p === '/api/health') return { ok: true, service: 'University Chaos API' };

  if (p === '/api/auth/login' && method === 'POST') {
    const id = String(b.rollNumber || '').trim(), key = 'login:' + id.toUpperCase();
    if (recent(key, 60000).length >= 5) fail(429, 'Too many failed attempts. Try again in a minute.');
    const u = userIndex.get(id.toUpperCase()) || db.users.find(x => x.email && x.email === id);
    if (!u || hash(String(b.password || '')) !== u.passwordHash) { hit(key, 60000); fail(401, 'Invalid roll number or password.'); }
    hits.delete(key);
    return { token: makeToken(u), user: safe(u) };
  }

  const verify = p.match(/^\/api\/fees\/verify\/([^/]+)$/);
  if (verify || p === '/api/public/verify') {
    const number = verify ? decodeURIComponent(verify[1]) : b.challanNumber;
    const code = verify ? q.get('code') : b.verificationCode;
    const c = challanIndex.get(number);
    if (!c) return { valid: false, status: 'invalid', message: 'No challan found with this number.' };
    const valid = c.status === 'paid' && !!code && c.verificationCode === code;
    return { valid, status: c.status, student: valid ? userIndex.get(c.rollNumber.toUpperCase())?.name : null, message: valid ? 'Verified: genuine paid challan.' : c.status === 'paid' ? 'Verification code does not match.' : `Challan status: ${c.status}.` };
  }

  if (!user) fail(401, 'Please sign in.');
  const isAdmin = user.role === 'admin', roll = user.rollNumber;
  if (p.startsWith('/api/admin') && !isAdmin) fail(403, 'Administrator access required.');
  finalizeExpired();

  if (p === '/api/auth/me') return { user: safe(user) };
  if (p === '/api/auth/logout') { revoked.add(token); return { ok: true }; }

  /* student */
  if (p === '/api/dashboard') return {
    challan: challanOf(roll), courses: db.courses.filter(c => c.semester === user.semester), registrations: regsOf(roll),
    window: db.windows.find(w => w.semester === user.semester), slot: db.slots.find(s => s.rollNumber === roll),
    notifications: db.notifications.filter(n => n.rollNumber === roll).slice(-5).reverse()
  };
  if (p === '/api/courses') return db.courses.filter(c => isAdmin || c.semester === user.semester).map(c => ({
    ...c, remainingSeats: Math.max(0, c.totalSeats - c.enrolledCount),
    status: regsOf(roll).find(r => r.courseCode === c.code)?.status || 'available'
  }));
  if (p === '/api/registrations' && method === 'POST') {
    const key = 'reg:' + roll;
    if (recent(key, 10000).length >= 10) fail(429, 'Too many requests. Please wait a few seconds.');
    hit(key, 10000);
    const w = db.windows.find(x => x.semester === user.semester);
    if (!w?.isOpen) fail(409, 'Registration window is closed.');
    const slot = db.slots.find(s => s.rollNumber === roll);
    if (w.enforceSlots && slot && Date.now() < Date.parse(slot.slotStart)) fail(403, `Your registration slot starts at ${new Date(slot.slotStart).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}.`);
    if (!feePaid(roll)) fail(403, 'Fee must be paid before course registration.');
    const c = db.courses.find(x => x.code === b.courseCode && x.semester === user.semester);
    if (!c) fail(404, 'Course not found for your semester.');
    if (regsOf(roll).some(r => r.courseCode === c.code && r.status !== 'dropped')) fail(409, 'You already selected this course.');
    if (credits(roll) + c.creditHours > MAX_CREDITS) fail(409, `Credit-hour limit exceeded (${MAX_CREDITS} maximum).`);
    // No await between the seat check and the update, so two requests cannot take the same seat
    const status = c.enrolledCount < c.totalSeats ? 'registered' : 'waitlisted';
    if (status === 'registered') c.enrolledCount++;
    db.registrations = db.registrations.filter(r => !(r.rollNumber === roll && r.courseCode === c.code));
    db.registrations.push({ rollNumber: roll, courseCode: c.code, status, createdAt: new Date().toISOString() });
    save();
    return { _status: 201, status, message: status === 'registered' ? 'Course registered successfully.' : 'Course is full. You have been added to the waitlist.' };
  }
  if (p === '/api/registrations/my') return regsOf(roll).map(r => ({ ...r, course: courseOf(r.courseCode) }));
  const drop = p.match(/^\/api\/registrations\/([^/]+)$/);
  if (drop && method === 'DELETE') {
    if (!db.windows.find(x => x.semester === user.semester)?.isOpen) fail(409, 'Registration window is closed.');
    const code = decodeURIComponent(drop[1]);
    const r = regsOf(roll).find(x => x.courseCode === code && x.status !== 'dropped');
    if (!r) fail(404, 'Active registration not found.');
    const c = courseOf(code), hadSeat = r.status === 'registered';
    r.status = 'dropped';
    if (hadSeat && c) { c.enrolledCount = Math.max(0, c.enrolledCount - 1); promoteWaitlist(c); }
    save();
    return { message: hadSeat ? 'Course dropped. The next waitlisted student gets the seat.' : 'You left the waitlist.' };
  }
  if (p === '/api/fees/my-challan') return challanOf(roll) || null;
  const pay = p.match(/^\/api\/fees\/pay\/([^/]+)$/);
  if (pay && method === 'POST') {
    const c = challanIndex.get(pay[1]);
    if (!c || c.rollNumber !== roll) fail(404, 'Challan not found.');
    if (c.status === 'paid') fail(409, 'This challan has already been paid.');
    if (c.status === 'rejected') fail(409, 'Rejected challans cannot be paid.');
    Object.assign(c, { status: 'paid', paidAt: new Date().toISOString(), verificationCode: crypto.randomBytes(4).toString('hex').toUpperCase() });
    save();
    return { message: 'Simulated payment successful.', verificationCode: c.verificationCode, challan: c };
  }
  if (p === '/api/results/my') return db.history.filter(r => r.rollNumber === roll && r.isPublished);
  if (p === '/api/results/cgpa') return gpaReport(roll);
  if (p === '/api/exams/datesheet/my') {
    const mine = new Set(regsOf(roll).filter(r => r.status === 'registered').map(r => r.courseCode));
    return { blocked: !feePaid(roll), exams: db.exams.filter(e => e.isDateSheetPublished && mine.has(e.courseCode)).sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime)) };
  }
  if (p === '/api/exams/online') {
    const mine = new Set(regsOf(roll).filter(r => r.status === 'registered').map(r => r.courseCode));
    return db.onlineExams.filter(e => mine.has(e.courseCode)).map(e => {
      const a = attemptOf(roll, e.courseCode);
      const window = Date.now() < e.opensAt ? 'not open yet' : Date.now() > e.closesAt ? 'closed' : 'open';
      return { id: examId(e), courseCode: e.courseCode, title: e.title, durationMinutes: e.durationMinutes, questions: e.questions.length, window, attempt: a?.status || null, blocked: !feePaid(roll) };
    });
  }
  const act = p.match(/^\/api\/exams\/([^/]+)\/(start|save|submit)$/);
  if (act && method === 'POST') {
    const code = decodeURIComponent(act[1]), action = act[2];
    const exam = examAccess(user, code);
    let a = attemptOf(roll, code);
    if (a && a.status !== 'in progress') fail(409, action === 'start' ? 'You have already taken this exam.' : 'Time is over or the exam was already submitted. Saved answers were graded.');
    if (action === 'start') {
      if (!a) {
        if (Date.now() < exam.opensAt || Date.now() > exam.closesAt) fail(403, 'The exam window is not open.');
        const deadline = Math.min(Date.now() + exam.durationMinutes * 60000, exam.closesAt);
        db.attempts.push(a = { rollNumber: roll, courseCode: code, answers: cleanAnswers([], exam.questions.length), startedAt: new Date().toISOString(), deadline, status: 'in progress' });
        save();
      }
      // correctIndex is deliberately not sent to the browser
      return { title: exam.title, secondsLeft: Math.max(0, Math.round((a.deadline - Date.now()) / 1000)), answers: a.answers, questions: exam.questions.map(x => ({ text: x.text, options: x.options, marks: x.marks })) };
    }
    if (!a) fail(409, 'Start the exam first.');
    a.answers = cleanAnswers(b.answers, exam.questions.length);
    if (action === 'save') { save(); return { saved: true }; }
    finalize(a, 'submitted');
    return { message: 'Exam submitted. Your result appears after the admin publishes it.' };
  }

  /* admin */
  if (p === '/api/admin/stats') {
    const today = new Date().toDateString();
    return {
      students: db.users.filter(u => u.role === 'student').length,
      paid: db.challans.filter(c => c.status === 'paid').length,
      unpaid: db.challans.filter(c => c.status === 'generated').length,
      registrations: db.registrations.filter(r => r.status === 'registered').length,
      today: db.registrations.filter(r => new Date(r.createdAt).toDateString() === today).length,
      nearlyFull: db.courses.filter(c => c.totalSeats - c.enrolledCount <= 5).length
    };
  }
  if (p === '/api/admin/students') {
    const s = (q.get('search') || '').toLowerCase();
    return paginate(db.users.filter(u => u.role === 'student' && (u.name + ' ' + u.rollNumber).toLowerCase().includes(s)).map(u => ({ name: u.name, rollNumber: u.rollNumber, semester: u.semester, fee: challanOf(u.rollNumber)?.status || 'none' })), q);
  }
  if (p === '/api/admin/challans') {
    const s = (q.get('search') || '').toLowerCase(), status = q.get('status');
    return paginate(db.challans.filter(c => (!status || c.status === status) && (c.challanNumber + ' ' + c.rollNumber).toLowerCase().includes(s)), q);
  }
  const reject = p.match(/^\/api\/admin\/challans\/([^/]+)$/);
  if (reject && method === 'PATCH') {
    const c = challanIndex.get(reject[1]);
    if (!c) fail(404, 'Challan not found.');
    c.status = 'rejected'; save();
    return { message: 'Challan rejected.' };
  }
  if (p === '/api/admin/courses' && method === 'POST') {
    const code = String(b.code || '').trim().toUpperCase(), title = String(b.title || '').trim().slice(0, 80);
    if (!/^[A-Z0-9-]{3,10}$/.test(code) || !title) fail(400, 'Enter a course code (3 to 10 letters or digits) and a title.');
    if (courseOf(code)) fail(409, 'A course with this code already exists.');
    db.courses.push({ code, title, creditHours: whole(b.creditHours, 1, 6, 'Credit hours'), semester: whole(b.semester, 1, 8, 'Semester'), department: 'Computing', totalSeats: whole(b.totalSeats, 1, 500, 'Seats'), enrolledCount: 0 });
    save();
    return { _status: 201, message: 'Course added.' };
  }
  const edit = p.match(/^\/api\/admin\/courses\/([^/]+)$/);
  if (edit && method === 'PATCH') {
    const c = courseOf(edit[1]);
    if (!c) fail(404, 'Course not found.');
    const seats = whole(b.totalSeats, 1, 500, 'Seats'), title = String(b.title || c.title).trim().slice(0, 80);
    if (seats < c.enrolledCount) fail(409, `${c.enrolledCount} students are already registered, so seats cannot be lower.`);
    Object.assign(c, { title, totalSeats: seats });
    promoteWaitlist(c); save();
    return { message: 'Course updated.' };
  }
  if (p === '/api/admin/windows') return db.windows;
  if (p === '/api/admin/window' && method === 'PATCH') {
    const w = db.windows.find(x => x.semester === Number(b.semester));
    if (!w) fail(404, 'Semester window not found.');
    if (typeof b.isOpen === 'boolean') w.isOpen = b.isOpen;
    if (typeof b.enforceSlots === 'boolean') w.enforceSlots = b.enforceSlots;
    save();
    return w;
  }
  if (p === '/api/admin/exams' && method === 'GET') return { exams: db.exams, clashes: allClashes() };
  if (p === '/api/admin/exams' && method === 'POST') {
    const c = courseOf(String(b.courseCode || '').toUpperCase());
    if (!c) fail(404, 'Course not found.');
    if (!['midterm', 'final'].includes(b.type)) fail(400, 'Type must be midterm or final.');
    if (db.exams.some(e => e.courseCode === c.code && e.type === b.type)) fail(409, 'This exam is already scheduled. Edit it instead.');
    const e = examInput(b, { courseCode: c.code, title: `${b.type === 'final' ? 'Final' : 'Midterm'} Exam - ${c.title}`, type: b.type, semester: c.semester, totalMarks: 100, isDateSheetPublished: false, demoNote: '' });
    const bad = db.exams.find(x => clashes(e, x));
    if (bad) fail(409, `Clash with ${bad.courseCode} (${bad.room}, ${bad.date} ${bad.startTime}).`);
    db.exams.push(e); save();
    return { _status: 201, message: 'Exam added to the date sheet.' };
  }
  const resched = p.match(/^\/api\/admin\/exams\/([^/]+)\/([^/]+)$/);
  if (resched && method === 'PATCH') {
    const e = db.exams.find(x => x.courseCode === resched[1] && x.type === resched[2]);
    if (!e) fail(404, 'Exam not found.');
    const next = examInput(b, e);
    const bad = db.exams.find(x => x !== e && clashes(next, x));
    if (bad) fail(409, `Clash with ${bad.courseCode} (${bad.room}, ${bad.date} ${bad.startTime}).`);
    Object.assign(e, next, { demoNote: '' });
    if (e.isDateSheetPublished) {
      e.revised = true;
      db.registrations.filter(r => r.courseCode === e.courseCode && r.status === 'registered').forEach(r => notify(r.rollNumber, `Date sheet revised: ${e.courseCode} is now ${e.date} ${e.startTime}, ${e.room}.`));
    }
    save();
    return { message: 'Exam updated.' };
  }
  if (p === '/api/admin/datesheet/publish' && method === 'PATCH') {
    const list = allClashes();
    if (list.length) fail(409, 'Resolve these clashes first: ' + list.map(x => x.join(' and ')).join('; '), { clashes: list });
    db.exams.forEach(e => e.isDateSheetPublished = true); save();
    return { message: 'Date sheet published.' };
  }
  if (p === '/api/admin/online-exams' && method === 'POST') {
    const c = courseOf(String(b.courseCode || '').toUpperCase());
    if (!c) fail(404, 'Course not found.');
    if (db.onlineExams.some(e => e.courseCode === c.code)) fail(409, 'This course already has an online exam.');
    const questions = (Array.isArray(b.questions) ? b.questions : []).map(x => ({ text: String(x.text || '').trim(), options: (x.options || []).map(String), correctIndex: Number(x.correctIndex), marks: Number(x.marks) || 1 }));
    if (questions.length < 10 || questions.some(x => !x.text || x.options.length < 2 || !Number.isInteger(x.correctIndex) || x.correctIndex < 0 || x.correctIndex >= x.options.length)) fail(400, 'Add at least 10 complete questions, one per line.');
    db.onlineExams.push({ courseCode: c.code, title: String(b.title || c.title + ' quiz').slice(0, 80), type: 'quiz', durationMinutes: whole(b.durationMinutes, 1, 180, 'Duration'), opensAt: Date.now(), closesAt: Date.now() + whole(b.openForMinutes, 1, 10080, 'Open for') * 60000, questions });
    save();
    return { _status: 201, message: 'Online exam created and open.' };
  }
  if (p === '/api/admin/results') {
    const code = (q.get('course') || '').toUpperCase();
    const rows = db.history.filter(r => r.courseCode === code);
    const pct = rows.map(r => r.marks / r.totalMarks * 100);
    return {
      pending: [...new Set(db.history.filter(r => !r.isPublished).map(r => r.courseCode))],
      rows, average: pct.length ? +(pct.reduce((a, c) => a + c, 0) / pct.length).toFixed(1) : 0,
      highest: pct.length ? Math.max(...pct) : 0, lowest: pct.length ? Math.min(...pct) : 0
    };
  }
  if (p === '/api/admin/results/publish' && method === 'PATCH') {
    const list = db.history.filter(r => r.courseCode === b.courseCode && !r.isPublished);
    if (!list.length) fail(409, 'No unpublished results for this course.');
    list.forEach(r => { r.isPublished = true; notify(r.rollNumber, `Result published for ${r.courseCode}.`); });
    save();
    return { message: `Published ${list.length} result(s).` };
  }
  if (p === '/api/admin/results/mark' && method === 'PATCH') {
    const s = userIndex.get(String(b.rollNumber || '').toUpperCase()), c = courseOf(b.courseCode);
    if (!s || !c) fail(404, 'Student or course not found.');
    const row = db.history.find(r => r.rollNumber === s.rollNumber && r.courseCode === c.code);
    if (!row) fail(404, 'This student has no result in this course yet.');
    const marks = Number(b.marks);
    if (b.marks === '' || !(marks >= 0 && marks <= row.totalMarks)) fail(400, `Marks must be from 0 to ${row.totalMarks}.`);
    const g = gradeFor(marks, row.totalMarks);
    Object.assign(row, { marks, grade: g.grade, gradePoints: g.gradePoints }); save();
    return { message: 'Mark updated. GPA and CGPA recalculated.' };
  }
  if (p === '/api/admin/registrations') {
    const code = (q.get('course') || '').toUpperCase();
    const list = db.registrations.filter(r => !code || r.courseCode.includes(code));
    return q.get('all') ? { items: list } : paginate(list, q);
  }
  fail(404, 'API route not found.');
}

const send = (res, status, obj) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type,Authorization', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS' });
  res.end(JSON.stringify(obj));
};

http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return send(res, 200, {});
  let body = '';
  req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
  req.on('end', () => {
    try {
      let b;
      try { b = body ? JSON.parse(body) : {}; } catch { fail(400, 'Invalid request body.'); }
      const url = new URL(req.url, 'http://localhost');
      const token = (req.headers.authorization || '').replace('Bearer ', '');
      const out = handle(req.method, url.pathname, url.searchParams, b || {}, userFromToken(token), token);
      const { _status, ...rest } = out && !Array.isArray(out) ? out : {};
      send(res, _status || 200, out && !Array.isArray(out) ? rest : out);
    } catch (e) {
      if (!e.status) console.error(e);
      send(res, e.status || 500, { error: e.status ? e.message : 'Unexpected server error.', ...e.extra });
    }
  });
}).listen(process.env.PORT || 4000, () => console.log('University Chaos API running on port ' + (process.env.PORT || 4000)));
