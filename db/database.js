const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();

const DB_PATH = path.join(__dirname, 'labwatch.db');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

const db = new sqlite3.Database(DB_PATH);

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

function exec(sql) {
  return new Promise((resolve, reject) => {
    db.exec(sql, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

async function initDatabase() {
  const schema = fs.readFileSync(SCHEMA_PATH, 'utf8');
  await exec(schema);

  try {
    await run('ALTER TABLE users ADD COLUMN plain_password TEXT');
    await run("UPDATE users SET plain_password = 'admin123' WHERE username IN ('admin', 'admin2')");
    await run("UPDATE users SET plain_password = 'assistant123' WHERE username = 'assistant'");
    await run("UPDATE users SET plain_password = 'student123' WHERE username IN ('student', 'student2')");
  } catch (e) {
    // Column already exists
  }

  await run(`
    CREATE TABLE IF NOT EXISTS credential_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      requested_username TEXT NOT NULL,
      requested_password TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      reviewed_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  const existingUsers = await get('SELECT COUNT(*) AS count FROM users');
  if (existingUsers.count > 0) return;

  // 1. Seed Users
  const adminRes = await run(
    'INSERT INTO users (full_name, username, password_hash, plain_password, role, status) VALUES (?, ?, ?, ?, ?, ?)',
    ['Administrator', 'admin', hashPassword('admin123'), 'admin123', 'Administrator', 'Active']
  );
  await run(
    'INSERT INTO users (full_name, username, password_hash, plain_password, role, status) VALUES (?, ?, ?, ?, ?, ?)',
    ['New Administrator', 'admin2', hashPassword('admin123'), 'admin123', 'Administrator', 'Active']
  );
  const assistantRes = await run(
    'INSERT INTO users (full_name, username, password_hash, plain_password, role, status) VALUES (?, ?, ?, ?, ?, ?)',
    ['Lab Assistant', 'assistant', hashPassword('assistant123'), 'assistant123', 'Lab Assistant', 'Active']
  );
  const student1Res = await run(
    'INSERT INTO users (full_name, username, password_hash, plain_password, role, status) VALUES (?, ?, ?, ?, ?, ?)',
    ['Student One', 'student', hashPassword('student123'), 'student123', 'Student', 'Active']
  );
  const student2Res = await run(
    'INSERT INTO users (full_name, username, password_hash, plain_password, role, status) VALUES (?, ?, ?, ?, ?, ?)',
    ['Student Two', 'student2', hashPassword('student123'), 'student123', 'Student', 'Active']
  );

  // 2. Seed Laboratories
  const lab301 = await run(
    'INSERT INTO laboratories (code, name, room_number, layout_note) VALUES (?, ?, ?, ?)',
    ['LAB301', 'Computer Lab 301', 'Room 301', 'Irregular seating layout']
  );
  const lab302 = await run(
    'INSERT INTO laboratories (code, name, room_number, layout_note) VALUES (?, ?, ?, ?)',
    ['LAB302', 'Computer Lab 302', 'Room 302', 'Standard 2-column layout']
  );
  const lab303 = await run(
    'INSERT INTO laboratories (code, name, room_number, layout_note) VALUES (?, ?, ?, ?)',
    ['LAB303', 'Computer Lab 303', 'Room 303', 'Irregular seating layout']
  );

  // Assign Lab Assistant to LAB301 & LAB302
  await run('INSERT INTO assistant_labs (user_id, lab_id) VALUES (?, ?)', [assistantRes.lastID, lab301.lastID]);
  await run('INSERT INTO assistant_labs (user_id, lab_id) VALUES (?, ?)', [assistantRes.lastID, lab302.lastID]);

  // Helper to seed irregular column layout
  async function seedComputersForLab(labId, labCode, columnsConfig) {
    for (const colCfg of columnsConfig) {
      for (let r = 1; r <= colCfg.rows.length; r++) {
        const seatsInRow = colCfg.rows[r - 1];
        for (let s = 1; s <= seatsInRow; s++) {
          const seatLabel = `${colCfg.col}${r}${s}`;
          const pcCode = `${labCode}-C${colCfg.col}-R${r}-S${s}`;
          await run(
            `INSERT INTO computers (lab_id, pc_code, seat_label, column_num, row_num, seat_num, status)
             VALUES (?, ?, ?, ?, ?, ?, 'Working')`,
            [labId, pcCode, seatLabel, colCfg.col, r, s]
          );
        }
      }
    }
  }

  // Lab 301: 27 seats (Col 1 = 5x3, Col 2 = 6x2)
  await seedComputersForLab(lab301.lastID, 'LAB301', [
    { col: 1, rows: new Array(5).fill(3) },
    { col: 2, rows: new Array(6).fill(2) }
  ]);

  // Lab 302: 18 seats (Col 1 = 3x3, Col 2 = 3x3)
  await seedComputersForLab(lab302.lastID, 'LAB302', [
    { col: 1, rows: new Array(3).fill(3) },
    { col: 2, rows: new Array(3).fill(3) }
  ]);

  // Lab 303: 17 seats (Col 1 = 3x3, Col 2 = 4x2)
  await seedComputersForLab(lab303.lastID, 'LAB303', [
    { col: 1, rows: new Array(3).fill(3) },
    { col: 2, rows: new Array(4).fill(2) }
  ]);

  // 3. Seed Sample Fault Reports & PC Statuses
  const pc142 = await get('SELECT id FROM computers WHERE pc_code = ?', ['LAB301-C1-R4-S2']);
  const pc121 = await get('SELECT id FROM computers WHERE pc_code = ?', ['LAB301-C1-R2-S1']);
  const pc231 = await get('SELECT id FROM computers WHERE pc_code = ?', ['LAB302-C2-R3-S1']);

  await run('UPDATE computers SET status = ? WHERE id = ?', ['Under review', pc142.id]);
  await run('UPDATE computers SET status = ? WHERE id = ?', ['Faulty', pc121.id]);
  await run('UPDATE computers SET status = ? WHERE id = ?', ['Maintenance', pc231.id]);

  const r1 = await run(
    `INSERT INTO fault_reports (report_code, computer_id, reporter_id, problem_category, description, status)
     VALUES (?, ?, ?, ?, ?, ?)`,
    ['R-1001', pc142.id, student1Res.lastID, 'No display', 'Monitor powers on but shows no HDMI/VGA signal.', 'Pending']
  );

  const r2 = await run(
    `INSERT INTO fault_reports (report_code, computer_id, reporter_id, problem_category, description, status, verified_by, resolution_note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['R-1002', pc231.id, assistantRes.lastID, 'Keyboard issue', 'Multiple keys unresponsive; replacement requested.', 'Maintenance', adminRes.lastID, 'Sent for peripheral replacement.']
  );

  const r3 = await run(
    `INSERT INTO fault_reports (report_code, computer_id, reporter_id, problem_category, description, status, verified_by, resolution_note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['R-1003', pc121.id, student2Res.lastID, 'Network issue', 'Ethernet port has no link light and no internet access.', 'Verified', assistantRes.lastID, 'Verified LAN drop fault.']
  );

  // 4. Seed Status History
  await run(
    `INSERT INTO status_history (computer_id, report_id, previous_status, new_status, changed_by, note)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [pc142.id, r1.lastID, 'Working', 'Under review', student1Res.lastID, 'Fault reported: No display']
  );
  await run(
    `INSERT INTO status_history (computer_id, report_id, previous_status, new_status, changed_by, note)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [pc231.id, r2.lastID, 'Working', 'Maintenance', adminRes.lastID, 'Moved to maintenance for keyboard replacement']
  );
  await run(
    `INSERT INTO status_history (computer_id, report_id, previous_status, new_status, changed_by, note)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [pc121.id, r3.lastID, 'Under review', 'Faulty', assistantRes.lastID, 'Verified network port failure']
  );

  console.log('SQLite database initialized and seeded.');
}

module.exports = {
  db,
  run,
  get,
  all,
  initDatabase,
  hashPassword,
  verifyPassword
};
