const express = require('express');
const { all, get, run } = require('../db/database');
const { requireAuth, requireRoles, canManageLab } = require('../middleware/auth');

const router = express.Router();

// List all laboratories with summary counts
router.get('/', requireAuth, async (req, res) => {
  try {
    const labs = await all(`
      SELECT
        l.id,
        l.code,
        l.name,
        l.room_number,
        l.layout_note,
        COUNT(c.id) AS total_computers,
        SUM(CASE WHEN c.status = 'Working' THEN 1 ELSE 0 END) AS working_count,
        SUM(CASE WHEN c.status = 'Faulty' THEN 1 ELSE 0 END) AS faulty_count,
        SUM(CASE WHEN c.status = 'Under review' THEN 1 ELSE 0 END) AS under_review_count,
        SUM(CASE WHEN c.status = 'Maintenance' THEN 1 ELSE 0 END) AS maintenance_count
      FROM laboratories l
      LEFT JOIN computers c ON c.lab_id = l.id
      GROUP BY l.id
      ORDER BY l.code ASC
    `);
    res.json({ labs });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch laboratories.' });
  }
});

// Get single laboratory seating map & computers
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const lab = await get('SELECT * FROM laboratories WHERE id = ?', [req.params.id]);
    if (!lab) {
      return res.status(404).json({ error: 'Laboratory not found.' });
    }

    const computers = await all(
      `SELECT
         c.*,
         (
           SELECT fr.report_code || ' (' || fr.status || '): ' || fr.problem_category
           FROM fault_reports fr
           WHERE fr.computer_id = c.id
             AND fr.status IN ('Pending', 'Verified', 'Maintenance')
           ORDER BY fr.created_at DESC
           LIMIT 1
         ) AS active_report
       FROM computers c
       WHERE c.lab_id = ?
       ORDER BY c.column_num ASC, c.row_num ASC, c.seat_num ASC`,
      [lab.id]
    );

    const columnsMap = new Map();
    for (const pc of computers) {
      if (!columnsMap.has(pc.column_num)) {
        columnsMap.set(pc.column_num, { column_num: pc.column_num, rows: new Map() });
      }
      const colObj = columnsMap.get(pc.column_num);
      if (!colObj.rows.has(pc.row_num)) {
        colObj.rows.set(pc.row_num, []);
      }
      colObj.rows.get(pc.row_num).push(pc);
    }

    const columns = Array.from(columnsMap.values()).map((col) => ({
      column_num: col.column_num,
      rows: Array.from(col.rows.entries()).map(([row_num, seats]) => ({
        row_num,
        seats
      }))
    }));

    const manageable = await canManageLab(req.session.user, lab.id);

    res.json({
      lab,
      canManage: manageable,
      total_seats: computers.length,
      total_columns: columns.length,
      columns
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch laboratory seating map.' });
  }
});

// Administrator: Create a new laboratory with configurable column/row layout
router.post('/', requireRoles('Administrator'), async (req, res) => {
  const { code, name, room_number, layout_note, columnsConfig } = req.body;
  if (!code || !name || !room_number || !Array.isArray(columnsConfig) || columnsConfig.length === 0) {
    return res.status(400).json({ error: 'Lab code, name, room number, and column configuration are required.' });
  }

  try {
    const cleanCode = code.trim().toUpperCase();
    const existing = await get('SELECT id FROM laboratories WHERE code = ?', [cleanCode]);
    if (existing) {
      return res.status(409).json({ error: 'A laboratory with this code already exists.' });
    }

    const labRes = await run(
      'INSERT INTO laboratories (code, name, room_number, layout_note) VALUES (?, ?, ?, ?)',
      [cleanCode, name.trim(), room_number.trim(), (layout_note || 'Custom seating layout').trim()]
    );

    let seatCount = 0;
    for (const colCfg of columnsConfig) {
      const colNum = Number(colCfg.col);
      const rowSeats = Array.isArray(colCfg.rows) ? colCfg.rows : [];
      for (let r = 1; r <= rowSeats.length; r++) {
        const seatsInRow = Number(rowSeats[r - 1]);
        for (let s = 1; s <= seatsInRow; s++) {
          const seatLabel = `${colNum}${r}${s}`;
          const pcCode = `${cleanCode}-C${colNum}-R${r}-S${s}`;
          await run(
            `INSERT INTO computers (lab_id, pc_code, seat_label, column_num, row_num, seat_num, status)
             VALUES (?, ?, ?, ?, ?, ?, 'Working')`,
            [labRes.lastID, pcCode, seatLabel, colNum, r, s]
          );
          seatCount++;
        }
      }
    }

    res.status(201).json({
      message: `Laboratory ${cleanCode} created with ${seatCount} computers.`,
      labId: labRes.lastID
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create laboratory.' });
  }
});

// Administrator: Manually update/reconfigure an existing room's column & row layout
router.put('/:id/layout', requireRoles('Administrator'), async (req, res) => {
  const labId = Number(req.params.id);
  const { name, room_number, layout_note, columnsConfig } = req.body;

  if (!Array.isArray(columnsConfig) || columnsConfig.length === 0) {
    return res.status(400).json({ error: 'Valid column and row configuration is required.' });
  }

  try {
    const lab = await get('SELECT * FROM laboratories WHERE id = ?', [labId]);
    if (!lab) {
      return res.status(404).json({ error: 'Laboratory not found.' });
    }

    const nextName = name ? name.trim() : lab.name;
    const nextRoom = room_number ? room_number.trim() : lab.room_number;
    const nextNote = layout_note ? layout_note.trim() : lab.layout_note;

    await run(
      'UPDATE laboratories SET name = ?, room_number = ?, layout_note = ? WHERE id = ?',
      [nextName, nextRoom, nextNote, labId]
    );

    const existingPCs = await all('SELECT * FROM computers WHERE lab_id = ?', [labId]);
    const existingMap = new Map();
    for (const pc of existingPCs) {
      existingMap.set(pc.pc_code, pc);
    }

    const keptCodes = new Set();
    let seatCount = 0;

    for (const colCfg of columnsConfig) {
      const colNum = Number(colCfg.col);
      const rowSeats = Array.isArray(colCfg.rows) ? colCfg.rows : [];
      for (let r = 1; r <= rowSeats.length; r++) {
        const seatsInRow = Number(rowSeats[r - 1]);
        for (let s = 1; s <= seatsInRow; s++) {
          const seatLabel = `${colNum}${r}${s}`;
          const pcCode = `${lab.code}-C${colNum}-R${r}-S${s}`;
          keptCodes.add(pcCode);

          if (!existingMap.has(pcCode)) {
            await run(
              `INSERT INTO computers (lab_id, pc_code, seat_label, column_num, row_num, seat_num, status)
               VALUES (?, ?, ?, ?, ?, ?, 'Working')`,
              [labId, pcCode, seatLabel, colNum, r, s]
            );
          } else {
            await run(
              'UPDATE computers SET seat_label = ?, column_num = ?, row_num = ?, seat_num = ? WHERE pc_code = ?',
              [seatLabel, colNum, r, s, pcCode]
            );
          }
          seatCount++;
        }
      }
    }

    for (const pc of existingPCs) {
      if (!keptCodes.has(pc.pc_code)) {
        await run('DELETE FROM status_history WHERE computer_id = ?', [pc.id]);
        await run('DELETE FROM fault_reports WHERE computer_id = ?', [pc.id]);
        await run('DELETE FROM computers WHERE id = ?', [pc.id]);
      }
    }

    res.json({
      message: `${nextName} layout updated (${seatCount} seats configured).`
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update laboratory layout.' });
  }
});

// Direct PC status override by Administrator or assigned Lab Assistant
router.patch('/computers/:computerId/status', requireRoles('Administrator', 'Lab Assistant'), async (req, res) => {
  const { status, note } = req.body;
  const allowed = ['Working', 'Under review', 'Faulty', 'Maintenance'];
  if (!allowed.includes(status)) {
    return res.status(400).json({ error: 'Invalid computer status.' });
  }

  try {
    const computer = await get('SELECT * FROM computers WHERE id = ?', [req.params.computerId]);
    if (!computer) {
      return res.status(404).json({ error: 'Computer not found.' });
    }

    const allowedToManage = await canManageLab(req.session.user, computer.lab_id);
    if (!allowedToManage) {
      return res.status(403).json({ error: 'You are not assigned to this laboratory.' });
    }

    if (computer.status === status) {
      return res.json({ message: 'Status unchanged.', computer });
    }

    await run(
      'UPDATE computers SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [status, computer.id]
    );

    await run(
      `INSERT INTO status_history (computer_id, previous_status, new_status, changed_by, note)
       VALUES (?, ?, ?, ?, ?)`,
      [computer.id, computer.status, status, req.session.user.id, note || 'Manual status update']
    );

    if (status === 'Working') {
      await run(
        `UPDATE fault_reports
         SET status = 'Resolved', verified_by = ?, resolution_note = ?, updated_at = CURRENT_TIMESTAMP
         WHERE computer_id = ? AND status IN ('Pending', 'Verified', 'Maintenance')`,
        [req.session.user.id, note || 'Marked Working by staff', computer.id]
      );
    }

    const updated = await get('SELECT * FROM computers WHERE id = ?', [computer.id]);
    res.json({ message: 'Computer status updated.', computer: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update computer status.' });
  }
});

module.exports = router;
