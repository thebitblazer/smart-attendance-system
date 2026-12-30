const { env, requireSecret } = require('./config/env');
const db = require('./config/db');
const processManager = require('./services/processManager');
const app = require('./app');

async function markOrphanedSessions() {
  await db.query(
    `UPDATE attendance_sessions
     SET status = 'interrupted', recognition_token_hash = NULL,
         error_code = 'SERVER_RESTARTED',
         error_message = 'Backend restarted while the session was active. Resume or finalize the session.'
     WHERE status IN ('starting', 'active')`
  );
}

async function start() {
  requireSecret('JWT_SECRET', env.jwtSecret);
  requireSecret('ENCODING_ENCRYPTION_KEY', env.encodingKey);
  await db.query('SELECT 1 AS ok');
  await markOrphanedSessions();

  const host = process.env.HOST || '127.0.0.1';
  app.locals.localAccess = env.nodeEnv === 'development' &&
    host === '127.0.0.1' && process.env.LOCAL_ACCESS !== 'false';
  const server = app.listen(env.port, host, () => {
    console.log(`Smart Attendance API listening on http://${host}:${env.port}`);
    console.log(`Database: ${env.dbName} @ ${env.dbHost}:${env.dbPort}`);
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n${signal} received. Stopping recognition processes...`);
    const forceTimer = setTimeout(() => process.exit(1), 12000);
    forceTimer.unref();

    try {
      await processManager.shutdownAllRecognition();
      await db.query(
        `UPDATE attendance_sessions
         SET status = 'interrupted', recognition_token_hash = NULL,
             error_code = 'SERVER_SHUTDOWN',
             error_message = 'Backend stopped while the session was active. Resume or finalize the session.'
         WHERE status IN ('starting', 'active')`
      );
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    } catch (error) {
      console.error('Error during shutdown:', error.message);
    }
    clearTimeout(forceTimer);
    process.exit(0);
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  return server;
}

if (require.main === module) {
  start().catch((error) => {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  });
}

module.exports = { start, markOrphanedSessions };
