const express = require('express');
const { get, all, verifyPassword } = require('../db/database');

const router = express.Router();

router.get('/me', async (req, res) => {
  if (!req.session || !req.session.user) {
    return res.json({ user: null });
  }
  try {
    const user = await get(
      'SELECT id, full_name, username, role, status FROM users WHERE id = ?',
      [req.session.user.id]
    );
    if (!user || user.status !== 'Active') {
      req.session.destroy(() => {});
      return res.json({ user: null });
    }

    let assignedLabs = [];
    if (user.role === 'Lab Assistant') {
      assignedLabs = await all(
        `SELECT l.id, l.code, l.name
         FROM assistant_labs al
         JOIN laboratories l ON l.id = al.lab_id
         WHERE al.user_id = ?
         ORDER BY l.code`,
        [user.id]
      );
    }

    res.json({ user: { ...user, assignedLabs } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load session user.' });
  }
});

router.post('/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  try {
    const user = await get(
      'SELECT id, full_name, username, password_hash, role, status FROM users WHERE username = ?',
      [username.trim()]
    );

    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    if (user.status !== 'Active') {
      return res.status(403).json({ error: 'This account is inactive. Contact an administrator.' });
    }

    let assignedLabs = [];
    if (user.role === 'Lab Assistant') {
      assignedLabs = await all(
        `SELECT l.id, l.code, l.name
         FROM assistant_labs al
         JOIN laboratories l ON l.id = al.lab_id
         WHERE al.user_id = ?
         ORDER BY l.code`,
        [user.id]
      );
    }

    req.session.user = {
      id: user.id,
      full_name: user.full_name,
      username: user.username,
      role: user.role
    };

    res.json({
      user: {
        id: user.id,
        full_name: user.full_name,
        username: user.username,
        role: user.role,
        status: user.status,
        assignedLabs
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Login failed due to a server error.' });
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      return res.status(500).json({ error: 'Failed to log out.' });
    }
    res.clearCookie('connect.sid');
    res.json({ message: 'Logged out successfully.' });
  });
});

module.exports = router;