const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const {
  ADMIN,
  TEACHER,
  env,
  db,
  processManager,
  resetTestDatabase,
  cleanupTestDatabase,
  startTestServer,
  request,
  login,
  waitFor,
  withEnv,
} = require('./helpers');
const app = require('../app');
const { decryptJson } = require('../utils/encodingCrypto');
const { markOrphanedSessions } = require('../server');

let server;
let baseUrl;
let adminCookie;
let teacherCookie;
let adminId;
let teacherId;

const state = {
  students: {},
  classes: {},
  subjects: {},
  session1: null,
  bobRecordId: null,
};

const api = (cookie, method, urlPath, body) => request(baseUrl, method, urlPath, { cookie, body });
const admin = (method, urlPath, body) => api(adminCookie, method, urlPath, body);
const teacher = (method, urlPath, body) => api(teacherCookie, method, urlPath, body);

async function createStudent(name, usn, semester = 5, section = 'A') {
  const response = await admin('POST', '/api/students', {
    name,
    usn,
    department: 'CSE',
    semester,
    section,
  });
  assert.equal(response.status, 201, JSON.stringify(response.data));
  return response.data.student;
}

async function registerFace(studentId, cameraIndex = 0) {
  const started = await admin('POST', '/api/face/registrations', {
    student_id: studentId,
    camera_index: cameraIndex,
    consent_given: true,
  });
  assert.equal(started.status, 202, JSON.stringify(started.data));
  const jobId = started.data.job.job_id;
  return waitFor(async () => {
    const response = await admin('GET', `/api/face/registrations/jobs/${jobId}`);
    assert.equal(response.status, 200);
    if (response.data.job.status === 'completed') return response.data.job;
    if (['failed', 'cancelled'].includes(response.data.job.status)) {
      throw new Error(`Registration ended as ${response.data.job.status}: ${response.data.job.error || response.data.job.message}`);
    }
    return null;
  }, { label: `face registration for student ${studentId}` });
}

before(async () => {
  await resetTestDatabase();
  ({ server, baseUrl } = await startTestServer(app));
  adminCookie = await login(baseUrl, ADMIN.email, ADMIN.password);
  teacherCookie = await login(baseUrl, TEACHER.email, TEACHER.password);
  adminId = (await admin('GET', '/api/auth/me')).data.teacher.teacher_id;
  teacherId = (await teacher('GET', '/api/auth/me')).data.teacher.teacher_id;
});

after(async () => {
  await processManager.shutdownAllRecognition().catch(() => {});
  if (server) await new Promise((resolve) => server.close(resolve));
  try {
    await cleanupTestDatabase();
  } finally {
    await db.close();
  }
});

test('health is public and protected APIs reject unauthenticated requests', async () => {
  const health = await request(baseUrl, 'GET', '/api/system/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');

  const students = await request(baseUrl, 'GET', '/api/students');
  assert.equal(students.status, 401);
  assert.equal(students.data.code, 'UNAUTHENTICATED');

  const badLogin = await request(baseUrl, 'POST', '/api/auth/login', {
    body: { email: ADMIN.email, password: crypto.randomBytes(16).toString('hex') },
  });
  assert.equal(badLogin.status, 401);
  assert.equal(badLogin.data.code, 'INVALID_CREDENTIALS');

  const me = await admin('GET', '/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.teacher.email, ADMIN.email);
  assert.equal(me.data.teacher.role, 'admin');

  const cameras = await admin('GET', '/api/system/cameras');
  assert.equal(cameras.status, 200);
  assert.equal(cameras.data.cameras.length, 4);
});

test('local mode accepts browser writes and rejects foreign origins and forwarded clients', async () => {
  app.locals.localAccess = true;
  try {
    const send = (headers) => request(baseUrl, 'POST', '/api/students', { headers, body: {} });
    const headers = { origin: 'http://localhost:3000', 'x-forwarded-for': '127.0.0.1', 'sec-fetch-site': 'same-origin' };
    const profile = await request(baseUrl, 'GET', '/api/auth/me');
    assert.equal(profile.data.localAccess, true);
    assert.equal(profile.data.teacher.teacher_id, adminId);
    assert.equal((await send(headers)).data.code, 'VALIDATION_ERROR');
    assert.equal((await send({ ...headers, origin: 'http://127.0.0.1:3000' })).status, 400);
    assert.equal((await send({ ...headers, origin: 'https://example.org' })).status, 403);
    assert.equal((await send({ ...headers, 'x-forwarded-for': '192.168.0.5' })).status, 403);
    assert.equal((await send({ ...headers, 'sec-fetch-site': 'cross-site' })).status, 403);
  } finally {
    delete app.locals.localAccess;
  }
});

test('settings can be read by teachers but only changed by an administrator', async () => {
  const initial = await teacher('GET', '/api/settings');
  assert.equal(initial.status, 200);
  assert.equal(initial.data.can_edit, false);
  assert.equal(initial.data.settings.face_match_threshold, 0.48);

  const forbidden = await teacher('PATCH', '/api/settings', { face_match_threshold: 0.5 });
  assert.equal(forbidden.status, 403);

  const invalid = await admin('PATCH', '/api/settings', { face_match_threshold: 0.99 });
  assert.equal(invalid.status, 400);

  const updated = await admin('PATCH', '/api/settings', { face_match_threshold: 0.5, confirm_frames: 3, frame_skip: 2 });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.settings.face_match_threshold, 0.5);

  const reset = await admin('PATCH', '/api/settings', { face_match_threshold: 0.48 });
  assert.equal(reset.status, 200);
  assert.equal(reset.data.settings.face_match_threshold, 0.48);
});

test('student creation validates fields and enforces unique USN', async () => {
  state.students.alice = await createStudent('Alice Test', 'TEST001');
  state.students.bob = await createStudent('Bob Test', 'TEST002');
  state.students.carol = await createStudent('Carol Test', 'TEST003');
  state.students.dave = await createStudent('Dave Other', 'TEST004', 5, 'B');

  assert.equal(state.students.alice.usn, 'TEST001');
  assert.equal(state.students.alice.semester, 5);

  const duplicate = await admin('POST', '/api/students', {
    name: 'Duplicate',
    usn: 'test001',
    department: 'CSE',
    semester: 5,
    section: 'A',
  });
  assert.equal(duplicate.status, 409);

  const invalid = await admin('POST', '/api/students', {
    name: 'Bad Semester',
    usn: 'TEST999',
    department: 'CSE',
    semester: 12,
    section: 'A',
  });
  assert.equal(invalid.status, 400);

  const search = await admin('GET', '/api/students?search=Alice');
  assert.equal(search.status, 200);
  assert.equal(search.data.students.length, 1);
  assert.equal(search.data.students[0].usn, 'TEST001');

  const updated = await admin('PATCH', `/api/students/${state.students.bob.student_id}`, {
    name: 'Bob Updated',
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.student.name, 'Bob Updated');
  state.students.bob.name = 'Bob Updated';
});

test('classes, subjects and enrollments work with ownership rules', async () => {
  const classA = await admin('POST', '/api/classes', { department: 'CSE', semester: 5, section: 'A' });
  assert.equal(classA.status, 201, JSON.stringify(classA.data));
  state.classes.a = classA.data.class;
  assert.match(state.classes.a.name, /CSE/);

  const duplicateClass = await admin('POST', '/api/classes', { department: 'CSE', semester: 5, section: 'A' });
  assert.equal(duplicateClass.status, 409);

  const classB = await admin('POST', '/api/classes', { department: 'CSE', semester: 5, section: 'B' });
  assert.equal(classB.status, 201);
  state.classes.b = classB.data.class;

  const classC = await admin('POST', '/api/classes', { department: 'CSE', semester: 5, section: 'C' });
  assert.equal(classC.status, 201);
  state.classes.c = classC.data.class;

  const subjectA = await admin('POST', '/api/subjects', {
    class_id: state.classes.a.class_id,
    subject_code: 'CS501',
    subject_name: 'Software Engineering',
  });
  assert.equal(subjectA.status, 201, JSON.stringify(subjectA.data));
  state.subjects.a = subjectA.data.subject;
  assert.equal(state.subjects.a.teacher_id, adminId);

  const subjectT = await teacher('POST', '/api/subjects', {
    class_id: state.classes.a.class_id,
    subject_code: 'CS502',
    subject_name: 'Database Management',
  });
  assert.equal(subjectT.status, 201, JSON.stringify(subjectT.data));
  state.subjects.t = subjectT.data.subject;
  assert.equal(state.subjects.t.teacher_id, teacherId);

  const subjectC = await admin('POST', '/api/subjects', {
    class_id: state.classes.c.class_id,
    subject_code: 'CS503',
    subject_name: 'Empty Class Subject',
  });
  assert.equal(subjectC.status, 201);
  state.subjects.c = subjectC.data.subject;

  const adminSubjects = await admin('GET', '/api/subjects');
  assert.equal(adminSubjects.data.subjects.length, 3);
  const teacherSubjects = await teacher('GET', '/api/subjects');
  assert.equal(teacherSubjects.data.subjects.length, 1);
  assert.equal(teacherSubjects.data.subjects[0].subject_id, state.subjects.t.subject_id);

  const teacherEditOther = await teacher('PATCH', `/api/subjects/${state.subjects.a.subject_id}`, {
    subject_name: 'Hacked',
  });
  assert.equal(teacherEditOther.status, 403);

  const enroll = await admin('POST', `/api/classes/${state.classes.a.class_id}/students`, {
    student_ids: [state.students.alice.student_id, state.students.bob.student_id, state.students.carol.student_id],
  });
  assert.equal(enroll.status, 201);
  assert.equal(enroll.data.added, 3);

  const enrollAgain = await admin('POST', `/api/classes/${state.classes.a.class_id}/students`, {
    student_ids: [state.students.alice.student_id],
  });
  assert.equal(enrollAgain.status, 201);
  assert.equal(enrollAgain.data.added, 0);

  const enrollB = await admin('POST', `/api/classes/${state.classes.b.class_id}/students`, {
    student_ids: [state.students.dave.student_id],
  });
  assert.equal(enrollB.status, 201);

  const enrolled = await admin('GET', `/api/classes/${state.classes.a.class_id}/students`);
  assert.equal(enrolled.status, 200);
  assert.equal(enrolled.data.students.length, 3);

  const emptyStart = await admin('POST', '/api/sessions', { subject_id: state.subjects.c.subject_id, camera_index: 0 });
  assert.equal(emptyStart.status, 409);
  assert.equal(emptyStart.data.code, 'EMPTY_CLASS');

  const noFaces = await admin('POST', '/api/sessions', { subject_id: state.subjects.a.subject_id, camera_index: 0 });
  assert.equal(noFaces.status, 409);
  assert.equal(noFaces.data.code, 'NO_REGISTERED_FACES');
});

test('face registration requires consent, encrypts encodings, supports cancel and delete', async () => {
  const noConsent = await admin('POST', '/api/face/registrations', {
    student_id: state.students.alice.student_id,
    camera_index: 0,
    consent_given: false,
  });
  assert.equal(noConsent.status, 400);
  assert.equal(noConsent.data.code, 'CONSENT_REQUIRED');

  await registerFace(state.students.alice.student_id, 0);
  await registerFace(state.students.bob.student_id, 0);
  await registerFace(state.students.dave.student_id, 0);

  const alice = await admin('GET', `/api/students/${state.students.alice.student_id}`);
  assert.equal(alice.data.student.face_registered, true);
  assert.equal(alice.data.student.consent_given, true);
  assert.equal(alice.data.student.sample_count, 3);

  const rows = await db.query('SELECT encodings_encrypted FROM face_registrations WHERE student_id = ?', [
    state.students.alice.student_id,
  ]);
  assert.match(rows[0].encodings_encrypted, /^v1:/);
  assert.equal(rows[0].encodings_encrypted.includes('0.37'), false);
  const decrypted = decryptJson(rows[0].encodings_encrypted);
  assert.equal(decrypted.length, 3);
  assert.equal(decrypted[0].length, 128);

  const restoreMode = withEnv('FAKE_REGISTER_MODE', 'slow');
  try {
    const started = await admin('POST', '/api/face/registrations', {
      student_id: state.students.carol.student_id,
      camera_index: 1,
      consent_given: true,
    });
    assert.equal(started.status, 202, JSON.stringify(started.data));
    const jobId = started.data.job.job_id;
    await waitFor(async () => {
      const response = await admin('GET', `/api/face/registrations/jobs/${jobId}`);
      return response.data.job.status === 'ready';
    }, { label: 'slow registration job ready' });

    const deactivate = await admin('DELETE', `/api/students/${state.students.carol.student_id}`);
    assert.equal(deactivate.data.code, 'REGISTRATION_BUSY');
    const cancelled = await admin('POST', `/api/face/registrations/jobs/${jobId}/cancel`);
    assert.equal(cancelled.status, 200);
    await waitFor(async () => {
      const response = await admin('GET', `/api/face/registrations/jobs/${jobId}`);
      return response.data.job.status === 'cancelled';
    }, { label: 'registration job cancelled' });
  } finally {
    restoreMode();
  }

  const carol = await admin('GET', `/api/students/${state.students.carol.student_id}`);
  assert.equal(carol.data.student.face_registered, false);

  const eve = await createStudent('Eve Temp', 'TEST005');
  await registerFace(eve.student_id, 0);
  const deleted = await admin('DELETE', `/api/face/students/${eve.student_id}`);
  assert.equal(deleted.status, 200);
  const deletedAgain = await admin('DELETE', `/api/face/students/${eve.student_id}`);
  assert.equal(deletedAgain.status, 404);

  assert.equal(processManager.getCameraLocks().length, 0);
});

test('internal recognition API enforces token, class scope, threshold, confirmation and duplicates', async () => {
  const token = 'a'.repeat(64);
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const inserted = await db.query(
    `INSERT INTO attendance_sessions
       (subject_id, class_id, teacher_id, session_date, started_at, status, camera_index, recognition_token_hash)
     VALUES (?, ?, ?, CURDATE(), NOW(), 'active', 9, ?)`,
    [state.subjects.a.subject_id, state.classes.a.class_id, adminId, tokenHash]
  );
  const sessionId = inserted.insertId;
  const headers = { 'X-Recognition-Token': token };

  try {
    const noToken = await request(baseUrl, 'GET', `/api/internal/recognition/sessions/${sessionId}/context`);
    assert.equal(noToken.status, 401);
    const wrongToken = await request(baseUrl, 'GET', `/api/internal/recognition/sessions/${sessionId}/context`, {
      headers: { 'X-Recognition-Token': 'b'.repeat(64) },
    });
    assert.equal(wrongToken.status, 401);

    const context = await request(baseUrl, 'GET', `/api/internal/recognition/sessions/${sessionId}/context`, { headers });
    assert.equal(context.status, 200, JSON.stringify(context.data));
    const names = context.data.students.map((student) => student.name).sort();
    assert.deepEqual(names, ['Alice Test', 'Bob Updated']);
    assert.equal(context.data.students.every((student) => student.encodings.length === 3), true);
    assert.equal(context.data.students.some((student) => student.student_id === state.students.dave.student_id), false);
    assert.equal(context.data.settings.confirm_frames, 3);

    const post = (body, customHeaders = headers) =>
      request(baseUrl, 'POST', `/api/internal/recognition/sessions/${sessionId}/recognitions`, {
        headers: customHeaders,
        body,
      });

    const wrongTokenPost = await post(
      { student_id: state.students.alice.student_id, match_distance: 0.2, confirmed_frames: 3 },
      { 'X-Recognition-Token': 'c'.repeat(64) }
    );
    assert.equal(wrongTokenPost.status, 401);

    const outsideClass = await post({ student_id: state.students.dave.student_id, match_distance: 0.2, confirmed_frames: 3 });
    assert.equal(outsideClass.status, 403);
    assert.equal(outsideClass.data.code, 'NOT_IN_CLASS');

    const lowConfidence = await post({ student_id: state.students.alice.student_id, match_distance: 0.55, confirmed_frames: 3 });
    assert.equal(lowConfidence.status, 422);
    assert.equal(lowConfidence.data.code, 'LOW_CONFIDENCE');

    const notConfirmed = await post({ student_id: state.students.alice.student_id, match_distance: 0.2, confirmed_frames: 1 });
    assert.equal(notConfirmed.status, 422);
    assert.equal(notConfirmed.data.code, 'NOT_CONFIRMED');

    const marked = await post({ student_id: state.students.alice.student_id, match_distance: 0.2, confirmed_frames: 3 });
    assert.equal(marked.status, 201);
    assert.equal(marked.data.status, 'marked');

    const duplicate = await post({ student_id: state.students.alice.student_id, match_distance: 0.2, confirmed_frames: 3 });
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.data.status, 'already_present');

    const count = await db.query("SELECT COUNT(*) AS c FROM attendance_records WHERE session_id = ? AND status = 'present'", [sessionId]);
    assert.equal(Number(count[0].c), 1);

    await db.query("UPDATE attendance_sessions SET status = 'completed', end_at = NOW(), recognition_token_hash = NULL WHERE session_id = ?", [sessionId]);
    const contextAfter = await request(baseUrl, 'GET', `/api/internal/recognition/sessions/${sessionId}/context`, { headers });
    assert.equal(contextAfter.status, 410);
    const postAfter = await post({ student_id: state.students.bob.student_id, match_distance: 0.2, confirmed_frames: 3 });
    assert.equal(postAfter.status, 410);
  } finally {
    await db.query('DELETE FROM attendance_records WHERE session_id = ?', [sessionId]);
    await db.query('DELETE FROM attendance_sessions WHERE session_id = ?', [sessionId]);
  }
});

test('attendance session marks recognized students, supports manual present, finalizes absences and updates reports', async () => {
  const restoreMode = withEnv('FAKE_RECOGNIZER_MODE', 'normal');
  withEnv('FAKE_RECOGNIZER_COUNT', '1');
  try {
    const started = await admin('POST', '/api/sessions', {
      subject_id: state.subjects.a.subject_id,
      camera_index: 0,
    });
    assert.equal(started.status, 201, JSON.stringify(started.data));
    state.session1 = started.data.session;
    const sessionId = state.session1.session_id;
    assert.equal(state.session1.status, 'active');
    assert.equal(state.session1.total_students, 3);

    await waitFor(async () => {
      const response = await admin('GET', `/api/sessions/${sessionId}`);
      return response.data.session.present_count === 1 ? response.data : null;
    }, { label: 'Alice recognized' });

    const afterRecognition = await admin('GET', `/api/sessions/${sessionId}`);
    const aliceRow = afterRecognition.data.students.find((student) => student.student_id === state.students.alice.student_id);
    const bobRow = afterRecognition.data.students.find((student) => student.student_id === state.students.bob.student_id);
    assert.equal(aliceRow.status, 'present');
    assert.equal(aliceRow.source, 'face');
    assert.equal(bobRow.status, 'pending');
    assert.equal(afterRecognition.data.session.pending_count, 2);

    const current = await admin('GET', '/api/sessions/current');
    assert.equal(current.data.session.session_id, sessionId);

    const secondStart = await admin('POST', '/api/sessions', {
      subject_id: state.subjects.a.subject_id,
      camera_index: 1,
    });
    assert.equal(secondStart.status, 409);
    assert.equal(secondStart.data.code, 'SESSION_ALREADY_OPEN');

    const teacherCameraBusy = await teacher('POST', '/api/sessions', {
      subject_id: state.subjects.t.subject_id,
      camera_index: 0,
    });
    assert.equal(teacherCameraBusy.status, 409);
    assert.equal(teacherCameraBusy.data.code, 'CAMERA_BUSY');

    const forbiddenView = await teacher('GET', `/api/sessions/${sessionId}`);
    assert.equal(forbiddenView.status, 403);

    const manualMissingReason = await admin('POST', `/api/sessions/${sessionId}/manual-present`, {
      student_id: state.students.carol.student_id,
    });
    assert.equal(manualMissingReason.status, 400);

    const manual = await admin('POST', `/api/sessions/${sessionId}/manual-present`, {
      student_id: state.students.carol.student_id,
      reason: 'Student did not consent to face recognition',
    });
    assert.equal(manual.status, 201, JSON.stringify(manual.data));
    assert.equal(manual.data.session.present_count, 2);
    assert.equal(manual.data.session.pending_count, 1);

    const manualAgain = await admin('POST', `/api/sessions/${sessionId}/manual-present`, {
      student_id: state.students.carol.student_id,
      reason: 'Duplicate attempt',
    });
    assert.equal(manualAgain.status, 409);
    assert.equal(manualAgain.data.code, 'ALREADY_MARKED');

    const manualOutside = await admin('POST', `/api/sessions/${sessionId}/manual-present`, {
      student_id: state.students.dave.student_id,
      reason: 'Not enrolled',
    });
    assert.equal(manualOutside.status, 400);

    const stopped = await admin('POST', `/api/sessions/${sessionId}/stop`);
    assert.equal(stopped.status, 200, JSON.stringify(stopped.data));
    assert.equal(stopped.data.session.status, 'completed');
    assert.equal(stopped.data.session.present_count, 2);
    assert.equal(stopped.data.session.absent_count, 1);
    assert.equal(stopped.data.session.pending_count, 0);
    assert.equal(stopped.data.session.attendance_percentage, 66.67);
    assert.equal(stopped.data.students.length, 3);
    const bob = stopped.data.students.find((student) => student.student_id === state.students.bob.student_id);
    const carol = stopped.data.students.find((student) => student.student_id === state.students.carol.student_id);
    assert.equal(bob.status, 'absent');
    assert.equal(carol.status, 'present');
    assert.equal(carol.source, 'manual');
    assert.match(carol.manual_note, /consent/i);
    state.bobRecordId = bob.record_id;

    const duplicateStop = await admin('POST', `/api/sessions/${sessionId}/stop`);
    assert.equal(duplicateStop.status, 200);
    assert.equal(duplicateStop.data.session.status, 'completed');

    const records = await db.query('SELECT COUNT(*) AS c FROM attendance_records WHERE session_id = ?', [sessionId]);
    assert.equal(Number(records[0].c), 3);
    const duplicateRows = await db.query(
      'SELECT COUNT(*) AS c FROM attendance_records WHERE session_id = ? GROUP BY student_id HAVING c > 1',
      [sessionId]
    );
    assert.equal(duplicateRows.length, 0);
  } finally {
    restoreMode();
  }
});

test('reports, CSV export, filters and manual corrections are correct and authorized', async () => {
  const sessionId = state.session1.session_id;
  const summary = await admin('GET', '/api/reports/summary');
  assert.equal(summary.status, 200);
  const byUsn = Object.fromEntries(summary.data.summary.map((row) => [row.usn, row]));
  assert.equal(byUsn.TEST001.total_classes, 1);
  assert.equal(byUsn.TEST001.percentage, 100);
  assert.equal(byUsn.TEST002.missed_classes, 1);
  assert.equal(byUsn.TEST002.percentage, 0);
  assert.equal(byUsn.TEST003.attended_classes, 1);
  assert.equal(byUsn.TEST003.percentage, 100);

  const teacherSummary = await teacher('GET', '/api/reports/summary');
  assert.equal(teacherSummary.status, 200);
  assert.equal(teacherSummary.data.summary.length, 0);

  const teacherRecords = await teacher('GET', '/api/reports/records');
  assert.equal(teacherRecords.data.records.length, 0);

  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  const todayText = `${yyyy}-${mm}-${dd}`;

  const filtered = await admin('GET', `/api/reports/records?student_id=${state.students.bob.student_id}&date_from=${todayText}&date_to=${todayText}`);
  assert.equal(filtered.status, 200);
  assert.equal(filtered.data.records.length, 1);
  assert.equal(filtered.data.records[0].status, 'absent');

  const presentRecords = await admin('GET', '/api/reports/records?status=present');
  assert.equal(presentRecords.data.records.length, 2);

  const history = await admin('GET', '/api/sessions');
  assert.equal(history.status, 200);
  assert.equal(history.data.sessions.length, 1);
  assert.equal(history.data.sessions[0].session_id, sessionId);
  assert.equal(history.data.sessions[0].attendance_percentage, 66.67);

  const csvSummary = await request(baseUrl, 'GET', '/api/reports/export.csv?type=summary', {
    cookie: adminCookie,
    raw: true,
  });
  assert.equal(csvSummary.status, 200);
  assert.match(csvSummary.headers.get('content-type'), /text\/csv/);
  assert.match(csvSummary.text, /^Student,USN/);
  assert.match(csvSummary.text, /Attendance %/);
  assert.match(csvSummary.text, /TEST002/);

  const csvRecords = await request(baseUrl, 'GET', '/api/reports/export.csv?type=records', {
    cookie: adminCookie,
    raw: true,
  });
  assert.equal(csvRecords.status, 200);
  assert.match(csvRecords.text, /Correction Reason/);
  assert.match(csvRecords.text, /Bob Updated/);

  const teacherCorrect = await teacher('POST', `/api/attendance/records/${state.bobRecordId}/correct`, {
    status: 'present',
    reason: 'Not my session',
  });
  assert.equal(teacherCorrect.status, 403);

  const noReason = await admin('POST', `/api/attendance/records/${state.bobRecordId}/correct`, {
    status: 'present',
    reason: '',
  });
  assert.equal(noReason.status, 400);

  const corrected = await admin('POST', `/api/attendance/records/${state.bobRecordId}/correct`, {
    status: 'present',
    reason: 'Student attended but face was occluded',
  });
  assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
  assert.equal(corrected.data.record.status, 'present');
  assert.equal(corrected.data.record.correction_reason, 'Student attended but face was occluded');

  const sameAgain = await admin('POST', `/api/attendance/records/${state.bobRecordId}/correct`, {
    status: 'present',
    reason: 'Same status again',
  });
  assert.equal(sameAgain.status, 400);

  const corrections = await admin('GET', `/api/attendance/records/${state.bobRecordId}/corrections`);
  assert.equal(corrections.status, 200);
  assert.equal(corrections.data.corrections.length, 1);
  assert.equal(corrections.data.corrections[0].old_status, 'absent');
  assert.equal(corrections.data.corrections[0].new_status, 'present');

  const updatedSummary = await admin('GET', '/api/reports/summary');
  const bob = updatedSummary.data.summary.find((row) => row.usn === 'TEST002');
  assert.equal(bob.attended_classes, 1);
  assert.equal(bob.missed_classes, 0);
  assert.equal(bob.percentage, 100);

  const sessionDetail = await admin('GET', `/api/sessions/${sessionId}`);
  const bobRecord = sessionDetail.data.students.find((student) => student.student_id === state.students.bob.student_id);
  assert.equal(bobRecord.is_corrected, true);
  assert.equal(bobRecord.correction_reason, 'Student attended but face was occluded');
});

test('teacher sessions are scoped, Q/ESC stop auto-finalizes, and admin sees aggregated reports', async () => {
  const restoreMode = withEnv('FAKE_RECOGNIZER_MODE', 'user_stop');
  let sessionId;
  try {
    const started = await teacher('POST', '/api/sessions', {
      subject_id: state.subjects.t.subject_id,
      camera_index: 0,
    });
    assert.equal(started.status, 201, JSON.stringify(started.data));
    sessionId = started.data.session.session_id;

    const completed = await waitFor(async () => {
      const response = await teacher('GET', `/api/sessions/${sessionId}`);
      return response.data.session.status === 'completed' ? response.data : null;
    }, { label: 'user-stop auto finalization' });

    assert.equal(completed.session.present_count, 1);
    assert.equal(completed.session.absent_count, 2);
    assert.equal(completed.session.total_students, 3);

    const adminView = await admin('GET', `/api/sessions/${sessionId}`);
    assert.equal(adminView.status, 200);

    const teacherSummary = await teacher('GET', '/api/reports/summary');
    const teacherByUsn = Object.fromEntries(teacherSummary.data.summary.map((row) => [row.usn, row]));
    assert.equal(teacherByUsn.TEST001.percentage, 100);
    assert.equal(teacherByUsn.TEST002.percentage, 0);
    assert.equal(teacherByUsn.TEST003.percentage, 0);

    const adminSummary = await admin('GET', '/api/reports/summary');
    const adminByUsn = Object.fromEntries(adminSummary.data.summary.map((row) => [row.usn, row]));
    assert.equal(adminByUsn.TEST001.total_classes, 2);
    assert.equal(adminByUsn.TEST001.percentage, 100);
    assert.equal(adminByUsn.TEST002.total_classes, 2);
    assert.equal(adminByUsn.TEST002.attended_classes, 1);
    assert.equal(adminByUsn.TEST002.percentage, 50);
    assert.equal(adminByUsn.TEST003.attended_classes, 1);
    assert.equal(adminByUsn.TEST003.percentage, 50);

    const teacherHistory = await teacher('GET', '/api/sessions');
    assert.equal(teacherHistory.data.sessions.length, 1);
    const adminHistory = await admin('GET', '/api/sessions');
    assert.equal(adminHistory.data.sessions.length, 2);
  } finally {
    restoreMode();
  }
});

test('multiple recognized students in the same session are all marked present', async () => {
  const restoreMode = withEnv('FAKE_RECOGNIZER_MODE', 'normal');
  const restoreCount = withEnv('FAKE_RECOGNIZER_COUNT', '2');
  try {
    const started = await admin('POST', '/api/sessions', {
      subject_id: state.subjects.a.subject_id,
      camera_index: 4,
    });
    assert.equal(started.status, 201, JSON.stringify(started.data));
    const sessionId = started.data.session.session_id;

    const data = await waitFor(async () => {
      const response = await admin('GET', `/api/sessions/${sessionId}`);
      return response.data.session.present_count === 2 ? response.data : null;
    }, { label: 'two students recognized in one session' });

    const presentUsns = data.students
      .filter((student) => student.status === 'present')
      .map((student) => student.usn)
      .sort();
    assert.deepEqual(presentUsns, ['TEST001', 'TEST002']);
    assert.equal(data.session.pending_count, 1);

    const stopped = await admin('POST', `/api/sessions/${sessionId}/stop`);
    assert.equal(stopped.status, 200);
    assert.equal(stopped.data.session.status, 'completed');
    assert.equal(stopped.data.session.present_count, 2);
    assert.equal(stopped.data.session.absent_count, 1);
  } finally {
    restoreMode();
    restoreCount();
  }
});

test('crashed sessions become interrupted, can be resumed, and camera-lost sessions require explicit finalization', async () => {
  const restoreMode = withEnv('FAKE_RECOGNIZER_MODE', 'crash');
  withEnv('FAKE_RECOGNIZER_COUNT', '1');
  let crashedId;
  try {
    const started = await admin('POST', '/api/sessions', {
      subject_id: state.subjects.a.subject_id,
      camera_index: 1,
    });
    assert.equal(started.status, 201, JSON.stringify(started.data));
    crashedId = started.data.session.session_id;

    const interrupted = await waitFor(async () => {
      const response = await admin('GET', `/api/sessions/${crashedId}`);
      return response.data.session.status === 'interrupted' ? response.data : null;
    }, { label: 'session interrupted after crash' });

    assert.equal(interrupted.session.present_count, 1);
    assert.equal(interrupted.session.absent_count, 0);
    assert.equal(interrupted.session.pending_count, 2);
    assert.equal(interrupted.session.error_code, 'PROCESS_EXITED');

    const absentRows = await db.query("SELECT COUNT(*) AS c FROM attendance_records WHERE session_id = ? AND status = 'absent'", [crashedId]);
    assert.equal(Number(absentRows[0].c), 0);

    const blockedStart = await admin('POST', '/api/sessions', {
      subject_id: state.subjects.a.subject_id,
      camera_index: 2,
    });
    assert.equal(blockedStart.status, 409);
    assert.equal(blockedStart.data.code, 'SESSION_ALREADY_OPEN');
  } finally {
    restoreMode();
  }

  const restoreNormal = withEnv('FAKE_RECOGNIZER_MODE', 'normal');
  try {
    const resumed = await admin('POST', `/api/sessions/${crashedId}/resume`);
    assert.equal(resumed.status, 200, JSON.stringify(resumed.data));
    assert.equal(resumed.data.session.status, 'active');

    const stopped = await admin('POST', `/api/sessions/${crashedId}/stop`);
    assert.equal(stopped.status, 200, JSON.stringify(stopped.data));
    assert.equal(stopped.data.session.status, 'completed');
    assert.equal(stopped.data.session.present_count, 1);
    assert.equal(stopped.data.session.absent_count, 2);
  } finally {
    restoreNormal();
  }

  const restoreLost = withEnv('FAKE_RECOGNIZER_MODE', 'camera_lost');
  let lostId;
  try {
    const started = await admin('POST', '/api/sessions', {
      subject_id: state.subjects.a.subject_id,
      camera_index: 2,
    });
    assert.equal(started.status, 201, JSON.stringify(started.data));
    lostId = started.data.session.session_id;

    const interrupted = await waitFor(async () => {
      const response = await admin('GET', `/api/sessions/${lostId}`);
      return response.data.session.status === 'interrupted' ? response.data : null;
    }, { label: 'camera lost interruption' });
    assert.equal(interrupted.session.error_code, 'CAMERA_LOST');
    assert.equal(interrupted.session.absent_count, 0);
  } finally {
    restoreLost();
  }

  const finalized = await admin('POST', `/api/sessions/${lostId}/finalize`);
  assert.equal(finalized.status, 200, JSON.stringify(finalized.data));
  assert.equal(finalized.data.session.status, 'completed');
  assert.equal(finalized.data.session.absent_count, 2);
});

test('camera failure is reported, releases the camera lock, and does not finalize a session', async () => {
  const restoreMode = withEnv('FAKE_RECOGNIZER_MODE', 'camera_error');
  try {
    const started = await admin('POST', '/api/sessions', {
      subject_id: state.subjects.a.subject_id,
      camera_index: 3,
    });
    assert.equal(started.status, 422);
    assert.equal(started.data.code, 'CAMERA_UNAVAILABLE');
    assert.match(started.data.error, /Simulated camera failure/i);
  } finally {
    restoreMode();
  }

  await waitFor(() => processManager.getCameraLocks().length === 0, { label: 'camera lock release' });
  const current = await admin('GET', '/api/sessions/current');
  assert.equal(current.status, 200);
  assert.equal(current.data.session, null);

  const failed = await db.query("SELECT status, error_code FROM attendance_sessions WHERE camera_index = 3 ORDER BY session_id DESC LIMIT 1");
  assert.equal(failed[0].status, 'failed');
  assert.equal(failed[0].error_code, 'CAMERA_UNAVAILABLE');
});

test('backend restart marks open sessions interrupted without marking students absent', async () => {
  const inserted = await db.query(
    `INSERT INTO attendance_sessions
       (subject_id, class_id, teacher_id, session_date, started_at, status, camera_index, recognition_token_hash)
     VALUES (?, ?, ?, CURDATE(), NOW(), 'active', 8, ?)`,
    [state.subjects.a.subject_id, state.classes.a.class_id, adminId, 'd'.repeat(64)]
  );
  const sessionId = inserted.insertId;
  await db.query(
    "INSERT INTO attendance_records (session_id, student_id, status, source) VALUES (?, ?, 'present', 'face')",
    [sessionId, state.students.alice.student_id]
  );

  await markOrphanedSessions();
  const response = await admin('GET', `/api/sessions/${sessionId}`);
  assert.equal(response.status, 200);
  assert.equal(response.data.session.status, 'interrupted');
  assert.equal(response.data.session.error_code, 'SERVER_RESTARTED');
  assert.equal(response.data.session.absent_count, 0);
  const deactivate = await admin('DELETE', `/api/students/${state.students.carol.student_id}`);
  assert.equal(deactivate.status, 409);

  const finalized = await admin('POST', `/api/sessions/${sessionId}/finalize`);
  assert.equal(finalized.status, 200);
  assert.equal(finalized.data.session.status, 'completed');
  assert.equal(finalized.data.session.present_count, 1);
  assert.equal(finalized.data.session.absent_count, 2);
});

test('deactivating a student deletes biometrics but preserves attendance history', async () => {
  const before = await db.query('SELECT COUNT(*) AS c FROM attendance_records WHERE student_id = ?', [state.students.carol.student_id]);
  const response = await admin('DELETE', `/api/students/${state.students.carol.student_id}`);
  assert.equal(response.status, 200);

  const after = await db.query('SELECT COUNT(*) AS c FROM attendance_records WHERE student_id = ?', [state.students.carol.student_id]);
  assert.equal(Number(after[0].c), Number(before[0].c));

  const student = await admin('GET', `/api/students/${state.students.carol.student_id}`);
  assert.equal(student.data.student.is_active, false);
  assert.equal(student.data.student.face_registered, false);

  const sessionDetail = await admin('GET', `/api/sessions/${state.session1.session_id}`);
  assert.equal(sessionDetail.data.students.some((row) => row.student_id === state.students.carol.student_id), true);

  const summary = await admin('GET', '/api/reports/summary');
  assert.equal(summary.data.summary.some((row) => row.usn === 'TEST003'), true);
});

test('logout clears the auth cookie', async () => {
  const response = await admin('POST', '/api/auth/logout');
  assert.equal(response.status, 200);
  assert.match(response.setCookie || '', /sa_token=;/);
});
