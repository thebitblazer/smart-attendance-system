const mysql = require('mysql2/promise');
const { env } = require('./env');

const pool = mysql.createPool({
  host: env.dbHost,
  port: env.dbPort,
  user: env.dbUser,
  password: env.dbPassword,
  database: env.dbName,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  dateStrings: true,
  decimalNumbers: true,
  charset: 'utf8mb4',
});

/** Run a parameterized query and return rows (SELECT) or the result header (write). */
async function query(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

/** Run several queries atomically. The callback receives a transaction-scoped query function. */
async function withTransaction(callback) {
  const connection = await pool.getConnection();
  const tx = {
    query: async (sql, params = []) => {
      const [rows] = await connection.query(sql, params);
      return rows;
    },
  };

  try {
    await connection.beginTransaction();
    const result = await callback(tx);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function close() {
  await pool.end();
}

module.exports = { pool, query, withTransaction, close };
