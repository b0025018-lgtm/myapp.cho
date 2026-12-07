import { Hono } from 'hono';
import type { RoleSkill, StaffDto, StaffRow } from '@choshux/shared';
import type { AppEnv } from '../types.js';
import { authenticateManager, requireManagerAuth } from '../middleware/auth.js';
import { generateSecureToken, normalizeRoleSkills } from '../utils/validators.js';

export const staffRoutes = new Hono<AppEnv>();

function formatStaffRow(
  row: Omit<StaffRow, 'access_token'> & { access_token?: string },
  includeToken = false,
): StaffDto & { access_token?: string } {
  const dto: StaffDto & { access_token?: string } = {
    staff_id: row.staff_id,
    store_id: row.store_id,
    display_name: row.display_name,
    role_skills: JSON.parse(row.role_skills_json) as RoleSkill[],
    hourly_wage: row.hourly_wage,
    max_hours_per_week: row.max_hours_per_week,
    is_dependent: Boolean(row.is_dependent),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (includeToken && row.access_token) {
    dto.access_token = row.access_token;
  }
  return dto;
}

staffRoutes.get('/stores/:storeId/staff', async (c) => {
  const storeId = c.req.param('storeId');
  const includeTokens = c.req.query('include_tokens') === 'true';

  if (includeTokens) {
    const auth = await authenticateManager(c);
    if (!auth.ok) {
      return c.json({ error: auth.error, message: auth.message }, auth.status);
    }
  }

  const columns = includeTokens
    ? 'staff_id, store_id, display_name, access_token, role_skills_json, hourly_wage, max_hours_per_week, is_dependent, created_at, updated_at'
    : 'staff_id, store_id, display_name, role_skills_json, hourly_wage, max_hours_per_week, is_dependent, created_at, updated_at';

  const { results } = await c.env.DB.prepare(
    `SELECT ${columns} FROM staff WHERE store_id = ? ORDER BY staff_id ASC`,
  )
    .bind(storeId)
    .all<StaffRow>();

  return c.json({
    staff: results.map((row) => formatStaffRow(row, includeTokens)),
  });
});

staffRoutes.get('/stores/:storeId/staff/:staffId', async (c) => {
  const storeId = c.req.param('storeId');
  const staffId = c.req.param('staffId');
  const includeToken = c.req.query('include_tokens') === 'true';

  if (includeToken) {
    const auth = await authenticateManager(c);
    if (!auth.ok) {
      return c.json({ error: auth.error, message: auth.message }, auth.status);
    }
  }

  const row = await c.env.DB.prepare(
    'SELECT * FROM staff WHERE store_id = ? AND staff_id = ? LIMIT 1',
  )
    .bind(storeId, staffId)
    .first<StaffRow>();

  if (!row) {
    return c.json({ error: 'Staff not found', message: '指定されたスタッフが見つかりません。' }, 404);
  }

  return c.json(formatStaffRow(row, includeToken));
});

staffRoutes.post('/stores/:storeId/staff', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');

  const store = await c.env.DB.prepare('SELECT store_id FROM stores WHERE store_id = ?')
    .bind(storeId)
    .first<{ store_id: string }>();
  if (!store) {
    return c.json({ error: 'Store not found', message: '指定された店舗が存在しません。' }, 404);
  }

  const body = await c.req.json<{
    staff_id?: string;
    display_name?: string;
    role_skills?: unknown;
    hourly_wage?: number;
    max_hours_per_week?: number;
    is_dependent?: boolean;
  }>();

  const displayName = body.display_name?.trim();
  if (!displayName) {
    return c.json({ error: 'Validation error', message: 'display_name は必須です。' }, 400);
  }

  const skills = normalizeRoleSkills(body.role_skills ?? []);
  if (!skills || skills.length === 0) {
    return c.json(
      {
        error: 'Validation error',
        message: 'role_skills は1つ以上の有効なスキル（hall, kitchen 等）を配列で指定してください。',
      },
      400,
    );
  }

  const wage = Number(body.hourly_wage ?? 1200);
  const maxHours = Number(body.max_hours_per_week ?? 28);
  if (!Number.isInteger(wage) || wage < 0) {
    return c.json({ error: 'Validation error', message: 'hourly_wage は0以上の整数で指定してください。' }, 400);
  }
  if (!Number.isFinite(maxHours) || maxHours <= 0 || maxHours > 60) {
    return c.json({ error: 'Validation error', message: 'max_hours_per_week は 1〜60 の範囲で指定してください。' }, 400);
  }

  // staff_id 未指定時は既存の staff_XX 最大値+1 を自動採番
  let staffId = body.staff_id?.trim();
  if (!staffId) {
    const existing = await c.env.DB.prepare('SELECT staff_id FROM staff').all<{
      staff_id: string;
    }>();
    let maxNum = 0;
    for (const row of existing.results) {
      const m = /^staff_(\d+)$/.exec(row.staff_id);
      if (m) {
        maxNum = Math.max(maxNum, Number(m[1]));
      }
    }
    staffId = `staff_${String(maxNum + 1).padStart(2, '0')}`;
  }

  const accessToken = generateSecureToken('tok');
  const isDependentInt = body.is_dependent ? 1 : 0;

  try {
    await c.env.DB.prepare(
      `INSERT INTO staff (staff_id, store_id, display_name, access_token, role_skills_json, hourly_wage, max_hours_per_week, is_dependent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        staffId,
        storeId,
        displayName,
        accessToken,
        JSON.stringify(skills),
        wage,
        maxHours,
        isDependentInt,
      )
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'Conflict', message: '同じ staff_id が既に存在します。' }, 409);
    }
    throw err;
  }

  const created = await c.env.DB.prepare('SELECT * FROM staff WHERE staff_id = ?')
    .bind(staffId)
    .first<StaffRow>();

  return c.json(created ? formatStaffRow(created, true) : { ok: true }, 201);
});

staffRoutes.put('/stores/:storeId/staff/:staffId', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const staffId = c.req.param('staffId');

  const existing = await c.env.DB.prepare(
    'SELECT * FROM staff WHERE store_id = ? AND staff_id = ? LIMIT 1',
  )
    .bind(storeId, staffId)
    .first<StaffRow>();

  if (!existing) {
    return c.json({ error: 'Staff not found', message: '指定されたスタッフが見つかりません。' }, 404);
  }

  const body = await c.req.json<{
    display_name?: string;
    role_skills?: unknown;
    hourly_wage?: number;
    max_hours_per_week?: number;
    is_dependent?: boolean;
  }>();

  const nextName = body.display_name?.trim() ?? existing.display_name;
  if (!nextName) {
    return c.json({ error: 'Validation error', message: 'display_name は空にできません。' }, 400);
  }

  const nextSkills =
    body.role_skills !== undefined
      ? normalizeRoleSkills(body.role_skills)
      : (JSON.parse(existing.role_skills_json) as RoleSkill[]);
  if (!nextSkills || nextSkills.length === 0) {
    return c.json({ error: 'Validation error', message: 'role_skills が不正です。' }, 400);
  }

  const nextWage = body.hourly_wage !== undefined ? Number(body.hourly_wage) : existing.hourly_wage;
  const nextMaxHours =
    body.max_hours_per_week !== undefined
      ? Number(body.max_hours_per_week)
      : existing.max_hours_per_week;
  const nextDependent =
    body.is_dependent !== undefined ? (body.is_dependent ? 1 : 0) : existing.is_dependent;

  if (!Number.isInteger(nextWage) || nextWage < 0) {
    return c.json({ error: 'Validation error', message: 'hourly_wage は0以上の整数で指定してください。' }, 400);
  }
  if (!Number.isFinite(nextMaxHours) || nextMaxHours <= 0 || nextMaxHours > 60) {
    return c.json({ error: 'Validation error', message: 'max_hours_per_week は 1〜60 の範囲で指定してください。' }, 400);
  }

  await c.env.DB.prepare(
    `UPDATE staff
     SET display_name = ?, role_skills_json = ?, hourly_wage = ?, max_hours_per_week = ?, is_dependent = ?, updated_at = datetime('now')
     WHERE store_id = ? AND staff_id = ?`,
  )
    .bind(
      nextName,
      JSON.stringify(nextSkills),
      nextWage,
      nextMaxHours,
      nextDependent,
      storeId,
      staffId,
    )
    .run();

  const updated = await c.env.DB.prepare(
    'SELECT * FROM staff WHERE store_id = ? AND staff_id = ? LIMIT 1',
  )
    .bind(storeId, staffId)
    .first<StaffRow>();

  return c.json(updated ? formatStaffRow(updated, false) : { ok: true });
});

staffRoutes.post('/stores/:storeId/staff/:staffId/rotate-token', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const staffId = c.req.param('staffId');
  const nextToken = generateSecureToken('tok');

  const result = await c.env.DB.prepare(
    `UPDATE staff SET access_token = ?, updated_at = datetime('now') WHERE store_id = ? AND staff_id = ?`,
  )
    .bind(nextToken, storeId, staffId)
    .run();

  if (!result.meta.changes) {
    return c.json({ error: 'Staff not found', message: '指定されたスタッフが見つかりません。' }, 404);
  }

  return c.json({ staff_id: staffId, access_token: nextToken });
});

staffRoutes.delete('/stores/:storeId/staff/:staffId', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const staffId = c.req.param('staffId');

  const result = await c.env.DB.prepare(
    'DELETE FROM staff WHERE store_id = ? AND staff_id = ?',
  )
    .bind(storeId, staffId)
    .run();

  if (!result.meta.changes) {
    return c.json({ error: 'Staff not found', message: '指定されたスタッフが見つかりません。' }, 404);
  }

  return c.json({ deleted: true, staff_id: staffId });
});
