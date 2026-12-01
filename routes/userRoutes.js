const express = require('express');
const { all, get, run, hashPassword } = require('../db/database');
const { requireAuth, requireRoles } = require('../middleware/auth');

const router = express.Router();

// Student: Submit username & password change request (requires Admin verification)
router.post('/credential-request', requireRoles('Student'), async (req, res) => {
  const { requested_username, requested_password } = req.body;
  if (!requested_username || !requested_password) {
    return res.status(400).json({ error: 'New username and new password are required.' });
  }

  const cleanUsername = requested_username.trim().toLowerCase();
  if (cleanUsername.length < 3) {
    return res.status(400).json({ error: 'Username must be at least 3 characters.' });
  }
  if (requested_password.length < 4) {
    return res.status(400).json({ error: 'Password must be at least 4 characters.' });
  }

  try {
    const existingUser = await get(
      'SELECT id FROM users WHERE username = ? AND id != ?',
      [cleanUsername, req.session.user.id]
    );
    if (existingUser) {
      return res.status(409).json({ error: 'That username is already taken by another user.' });
    }

    const pendingReq = await get(
      "SELECT id FROM credential_requests WHERE user_id = ? AND status = 'Pending'",
      [req.session.user.id]
    );
    if (pendingReq) {
      await run(
        'UPDATE credential_requests SET requested_username = ?, requested_password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [cleanUsername, requested_password, pendingReq.id]
      );
      return res.json({ message: 'Your pending verification request has been updated.' });
    }

    await run(
      'INSERT INTO credential_requests (user_id, requested_username, requested_password, status) VALUES (?, ?, ?, ?)',
      [req.session.user.id, cleanUsername, requested_password, 'Pending']
    );

    res.status(201).json({
      message: 'Change request submitted! Waiting for Administrator verification.'
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to submit credential change request.' });
  }
});

// Student: View own credential change request history
router.get('/my-credential-requests', requireRoles('Student'), async (req, res) => {
  try {
    const requests = await all(
      'SELECT id, requested_username, requested_password, status, created_at FROM credential_requests WHERE user_id = ? ORDER BY id DESC',
      [req.session.user.id]
    );
    res.json({ requests });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load requests.' });
  }
});

// All routes below require Administrator role
router.use(requireRoles('Administrator'));

// Administrator: List all student credential change requests
router.get('/credential-requests', async (req, res) => {
  try {
    const requests = await all(`
      SELECT
        cr.id,
        cr.user_id,
        u.full_name,
        u.username AS current_username,
        cr.requested_username,
        cr.requested_password,
        cr.status,
        cr.created_at
      FROM credential_requests cr
      JOIN users u ON u.id = cr.user_id
      ORDER BY CASE WHEN cr.status = 'Pending' THEN 0 ELSE 1 END, cr.id DESC
    `);
    res.json({ requests });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch credential requests.' });
  }
});

// Administrator: Verify/Approve or Reject a student credential change request
router.patch('/credential-requests/:id', async (req, res) => {
  const { action } = req.body;
  const reqId = Number(req.params.id);

  if (!['Approve', 'Reject'].includes(action)) {
    return res.status(400).json({ error: 'Invalid verification action.' });
  }

  try {
    const credReq = await get('SELECT * FROM credential_requests WHERE id = ?', [reqId]);
    if (!credReq) {
      return res.status(404).json({ error: 'Request not found.' });
    }
    if (credReq.status !== 'Pending') {
      return res.status(400).json({ error: 'This request has already been processed.' });
    }

    if (action === 'Approve') {
      const conflict = await get(
        'SELECT id FROM users WHERE username = ? AND id != ?',
        [credReq.requested_username, credReq.user_id]
      );
      if (conflict) {
        return res.status(409).json({ error: 'Requested username is now taken by another account.' });
      }

      await run(
        'UPDATE users SET username = ?, password_hash = ?, plain_password = ? WHERE id = ?',
        [
          credReq.requested_username,
          hashPassword(credReq.requested_password),
          credReq.requested_password,
          credReq.user_id
        ]
      );

      await run(
        "UPDATE credential_requests SET status = 'Approved', reviewed_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [req.session.user.id, reqId]
      );

      return res.json({ message: 'Credential change verified and applied.' });
    } else {
      await run(
        "UPDATE credential_requests SET status = 'Rejected', reviewed_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [req.session.user.id, reqId]
      );
      return res.json({ message: 'Credential change request rejected.' });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to process verification.' });
  }
});

router.get('/', async (req, res) => {
  try {
    const users = await all(
      'SELECT id, full_name, username, plain_password, role, status, created_at FROM users ORDER BY id ASC'
    );

    const assignments = await all(`
      SELECT al.user_id, l.id AS lab_id, l.code, l.name
      FROM assistant_labs al
      JOIN laboratories l ON l.id = al.lab_id
      ORDER BY l.code ASC
    `);

    const assignMap = new Map();
    for (const a of assignments) {
      if (!assignMap.has(a.user_id)) assignMap.set(a.user_id, []);
      assignMap.get(a.user_id).push({ id: a.lab_id, code: a.code, name: a.name });
    }

    const enriched = users.map((u) => ({
      ...u,
      assignedLabs: assignMap.get(u.id) || []
    }));

    res.json({ users: enriched });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch users.' });
  }
});

router.post('/', async (req, res) => {
  const { full_name, username, password, role, labIds } = req.body;
  const allowedRoles = ['Administrator', 'Lab Assistant', 'Student'];

  if (!full_name || !username || !password || !allowedRoles.includes(role)) {
    return res.status(400).json({ error: 'Full name, username, password, and valid role are required.' });
  }

  if (password.length < 4) {
    return res.status(400).json({ error: 'Password must be at least 4 characters.' });
  }

  try {
    const cleanUsername = username.trim().toLowerCase();
    const existing = await get('SELECT id FROM users WHERE username = ?', [cleanUsername]);
    if (existing) {
      return res.status(409).json({ error: 'Username already exists.' });
    }

    const result = await run(
      'INSERT INTO users (full_name, username, password_hash, plain_password, role, status) VALUES (?, ?, ?, ?, ?, ?)',
      [full_name.trim(), cleanUsername, hashPassword(password), password, role, 'Active']
    );

    if (role === 'Lab Assistant' && Array.isArray(labIds) && labIds.length > 0) {
      for (const labId of labIds) {
        await run('INSERT OR IGNORE INTO assistant_labs (user_id, lab_id) VALUES (?, ?)', [
          result.lastID,
          Number(labId)
        ]);
      }
    }

    res.status(201).json({ message: `${role} account "${cleanUsername}" created successfully.` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create user.' });
  }
});

router.patch('/:id', async (req, res) => {
  const { status, labIds, role } = req.body;
  const userId = Number(req.params.id);

  try {
    const user = await get('SELECT * FROM users WHERE id = ?', [userId]);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    if (userId === req.session.user.id && status === 'Inactive') {
      return res.status(400).json({ error: 'You cannot deactivate your own active administrator account.' });
    }

    const nextStatus = status && ['Active', 'Inactive'].includes(status) ? status : user.status;
    const nextRole = role && ['Administrator', 'Lab Assistant', 'Student'].includes(role) ? role : user.role;

    await run('UPDATE users SET status = ?, role = ? WHERE id = ?', [nextStatus, nextRole, userId]);

    if (Array.isArray(labIds)) {
      await run('DELETE FROM assistant_labs WHERE user_id = ?', [userId]);
      if (nextRole === 'Lab Assistant') {
        for (const lid of labIds) {
          await run('INSERT OR IGNORE INTO assistant_labs (user_id, lab_id) VALUES (?, ?)', [
            userId,
            Number(lid)
          ]);
        }
      }
    }

    res.json({ message: 'User updated successfully.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update user.' });
  }
});

module.exports = router;
