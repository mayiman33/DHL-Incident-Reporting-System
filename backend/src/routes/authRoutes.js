import { Router } from 'express';
import { readDb } from '../utils/db.js';
import { createToken, verifyPassword } from '../services/authService.js';

const router = Router();

router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const db = readDb();
  const user = db.users.find((item) => item.email === email);

  if (!user || user.active === false || !(await verifyPassword(password, user.password))) {
    return res.status(401).json({ message: 'Invalid email or password.' });
  }

  const token = createToken(user);
  return res.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      active: user.active !== false
    }
  });
});

export default router;
