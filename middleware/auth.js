const { get } = require('../db/database');

function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }
  next();
}

function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!roles.includes(req.session.user.role)) {
      return res.status(403).json({ error: 'Access denied. Insufficient permissions.' });
    }
    next();
  };
}

async function canManageLab(user, labId) {
  if (!user) return false;
  if (user.role === 'Administrator') return true;
  if (user.role === 'Lab Assistant') {
    const assignment = await get(
      'SELECT 1 AS ok FROM assistant_labs WHERE user_id = ? AND lab_id = ?',
      [user.id, labId]
    );
    return Boolean(assignment);
  }
  return false;
}

module.exports = {
  requireAuth,
  requireRoles,
  canManageLab
};