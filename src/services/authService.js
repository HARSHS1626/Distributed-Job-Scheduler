import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool, withTransaction } from '../db.js';
import { config } from '../config.js';
import { badRequest, unauthorized } from '../utils/errors.js';

const sign = (user) =>
  jwt.sign({ sub: user.id, email: user.email }, config.jwtSecret, { expiresIn: '7d' });

export async function register({ email, password, name, orgName }) {
  const hash = await bcrypt.hash(password, 10);
  // User + personal org + membership are created atomically.
  const user = await withTransaction(async (tx) => {
    const { rows: [u] } = await tx.query(
      `INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3)
       RETURNING id, email, name, created_at`,
      [email.toLowerCase(), hash, name],
    );
    const { rows: [org] } = await tx.query(
      `INSERT INTO organizations (name) VALUES ($1) RETURNING id`,
      [orgName || `${name}'s org`],
    );
    await tx.query(
      `INSERT INTO organization_members (org_id, user_id, role) VALUES ($1, $2, 'admin')`,
      [org.id, u.id],
    );
    return u;
  }).catch((err) => {
    if (err.code === '23505') throw badRequest('email already registered');
    throw err;
  });
  return { user, token: sign(user) };
}

export async function login({ email, password }) {
  const { rows: [user] } = await pool.query(
    `SELECT id, email, name, password_hash FROM users WHERE email = $1`,
    [email.toLowerCase()],
  );
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw unauthorized('invalid email or password');
  }
  delete user.password_hash;
  return { user, token: sign(user) };
}

export async function me(userId) {
  const { rows: [user] } = await pool.query(
    `SELECT id, email, name, created_at FROM users WHERE id = $1`, [userId]);
  return user;
}
