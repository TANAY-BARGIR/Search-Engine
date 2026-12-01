import { Router } from 'express';
import {
  authService,
  GUEST_SEARCH_COOKIE,
  SESSION_COOKIE,
  USER_PREFS_COOKIE,
} from '../services/authService.js';

const router = Router();
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function writeAuthCookies(res, token, user) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    path: '/',
    maxAge: SEVEN_DAYS_MS,
    sameSite: 'lax',
  });

  res.cookie(USER_PREFS_COOKIE, `${user.role}:${user.name}`, {
    httpOnly: false,
    path: '/',
    maxAge: SEVEN_DAYS_MS,
    sameSite: 'lax',
  });

  res.clearCookie(GUEST_SEARCH_COOKIE, {
    httpOnly: true,
    path: '/',
    sameSite: 'lax',
  });
}

function toUserMap(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

router.post('/signup', async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    const user = await authService.signup(name, email, password);
    const token = await authService.createSession(user);
    writeAuthCookies(res, token, user);
    return res.json({ user: toUserMap(user) });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    return res.status(500).json({ error: `Signup failed: ${err.message}` });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const user = await authService.login(email, password);
    const token = await authService.createSession(user);
    writeAuthCookies(res, token, user);
    return res.json({ user: toUserMap(user) });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    return res.status(500).json({ error: `Login failed: ${err.message}` });
  }
});

router.post('/logout', async (req, res) => {
  const sessionToken = req.cookies?.[SESSION_COOKIE];
  await authService.invalidateSession(sessionToken);

  res.clearCookie(SESSION_COOKIE, { httpOnly: true, path: '/', sameSite: 'lax' });
  res.clearCookie(USER_PREFS_COOKIE, { httpOnly: false, path: '/', sameSite: 'lax' });

  return res.json({ message: 'Signed out successfully' });
});

router.get('/me', (req, res) => {
  const sessionToken = req.cookies?.[SESSION_COOKIE];
  const guestSearchCountStr = req.cookies?.[GUEST_SEARCH_COOKIE];

  const user = authService.getSession(sessionToken);
  const parsedGuestCount = Number.parseInt(guestSearchCountStr, 10);
  const guestSearchCount = Number.isNaN(parsedGuestCount) ? 0 : parsedGuestCount;

  return res.json({
    authenticated: user !== null,
    user: user ? toUserMap(user) : null,
    guestSearchCount,
  });
});

export default router;
