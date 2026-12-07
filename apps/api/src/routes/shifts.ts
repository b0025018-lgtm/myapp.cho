import { Hono } from 'hono';
import type {
  ComplianceWarning,
  ShiftDto,
  ShiftRow,
  StaffRow,
} from '@choshux/shared';
import type { AppEnv } from '../types.js';
import { requireManagerAuth, requireStaffAuth } from '../middleware/auth.js';
import { buildStaffNameMap } from '../utils/anonymizer.js';
import {
  generateId,
  getRequiredBreakMinutes,
  isValidDateYYYYMMDD,
  isValidTimeHHMM,
  timeToMinutes,
} from '../utils/validators.js';

export const shiftsRoutes = new Hono<AppEnv>();

function formatShiftRow(
  row: ShiftRow,
  staffNames?: Record<string, string>,
): ShiftDto & { display_name?: string } {
  const dto: ShiftDto & { display_name?: string } = {
    shift_id: row.shift_id,
    store_id: row.store_id,
    staff_id: row.staff_id,
    shift_date: row.shift_date,
    start_time: row.start_time,
    end_time: row.end_time,
    break_minutes: row.break_minutes,
    assigned_role: row.assigned_role,
    ai_reasoning: row.ai_reasoning,
    compliance_warnings: JSON.parse(row.compliance_warnings_json) as ComplianceWarning[],
    is_confirmed: Boolean(row.is_confirmed),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (staffNames && staffNames[row.staff_id]) {
    dto.display_name = staffNames[row.staff_id];
  }
  return dto;
}

/**
 * 労働基準法の休憩時間チェックを行い、不足時は警告を自動付与/更新する
 */
function evaluateBreakCompliance(
  startTime: string,
  endTime: string,
  breakMinutes: number,
  existingWarnings: ComplianceWarning[],
): ComplianceWarning[] {
  const withoutBreak = existingWarnings.filter((w) => w.code !== 'BREAK_SHORTAGE');
  const requiredBreak = getRequiredBreakMinutes(startTime, endTime);
  if (breakMinutes < requiredBreak) {
    withoutBreak.push({
      code: 'BREAK_SHORTAGE',
      severity: 'warning',
      message: `労働時間に対して休憩時間が不足しています（必要: ${requiredBreak}分以上 / 現在: ${breakMinutes}分）。`,
    });
  }
  return withoutBreak;
}

// =============================================================================
// スタッフ本人用: 確定シフト閲覧
// =============================================================================
shiftsRoutes.get('/me/shifts', requireStaffAuth, async (c) => {
  const staff = c.var.authStaff!;
  const from = c.req.query('from');
  const to = c.req.query('to');

  const conditions = ['store_id = ?', 'staff_id = ?', 'is_confirmed = 1'];
  const params: string[] = [staff.store_id, staff.staff_id];

  if (from) {
    conditions.push('shift_date >= ?');
    params.push(from);
  }
  if (to) {
    conditions.push('shift_date <= ?');
    params.push(to);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT * FROM shifts WHERE ${conditions.join(' AND ')} ORDER BY shift_date ASC, start_time ASC`,
  )
    .bind(...params)
    .all<ShiftRow>();

  return c.json({
    staff_id: staff.staff_id,
    display_name: staff.display_name,
    shifts: results.map((row) => formatShiftRow(row)),
  });
});

// =============================================================================
// 管理者用シフトCRUD & 最終確定
// =============================================================================
shiftsRoutes.get('/stores/:storeId/shifts', async (c) => {
  const storeId = c.req.param('storeId');
  const from = c.req.query('from');
  const to = c.req.query('to');
  const staffId = c.req.query('staff_id');
  const confirmedParam = c.req.query('is_confirmed');

  const conditions = ['store_id = ?'];
  const params: string[] = [storeId];

  if (from) {
    conditions.push('shift_date >= ?');
    params.push(from);
  }
  if (to) {
    conditions.push('shift_date <= ?');
    params.push(to);
  }
  if (staffId) {
    conditions.push('staff_id = ?');
    params.push(staffId);
  }
  if (confirmedParam === 'true' || confirmedParam === '1') {
    conditions.push('is_confirmed = 1');
  } else if (confirmedParam === 'false' || confirmedParam === '0') {
    conditions.push('is_confirmed = 0');
  }

  const [shiftRes, staffRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT * FROM shifts WHERE ${conditions.join(' AND ')} ORDER BY shift_date ASC, start_time ASC, staff_id ASC`,
    )
      .bind(...params)
      .all<ShiftRow>(),
    c.env.DB.prepare('SELECT staff_id, display_name FROM staff WHERE store_id = ?')
      .bind(storeId)
      .all<Pick<StaffRow, 'staff_id' | 'display_name'>>(),
  ]);

  const nameMap = buildStaffNameMap(staffRes.results);

  return c.json({
    shifts: shiftRes.results.map((row) => formatShiftRow(row, nameMap)),
  });
});

shiftsRoutes.post('/stores/:storeId/shifts', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const body = await c.req.json<{
    staff_id?: string;
    shift_date?: string;
    start_time?: string;
    end_time?: string;
    break_minutes?: number;
    assigned_role?: string;
    ai_reasoning?: string | null;
    compliance_warnings?: ComplianceWarning[];
    is_confirmed?: boolean;
  }>();

  if (!body.staff_id?.trim() || !body.assigned_role?.trim()) {
    return c.json({ error: 'Validation error', message: 'staff_id と assigned_role は必須です。' }, 400);
  }
  if (!body.shift_date || !isValidDateYYYYMMDD(body.shift_date)) {
    return c.json({ error: 'Validation error', message: 'shift_date は YYYY-MM-DD 形式で指定してください。' }, 400);
  }
  if (!body.start_time || !body.end_time || !isValidTimeHHMM(body.start_time) || !isValidTimeHHMM(body.end_time)) {
    return c.json({ error: 'Validation error', message: 'start_time / end_time は HH:MM 形式で指定してください。' }, 400);
  }
  if (timeToMinutes(body.start_time) >= timeToMinutes(body.end_time)) {
    return c.json({ error: 'Validation error', message: '終了時間は開始時間より後にしてください。' }, 400);
  }

  const staff = await c.env.DB.prepare(
    'SELECT staff_id, display_name FROM staff WHERE store_id = ? AND staff_id = ? LIMIT 1',
  )
    .bind(storeId, body.staff_id.trim())
    .first<Pick<StaffRow, 'staff_id' | 'display_name'>>();

  if (!staff) {
    return c.json({ error: 'Staff not found', message: '指定された店舗にそのスタッフが存在しません。' }, 404);
  }

  const breakMinutes = Number(
    body.break_minutes ?? getRequiredBreakMinutes(body.start_time, body.end_time),
  );
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0) {
    return c.json({ error: 'Validation error', message: 'break_minutes は0以上の整数で指定してください。' }, 400);
  }

  const warnings = evaluateBreakCompliance(
    body.start_time,
    body.end_time,
    breakMinutes,
    Array.isArray(body.compliance_warnings) ? body.compliance_warnings : [],
  );

  const shiftId = generateId('shf');
  await c.env.DB.prepare(
    `INSERT INTO shifts (
       shift_id, store_id, staff_id, shift_date, start_time, end_time,
       break_minutes, assigned_role, ai_reasoning, compliance_warnings_json, is_confirmed
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      shiftId,
      storeId,
      staff.staff_id,
      body.shift_date,
      body.start_time,
      body.end_time,
      breakMinutes,
      body.assigned_role.trim(),
      body.ai_reasoning ?? null,
      JSON.stringify(warnings),
      body.is_confirmed ? 1 : 0,
    )
    .run();

  const created = await c.env.DB.prepare('SELECT * FROM shifts WHERE shift_id = ?')
    .bind(shiftId)
    .first<ShiftRow>();

  return c.json(
    created ? formatShiftRow(created, { [staff.staff_id]: staff.display_name }) : { ok: true },
    201,
  );
});

// 一括最終確定（/:shiftId より前に定義）
shiftsRoutes.patch('/stores/:storeId/shifts/confirm', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const body = await c.req.json<{
    is_confirmed?: boolean;
    shift_ids?: string[];
    from?: string;
    to?: string;
  }>();

  const isConfirmedInt = body.is_confirmed === false ? 0 : 1;
  const conditions = ['store_id = ?'];
  const params: (string | number)[] = [isConfirmedInt, storeId];

  if (Array.isArray(body.shift_ids) && body.shift_ids.length > 0) {
    const placeholders = body.shift_ids.map(() => '?').join(',');
    conditions.push(`shift_id IN (${placeholders})`);
    params.push(...body.shift_ids);
  } else if (body.from || body.to) {
    if (body.from) {
      if (!isValidDateYYYYMMDD(body.from)) {
        return c.json({ error: 'Validation error', message: 'from は YYYY-MM-DD 形式で指定してください。' }, 400);
      }
      conditions.push('shift_date >= ?');
      params.push(body.from);
    }
    if (body.to) {
      if (!isValidDateYYYYMMDD(body.to)) {
        return c.json({ error: 'Validation error', message: 'to は YYYY-MM-DD 形式で指定してください。' }, 400);
      }
      conditions.push('shift_date <= ?');
      params.push(body.to);
    }
  } else {
    return c.json(
      { error: 'Validation error', message: 'shift_ids または from / to を指定してください。' },
      400,
    );
  }

  const result = await c.env.DB.prepare(
    `UPDATE shifts
     SET is_confirmed = ?, updated_at = datetime('now')
     WHERE ${conditions.join(' AND ')}`,
  )
    .bind(...params)
    .run();

  return c.json({
    store_id: storeId,
    is_confirmed: Boolean(isConfirmedInt),
    updated_count: result.meta.changes ?? 0,
  });
});

// 単体シフトの手動修正
shiftsRoutes.patch('/stores/:storeId/shifts/:shiftId', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const shiftId = c.req.param('shiftId');

  const existing = await c.env.DB.prepare(
    'SELECT * FROM shifts WHERE store_id = ? AND shift_id = ? LIMIT 1',
  )
    .bind(storeId, shiftId)
    .first<ShiftRow>();

  if (!existing) {
    return c.json({ error: 'Shift not found', message: '指定されたシフトが見つかりません。' }, 404);
  }

  const body = await c.req.json<{
    staff_id?: string;
    shift_date?: string;
    start_time?: string;
    end_time?: string;
    break_minutes?: number;
    assigned_role?: string;
    ai_reasoning?: string | null;
    compliance_warnings?: ComplianceWarning[];
    is_confirmed?: boolean;
  }>();

  const nextStaffId = body.staff_id?.trim() ?? existing.staff_id;
  if (nextStaffId !== existing.staff_id) {
    const staffExists = await c.env.DB.prepare(
      'SELECT staff_id FROM staff WHERE store_id = ? AND staff_id = ? LIMIT 1',
    )
      .bind(storeId, nextStaffId)
      .first<{ staff_id: string }>();
    if (!staffExists) {
      return c.json({ error: 'Staff not found', message: '変更先のスタッフが存在しません。' }, 404);
    }
  }

  const nextDate = body.shift_date ?? existing.shift_date;
  const nextStart = body.start_time ?? existing.start_time;
  const nextEnd = body.end_time ?? existing.end_time;
  const nextBreak =
    body.break_minutes !== undefined ? Number(body.break_minutes) : existing.break_minutes;
  const nextRole = body.assigned_role?.trim() ?? existing.assigned_role;
  const nextReasoning =
    body.ai_reasoning !== undefined ? body.ai_reasoning : existing.ai_reasoning;
  const nextConfirmed =
    body.is_confirmed !== undefined ? (body.is_confirmed ? 1 : 0) : existing.is_confirmed;

  if (!isValidDateYYYYMMDD(nextDate)) {
    return c.json({ error: 'Validation error', message: 'shift_date は YYYY-MM-DD 形式で指定してください。' }, 400);
  }
  if (!isValidTimeHHMM(nextStart) || !isValidTimeHHMM(nextEnd)) {
    return c.json({ error: 'Validation error', message: 'start_time / end_time は HH:MM 形式で指定してください。' }, 400);
  }
  if (timeToMinutes(nextStart) >= timeToMinutes(nextEnd)) {
    return c.json({ error: 'Validation error', message: '終了時間は開始時間より後にしてください。' }, 400);
  }
  if (!Number.isInteger(nextBreak) || nextBreak < 0) {
    return c.json({ error: 'Validation error', message: 'break_minutes は0以上の整数で指定してください。' }, 400);
  }
  if (!nextRole) {
    return c.json({ error: 'Validation error', message: 'assigned_role は空にできません。' }, 400);
  }

  const baseWarnings =
    body.compliance_warnings !== undefined
      ? body.compliance_warnings
      : (JSON.parse(existing.compliance_warnings_json) as ComplianceWarning[]);
  const nextWarnings = evaluateBreakCompliance(nextStart, nextEnd, nextBreak, baseWarnings);

  await c.env.DB.prepare(
    `UPDATE shifts
     SET staff_id = ?, shift_date = ?, start_time = ?, end_time = ?,
         break_minutes = ?, assigned_role = ?, ai_reasoning = ?,
         compliance_warnings_json = ?, is_confirmed = ?, updated_at = datetime('now')
     WHERE store_id = ? AND shift_id = ?`,
  )
    .bind(
      nextStaffId,
      nextDate,
      nextStart,
      nextEnd,
      nextBreak,
      nextRole,
      nextReasoning,
      JSON.stringify(nextWarnings),
      nextConfirmed,
      storeId,
      shiftId,
    )
    .run();

  const updated = await c.env.DB.prepare('SELECT * FROM shifts WHERE shift_id = ?')
    .bind(shiftId)
    .first<ShiftRow>();

  const staffRow = await c.env.DB.prepare('SELECT staff_id, display_name FROM staff WHERE staff_id = ?')
    .bind(nextStaffId)
    .first<Pick<StaffRow, 'staff_id' | 'display_name'>>();

  return c.json(
    updated
      ? formatShiftRow(updated, staffRow ? { [staffRow.staff_id]: staffRow.display_name } : undefined)
      : { ok: true },
  );
});

// 単体シフトの最終確定切り替え
shiftsRoutes.patch('/stores/:storeId/shifts/:shiftId/confirm', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const shiftId = c.req.param('shiftId');
  const body = await c.req.json<{ is_confirmed?: boolean }>().catch(() => ({ is_confirmed: true }));
  const isConfirmedInt = body.is_confirmed === false ? 0 : 1;

  const result = await c.env.DB.prepare(
    `UPDATE shifts SET is_confirmed = ?, updated_at = datetime('now') WHERE store_id = ? AND shift_id = ?`,
  )
    .bind(isConfirmedInt, storeId, shiftId)
    .run();

  if (!result.meta.changes) {
    return c.json({ error: 'Shift not found', message: '指定されたシフトが見つかりません。' }, 404);
  }

  return c.json({ shift_id: shiftId, is_confirmed: Boolean(isConfirmedInt) });
});

shiftsRoutes.delete('/stores/:storeId/shifts/:shiftId', requireManagerAuth, async (c) => {
  const storeId = c.req.param('storeId');
  const shiftId = c.req.param('shiftId');

  const result = await c.env.DB.prepare(
    'DELETE FROM shifts WHERE store_id = ? AND shift_id = ?',
  )
    .bind(storeId, shiftId)
    .run();

  if (!result.meta.changes) {
    return c.json({ error: 'Shift not found', message: '指定されたシフトが見つかりません。' }, 404);
  }

  return c.json({ deleted: true, shift_id: shiftId });
});
