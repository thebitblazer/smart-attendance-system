const { badRequest } = require('./httpError');

function has(body, key) {
  return Object.prototype.hasOwnProperty.call(body || {}, key);
}

function requireString(value, field, options = {}) {
  const { min = 1, max = 255, pattern, label = field } = options;
  if (typeof value !== 'string') throw badRequest(`${label} is required`);
  const trimmed = value.trim();
  if (trimmed.length < min) throw badRequest(`${label} must be at least ${min} character(s)`);
  if (trimmed.length > max) throw badRequest(`${label} must be at most ${max} characters`);
  if (pattern && !pattern.test(trimmed)) throw badRequest(`${label} has an invalid format`);
  return trimmed;
}

function optionalString(value, field, options = {}) {
  if (value === undefined || value === null || value === '') return null;
  return requireString(value, field, options);
}

function requireInt(value, field, options = {}) {
  const { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER, label = field } = options;
  const number = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(number)) throw badRequest(`${label} must be a whole number`);
  if (number < min || number > max) throw badRequest(`${label} must be between ${min} and ${max}`);
  return number;
}

function optionalInt(value, field, options = {}) {
  if (value === undefined || value === null || value === '') return null;
  return requireInt(value, field, options);
}

function requireNumber(value, field, options = {}) {
  const { min = -Infinity, max = Infinity, label = field } = options;
  const number = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(number)) throw badRequest(`${label} must be a number`);
  if (number < min || number > max) throw badRequest(`${label} must be between ${min} and ${max}`);
  return number;
}

function requireBoolean(value, field, label = field) {
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  throw badRequest(`${label} must be true or false`);
}

function requireEnum(value, field, allowed, label = field) {
  if (!allowed.includes(value)) throw badRequest(`${label} must be one of: ${allowed.join(', ')}`);
  return value;
}

function parseId(value, label = 'id') {
  return requireInt(value, label, { min: 1, max: 4294967295, label });
}

function isEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function normalizeEmail(value) {
  const email = requireString(value, 'Email', { max: 150, label: 'Email' }).toLowerCase();
  if (!isEmail(email)) throw badRequest('Enter a valid email address');
  return email;
}

function normalizeUsn(value) {
  return requireString(value, 'USN', {
    min: 2,
    max: 20,
    pattern: /^[A-Za-z0-9-]+$/,
    label: 'USN',
  }).toUpperCase();
}

function normalizeSection(value) {
  return requireString(value, 'Section', {
    min: 1,
    max: 10,
    pattern: /^[A-Za-z0-9-]+$/,
    label: 'Section',
  }).toUpperCase();
}

function normalizeCode(value, label) {
  return requireString(value, label, {
    min: 2,
    max: 20,
    pattern: /^[A-Za-z0-9-]+$/,
    label,
  }).toUpperCase();
}

module.exports = {
  has,
  requireString,
  optionalString,
  requireInt,
  optionalInt,
  requireNumber,
  requireBoolean,
  requireEnum,
  parseId,
  isEmail,
  normalizeEmail,
  normalizeUsn,
  normalizeSection,
  normalizeCode,
};
