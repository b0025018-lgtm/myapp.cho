import { Hono } from 'hono';
import type {
  AvailabilityType,
  ParsedConstraints,
  ShiftRequestDto,
  ShiftRequestRow,
  StoreRow,
} from '@choshux/shared';
import type { AppEnv } from '../types.js';
import { requireManagerAuth, requireStaffAuth } from '../middleware/auth.js';
import {
  generateId,
  isValidAvailabilityType,
  isValidDateYYYYMMDD,
  isValidTimeHHMM,
  timeToMinutes,
} from '../utils/validators.js';

export const requestsRoutes = new Hono<AppEnv>();

interface UpsertRequestInput {
  target_date: string;
  availability_type: AvailabilityType;
  available_start?: string | null;
  available_end?: string | null;
  raw_memo?: string | null;
  parsed_constraints?: ParsedConstraints | null;
  is_submitted?: boolean;
}

function formatShiftRequestRow(row: ShiftRequestRow): ShiftRequestDto {
  return {
    request_id: row.request_id,
    store_id: row.store_id,
    staff_id: row.staff_id,
    target_date: row.target_date,
    availability_type: row.availability_type,
    available_start: row.available_start,
    available_end: row.available_end,
    raw_memo: row.raw_memo,
    parsed_constraints: row.parsed_constraints_json
      ? (JSON.parse(row.parsed_constraints_json) as ParsedConstraints)
      : null,
    is_submitted: Boolean(row.is_submitted),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function validateAndNormalizeInput(
  input: UpsertRequestInput,
): { error?: string; normalized?: UpsertRequestInput } {
  if (!isValidDateYYYYMMDD(input.target_date)) {
    return { error: `target_date (${input.target_date}) は YYYY-MM-DD 形式で指定してください。` };
  }
  if (!isValidAvailabilityType(input.availability_type)) {
    return { error: 'availability_type は available / partial / unavailable のいずれかを指定してください。' };
  }

  if (input.availability_type === 'unavailable') {
    return {
      normalized: {
        ...input,
        available_start: null,
        available_end: null,
        raw_memo: input.raw_memo?.trim() || null,
      },
    };
  }

  const start = input.available_start ?? null;
  const end = input.available_end ?? null;
  if (!start || !end || !isValidTimeHHMM(start) || !isValidTimeHHMM(end)) {
    return { error: `${input.target_date} の希望時間 (available_start / available_end) を HH:MM 形式で指定してください。` };
  }
  if (timeToMinutes(start) >= timeToMinutes(end)) {
    return { error: `${input.target_date} の終了時間は開始時間より後にしてください。` };
  }

  return {
    normalized: {
      ...input,
      available_start: start,
      available_end: end,
      raw_memo: input.raw_memo?.trim() || null,
    },
  };
}

async function upsertShiftRequestsBatch(
  db: D1Database,
  storeId: string,
  staffId: string,
  items: UpsertRequestInput[],
): Promise<ShiftRequestDto[]> {
  const stmt = db.prepare(
    `INSERT INTO shift_requests (
       request_id, store_id, staff_id, target_date, availability_type,
       available_start, available_end, raw_memo, parsed_constraints_json, is_submitted
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (store_id, staff_id, target_date) DO UPDATE SET
       availability_type = excluded.availability_type,
       available_start = excluded.available_start,
       available_end = excluded.available_end,
       raw_memo = excluded.raw_memo,
       parsed_constraints_json = excluded.parsed_constraints_json,
       is_submitted = excluded.is_submitted,
       updated_at = datetime('now')`,
  );

  const batch = items.map((item) => {
    const requestId = generateId('req');
    return stmt.bind(
      requestId,
      storeId,
      staffId,
      item.target_date,
      item.availability_type,
      item.available_start ?? null,
      item.available_end ?? null,
      item.raw_memo ?? null,
      item.parsed_constraints ? JSON.stringify(item.parsed_constraints) : null,
      item.is_submitted ? 1 : 0,
    );
  });

  if (batch.length > 0) {
    await db.batch(batch);
  }

  const dates = items.map((i) => i.target_date);
  const placeholders = dates.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT * FROM shift_requests
       WHERE store_id = ? AND staff_id = ? AND target_date IN (${placeholders})
       ORDER BY target_date ASC`,
    )
    .bind(storeId, staffId, ...dates)
    .all<ShiftRequestRow>();

  return results.map(formatShiftRequestRow);
}

// =============================================================================
// スタッフ専用エンドポイント（access_token 認証スタブ使用）
// =============================================================================
requestsRoutes.get('/me', requireStaffAuth, async (c) => {
  const staff = c.var.authStaff!;
  const store = await c.env.DB.prepare(
    'SELECT store_id, store_name, open_time, close_time FROM stores WHERE store_id = ?',
  )
    .bind(staff.store_id)
    .first<Pick<StoreRow, 'store_id' | 'store_name' | 'open_time' | 'close_time'>>();

  return c.json({
    staff,
    store,
  });
});

requestsRoutes.get('/me/requests', requireStaffAuth, async (c) => {
  const staff = c.var.authStaff!;
  const from = c.req.query('from');
  const to = c.req.query('to');

  const conditions = ['store_id = ?', 'staff_id = ?'];
  const params: string[] = [staff.store_id, staff.staff_id];
  if (from) {
    conditions.push('target_date >= ?');
    params.push(from);
  }
  if (to) {
    conditions.push('target_date <= ?');
    params.push(to);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT * FROM shift_requests WHERE ${conditions.join(' AND ')} ORDER BY target_date ASC`,
  )
    .bind(...params)
    .all<ShiftRequestRow>();

  return c.json({
    staff_id: staff.staff_id,
    requests: results.map(formatShiftRequestRow),
  });
});

requestsRoutes.put('/me/requests', requireStaffAuth, async (c) => {
  const staff = c.var.authStaff!;
  const body = await c.req.json<{
    requests?: UpsertRequestInput[];
  } & Partial<UpsertRequestInput>>();

  const rawItems: UpsertRequestInput[] = Array.isArray(body.requests)
    ? body.requests
    : body.target_date
      ? [body as UpsertRequestInput]
      : [];

  if (rawItems.length === 0) {
    return c.json({ error: 'Validation error', message: '登録する希望シフトを指定してください。' }, 400);
  }

  const normalizedItems: UpsertRequestInput[] = [];
  for (const item of rawItems) {
    const { error, normalized } = validateAndNormalizeInput(item);
    if (error || !normalized) {
      return c.json({ error: 'Validation error', message: error }, 400);
    }
    normalizedItems.push(normalized);
  }

  const saved = await upsertShiftRequestsBatch(
    c.env.DB,
    staff.store_id,
    staff.staff_id,
    normalizedItems,
  );

  return c.json({ requests: saved });
});

requestsRoutes.patch('/me/requests/submit', requireStaffAuth, async (c) => {
  const staff = c.var.authStaff!;
  const body = await c.req
    .json<{
      is_submitted?: boolean;
      dates?: string[];
      from?: string;
      to?: string;
    }>()
    .catch(() => ({}) as { is_submitted?: boolean; dates?: string[]; from?: string; to?: string });

  const isSubmittedInt = body.is_submitted === false ? 0 : 1;
  const conditions = ['store_id = ?', 'staff_id = ?'];
  const params: (string | number)[] = [isSubmittedInt, staff.store_id, staff.staff_id];

  if (Array.isArray(body.dates) && body.dates.length > 0) {
    for (const d of body.dates) {
      if (!isValidDateYYYYMMDD(d)) {
        return c.json({ error: 'Validation error', message: `dates (${d}) は YYYY-MM-DD 形式で指定してください。` }, 400);
      }
    }
    const placeholders = body.dates.map(() => '?').join(',');
    conditions.push(`target_date IN (${placeholders})`);
    params.push(...body.dates);
  } else {
    if (body.from) {
      if (!isValidDateYYYYMMDD(body.from)) {
        return c.json({ error: 'Validation error', message: 'from は YYYY-MM-DD 形式で指定してください。' }, 400);
      }
      conditions.push('target_date >= ?');
      params.push(body.from);
    }
    if (body.to) {
      if (!isValidDateYYYYMMDD(body.to)) {
        return c.json({ error: 'Validation error', message: 'to は YYYY-MM-DD 形式で指定してください。' }, 400);
      }
      conditions.push('target_date <= ?');
      params.push(body.to);
    }
  }

  const result = await c.env.DB.prepare(
    `UPDATE shift_requests
     SET is_submitted = ?, updated_at = datetime('now')
     WHERE ${conditions.join(' AND ')}`,
  )
    .bind(...params)
    .run();

  return c.json({
    staff_id: staff.staff_id,
    is_submitted: Boolean(isSubmittedInt),
    updated_count: result.meta.changes ?? 0,
  });
});

// =============================================================================
// 管理者向けエンドポイント
// =============================================================================
requestsRoutes.get('/stores/:storeId/requests', async (c) => {
  const storeId = c.req.param('storeId');
  const from = c.req.query('from');
  const to = c.req.query('to');
  const staffId = c.req.query('staff_id');
  const submittedParam = c.req.query('is_submitted');

  const conditions = ['store_id = ?'];
  const params: (string | number)[] = [storeId];

  if (from) {
    conditions.push('target_date >= ?');
    params.push(from);
  }
  if (to) {
    conditions.push('target_date <= ?');
    params.push(to);
  }
  if (staffId) {
    conditions.push('staff_id = ?');
    params.push(staffId);
  }
  if (submittedParam === 'true' || submittedParam === '1') {
    conditions.push('is_submitted = 1');
  } else if (submittedParam === 'false' || submittedParam === '0') {
    conditions.push('is_submitted = 0');
  }

  const sql = `SELECT * FROM shift_requests WHERE ${conditions.join(' AND ')} ORDER BY target_date ASC, staff_id ASC`;
  const { results } = await c.env.DB.prepare(sql)
    .bind(...params)
    .all<ShiftRequestRow>();

  return c.json({
    requests: results.map(formatShiftRequestRow),
  });
});

requestsRoutes.put('/stores/:storeId/requests', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const body = await c.req.json<{
    staff_id?: string;
    requests?: UpsertRequestInput[];
  } & Partial<UpsertRequestInput>>();

  const staffId = body.staff_id?.trim();
  if (!staffId) {
    return c.json({ error: 'Validation error', message: 'staff_id は必須です。' }, 400);
  }

  const staff = await c.env.DB.prepare(
    'SELECT staff_id FROM staff WHERE store_id = ? AND staff_id = ? LIMIT 1',
  )
    .bind(storeId, staffId)
    .first<{ staff_id: string }>();

  if (!staff) {
    return c.json({ error: 'Staff not found', message: '指定された店舗にそのスタッフが存在しません。' }, 404);
  }

  const rawItems: UpsertRequestInput[] = Array.isArray(body.requests)
    ? body.requests
    : body.target_date
      ? [body as UpsertRequestInput]
      : [];

  if (rawItems.length === 0) {
    return c.json({ error: 'Validation error', message: '登録する希望シフトを指定してください。' }, 400);
  }

  const normalizedItems: UpsertRequestInput[] = [];
  for (const item of rawItems) {
    const { error, normalized } = validateAndNormalizeInput(item);
    if (error || !normalized) {
      return c.json({ error: 'Validation error', message: error }, 400);
    }
    normalizedItems.push(normalized);
  }

  const saved = await upsertShiftRequestsBatch(c.env.DB, storeId, staffId, normalizedItems);
  return c.json({ requests: saved });
});

// 注意: パスパラメータ付きルートと衝突しないよう固定パスを先に定義
requestsRoutes.patch('/stores/:storeId/requests/submit', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const body = await c.req.json<{
    staff_id?: string;
    is_submitted?: boolean;
    dates?: string[];
    from?: string;
    to?: string;
  }>();

  if (!body.staff_id?.trim()) {
    return c.json({ error: 'Validation error', message: 'staff_id は必須です。' }, 400);
  }

  const isSubmittedInt = body.is_submitted === false ? 0 : 1;
  const conditions = ['store_id = ?', 'staff_id = ?'];
  const params: (string | number)[] = [isSubmittedInt, storeId, body.staff_id.trim()];

  if (Array.isArray(body.dates) && body.dates.length > 0) {
    for (const d of body.dates) {
      if (!isValidDateYYYYMMDD(d)) {
        return c.json({ error: 'Validation error', message: `dates (${d}) は YYYY-MM-DD 形式で指定してください。` }, 400);
      }
    }
    const placeholders = body.dates.map(() => '?').join(',');
    conditions.push(`target_date IN (${placeholders})`);
    params.push(...body.dates);
  } else {
    if (body.from) {
      if (!isValidDateYYYYMMDD(body.from)) {
        return c.json({ error: 'Validation error', message: 'from は YYYY-MM-DD 形式で指定してください。' }, 400);
      }
      conditions.push('target_date >= ?');
      params.push(body.from);
    }
    if (body.to) {
      if (!isValidDateYYYYMMDD(body.to)) {
        return c.json({ error: 'Validation error', message: 'to は YYYY-MM-DD 形式で指定してください。' }, 400);
      }
      conditions.push('target_date <= ?');
      params.push(body.to);
    }
  }

  const result = await c.env.DB.prepare(
    `UPDATE shift_requests
     SET is_submitted = ?, updated_at = datetime('now')
     WHERE ${conditions.join(' AND ')}`,
  )
    .bind(...params)
    .run();

  return c.json({
    staff_id: body.staff_id.trim(),
    is_submitted: Boolean(isSubmittedInt),
    updated_count: result.meta.changes ?? 0,
  });
});
