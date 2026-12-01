const express = require('express');
const { all } = require('../db/database');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, async (req, res) => {
  const { labId } = req.query;
  const params = [];
  let where = '';

  if (labId && labId !== 'All') {
    where = 'WHERE l.id = ?';
    params.push(Number(labId));
  }

  try {
    const history = await all(
      `SELECT
         sh.*,
         c.pc_code,
         c.seat_label,
         l.code AS lab_code,
         l.name AS lab_name,
         u.full_name AS changed_by_name,
         u.role AS changed_by_role,
         fr.report_code
       FROM status_history sh
       JOIN computers c ON c.id = sh.computer_id
       JOIN laboratories l ON l.id = c.lab_id
       JOIN users u ON u.id = sh.changed_by
       LEFT JOIN fault_reports fr ON fr.id = sh.report_id
       ${where}
       ORDER BY sh.changed_at DESC, sh.id DESC
       LIMIT 100`,
      params
    );

    res.json({ history });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load status history.' });
  }
});

module.exports = router;