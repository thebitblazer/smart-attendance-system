/**
 * Adds any missing local configuration keys to backend/.env without printing
 * or overwriting existing secrets.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const envPath = path.join(__dirname, '..', '.env');
const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
const lines = existing.split(/\r?\n/);
const keys = new Set(
  lines
    .filter((line) => /^\s*[^#=\s]+\s*=/.test(line))
    .map((line) => line.split('=')[0].trim())
);

function randomSecret() {
  return crypto.randomBytes(32).toString('hex');
}

const portMatch = existing.match(/^\s*PORT\s*=\s*(\d+)/m);
const port = portMatch ? portMatch[1] : '5000';

const defaults = {
  DB_PORT: '3306',
  HOST: '127.0.0.1',
  JWT_SECRET: randomSecret(),
  ENCODING_ENCRYPTION_KEY: randomSecret(),
  CLIENT_ORIGIN: 'http://localhost:3000',
  INTERNAL_API_URL: `http://127.0.0.1:${port}`,
  PYTHON_EXECUTABLE: process.platform === 'win32' ? 'py' : 'python3',
  PYTHON_ARGS: process.platform === 'win32' ? '-3.10' : '',
  COOKIE_SECURE: 'false',
};

const additions = [];
for (const [key, value] of Object.entries(defaults)) {
  if (!keys.has(key)) additions.push(`${key}=${value}`);
}

if (additions.length > 0) {
  const separator = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(envPath, `${existing}${separator}${additions.join('\n')}\n`, 'utf8');
  console.log(`Added missing keys to backend/.env: ${additions.map((line) => line.split('=')[0]).join(', ')}`);
} else {
  console.log('backend/.env already contains all required keys.');
}
