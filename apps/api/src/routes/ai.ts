import { Hono } from 'hono';
import type {
  AvailabilityType,
  ComplianceWarning,
  FindSubstituteResponse,
  GenerateShiftsResponse,
  ParsedConstraints,
  ParseMemoResponse,
  RoleSkill,
  ShiftDto,
  ShiftRequestRow,
  ShiftRow,
  StaffRow,
  StoreRow,
  SubstituteCandidateDto,
} from '@choshux/shared';
import type { AppEnv } from '../types.js';
import {
  authenticateManager,
  authenticateStaff,
  extractStaffToken,
  requireManagerAuth,
} from '../middleware/auth.js';
import {
  assertNoSensitiveDataForAi,
  buildAnonymizedSchedulingContext,
  buildStaffNameMap,
  sanitizeMemoForAi,
} from '../utils/anonymizer.js';
import {
  addDaysYYYYMMDD,
  chunkDates,
  enumerateDatesYYYYMMDD,
  generateId,
  getIsoWeekRange,
  getWeekdayKey,
  isValidDateYYYYMMDD,
  isValidRoleSkill,
  isValidTimeHHMM,
  timeToMinutes,
} from '../utils/validators.js';
import {
  callGeminiStructured,
  GeminiApiError,
  type GeminiSchemaProperty,
} from '../services/gemini.js';
import {
  buildPriorChunkSummaryForPrompt,
  evaluateSubstituteCandidates,
  finalizeGeneratedShifts,
  type NormalizedShiftDraft,
  type RawGeneratedShift,
} from '../services/compliance.js';

export const aiRoutes = new Hono<AppEnv>();

const ROLE_SKILL_ENUM: RoleSkill[] = [
  'leader',
  'kitchen',
  'hall',
  'drink',
  'register',
  'open_prep',
  'close_work',
];

const PARSE_MEMO_SCHEMA: GeminiSchemaProperty = {
  type: 'OBJECT',
  properties: {
    earliest_start: {
      type: 'STRING',
      nullable: true,
      description: '出勤可能な最短開始時刻 (HH:MM形式、指定なしはnull)',
    },
    latest_end: {
      type: 'STRING',
      nullable: true,
      description: '退勤厳守などの最遅終了時刻 (HH:MM形式、指定なしはnull)',
    },
    preferred_role: {
      type: 'STRING',
      enum: ROLE_SKILL_ENUM,
      nullable: true,
      description: '希望または適性のある役割',
    },
    max_hours_note: {
      type: 'NUMBER',
      nullable: true,
      description: '週あたり希望上限時間などの数値メモ (指定なしはnull)',
    },
    is_tentative: {
      type: 'BOOLEAN',
      description: '「〜かも」「未定」「次第」など不確定要素がある場合はtrue',
    },
    notes: {
      type: 'STRING',
      description: 'シフト作成時に考慮すべき制約の簡潔な要約（日本語）',
    },
  },
  required: ['is_tentative', 'notes'],
};

const GENERATE_SHIFTS_SCHEMA: GeminiSchemaProperty = {
  type: 'OBJECT',
  properties: {
    shifts: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          staff_id: { type: 'STRING', description: '匿名スタッフID (例: staff_01)' },
          shift_date: { type: 'STRING', description: '勤務日 (YYYY-MM-DD)' },
          start_time: { type: 'STRING', description: '開始時刻 (HH:MM)' },
          end_time: { type: 'STRING', description: '終了時刻 (HH:MM)' },
          assigned_role: {
            type: 'STRING',
            enum: ROLE_SKILL_ENUM,
            description: '割り当てる主担当スキル',
          },
          ai_reasoning: {
            type: 'STRING',
            description: '配置理由・希望やスキルへの配慮コメント（staff_id以外の実名を含めない）',
          },
        },
        required: [
          'staff_id',
          'shift_date',
          'start_time',
          'end_time',
          'assigned_role',
          'ai_reasoning',
        ],
      },
    },
    summary_notes: {
      type: 'STRING',
      description: 'この期間全体の編成ポイントや不足時間帯に関する要約',
    },
  },
  required: ['shifts', 'summary_notes'],
};

const FIND_SUBSTITUTE_SCHEMA: GeminiSchemaProperty = {
  type: 'OBJECT',
  properties: {
    recommended_candidates: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          staff_id: { type: 'STRING', description: '候補者の匿名ID (例: staff_06)' },
          priority: { type: 'INTEGER', description: '推奨順位 (1が最優先)' },
          reason: { type: 'STRING', description: '推奨する理由（スキル・時間余裕・労務負荷）' },
        },
        required: ['staff_id', 'priority', 'reason'],
      },
    },
    group_message: {
      type: 'STRING',
      description: '店舗グループ連絡用の代打募集メッセージ文面（個人名を含めない丁寧な日本語）',
    },
    individual_messages: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          staff_id: { type: 'STRING', description: '送信先候補の匿名ID' },
          message: { type: 'STRING', description: '該当スタッフ向けの個別打診メッセージ文面' },
        },
        required: ['staff_id', 'message'],
      },
    },
  },
  required: ['recommended_candidates', 'group_message', 'individual_messages'],
};

function handleGeminiError(err: unknown) {
  if (err instanceof GeminiApiError) {
    return {
      status: err.status as 429 | 502 | 503 | 504,
      body: { error: 'Gemini API Error', message: err.message },
    };
  }
  throw err;
}

// =============================================================================
// 1. POST /api/requests/parse-memo
//    raw_memo が空でない場合のみ Gemini API を呼び出し、構造化JSONへ変換・保存
// =============================================================================
aiRoutes.post('/requests/parse-memo', async (c) => {
  const hasStaffToken = Boolean(extractStaffToken(c.req.raw.headers, c.req.query('token')));
  let authenticatedStaffId: string | null = null;
  let authenticatedStaffStoreId: string | null = null;

  if (hasStaffToken) {
    const staffAuth = await authenticateStaff(c);
    if (!staffAuth.ok) {
      return c.json({ error: staffAuth.error, message: staffAuth.message }, staffAuth.status);
    }
    authenticatedStaffId = staffAuth.staff.staff_id;
    authenticatedStaffStoreId = staffAuth.staff.store_id;
  } else {
    const managerAuth = await authenticateManager(c);
    if (!managerAuth.ok) {
      return c.json({ error: managerAuth.error, message: managerAuth.message }, managerAuth.status);
    }
  }

  const body = await c.req.json<{
    request_id?: string;
    store_id?: string;
    staff_id?: string;
    target_date?: string;
    raw_memo?: string | null;
    availability_type?: AvailabilityType;
    available_start?: string | null;
    available_end?: string | null;
  }>();

  let targetRow: ShiftRequestRow | null = null;

  if (body.request_id?.trim()) {
    targetRow = await c.env.DB.prepare('SELECT * FROM shift_requests WHERE request_id = ? LIMIT 1')
      .bind(body.request_id.trim())
      .first<ShiftRequestRow>();
    if (!targetRow) {
      return c.json({ error: 'Request not found', message: '指定された希望シフトが見つかりません。' }, 404);
    }
  } else if (body.store_id?.trim() && body.staff_id?.trim() && body.target_date?.trim()) {
    targetRow = await c.env.DB.prepare(
      'SELECT * FROM shift_requests WHERE store_id = ? AND staff_id = ? AND target_date = ? LIMIT 1',
    )
      .bind(body.store_id.trim(), body.staff_id.trim(), body.target_date.trim())
      .first<ShiftRequestRow>();
  }

  if (authenticatedStaffId) {
    const effectiveStaffId = targetRow?.staff_id ?? body.staff_id?.trim() ?? authenticatedStaffId;
    const effectiveStoreId = targetRow?.store_id ?? body.store_id?.trim() ?? authenticatedStaffStoreId;
    if (effectiveStaffId !== authenticatedStaffId || effectiveStoreId !== authenticatedStaffStoreId) {
      return c.json({ error: 'Forbidden', message: '他のスタッフのメモは解析できません。' }, 403);
    }
  }

  const rawMemo =
    body.raw_memo !== undefined ? body.raw_memo : (targetRow?.raw_memo ?? null);
  const trimmedMemo = rawMemo?.trim() ?? '';

  // APIコール節約: raw_memo が空のときは Gemini を一切呼ばない
  if (!trimmedMemo) {
    if (targetRow) {
      await c.env.DB.prepare(
        `UPDATE shift_requests SET parsed_constraints_json = NULL, updated_at = datetime('now') WHERE request_id = ?`,
      )
        .bind(targetRow.request_id)
        .run();
    }

    const res: ParseMemoResponse = {
      request_id: targetRow?.request_id,
      skipped: true,
      reason: 'EMPTY_MEMO',
      parsed_constraints: null,
    };
    return c.json(res);
  }

  const storeId = targetRow?.store_id ?? body.store_id?.trim() ?? authenticatedStaffStoreId;
  const staffRows = storeId
    ? (
        await c.env.DB.prepare('SELECT display_name FROM staff WHERE store_id = ?')
          .bind(storeId)
          .all<Pick<StaffRow, 'display_name'>>()
      ).results
    : [];

  const sanitizedMemo = sanitizeMemoForAi(
    trimmedMemo,
    staffRows.map((s) => s.display_name),
  );

  if (!sanitizedMemo) {
    const res: ParseMemoResponse = {
      request_id: targetRow?.request_id,
      skipped: true,
      reason: 'EMPTY_MEMO',
      parsed_constraints: null,
    };
    return c.json(res);
  }

  const promptPayload = {
    target_date: targetRow?.target_date ?? body.target_date ?? null,
    availability_type: targetRow?.availability_type ?? body.availability_type ?? null,
    available_start: targetRow?.available_start ?? body.available_start ?? null,
    available_end: targetRow?.available_end ?? body.available_end ?? null,
    raw_memo: sanitizedMemo,
  };

  assertNoSensitiveDataForAi(promptPayload, staffRows);

  let aiResult: ParsedConstraints;
  try {
    aiResult = await callGeminiStructured<ParsedConstraints>({
      apiKey: c.env.GEMINI_API_KEY ?? '',
      model: c.env.GEMINI_MODEL || 'gemini-3.5-flash',
      systemInstruction: [
        'あなたはシフト管理アプリの制約解析アシスタントです。',
        'スタッフの自由記述メモ(raw_memo)から、シフト作成に必要な制約だけを構造化JSONで抽出してください。',
        '時刻は必ず24時間表記の HH:MM 形式にし、該当しない項目は null にしてください。',
      ].join('\n'),
      userPrompt: `以下の匿名化された希望シフト情報を解析してください:\n${JSON.stringify(promptPayload)}`,
      responseSchema: PARSE_MEMO_SCHEMA,
      temperature: 0.1,
    });
  } catch (err) {
    const handled = handleGeminiError(err);
    return c.json(handled.body, handled.status);
  }

  // TS側でAI返却値の妥当性を正規化
  const normalized: ParsedConstraints = {
    earliest_start:
      aiResult.earliest_start && isValidTimeHHMM(aiResult.earliest_start)
        ? aiResult.earliest_start
        : null,
    latest_end:
      aiResult.latest_end && isValidTimeHHMM(aiResult.latest_end)
        ? aiResult.latest_end
        : null,
    preferred_role:
      aiResult.preferred_role && isValidRoleSkill(aiResult.preferred_role)
        ? aiResult.preferred_role
        : null,
    max_hours_note:
      typeof aiResult.max_hours_note === 'number' &&
      Number.isFinite(aiResult.max_hours_note) &&
      aiResult.max_hours_note > 0
        ? aiResult.max_hours_note
        : null,
    is_tentative: Boolean(aiResult.is_tentative),
    notes: typeof aiResult.notes === 'string' ? aiResult.notes.trim() : '',
  };

  if (targetRow) {
    await c.env.DB.prepare(
      `UPDATE shift_requests
       SET raw_memo = ?, parsed_constraints_json = ?, updated_at = datetime('now')
       WHERE request_id = ?`,
    )
      .bind(trimmedMemo, JSON.stringify(normalized), targetRow.request_id)
      .run();
  }

  const res: ParseMemoResponse = {
    request_id: targetRow?.request_id,
    skipped: false,
    parsed_constraints: normalized,
  };
  return c.json(res);
});

// =============================================================================
// 2. POST /api/shifts/generate
//    7日ごとのチャンクに分割して順次Geminiを叩き、TS側で休憩・労務アラートを確定付与
// =============================================================================
aiRoutes.post('/shifts/generate', requireManagerAuth, async (c) => {
  const body = await c.req.json<{
    store_id?: string;
    from?: string;
    to?: string;
    save?: boolean;
  }>();

  const storeId = body.store_id?.trim() || 'store_01';
  const from = body.from?.trim();
  const to = body.to?.trim();
  const shouldSave = body.save !== false;

  if (!from || !to || !isValidDateYYYYMMDD(from) || !isValidDateYYYYMMDD(to)) {
    return c.json(
      { error: 'Validation error', message: 'from と to は YYYY-MM-DD 形式で指定してください。' },
      400,
    );
  }
  if (from > to) {
    return c.json(
      { error: 'Validation error', message: '終了日(to)は開始日(from)以降にしてください。' },
      400,
    );
  }

  const allDates = enumerateDatesYYYYMMDD(from, to);
  if (allDates.length > 35) {
    return c.json(
      { error: 'Validation error', message: '一度に生成できる期間は最大35日間です。' },
      400,
    );
  }

  const store = await c.env.DB.prepare('SELECT * FROM stores WHERE store_id = ?')
    .bind(storeId)
    .first<StoreRow>();
  if (!store) {
    return c.json({ error: 'Store not found', message: '指定された店舗が見つかりません。' }, 404);
  }

  // 前後7日分の既存シフトも取得し、連勤や週40h・確定済みシフトを正確に考慮
  const contextFrom = addDaysYYYYMMDD(from, -7);
  const contextTo = addDaysYYYYMMDD(to, 7);

  const [staffRes, reqRes, existingShiftRes] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM staff WHERE store_id = ? ORDER BY staff_id ASC')
      .bind(storeId)
      .all<StaffRow>(),
    c.env.DB.prepare(
      `SELECT * FROM shift_requests
       WHERE store_id = ? AND target_date >= ? AND target_date <= ?
       ORDER BY target_date ASC, staff_id ASC`,
    )
      .bind(storeId, from, to)
      .all<ShiftRequestRow>(),
    c.env.DB.prepare(
      `SELECT * FROM shifts
       WHERE store_id = ? AND shift_date >= ? AND shift_date <= ?
       ORDER BY shift_date ASC, start_time ASC`,
    )
      .bind(storeId, contextFrom, contextTo)
      .all<ShiftRow>(),
  ]);

  if (staffRes.results.length === 0) {
    return c.json(
      { error: 'No staff', message: '店舗にスタッフが登録されていないためシフトを生成できません。' },
      400,
    );
  }

  const chunks = chunkDates(allDates, 7);
  const collectedRawShifts: RawGeneratedShift[] = [];
  const accumulatedDraftsForPrompt: NormalizedShiftDraft[] = [];
  const summaryNotesList: string[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const chunkRequests = reqRes.results.filter(
      (r) => r.target_date >= chunk.from && r.target_date <= chunk.to,
    );
    const anonymizedContext = buildAnonymizedSchedulingContext(
      store,
      staffRes.results,
      chunkRequests,
    );

    const confirmedInChunk = existingShiftRes.results
      .filter(
        (s) => s.shift_date >= chunk.from && s.shift_date <= chunk.to && s.is_confirmed === 1,
      )
      .map((s) => ({
        staff_id: s.staff_id,
        shift_date: s.shift_date,
        start_time: s.start_time,
        end_time: s.end_time,
        assigned_role: s.assigned_role,
      }));

    const chunkPayload = {
      chunk_index: i + 1,
      total_chunks: chunks.length,
      target_dates: chunk.dates.map((date) => ({
        date,
        weekday: getWeekdayKey(date),
      })),
      ...anonymizedContext,
      confirmed_shifts_to_keep: confirmedInChunk,
      prior_chunk_staff_load:
        i > 0 ? buildPriorChunkSummaryForPrompt(accumulatedDraftsForPrompt, chunk.from) : [],
    };

    // 送信直前ガード: 実名・時給・トークンが混入していないことを検証
    assertNoSensitiveDataForAi(chunkPayload, staffRes.results);

    let chunkOutput: { shifts: RawGeneratedShift[]; summary_notes: string };
    try {
      chunkOutput = await callGeminiStructured<{
        shifts: RawGeneratedShift[];
        summary_notes: string;
      }>({
        apiKey: c.env.GEMINI_API_KEY ?? '',
        model: c.env.GEMINI_MODEL || 'gemini-3.5-flash',
        systemInstruction: [
          'あなたは飲食・小売店のプロフェッショナルなシフト編成AIです。',
          '与えられた匿名スタッフID(staff_id)・スキル・希望時間・自然文メモ・店舗の必要枠(required_slots)をもとに、最適なシフト案を作成してください。',
          '【必須ルール】',
          '1. スタッフの希望(unavailable日は絶対に入れない / available・partialの時間範囲内、parsed_constraintsのearliest_start・latest_end・is_tentative)を厳守する。',
          '2. 1人1日1シフトまで、店舗営業時間(open_time〜close_time)内に収める。',
          '3. 保有スキル(role_skills)に合う役割(assigned_role)を割り当て、各時間帯の必要スキル・必要人数を満たすよう優先配置する。',
          '4. 各スタッフの週上限時間(max_hours_per_week)と扶養内フラグ(is_dependent:trueのスタッフは週20h以内目安・上限厳守)を超えないように配慮する。',
          '5. 6連勤以上を避け、公平に休日を確保する。',
          '6. confirmed_shifts_to_keep にある確定済みシフトと同一人物・同日が重複しないようにする。',
          '7. 出力の staff_id は入力にある staff_01 等のIDのみを使い、個人名は書かない。',
        ].join('\n'),
        userPrompt: `対象期間(${chunk.from}〜${chunk.to})のシフト案を生成してください:\n${JSON.stringify(chunkPayload)}`,
        responseSchema: GENERATE_SHIFTS_SCHEMA,
        temperature: 0.2,
      });
    } catch (err) {
      const handled = handleGeminiError(err);
      return c.json(handled.body, handled.status);
    }

    const chunkRaw = Array.isArray(chunkOutput.shifts) ? chunkOutput.shifts : [];
    collectedRawShifts.push(...chunkRaw);
    if (chunkOutput.summary_notes?.trim()) {
      summaryNotesList.push(
        chunks.length > 1
          ? `[${chunk.from}〜${chunk.to}] ${chunkOutput.summary_notes.trim()}`
          : chunkOutput.summary_notes.trim(),
      );
    }

    // 次のチャンクへ実働負荷・連勤情報を引き継ぐため仮確定
    const intermediate = finalizeGeneratedShifts({
      rawShifts: chunkRaw,
      store,
      staffRows: staffRes.results,
      requestRows: chunkRequests,
      existingShifts: existingShiftRes.results,
      from: chunk.from,
      to: chunk.to,
    });
    accumulatedDraftsForPrompt.push(...intermediate.drafts);
  }

  // 全期間を通じた最終バリデーション・法定休憩自動付与・労務アラート算出
  const finalized = finalizeGeneratedShifts({
    rawShifts: collectedRawShifts,
    store,
    staffRows: staffRes.results,
    requestRows: reqRes.results,
    existingShifts: existingShiftRes.results,
    from,
    to,
  });

  const nameMap = buildStaffNameMap(staffRes.results);
  let savedShiftDtos: Array<ShiftDto & { display_name?: string }> = [];

  if (shouldSave) {
    // 未確定シフト(is_confirmed = 0)を削除し、今回の生成結果を保存（確定済みシフトは保護）
    const deleteStmt = c.env.DB.prepare(
      `DELETE FROM shifts
       WHERE store_id = ? AND shift_date >= ? AND shift_date <= ? AND is_confirmed = 0`,
    ).bind(storeId, from, to);

    const insertStmt = c.env.DB.prepare(
      `INSERT INTO shifts (
         shift_id, store_id, staff_id, shift_date, start_time, end_time,
         break_minutes, assigned_role, ai_reasoning, compliance_warnings_json, is_confirmed
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    );

    const insertedIds: string[] = [];
    const batchStmts: D1PreparedStatement[] = [deleteStmt];

    for (const draft of finalized.drafts) {
      const shiftId = generateId('shf');
      insertedIds.push(shiftId);
      batchStmts.push(
        insertStmt.bind(
          shiftId,
          storeId,
          draft.staff_id,
          draft.shift_date,
          draft.start_time,
          draft.end_time,
          draft.break_minutes,
          draft.assigned_role,
          draft.ai_reasoning,
          JSON.stringify(draft.compliance_warnings),
        ),
      );
    }

    await c.env.DB.batch(batchStmts);

    const { results: storedRows } = await c.env.DB.prepare(
      `SELECT * FROM shifts
       WHERE store_id = ? AND shift_date >= ? AND shift_date <= ?
       ORDER BY shift_date ASC, start_time ASC, staff_id ASC`,
    )
      .bind(storeId, from, to)
      .all<ShiftRow>();

    savedShiftDtos = storedRows.map((row) => ({
      shift_id: row.shift_id,
      store_id: row.store_id,
      staff_id: row.staff_id,
      display_name: nameMap[row.staff_id],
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
    }));
  } else {
    savedShiftDtos = finalized.drafts.map((draft, idx) => ({
      shift_id: `preview_${idx + 1}`,
      store_id: storeId,
      staff_id: draft.staff_id,
      display_name: nameMap[draft.staff_id],
      shift_date: draft.shift_date,
      start_time: draft.start_time,
      end_time: draft.end_time,
      break_minutes: draft.break_minutes,
      assigned_role: draft.assigned_role,
      ai_reasoning: draft.ai_reasoning,
      compliance_warnings: draft.compliance_warnings,
      is_confirmed: false,
    }));
  }

  const res: GenerateShiftsResponse = {
    store_id: storeId,
    from,
    to,
    chunks_processed: chunks.length,
    saved: shouldSave,
    shifts: savedShiftDtos,
    coverage_warnings: finalized.coverageWarnings,
    staff_summaries: finalized.staffSummaries,
    summary_notes: summaryNotesList.join('\n'),
  };

  return c.json(res);
});

// =============================================================================
// 3. POST /api/shifts/find-substitute
//    欠勤枠に合う出勤可能スタッフを抽出し、代打募集メッセージ文面を生成
// =============================================================================
aiRoutes.post('/shifts/find-substitute', requireManagerAuth, async (c) => {
  const body = await c.req.json<{
    store_id?: string;
    shift_id?: string;
    shift_date?: string;
    start_time?: string;
    end_time?: string;
    assigned_role?: string;
    exclude_staff_id?: string;
    reason?: string;
  }>();

  const storeId = body.store_id?.trim() || 'store_01';
  let targetDate = body.shift_date?.trim();
  let startTime = body.start_time?.trim();
  let endTime = body.end_time?.trim();
  let assignedRole = body.assigned_role?.trim();
  let excludeStaffId = body.exclude_staff_id?.trim();
  let targetShiftId: string | undefined;

  if (body.shift_id?.trim()) {
    const shiftRow = await c.env.DB.prepare(
      'SELECT * FROM shifts WHERE store_id = ? AND shift_id = ? LIMIT 1',
    )
      .bind(storeId, body.shift_id.trim())
      .first<ShiftRow>();

    if (!shiftRow) {
      return c.json({ error: 'Shift not found', message: '指定されたシフトが見つかりません。' }, 404);
    }

    targetShiftId = shiftRow.shift_id;
    targetDate = targetDate ?? shiftRow.shift_date;
    startTime = startTime ?? shiftRow.start_time;
    endTime = endTime ?? shiftRow.end_time;
    assignedRole = assignedRole ?? shiftRow.assigned_role;
    excludeStaffId = excludeStaffId ?? shiftRow.staff_id;
  }

  if (!targetDate || !isValidDateYYYYMMDD(targetDate)) {
    return c.json({ error: 'Validation error', message: 'shift_date は YYYY-MM-DD 形式で指定してください。' }, 400);
  }
  if (!startTime || !endTime || !isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) {
    return c.json({ error: 'Validation error', message: 'start_time / end_time は HH:MM 形式で指定してください。' }, 400);
  }
  if (timeToMinutes(startTime) >= timeToMinutes(endTime)) {
    return c.json({ error: 'Validation error', message: '終了時間は開始時間より後にしてください。' }, 400);
  }
  if (!assignedRole) {
    return c.json({ error: 'Validation error', message: 'assigned_role は必須です。' }, 400);
  }

  const { weekStart, weekEnd } = getIsoWeekRange(targetDate);
  const aroundFrom = addDaysYYYYMMDD(weekStart, -6);
  const aroundTo = addDaysYYYYMMDD(weekEnd, 6);

  const [staffRes, reqRes, aroundShiftRes] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM staff WHERE store_id = ? ORDER BY staff_id ASC')
      .bind(storeId)
      .all<StaffRow>(),
    c.env.DB.prepare(
      'SELECT * FROM shift_requests WHERE store_id = ? AND target_date = ?',
    )
      .bind(storeId, targetDate)
      .all<ShiftRequestRow>(),
    c.env.DB.prepare(
      `SELECT * FROM shifts
       WHERE store_id = ? AND shift_date >= ? AND shift_date <= ?`,
    )
      .bind(storeId, aroundFrom, aroundTo)
      .all<ShiftRow>(),
  ]);

  const { breakMinutes, candidates } = evaluateSubstituteCandidates({
    targetDate,
    startTime,
    endTime,
    assignedRole,
    excludeStaffId,
    staffRows: staffRes.results,
    dayRequests: reqRes.results,
    aroundShifts: aroundShiftRes.results,
  });

  const displayNames = staffRes.results.map((s) => s.display_name);
  const sanitizedReason = sanitizeMemoForAi(body.reason ?? null, displayNames);

  // Gemini へ渡す匿名化候補一覧（実名・時給・トークンは一切除外）
  const anonymizedCandidates = candidates.slice(0, 10).map((cand) => ({
    staff_id: cand.staff_id,
    role_skills: cand.role_skills,
    availability_status: cand.availability_status,
    available_start: cand.available_start,
    available_end: cand.available_end,
    raw_memo: sanitizeMemoForAi(cand.raw_memo, displayNames),
    current_weekly_hours: cand.current_weekly_hours,
    projected_weekly_hours: cand.projected_weekly_hours,
    max_hours_per_week: cand.max_hours_per_week,
    is_dependent: cand.is_dependent,
    consecutive_days_if_assigned: cand.consecutive_days_if_assigned,
    warnings: cand.warnings,
    ts_match_score: cand.match_score,
  }));

  const promptPayload = {
    target_slot: {
      shift_date: targetDate,
      weekday: getWeekdayKey(targetDate),
      start_time: startTime,
      end_time: endTime,
      break_minutes: breakMinutes,
      assigned_role: assignedRole,
      absence_reason: sanitizedReason,
    },
    candidates: anonymizedCandidates,
  };

  assertNoSensitiveDataForAi(promptPayload, staffRes.results);

  let aiOutput: {
    recommended_candidates: Array<{ staff_id: string; priority: number; reason: string }>;
    group_message: string;
    individual_messages: Array<{ staff_id: string; message: string }>;
  };

  try {
    aiOutput = await callGeminiStructured({
      apiKey: c.env.GEMINI_API_KEY ?? '',
      model: c.env.GEMINI_MODEL || 'gemini-3.5-flash',
      systemInstruction: [
        'あなたは店舗のシフト調整アシスタントです。',
        '急な欠勤が発生したシフト枠に対して、匿名候補者リストを評価し、優先順位・推奨理由・代打募集メッセージ文面を作成してください。',
        '【ルール】',
        '1. 候補者の保有スキル、希望状況(available/partial/unknown)、週上限や扶養リスク・連勤警告の有無を踏まえ、負荷が低く適任のスタッフを上位にしてください。',
        '2. group_message は店舗のチャットグループにそのまま送れる丁寧な募集文面（日時・時間・担当ポジション明記、個人名不要）にしてください。',
        '3. individual_messages は上位候補の staff_id ごとに、本人の状況に配慮した丁寧な個別打診文面（名前は書かず呼びかけから始める）を作成してください。',
        '4. 候補者が0人の場合は recommended_candidates と individual_messages を空配列にし、group_message に全体募集文面を生成してください。',
      ].join('\n'),
      userPrompt: `以下の欠勤枠と候補者データをもとに代打提案と募集文面を作成してください:\n${JSON.stringify(promptPayload)}`,
      responseSchema: FIND_SUBSTITUTE_SCHEMA,
      temperature: 0.3,
    });
  } catch (err) {
    const handled = handleGeminiError(err);
    return c.json(handled.body, handled.status);
  }

  const aiRankMap = new Map<string, { priority: number; reason: string }>();
  for (const rec of aiOutput.recommended_candidates ?? []) {
    aiRankMap.set(rec.staff_id, { priority: rec.priority, reason: rec.reason });
  }

  const aiMsgMap = new Map<string, string>();
  for (const msg of aiOutput.individual_messages ?? []) {
    aiMsgMap.set(msg.staff_id, msg.message);
  }

  const recCount = aiOutput.recommended_candidates?.length ?? 0;

  const mergedCandidates: SubstituteCandidateDto[] = candidates.map((cand, index) => {
    const aiRec = aiRankMap.get(cand.staff_id);
    const baseMsg =
      aiMsgMap.get(cand.staff_id) ??
      `${targetDate}（${startTime}〜${endTime}・${assignedRole}）のシフトに欠員が出たため、もしご都合が合えば代打をお願いできますでしょうか。`;

    return {
      staff_id: cand.staff_id,
      display_name: cand.display_name,
      role_skills: cand.role_skills,
      availability_status: cand.availability_status,
      available_start: cand.available_start,
      available_end: cand.available_end,
      current_weekly_hours: cand.current_weekly_hours,
      max_hours_per_week: cand.max_hours_per_week,
      is_dependent: cand.is_dependent,
      consecutive_days_if_assigned: cand.consecutive_days_if_assigned,
      warnings: cand.warnings,
      priority: aiRec?.priority ?? (recCount > 0 ? recCount + index + 1 : index + 1),
      recommendation_reason:
        aiRec?.reason ??
        (cand.warnings.length === 0
          ? 'スキル・希望時間・労働時間上限の条件を満たしています。'
          : '条件は概ね合致しますが、労務アラートを確認してください。'),
      individual_message: `${cand.display_name}さん\n${baseMsg}`,
    };
  });

  mergedCandidates.sort((a, b) => a.priority - b.priority);

  const res: FindSubstituteResponse = {
    store_id: storeId,
    target_slot: {
      shift_id: targetShiftId,
      shift_date: targetDate,
      start_time: startTime,
      end_time: endTime,
      break_minutes: breakMinutes,
      assigned_role: assignedRole,
    },
    candidates: mergedCandidates,
    group_message: aiOutput.group_message,
  };

  return c.json(res);
});
