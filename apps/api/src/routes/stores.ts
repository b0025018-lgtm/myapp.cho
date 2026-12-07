import { Hono } from 'hono';
import type {
  RequiredSlotsByDay,
  ShiftRequestRow,
  StaffRow,
  StoreDto,
  StoreRow,
} from '@choshux/shared';
import type { AppEnv } from '../types.js';
import { requireManagerAuth } from '../middleware/auth.js';
import { buildAnonymizedSchedulingContext } from '../utils/anonymizer.js';
import { isValidTimeHHMM, timeToMinutes } from '../utils/validators.js';

export const storesRoutes = new Hono<AppEnv>();

function formatStoreRow(row: StoreRow): StoreDto {
  return {
    store_id: row.store_id,
    store_name: row.store_name,
    open_time: row.open_time,
    close_time: row.close_time,
    required_slots: JSON.parse(row.required_slots_json) as RequiredSlotsByDay,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function isValidRequiredSlots(value: unknown): value is RequiredSlotsByDay {
  if (!value || typeof value !== 'object') return false;
  const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
  const obj = value as Record<string, unknown>;
  return days.every((day) => Array.isArray(obj[day]));
}

storesRoutes.get('/stores', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM stores ORDER BY store_id ASC',
  ).all<StoreRow>();

  return c.json({
    stores: results.map(formatStoreRow),
  });
});

storesRoutes.get('/stores/:storeId', async (c) => {
  const storeId = c.req.param('storeId');
  const store = await c.env.DB.prepare('SELECT * FROM stores WHERE store_id = ?')
    .bind(storeId)
    .first<StoreRow>();

  if (!store) {
    return c.json({ error: 'Store not found', message: '指定された店舗が見つかりません。' }, 404);
  }

  return c.json(formatStoreRow(store));
});

storesRoutes.post('/stores', requireManagerAuth, async (c) => {
  const body = await c.req.json<{
    store_id?: string;
    store_name?: string;
    open_time?: string;
    close_time?: string;
    required_slots?: RequiredSlotsByDay;
  }>();

  if (!body.store_id?.trim() || !body.store_name?.trim()) {
    return c.json({ error: 'Validation error', message: 'store_id と store_name は必須です。' }, 400);
  }
  if (!body.open_time || !isValidTimeHHMM(body.open_time) || !body.close_time || !isValidTimeHHMM(body.close_time)) {
    return c.json({ error: 'Validation error', message: '営業時間は HH:MM 形式で指定してください。' }, 400);
  }
  if (timeToMinutes(body.open_time) >= timeToMinutes(body.close_time)) {
    return c.json({ error: 'Validation error', message: '閉店時間は開店時間より後にしてください。' }, 400);
  }
  if (!isValidRequiredSlots(body.required_slots)) {
    return c.json({ error: 'Validation error', message: 'required_slots は mon〜sun の配列で指定してください。' }, 400);
  }

  try {
    await c.env.DB.prepare(
      `INSERT INTO stores (store_id, store_name, open_time, close_time, required_slots_json)
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(
        body.store_id.trim(),
        body.store_name.trim(),
        body.open_time,
        body.close_time,
        JSON.stringify(body.required_slots),
      )
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'Conflict', message: '同じ store_id が既に存在します。' }, 409);
    }
    throw err;
  }

  const created = await c.env.DB.prepare('SELECT * FROM stores WHERE store_id = ?')
    .bind(body.store_id.trim())
    .first<StoreRow>();

  return c.json(created ? formatStoreRow(created) : { ok: true }, 201);
});

storesRoutes.put('/stores/:storeId', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const existing = await c.env.DB.prepare('SELECT * FROM stores WHERE store_id = ?')
    .bind(storeId)
    .first<StoreRow>();

  if (!existing) {
    return c.json({ error: 'Store not found', message: '指定された店舗が見つかりません。' }, 404);
  }

  const body = await c.req.json<{
    store_name?: string;
    open_time?: string;
    close_time?: string;
    required_slots?: RequiredSlotsByDay;
  }>();

  const nextName = body.store_name?.trim() ?? existing.store_name;
  const nextOpen = body.open_time ?? existing.open_time;
  const nextClose = body.close_time ?? existing.close_time;
  const nextSlots =
    body.required_slots !== undefined
      ? body.required_slots
      : (JSON.parse(existing.required_slots_json) as RequiredSlotsByDay);

  if (!nextName) {
    return c.json({ error: 'Validation error', message: 'store_name は空にできません。' }, 400);
  }
  if (!isValidTimeHHMM(nextOpen) || !isValidTimeHHMM(nextClose)) {
    return c.json({ error: 'Validation error', message: '営業時間は HH:MM 形式で指定してください。' }, 400);
  }
  if (timeToMinutes(nextOpen) >= timeToMinutes(nextClose)) {
    return c.json({ error: 'Validation error', message: '閉店時間は開店時間より後にしてください。' }, 400);
  }
  if (!isValidRequiredSlots(nextSlots)) {
    return c.json({ error: 'Validation error', message: 'required_slots の形式が不正です。' }, 400);
  }

  await c.env.DB.prepare(
    `UPDATE stores
     SET store_name = ?, open_time = ?, close_time = ?, required_slots_json = ?, updated_at = datetime('now')
     WHERE store_id = ?`,
  )
    .bind(nextName, nextOpen, nextClose, JSON.stringify(nextSlots), storeId)
    .run();

  const updated = await c.env.DB.prepare('SELECT * FROM stores WHERE store_id = ?')
    .bind(storeId)
    .first<StoreRow>();

  return c.json(updated ? formatStoreRow(updated) : { ok: true });
});

/**
 * Gemini API 連携前の匿名化コンテキスト確認用エンドポイント
 * 実名(display_name)や時給(hourly_wage)が一切含まれないことを確認できます。
 */
storesRoutes.get('/stores/:storeId/ai-context', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const from = c.req.query('from');
  const to = c.req.query('to');

  const store = await c.env.DB.prepare('SELECT * FROM stores WHERE store_id = ?')
    .bind(storeId)
    .first<StoreRow>();

  if (!store) {
    return c.json({ error: 'Store not found', message: '指定された店舗が見つかりません。' }, 404);
  }

  const reqConditions = ['store_id = ?'];
  const reqParams: string[] = [storeId];
  if (from) {
    reqConditions.push('target_date >= ?');
    reqParams.push(from);
  }
  if (to) {
    reqConditions.push('target_date <= ?');
    reqParams.push(to);
  }

  const [staffResult, reqResult] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM staff WHERE store_id = ? ORDER BY staff_id ASC')
      .bind(storeId)
      .all<StaffRow>(),
    c.env.DB.prepare(
      `SELECT * FROM shift_requests WHERE ${reqConditions.join(' AND ')} ORDER BY target_date ASC, staff_id ASC`,
    )
      .bind(...reqParams)
      .all<ShiftRequestRow>(),
  ]);

  const context = buildAnonymizedSchedulingContext(
    store,
    staffResult.results,
    reqResult.results,
  );

  return c.json(context);
});
