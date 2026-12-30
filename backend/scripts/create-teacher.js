/**
 * Creates or updates a teacher account.
 *
 * Run npm run create-teacher -- --role admin and follow the prompts.
 */
const readline = require('readline');
const bcrypt = require('bcryptjs');
const { env, requireSecret } = require('../config/env');
const db = require('../config/db');
const { normalizeEmail, requireString, requireEnum } = require('../utils/validate');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i += 1;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => {
    rl.close();
    resolve(answer.trim());
  }));
}

async function main() {
  requireSecret('JWT_SECRET', env.jwtSecret);
  const args = parseArgs(process.argv.slice(2));

  const name = args.name || process.env.TEACHER_NAME || await ask('Full name: ');
  const email = normalizeEmail(args.email || process.env.TEACHER_EMAIL || await ask('Email: '));
  const password = args.password || process.env.TEACHER_PASSWORD || await ask('Password (min 8 chars): ');
  const role = requireEnum(args.role || process.env.TEACHER_ROLE || 'teacher', 'Role', ['teacher', 'admin']);

  requireString(name, 'Full name', { min: 2, max: 100 });
  if (String(password).length < 8) throw new Error('Password must be at least 8 characters.');

  const passwordHash = await bcrypt.hash(password, 12);
  const existing = await db.query('SELECT teacher_id FROM teachers WHERE email = ?', [email]);

  if (existing.length > 0) {
    if (!args.update) {
      throw new Error('A teacher with this email already exists. Add --update to change the password/role.');
    }
    await db.query(
      'UPDATE teachers SET full_name = ?, password_hash = ?, role = ?, is_active = 1 WHERE teacher_id = ?',
      [name.trim(), passwordHash, role, existing[0].teacher_id]
    );
    console.log(`Updated teacher account ${email} (role: ${role}).`);
  } else {
    await db.query(
      'INSERT INTO teachers (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      [name.trim(), email, passwordHash, role]
    );
    console.log(`Created teacher account ${email} (role: ${role}).`);
  }
}

main()
  .catch((error) => {
    console.error('Error:', error.message);
    process.exitCode = 1;
  })
  .finally(() => db.close().catch(() => {}));
