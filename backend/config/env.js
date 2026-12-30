const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 5000),
  dbHost: process.env.DB_HOST || 'localhost',
  dbPort: Number(process.env.DB_PORT || 3306),
  dbUser: process.env.DB_USER || 'root',
  dbPassword: process.env.DB_PASSWORD || '',
  dbName: process.env.DB_NAME || 'smart_attendance',
  jwtSecret: process.env.JWT_SECRET || '',
  encodingKey: process.env.ENCODING_ENCRYPTION_KEY || '',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:3000',
  internalApiUrl: process.env.INTERNAL_API_URL || `http://127.0.0.1:${process.env.PORT || 5000}`,
  pythonExecutable: process.env.PYTHON_EXECUTABLE || (process.platform === 'win32' ? 'py' : 'python3'),
  pythonArgs: process.env.PYTHON_ARGS !== undefined
    ? process.env.PYTHON_ARGS
    : (process.platform === 'win32' ? '-3.10' : ''),
  recognitionScript: process.env.RECOGNITION_SCRIPT || '',
  registrationScript: process.env.REGISTRATION_SCRIPT || '',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
};

function requireSecret(name, value) {
  if (!value || value.length < 32) {
    throw new Error(`${name} is missing or too short. Run "node scripts/setup-env.js" in backend/.`);
  }
  return value;
}

module.exports = { env, requireSecret };
