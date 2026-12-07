import type {
  AnonymizedSchedulingContext,
  AnonymizedShiftRequestForAi,
  AnonymizedStaffForAi,
  ParsedConstraints,
  RequiredSlotsByDay,
  RoleSkill,
  ShiftRequestRow,
  StaffRow,
  StoreRow,
} from '@choshux/shared';

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * 自由記述メモ(raw_memo)の中にスタッフの実名が含まれていた場合にマスクする補助関数
 */
export function sanitizeMemoForAi(
  rawMemo: string | null,
  staffDisplayNames: string[] = [],
): string | null {
  if (!rawMemo) return null;
  let sanitized = rawMemo.trim();
  if (!sanitized) return null;

  for (const fullName of staffDisplayNames) {
    const trimmedName = fullName.trim();
    if (!trimmedName) continue;
    // フルネームおよびスペース区切りの姓・名（2文字以上）をマスク対象にする
    const tokens = [
      trimmedName,
      ...trimmedName.split(/[\s　]+/).filter((part) => part.length >= 2),
    ];
    for (const token of tokens) {
      if (sanitized.includes(token)) {
        sanitized = sanitized.split(token).join('[スタッフ]');
      }
    }
  }

  return sanitized;
}

/**
 * スタッフ一覧から実名(display_name)・時給(hourly_wage)・アクセストークンを除外し、
 * AI推論に必要な匿名ID・スキル・週上限・扶養フラグのみを抽出する。
 */
export function anonymizeStaffForAi(
  staffRows: Array<Omit<StaffRow, 'access_token'> | StaffRow>,
): AnonymizedStaffForAi[] {
  return staffRows.map((row) => ({
    staff_id: row.staff_id,
    role_skills: safeJsonParse<RoleSkill[]>(row.role_skills_json, []),
    max_hours_per_week: row.max_hours_per_week,
    is_dependent: Boolean(row.is_dependent),
  }));
}

/**
 * 希望シフト一覧から管理用ID等を除外し、AI推論に必要な匿名ID・日付・希望時間・メモのみを抽出する。
 */
export function anonymizeShiftRequestsForAi(
  requestRows: ShiftRequestRow[],
  staffDisplayNames: string[] = [],
): AnonymizedShiftRequestForAi[] {
  return requestRows.map((row) => ({
    staff_id: row.staff_id,
    target_date: row.target_date,
    availability_type: row.availability_type,
    available_start: row.available_start,
    available_end: row.available_end,
    raw_memo: sanitizeMemoForAi(row.raw_memo, staffDisplayNames),
    parsed_constraints: row.parsed_constraints_json
      ? safeJsonParse<ParsedConstraints | null>(row.parsed_constraints_json, null)
      : null,
  }));
}

/**
 * 店舗・スタッフ・希望シフトから Gemini API 送信用の完全匿名コンテキストを生成する。
 * display_name / hourly_wage / access_token は一切含まれない。
 */
export function buildAnonymizedSchedulingContext(
  store: StoreRow,
  staffRows: Array<Omit<StaffRow, 'access_token'> | StaffRow>,
  requestRows: ShiftRequestRow[],
): AnonymizedSchedulingContext {
  const displayNames = staffRows.map((s) => s.display_name);

  return {
    store: {
      store_id: store.store_id,
      open_time: store.open_time,
      close_time: store.close_time,
      required_slots: safeJsonParse<RequiredSlotsByDay>(
        store.required_slots_json,
        {
          mon: [],
          tue: [],
          wed: [],
          thu: [],
          fri: [],
          sat: [],
          sun: [],
        },
      ),
    },
    staff: anonymizeStaffForAi(staffRows),
    requests: anonymizeShiftRequestsForAi(requestRows, displayNames),
  };
}

/**
 * UI返却時に匿名ID(staff_id)から表示名(display_name)を引き直すためのマップ生成ヘルパー
 */
export function buildStaffNameMap(
  staffRows: Array<Pick<StaffRow, 'staff_id' | 'display_name'>>,
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const row of staffRows) {
    map[row.staff_id] = row.display_name;
  }
  return map;
}

/**
 * Gemini API 送信直前の最終プライバシー検証ヘルパー
 * 実名(display_name)・時給(hourly_wage)・アクセストークンがペイロードに含まれていないことを保証する。
 */
export function assertNoSensitiveDataForAi(
  payload: unknown,
  staffRows: Array<Pick<StaffRow, 'display_name' | 'access_token'> | Pick<StaffRow, 'display_name'>>,
): void {
  const serialized = JSON.stringify(payload);
  if (
    serialized.includes('"display_name"') ||
    serialized.includes('"hourly_wage"') ||
    serialized.includes('"access_token"')
  ) {
    throw new Error('Privacy guard triggered: sensitive key detected in AI payload');
  }

  for (const row of staffRows) {
    const name = row.display_name?.trim();
    if (name && serialized.includes(name)) {
      throw new Error('Privacy guard triggered: staff display_name detected in AI payload');
    }
    if ('access_token' in row && row.access_token && serialized.includes(row.access_token)) {
      throw new Error('Privacy guard triggered: access_token detected in AI payload');
    }
  }
}
