import { pool } from '../db.js';
import { notFound, forbidden } from '../utils/errors.js';

// --- authorization helpers -------------------------------------------------
// Membership checks walk the ownership chain: user -> org -> project -> queue.

export async function assertOrgMember(userId, orgId) {
  const { rows } = await pool.query(
    `SELECT 1 FROM organization_members WHERE user_id = $1 AND org_id = $2`,
    [userId, orgId]);
  if (!rows.length) throw forbidden('not a member of this organization');
}

export async function assertProjectAccess(userId, projectId) {
  const { rows: [p] } = await pool.query(
    `SELECT p.id, p.org_id FROM projects p
     JOIN organization_members m ON m.org_id = p.org_id AND m.user_id = $1
     WHERE p.id = $2`, [userId, projectId]);
  if (!p) throw notFound('project');
  return p;
}

export async function assertQueueAccess(userId, queueId) {
  const { rows: [q] } = await pool.query(
    `SELECT q.* FROM queues q
     JOIN projects p ON p.id = q.project_id
     JOIN organization_members m ON m.org_id = p.org_id AND m.user_id = $1
     WHERE q.id = $2`, [userId, queueId]);
  if (!q) throw notFound('queue');
  return q;
}

// --- orgs & projects --------------------------------------------------------

export async function listOrgs(userId) {
  const { rows } = await pool.query(
    `SELECT o.id, o.name, m.role, o.created_at
     FROM organizations o JOIN organization_members m ON m.org_id = o.id
     WHERE m.user_id = $1 ORDER BY o.created_at`, [userId]);
  return rows;
}

export async function createProject(userId, orgId, name) {
  await assertOrgMember(userId, orgId);
  const { rows: [p] } = await pool.query(
    `INSERT INTO projects (org_id, name) VALUES ($1, $2) RETURNING *`,
    [orgId, name]);
  return p;
}

export async function listProjects(userId) {
  const { rows } = await pool.query(
    `SELECT p.*, o.name AS org_name,
       (SELECT count(*) FROM queues q WHERE q.project_id = p.id)::int AS queue_count
     FROM projects p
     JOIN organization_members m ON m.org_id = p.org_id AND m.user_id = $1
     JOIN organizations o ON o.id = p.org_id
     ORDER BY p.created_at`, [userId]);
  return rows;
}

export async function deleteProject(userId, projectId) {
  await assertProjectAccess(userId, projectId);
  await pool.query(`DELETE FROM projects WHERE id = $1`, [projectId]); // cascades
}
