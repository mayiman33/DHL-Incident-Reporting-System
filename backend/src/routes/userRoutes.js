import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, authorize } from '../middleware/auth.js';
import { readDb, writeDb } from '../utils/db.js';

const router = Router();

function publicUser(user) {
  const { password, ...safe } = user;
  return { ...safe, active: user.active !== false };
}

function createTemporaryPassword() {
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `Temp${suffix}!`;
}

router.get('/me', authenticate, (req, res) => {
  const db = readDb();
  const user = db.users.find((item) => item.id === req.user.id);
  if (!user) return res.status(404).json({ message: 'User not found.' });
  res.json(publicUser(user));
});

router.get('/', authenticate, authorize('manager'), (req, res) => {
  const { role } = req.query;
  const db = readDb();
  let users = db.users;
  if (role) users = users.filter((user) => user.role === role);
  res.json(users.map(publicUser));
});

router.post('/', authenticate, authorize('manager'), (req, res) => {
  const { name, email, role } = req.body;
  if (!name || !email || !role) {
    return res.status(400).json({ message: 'Name, email, and role are required.' });
  }

  const allowedRoles = ['agent', 'reviewer', 'manager', 'bot'];
  if (!allowedRoles.includes(role)) {
    return res.status(400).json({ message: 'Invalid role.' });
  }

  const db = readDb();
  const exists = db.users.some((user) => user.email.toLowerCase() === String(email).toLowerCase());
  if (exists) return res.status(409).json({ message: 'A user with this email already exists.' });

  const tempPassword = req.body.password || createTemporaryPassword();
  const user = {
    id: `u_${uuidv4().replace(/-/g, '').slice(0, 8)}`,
    name,
    email,
    role,
    password: tempPassword,
    active: true,
    createdAt: new Date().toISOString()
  };

  db.users.push(user);
  writeDb(db);
  res.status(201).json({ user: publicUser(user), tempPassword });
});

router.put('/:id', authenticate, authorize('manager'), (req, res) => {
  const db = readDb();
  const user = db.users.find((item) => item.id === req.params.id);
  if (!user) return res.status(404).json({ message: 'User not found.' });

  const { name, email, role, password, active } = req.body;
  if (role && !['agent', 'reviewer', 'manager', 'bot'].includes(role)) {
    return res.status(400).json({ message: 'Invalid role.' });
  }

  if (email) {
    const duplicate = db.users.find((item) => item.id !== user.id && item.email.toLowerCase() === String(email).toLowerCase());
    if (duplicate) return res.status(409).json({ message: 'Another user already uses this email.' });
  }

  user.name = name ?? user.name;
  user.email = email ?? user.email;
  user.role = role ?? user.role;
  if (typeof active === 'boolean') user.active = active;
  if (password) user.password = password;
  writeDb(db);
  res.json(publicUser(user));
});

router.delete('/:id', authenticate, authorize('manager'), (req, res) => {
  if (req.params.id === req.user.id) {
    return res.status(400).json({ message: 'You cannot delete your own account.' });
  }
  const db = readDb();
  const index = db.users.findIndex((item) => item.id === req.params.id);
  if (index === -1) return res.status(404).json({ message: 'User not found.' });
  db.users.splice(index, 1);
  writeDb(db);
  res.status(204).send();
});

export default router;
