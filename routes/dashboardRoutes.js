const express = require('express');
const { all, get } = require('../db/database');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, async (req, res) => {
  try {
    const summary = await get(`
      SELECT
        (SELECT COUNT(*) FROM laboratories) AS total_labs,
        COUNT(*) AS total_computers,
        SUM(CASE WHEN status = 'Working' THEN 1 ELSE 0 END) AS working_count,
        SUM(CASE WHEN status = 'Faulty' THEN 1 ELSE 0 END) AS faulty_count,
        SUM(CASE WHEN status = 'Under review' THEN 1 ELSE 0 END) AS under_review_count,
        SUM(CASE WHEN status = 'Maintenance' THEN 1 ELSE 0 END) AS maintenance_count
      FROM computers
    `);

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

    const openReportsCount = await get(`
      SELECT COUNT(*) AS count
      FROM fault_reports
      WHERE status IN ('Pending', 'Verified', 'Maintenance')
    `);

    res.json({
      summary: {
        total_labs: summary.total_labs || 0,
        total_computers: summary.total_computers || 0,
        working_count: summary.working_count || 0,
        faulty_count: summary.faulty_count || 0,
        under_review_count: summary.under_review_count || 0,
        maintenance_count: summary.maintenance_count || 0,
        open_reports: openReportsCount.count || 0
      },
      labs
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load dashboard overview.' });
  }
});

module.exports = router;