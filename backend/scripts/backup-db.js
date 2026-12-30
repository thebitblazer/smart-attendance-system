/**
 * Creates a full logical backup of the smart_attendance database and validates it
 * by restoring the dump into a temporary database and comparing table checksums.
 *
 * Usage: node scripts/backup-db.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const mysql = require('mysql2/promise');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const config = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'smart_attendance',
};

const backupDir = path.join(__dirname, '..', '..', 'database', 'backups');
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const backupFile = path.join(backupDir, `${config.database}_${stamp}.sql`);
const checkDb = `${config.database}_backup_check_${stamp}`;

function run(command, args, env = {}) {
  const result = spawnSync(command, args, {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 0) {
    throw new Error(`${path.basename(command)} failed: ${(result.stderr || result.stdout || '').trim()}`);
  }
  return result.stdout;
}

async function getChecksums(connection, database) {
  const [tables] = await connection.query(
    `SELECT TABLE_NAME FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME`,
    [database]
  );
  const checksums = {};
  for (const { TABLE_NAME: table } of tables) {
    const [rows] = await connection.query(
      `SELECT COUNT(*) AS row_count FROM \`${database}\`.\`${table}\``
    );
    const [checksumRows] = await connection.query(`CHECKSUM TABLE \`${database}\`.\`${table}\``);
    checksums[table] = {
      rows: rows[0].row_count,
      checksum: checksumRows[0].Checksum,
    };
  }
  return checksums;
}

(async () => {
  fs.mkdirSync(backupDir, { recursive: true });
  const env = { MYSQL_PWD: config.password };

  console.log(`Backing up ${config.database} to database/backups/${path.basename(backupFile)} ...`);
  run('mysqldump', [
    `-h${config.host}`,
    `-P${config.port}`,
    `-u${config.user}`,
    '--single-transaction',
    '--routines',
    '--triggers',
    '--events',
    '--set-gtid-purged=OFF',
    '--default-character-set=utf8mb4',
    `--result-file=${backupFile}`,
    config.database,
  ], env);

  const stat = fs.statSync(backupFile);
  if (stat.size < 100) throw new Error('Backup file is unexpectedly small.');
  console.log(`Backup written (${stat.size} bytes).`);

  const admin = await mysql.createConnection({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    multipleStatements: true,
  });

  let created = false;
  try {
    const sourceChecksums = await getChecksums(admin, config.database);
    await admin.query(`CREATE DATABASE \`${checkDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    console.log(`Restoring into temporary database ${checkDb} for validation ...`);
    // Import via stdin so large dumps are not passed through a command line.
    const importResult = spawnSync('mysql', [
      `-h${config.host}`,
      `-P${config.port}`,
      `-u${config.user}`,
      '--default-character-set=utf8mb4',
      checkDb,
    ], {
      env: { ...process.env, ...env },
      input: fs.readFileSync(backupFile),
      windowsHide: true,
    });
    if (importResult.status !== 0) {
      throw new Error(`Restore failed: ${(importResult.stderr || '').toString().trim()}`);
    }

    const restoredChecksums = await getChecksums(admin, checkDb);
    const sourceJson = JSON.stringify(sourceChecksums);
    const restoredJson = JSON.stringify(restoredChecksums);
    if (sourceJson !== restoredJson) {
      console.error('Source checksums:', JSON.stringify(sourceChecksums, null, 2));
      console.error('Restored checksums:', JSON.stringify(restoredChecksums, null, 2));
      throw new Error('Backup validation failed: restored data does not match the source.');
    }

    console.log('Backup validation passed. Table row counts and checksums match:');
    for (const [table, info] of Object.entries(sourceChecksums)) {
      console.log(`  - ${table}: ${info.rows} rows, checksum ${info.checksum}`);
    }
  } finally {
    if (created) await admin.query(`DROP DATABASE IF EXISTS \`${checkDb}\``);
    await admin.end();
  }

  console.log(`Backup ready: ${backupFile}`);
})().catch((error) => {
  console.error('Backup error:', error.message);
  process.exit(1);
});
