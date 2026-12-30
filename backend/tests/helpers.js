const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

// Must be set before backend modules load their config.
const TEST_DB = 'smart_attendance_test_' + require('crypto').randomBytes(8).toString('hex');
process.env.DB_NAME = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECURE = 'false';

const { env } = require('../config/env');
const db = require('../config/db');
const processManager = require('../services/processManager');

const ADMIN = { email: 'admin@test.local', password: require('crypto').randomBytes(18).toString('hex') };
const TEACHER = { email: 'teacher@test.local', password: require('crypto').randomBytes(18).toString('hex') };

let created = false;

async function resetTestDatabase() {
  if (env.dbName !== TEST_DB) throw new Error(`Tests must only run against ${TEST_DB}`);
  const admin = await mysql.createConnection({
    host: env.dbHost,
    port: env.dbPort,
    user: env.dbUser,
    password: env.dbPassword,
  });
  try {
    await admin.query(`CREATE DATABASE \`${TEST_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
  } finally {
    await admin.end();
  }

  const runner = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'migrate.js')], {
    env: { ...process.env, DB_NAME: TEST_DB },
    encoding: 'utf8',
  });
  if (runner.status !== 0) {
    throw new Error(`Test migration failed: ${runner.stderr || runner.stdout}`);
  }

  const adminHash = bcrypt.hashSync(ADMIN.password, 10);
  const teacherHash = bcrypt.hashSync(TEACHER.password, 10);
  await db.query(
    "INSERT INTO teachers (full_name, email, password_hash, role) VALUES (?, ?, ?, 'admin')",
    ['Test Admin', ADMIN.email, adminHash]
  );
  await db.query(
    "INSERT INTO teachers (full_name, email, password_hash, role) VALUES (?, ?, ?, 'teacher')",
    ['Test Teacher', TEACHER.email, teacherHash]
  );
}

async function cleanupTestDatabase() {
  if (created && env.dbName === TEST_DB) {
    await db.query(`DROP DATABASE \`${TEST_DB}\``);
    created = false;
  }
}

function setFakeScripts() {
  env.recognitionScript = path.join(__dirname, 'fixtures', 'fake_recognizer.py');
  env.registrationScript = path.join(__dirname, 'fixtures', 'fake_register.py');
  env.pythonExecutable = process.platform === 'win32' ? 'py' : 'python3';
  env.pythonArgs = process.platform === 'win32' ? '-3.10' : '';
}

async function startTestServer(app) {
  setFakeScripts();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  env.internalApiUrl = baseUrl;
  return { server, baseUrl };
}

async function request(baseUrl, method, urlPath, { cookie, body, headers = {}, raw = false } = {}) {
  const finalHeaders = { ...headers };
  if (cookie) finalHeaders.Cookie = cookie;
  if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';

  const response = await fetch(baseUrl + urlPath, {
    method,
    headers: finalHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = response.headers.get('set-cookie');
  const text = await response.text();
  let data = text;
  if (!raw) {
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
  }
  return { status: response.status, headers: response.headers, data, text, setCookie };
}

function cookieFrom(response) {
  if (!response.setCookie) return null;
  return response.setCookie.split(';')[0];
}

async function login(baseUrl, email, password) {
  const response = await request(baseUrl, 'POST', '/api/auth/login', { body: { email, password } });
  if (response.status !== 200) throw new Error(`Login failed for ${email}: ${JSON.stringify(response.data)}`);
  return cookieFrom(response);
}

async function waitFor(check, { timeoutMs = 8000, intervalMs = 60, label = 'condition' } = {}) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

function withEnv(key, value) {
  const previous = process.env[key];
  process.env[key] = value;
  return () => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  };
}

module.exports = {
  TEST_DB,
  ADMIN,
  TEACHER,
  env,
  db,
  processManager,
  resetTestDatabase,
  cleanupTestDatabase,
  startTestServer,
  request,
  cookieFrom,
  login,
  waitFor,
  withEnv,
};
