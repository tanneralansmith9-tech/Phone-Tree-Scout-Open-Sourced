/**
 * services/db.js
 * Database connection, schema initialization, and query helpers.
 */

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

/**
 * Initialize all tables.
 * Called once on server startup.
 */
async function initDB() {
  const client = await pool.connect();
  try {
    await client.query(`
      -- Call state: replaces in-memory callStore for persistence
      CREATE TABLE IF NOT EXISTS call_state (
        call_sid VARCHAR(100) PRIMARY KEY,
        company_id VARCHAR(100),
        company_name VARCHAR(255),
        to_number VARCHAR(50),
        source VARCHAR(20) DEFAULT 'scout',
        transcript TEXT DEFAULT '',
        status VARCHAR(50) DEFAULT 'initiated',
        result TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      -- Retry queue: replaces in-memory retry queue
      CREATE TABLE IF NOT EXISTS retry_queue (
        id SERIAL PRIMARY KEY,
        company_id VARCHAR(100) NOT NULL,
        company_name VARCHAR(255),
        phone VARCHAR(50),
        reason VARCHAR(100),
        retry_count INTEGER DEFAULT 0,
        max_retries INTEGER DEFAULT 3,
        next_retry TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    console.log('[DB] Tables initialized');
  } finally {
    client.release();
  }
}

// ── Call state helpers ────────────────────────────────────────────────────────

async function saveCallState(callSid, meta) {
  await pool.query(
    `INSERT INTO call_state (call_sid, company_id, company_name, to_number, source, status)
     VALUES ($1, $2, $3, $4, $5, 'initiated')
     ON CONFLICT (call_sid) DO UPDATE SET status = 'initiated', updated_at = NOW()`,
    [callSid, meta.companyId, meta.companyName, meta.toNumber, meta.source || 'scout']
  );
}

async function updateCallTranscript(callSid, transcript) {
  await pool.query(
    'UPDATE call_state SET transcript = $2, updated_at = NOW() WHERE call_sid = $1',
    [callSid, transcript]
  );
}

async function updateCallResult(callSid, status, result) {
  await pool.query(
    'UPDATE call_state SET status = $2, result = $3, updated_at = NOW() WHERE call_sid = $1',
    [callSid, status, result]
  );
}

async function getCallState(callSid) {
  const res = await pool.query('SELECT * FROM call_state WHERE call_sid = $1', [callSid]);
  return res.rows[0] || null;
}

// ── Retry queue helpers ───────────────────────────────────────────────────────

async function addRetry(companyId, companyName, phone, reason) {
  await pool.query(
    `INSERT INTO retry_queue (company_id, company_name, phone, reason, next_retry)
     VALUES ($1, $2, $3, $4, NOW() + INTERVAL '15 minutes')`,
    [companyId, companyName, phone, reason]
  );
}

async function getRetrysDue() {
  const res = await pool.query(
    `SELECT * FROM retry_queue WHERE next_retry <= NOW() AND retry_count < max_retries`
  );
  return res.rows;
}

async function incrementRetry(id) {
  await pool.query(
    `UPDATE retry_queue SET retry_count = retry_count + 1, next_retry = NOW() + INTERVAL '15 minutes' WHERE id = $1`,
    [id]
  );
}

async function deleteRetry(id) {
  await pool.query('DELETE FROM retry_queue WHERE id = $1', [id]);
}

module.exports = {
  pool,
  initDB,
  // Call state
  saveCallState,
  updateCallTranscript,
  updateCallResult,
  getCallState,
  // Retry queue
  addRetry,
  getRetrysDue,
  incrementRetry,
  deleteRetry,
};
