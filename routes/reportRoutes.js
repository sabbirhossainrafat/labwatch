const express = require('express');
const { all, get, run } = require('../db/database');
const { requireAuth, requireRoles, canManageLab } = require('../middleware/auth');

const router = express.Router();

// List fault reports with optional filters (status, labId, search)
router.get('/', requireAuth, async (req, res) => {
  const { status, labId, search } = req.query;
  const conditions = [];
  const params = [];

  if (status && status !== 'All') {
    conditions.push('fr.status = ?');
    params.push(status);
  }
  if (labId && labId !== 'All') {
    conditions.push('l.id = ?');
    params.push(Number(labId));
  }
  if (search && search.trim()) {
    const q = `%${search.trim()}%`;
    conditions.push('(fr.report_code LIKE ? OR c.pc_code LIKE ? OR l.name LIKE ? OR fr.problem_category LIKE ?)');
    params.push(q, q, q, q);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const rows = await all(
      `SELECT
         fr.*,
         c.pc_code,
         c.seat_label,
         c.status AS computer_status,
         l.id AS lab_id,
         l.code AS lab_code,
         l.name AS lab_name,
         u_rep.full_name AS reporter_name,
         u_rep.role AS reporter_role,
         u_ver.full_name AS verifier_name
       FROM fault_reports fr
       JOIN computers c ON c.id = fr.computer_id
       JOIN laboratories l ON l.id = c.lab_id
       JOIN users u_rep ON u_rep.id = fr.reporter_id
       LEFT JOIN users u_ver ON u_ver.id = fr.verified_by
       ${whereClause}
       ORDER BY
         CASE fr.status
           WHEN 'Pending' THEN 1
           WHEN 'Verified' THEN 2
           WHEN 'Maintenance' THEN 3
           ELSE 4
         END,
         fr.created_at DESC`,
      params
    );

    // Annotate permissions for UI controls
    let assignedLabIds = new Set();
    if (req.session.user.role === 'Lab Assistant') {
      const assigned = await all('SELECT lab_id FROM assistant_labs WHERE user_id = ?', [req.session.user.id]);
      assignedLabIds = new Set(assigned.map((a) => a.lab_id));
    }

    const reports = rows.map((r) => ({
      ...r,
      canManage:
        req.session.user.role === 'Administrator' ||
        (req.session.user.role === 'Lab Assistant' && assignedLabIds.has(r.lab_id))
    }));

    res.json({ reports });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch fault reports.' });
  }
});

// Submit a new fault report (Students, Lab Assistants, Administrators)
router.post('/', requireAuth, async (req, res) => {
  const { computer_id, problem_category, description } = req.body;

  if (!computer_id || !problem_category || !description || !description.trim()) {
    return res.status(400).json({ error: 'Computer, problem category, and description are required.' });
  }

  try {
    const computer = await get('SELECT * FROM computers WHERE id = ?', [computer_id]);
    if (!computer) {
      return res.status(404).json({ error: 'Selected computer was not found.' });
    }

    // Restrict duplicate open reports for the same PC (per Proposal Section 6)
    const openReport = await get(
      `SELECT report_code, status
       FROM fault_reports
       WHERE computer_id = ? AND status IN ('Pending', 'Verified', 'Maintenance')
       LIMIT 1`,
      [computer.id]
    );

    if (openReport) {
      return res.status(409).json({
        error: `An open fault report (${openReport.report_code} - ${openReport.status}) already exists for ${computer.pc_code}.`
      });
    }

    const maxRow = await get('SELECT MAX(id) AS maxId FROM fault_reports');
    const nextNum = 1001 + (maxRow.maxId || 0);
    const reportCode = `R-${nextNum}`;

    const insertRes = await run(
      `INSERT INTO fault_reports (report_code, computer_id, reporter_id, problem_category, description, status)
       VALUES (?, ?, ?, ?, ?, 'Pending')`,
      [reportCode, computer.id, req.session.user.id, problem_category.trim(), description.trim()]
    );

    const prevStatus = computer.status;
    if (prevStatus === 'Working') {
      await run(
        "UPDATE computers SET status = 'Under review', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [computer.id]
      );
      await run(
        `INSERT INTO status_history (computer_id, report_id, previous_status, new_status, changed_by, note)
         VALUES (?, ?, ?, 'Under review', ?, ?)`,
        [computer.id, insertRes.lastID, prevStatus, req.session.user.id, `Fault reported (${reportCode}): ${problem_category.trim()}`]
      );
    }

    res.status(201).json({
      message: `Fault report ${reportCode} submitted successfully.`,
      report_code: reportCode,
      report_id: insertRes.lastID
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to submit fault report.' });
  }
});

// Verify or update repair status of a fault report (Admin or assigned Lab Assistant)
router.patch('/:id/status', requireRoles('Administrator', 'Lab Assistant'), async (req, res) => {
  const { status, resolution_note } = req.body;
  const statusMap = {
    Pending: 'Under review',
    Verified: 'Faulty',
    Maintenance: 'Maintenance',
    Resolved: 'Working',
    Dismissed: 'Working'
  };

  if (!statusMap[status]) {
    return res.status(400).json({ error: 'Invalid report status.' });
  }

  try {
    const report = await get(
      `SELECT fr.*, c.lab_id, c.status AS current_pc_status
       FROM fault_reports fr
       JOIN computers c ON c.id = fr.computer_id
       WHERE fr.id = ?`,
      [req.params.id]
    );

    if (!report) {
      return res.status(404).json({ error: 'Fault report not found.' });
    }

    const allowed = await canManageLab(req.session.user, report.lab_id);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not assigned to manage reports for this laboratory.' });
    }

    await run(
      `UPDATE fault_reports
       SET status = ?,
           resolution_note = ?,
           verified_by = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [status, (resolution_note || '').trim(), req.session.user.id, report.id]
    );

    const newPcStatus = statusMap[status];
    if (report.current_pc_status !== newPcStatus) {
      await run(
        'UPDATE computers SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [newPcStatus, report.computer_id]
      );

      await run(
        `INSERT INTO status_history (computer_id, report_id, previous_status, new_status, changed_by, note)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          report.computer_id,
          report.id,
          report.current_pc_status,
          newPcStatus,
          req.session.user.id,
          resolution_note ? `${report.report_code} -> ${status}: ${resolution_note}` : `${report.report_code} marked as ${status}`
        ]
      );
    }

    res.json({ message: `Report ${report.report_code} updated to ${status}.` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update fault report.' });
  }
});

module.exports = router;