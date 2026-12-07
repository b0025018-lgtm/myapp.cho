import type {
  AvailabilityType,
  ComplianceWarning,
  ParsedConstraints,
  RequiredSlotsByDay,
  RoleSkill,
  ShiftCoverageWarning,
  ShiftDto,
  ShiftRequestRow,
  ShiftRow,
  StaffRow,
  StaffWeeklySummary,
  StoreRow,
} from '@choshux/shared';
import {
  addDaysYYYYMMDD,
  enumerateDatesYYYYMMDD,
  getIsoWeekRange,
  getRequiredBreakMinutes,
  getWeekdayKey,
  intervalsOverlap,
  isValidDateYYYYMMDD,
  isValidRoleSkill,
  isValidTimeHHMM,
  timeToMinutes,
} from '../utils/validators.js';

export interface RawGeneratedShift {
  staff_id: string;
  shift_date: string;
  start_time: string;
  end_time: string;
  assigned_role: string;
  ai_reasoning?: string | null;
}

export interface NormalizedShiftDraft {
  staff_id: string;
  shift_date: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  assigned_role: string;
  ai_reasoning: string | null;
  compliance_warnings: ComplianceWarning[];
  is_confirmed: boolean;
}

interface StaffProfile {
  staff_id: string;
  display_name: string;
  role_skills: RoleSkill[];
  hourly_wage: number;
  max_hours_per_week: number;
  is_dependent: boolean;
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toStaffProfile(row: StaffRow): StaffProfile {
  return {
    staff_id: row.staff_id,
    display_name: row.display_name,
    role_skills: safeJsonParse<RoleSkill[]>(row.role_skills_json, []),
    hourly_wage: row.hourly_wage,
    max_hours_per_week: row.max_hours_per_week,
    is_dependent: Boolean(row.is_dependent),
  };
}

export function calcWorkMinutes(startTime: string, endTime: string, breakMinutes: number): number {
  return Math.max(0, timeToMinutes(endTime) - timeToMinutes(startTime) - breakMinutes);
}

/**
 * AI が返却したシフト配列に対して TS 側で厳密なバリデーション・法定休憩付与・労務アラート計算を行う。
 * - 不正な staff_id / 日付 / 時刻 / 同日重複 / unavailable 希望との衝突を排除
 * - 法定休憩（6h超: 45分, 8h超: 60分）を自動付与
 * - 週40時間超過・個別週上限超過・扶養枠超過リスク・6連勤以上・スキル不一致のアラートを付与
 * - 店舗の必要人数・スキル枠に対する不足警告 (coverage_warnings) を算出
 */
export function finalizeGeneratedShifts(params: {
  rawShifts: RawGeneratedShift[];
  store: StoreRow;
  staffRows: StaffRow[];
  requestRows: ShiftRequestRow[];
  existingShifts: ShiftRow[];
  from: string;
  to: string;
}): {
  drafts: NormalizedShiftDraft[];
  coverageWarnings: ShiftCoverageWarning[];
  staffSummaries: StaffWeeklySummary[];
} {
  const { rawShifts, store, staffRows, requestRows, existingShifts, from, to } = params;

  const staffMap = new Map<string, StaffProfile>();
  for (const row of staffRows) {
    staffMap.set(row.staff_id, toStaffProfile(row));
  }

  const requestMap = new Map<string, ShiftRequestRow>();
  for (const req of requestRows) {
    requestMap.set(`${req.staff_id}:${req.target_date}`, req);
  }

  const openMin = timeToMinutes(store.open_time);
  const closeMin = timeToMinutes(store.close_time);

  // 既に存在する確定済み・対象外日付のシフトを保持
  const keptExistingShifts = existingShifts.filter(
    (s) => s.shift_date < from || s.shift_date > to || s.is_confirmed === 1,
  );

  // スタッフ×日付ごとの重複防止セット（既存確定シフト含む）
  const occupiedSlotsByStaffDate = new Map<string, Array<{ start: string; end: string }>>();
  for (const s of keptExistingShifts) {
    const key = `${s.staff_id}:${s.shift_date}`;
    const list = occupiedSlotsByStaffDate.get(key) ?? [];
    list.push({ start: s.start_time, end: s.end_time });
    occupiedSlotsByStaffDate.set(key, list);
  }

  const drafts: NormalizedShiftDraft[] = [];

  for (const item of rawShifts) {
    const staff = staffMap.get(item.staff_id);
    if (!staff) continue;
    if (!isValidDateYYYYMMDD(item.shift_date)) continue;
    if (item.shift_date < from || item.shift_date > to) continue;
    if (!isValidTimeHHMM(item.start_time) || !isValidTimeHHMM(item.end_time)) continue;

    // 店舗営業時間内に収まっているか調整・検証
    const startMin = Math.max(openMin, timeToMinutes(item.start_time));
    const endMin = Math.min(closeMin, timeToMinutes(item.end_time));
    if (startMin >= endMin) continue;

    const normalizedStart = `${String(Math.floor(startMin / 60)).padStart(2, '0')}:${String(startMin % 60).padStart(2, '0')}`;
    const normalizedEnd = `${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}`;

    // unavailable の希望日には入れない
    const req = requestMap.get(`${staff.staff_id}:${item.shift_date}`);
    if (req && req.availability_type === 'unavailable') {
      continue;
    }

    // 同一スタッフの同日時間帯重複を排除
    const occupiedKey = `${staff.staff_id}:${item.shift_date}`;
    const occupiedList = occupiedSlotsByStaffDate.get(occupiedKey) ?? [];
    const hasOverlap = occupiedList.some((slot) =>
      intervalsOverlap(slot.start, slot.end, normalizedStart, normalizedEnd),
    );
    if (hasOverlap) continue;

    occupiedList.push({ start: normalizedStart, end: normalizedEnd });
    occupiedSlotsByStaffDate.set(occupiedKey, occupiedList);

    // 法定休憩時間の自動付与（6h超45分、8h超60分）
    const breakMinutes = getRequiredBreakMinutes(normalizedStart, normalizedEnd);
    const assignedRole = isValidRoleSkill(item.assigned_role)
      ? item.assigned_role
      : (staff.role_skills[0] ?? 'hall');

    const warnings: ComplianceWarning[] = [];

    // スキル不一致チェック
    if (!staff.role_skills.includes(assignedRole)) {
      warnings.push({
        code: 'SKILL_MISMATCH',
        severity: 'warning',
        message: `割り当て役割「${assignedRole}」が保有スキルに含まれていません。`,
      });
    }

    drafts.push({
      staff_id: staff.staff_id,
      shift_date: item.shift_date,
      start_time: normalizedStart,
      end_time: normalizedEnd,
      break_minutes: breakMinutes,
      assigned_role: assignedRole,
      ai_reasoning: item.ai_reasoning?.trim() || null,
      compliance_warnings: warnings,
      is_confirmed: false,
    });
  }

  // 全シフト（既存保持シフト + 新規ドラフト）をまとめて週労働時間・連勤を計算
  type WorkEntry = {
    staff_id: string;
    shift_date: string;
    work_minutes: number;
    draftRef?: NormalizedShiftDraft;
  };

  const entriesByStaff = new Map<string, WorkEntry[]>();
  for (const s of keptExistingShifts) {
    const list = entriesByStaff.get(s.staff_id) ?? [];
    list.push({
      staff_id: s.staff_id,
      shift_date: s.shift_date,
      work_minutes: calcWorkMinutes(s.start_time, s.end_time, s.break_minutes),
    });
    entriesByStaff.set(s.staff_id, list);
  }
  for (const d of drafts) {
    const list = entriesByStaff.get(d.staff_id) ?? [];
    list.push({
      staff_id: d.staff_id,
      shift_date: d.shift_date,
      work_minutes: calcWorkMinutes(d.start_time, d.end_time, d.break_minutes),
      draftRef: d,
    });
    entriesByStaff.set(d.staff_id, list);
  }

  const staffSummaries: StaffWeeklySummary[] = [];

  for (const staff of staffMap.values()) {
    const allEntries = entriesByStaff.get(staff.staff_id) ?? [];
    const targetEntries = allEntries.filter(
      (e) => e.shift_date >= from && e.shift_date <= to,
    );

    // 週ごとの実働集計
    const minutesByWeek = new Map<string, { weekStart: string; totalMinutes: number; entries: WorkEntry[] }>();
    for (const entry of allEntries) {
      const { weekStart } = getIsoWeekRange(entry.shift_date);
      const bucket = minutesByWeek.get(weekStart) ?? {
        weekStart,
        totalMinutes: 0,
        entries: [],
      };
      bucket.totalMinutes += entry.work_minutes;
      bucket.entries.push(entry);
      minutesByWeek.set(weekStart, bucket);
    }

    const staffLevelWarnings: ComplianceWarning[] = [];

    for (const bucket of minutesByWeek.values()) {
      const hours = Math.round((bucket.totalMinutes / 60) * 10) / 10;

      // 週40時間超過チェック（法定労働時間）
      if (bucket.totalMinutes > 40 * 60) {
        const w: ComplianceWarning = {
          code: 'WEEKLY_HOURS_EXCEEDED',
          severity: 'error',
          message: `週の合計実働時間が法定40時間を超過しています（${bucket.weekStart}週: ${hours}h）。`,
        };
        staffLevelWarnings.push(w);
        for (const e of bucket.entries) {
          e.draftRef?.compliance_warnings.push(w);
        }
      } else if (bucket.totalMinutes > staff.max_hours_per_week * 60) {
        // 個別の週上限超過チェック
        const w: ComplianceWarning = {
          code: 'WEEKLY_HOURS_EXCEEDED',
          severity: 'warning',
          message: `設定された週上限（${staff.max_hours_per_week}h）を超過しています（${bucket.weekStart}週: ${hours}h）。`,
        };
        staffLevelWarnings.push(w);
        for (const e of bucket.entries) {
          e.draftRef?.compliance_warnings.push(w);
        }
      }

      // 扶養内希望スタッフの上限超過リスクチェック
      if (staff.is_dependent) {
        // メモ由来の週上限指定がある場合はその最小値を参照
        let effectiveDependentMax = staff.max_hours_per_week;
        for (const e of bucket.entries) {
          const req = requestMap.get(`${staff.staff_id}:${e.shift_date}`);
          if (req?.parsed_constraints_json) {
            const parsed = safeJsonParse<ParsedConstraints | null>(req.parsed_constraints_json, null);
            if (parsed?.max_hours_note && parsed.max_hours_note > 0) {
              effectiveDependentMax = Math.min(effectiveDependentMax, parsed.max_hours_note);
            }
          }
        }

        const estMonthlyPay = Math.round(hours * staff.hourly_wage * 4.33);
        const exceedsDependentHours =
          hours > effectiveDependentMax || hours > 20;
        const exceeds103ManPace = estMonthlyPay >= 85_800; // 年103万の月換算目安

        if (exceedsDependentHours || exceeds103ManPace) {
          const w: ComplianceWarning = {
            code: 'DEPENDENT_LIMIT_RISK',
            severity: 'warning',
            message: `扶養枠の目安を超過するリスクがあります（${bucket.weekStart}週: ${hours}h / 月換算見込 約¥${estMonthlyPay.toLocaleString()}）。`,
          };
          staffLevelWarnings.push(w);
          for (const e of bucket.entries) {
            e.draftRef?.compliance_warnings.push(w);
          }
        }
      }
    }

    // 連勤チェック（全勤務日を昇順に連結して6連勤以上を検出）
    const uniqueDates = Array.from(new Set(allEntries.map((e) => e.shift_date))).sort();
    const streaks: string[][] = [];
    for (const dateStr of uniqueDates) {
      const lastStreak = streaks[streaks.length - 1];
      if (lastStreak && addDaysYYYYMMDD(lastStreak[lastStreak.length - 1], 1) === dateStr) {
        lastStreak.push(dateStr);
      } else {
        streaks.push([dateStr]);
      }
    }

    let maxConsecutiveDays = 0;
    for (const streak of streaks) {
      maxConsecutiveDays = Math.max(maxConsecutiveDays, streak.length);
      if (streak.length >= 6) {
        const streakSet = new Set(streak);
        const w: ComplianceWarning = {
          code: 'CONSECUTIVE_DAYS',
          severity: streak.length >= 7 ? 'error' : 'warning',
          message: `${streak.length}日連続勤務になっています（${streak[0]}〜${streak[streak.length - 1]}）。法定休日の確保を確認してください。`,
        };
        staffLevelWarnings.push(w);
        for (const e of allEntries) {
          if (streakSet.has(e.shift_date)) {
            e.draftRef?.compliance_warnings.push(w);
          }
        }
      }
    }

    const totalTargetMinutes = targetEntries.reduce((sum, e) => sum + e.work_minutes, 0);
    staffSummaries.push({
      staff_id: staff.staff_id,
      display_name: staff.display_name,
      total_work_minutes: totalTargetMinutes,
      total_work_hours: Math.round((totalTargetMinutes / 60) * 10) / 10,
      max_hours_per_week: staff.max_hours_per_week,
      is_dependent: staff.is_dependent,
      shift_count: targetEntries.length,
      max_consecutive_days: maxConsecutiveDays,
      warnings: deduplicateWarnings(staffLevelWarnings),
    });
  }

  for (const d of drafts) {
    d.compliance_warnings = deduplicateWarnings(d.compliance_warnings);
  }

  // 必要人員・スキル充足チェック
  const allShiftsInTarget = [
    ...keptExistingShifts.filter((s) => s.shift_date >= from && s.shift_date <= to).map((s) => ({
      staff_id: s.staff_id,
      shift_date: s.shift_date,
      start_time: s.start_time,
      end_time: s.end_time,
      assigned_role: s.assigned_role,
    })),
    ...drafts.map((d) => ({
      staff_id: d.staff_id,
      shift_date: d.shift_date,
      start_time: d.start_time,
      end_time: d.end_time,
      assigned_role: d.assigned_role,
    })),
  ];

  const coverageWarnings = evaluateSlotCoverage({
    store,
    staffMap,
    shifts: allShiftsInTarget,
    from,
    to,
  });

  // 日付・開始時刻・スタッフID順にソート
  drafts.sort((a, b) =>
    a.shift_date.localeCompare(b.shift_date) ||
    a.start_time.localeCompare(b.start_time) ||
    a.staff_id.localeCompare(b.staff_id),
  );

  return {
    drafts,
    coverageWarnings,
    staffSummaries,
  };
}

function deduplicateWarnings(warnings: ComplianceWarning[]): ComplianceWarning[] {
  const seen = new Set<string>();
  const result: ComplianceWarning[] = [];
  for (const w of warnings) {
    const key = `${w.code}:${w.severity}:${w.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(w);
    }
  }
  return result;
}

function evaluateSlotCoverage(params: {
  store: StoreRow;
  staffMap: Map<string, StaffProfile>;
  shifts: Array<{
    staff_id: string;
    shift_date: string;
    start_time: string;
    end_time: string;
    assigned_role: string;
  }>;
  from: string;
  to: string;
}): ShiftCoverageWarning[] {
  const requiredSlots = safeJsonParse<RequiredSlotsByDay>(params.store.required_slots_json, {
    mon: [],
    tue: [],
    wed: [],
    thu: [],
    fri: [],
    sat: [],
    sun: [],
  });

  const warnings: ShiftCoverageWarning[] = [];
  const dates = enumerateDatesYYYYMMDD(params.from, params.to);

  for (const dateStr of dates) {
    const weekday = getWeekdayKey(dateStr);
    const slots = requiredSlots[weekday] ?? [];
    const dayShifts = params.shifts.filter((s) => s.shift_date === dateStr);

    for (const slot of slots) {
      const slotStart = timeToMinutes(slot.start_time);
      const slotEnd = timeToMinutes(slot.end_time);

      // スロット時間帯と重なるスタッフを抽出（60分以上重複、またはスロット長の半分以上カバー）
      const slotDuration = Math.max(1, slotEnd - slotStart);
      const coveringShifts = dayShifts.filter((s) => {
        const overlap =
          Math.min(slotEnd, timeToMinutes(s.end_time)) -
          Math.max(slotStart, timeToMinutes(s.start_time));
        return overlap >= Math.min(60, Math.floor(slotDuration / 2));
      });

      const assignedCount = new Set(coveringShifts.map((s) => s.staff_id)).size;
      const missingSkills: Partial<Record<RoleSkill, number>> = {};

      for (const [skill, needed] of Object.entries(slot.required_skills ?? {}) as Array<[RoleSkill, number]>) {
        if (!needed || needed <= 0) continue;
        // 該当スキル保有者または該当役割割当者でカウント
        const capableCount = coveringShifts.filter((s) => {
          const profile = params.staffMap.get(s.staff_id);
          return s.assigned_role === skill || Boolean(profile?.role_skills.includes(skill));
        }).length;

        if (capableCount < needed) {
          missingSkills[skill] = needed - capableCount;
        }
      }

      const hasMissingSkills = Object.keys(missingSkills).length > 0;
      if (assignedCount < slot.required_count || hasMissingSkills) {
        const parts: string[] = [];
        if (assignedCount < slot.required_count) {
          parts.push(`人数不足（必要 ${slot.required_count}名 / 配置 ${assignedCount}名）`);
        }
        if (hasMissingSkills) {
          const skillDesc = Object.entries(missingSkills)
            .map(([k, v]) => `${k}:${v}名不足`)
            .join(', ');
          parts.push(`スキル不足（${skillDesc}）`);
        }
        warnings.push({
          date: dateStr,
          slot_label: slot.label,
          start_time: slot.start_time,
          end_time: slot.end_time,
          required_count: slot.required_count,
          assigned_count: assignedCount,
          missing_skills: missingSkills,
          message: `${dateStr} ${slot.label}（${slot.start_time}〜${slot.end_time}）: ${parts.join(' / ')}`,
        });
      }
    }
  }

  return warnings;
}

export interface EvaluatedSubstituteCandidate {
  staff_id: string;
  display_name: string;
  role_skills: RoleSkill[];
  availability_status: 'available' | 'partial' | 'unknown';
  available_start: string | null;
  available_end: string | null;
  raw_memo: string | null;
  current_weekly_hours: number;
  projected_weekly_hours: number;
  max_hours_per_week: number;
  is_dependent: boolean;
  consecutive_days_if_assigned: number;
  warnings: ComplianceWarning[];
  match_score: number;
}

/**
 * 欠勤枠（日時・必要役割）に適合する代打候補スタッフをTS側で厳密に抽出・スコアリングする。
 */
export function evaluateSubstituteCandidates(params: {
  targetDate: string;
  startTime: string;
  endTime: string;
  assignedRole: string;
  excludeStaffId?: string;
  staffRows: StaffRow[];
  dayRequests: ShiftRequestRow[];
  aroundShifts: ShiftRow[];
}): {
  breakMinutes: number;
  candidates: EvaluatedSubstituteCandidate[];
} {
  const {
    targetDate,
    startTime,
    endTime,
    assignedRole,
    excludeStaffId,
    staffRows,
    dayRequests,
    aroundShifts,
  } = params;

  const breakMinutes = getRequiredBreakMinutes(startTime, endTime);
  const addedWorkMinutes = calcWorkMinutes(startTime, endTime, breakMinutes);
  const { weekStart, weekEnd } = getIsoWeekRange(targetDate);

  const reqByStaff = new Map<string, ShiftRequestRow>();
  for (const r of dayRequests) {
    reqByStaff.set(r.staff_id, r);
  }

  const targetStartMin = timeToMinutes(startTime);
  const targetEndMin = timeToMinutes(endTime);

  const candidates: EvaluatedSubstituteCandidate[] = [];

  for (const row of staffRows) {
    if (excludeStaffId && row.staff_id === excludeStaffId) continue;

    const staff = toStaffProfile(row);
    const staffShifts = aroundShifts.filter((s) => s.staff_id === staff.staff_id);

    // 当日すでに重複するシフトが入っている場合は除外
    const hasSameDayConflict = staffShifts.some(
      (s) =>
        s.shift_date === targetDate &&
        intervalsOverlap(s.start_time, s.end_time, startTime, endTime),
    );
    if (hasSameDayConflict) continue;

    // 当日の希望シフトを確認
    const req = reqByStaff.get(staff.staff_id);
    if (req?.availability_type === 'unavailable') {
      continue;
    }

    let availabilityStatus: 'available' | 'partial' | 'unknown' = 'unknown';
    let availableStart: string | null = null;
    let availableEnd: string | null = null;

    if (req) {
      availabilityStatus = req.availability_type === 'available' ? 'available' : 'partial';
      availableStart = req.available_start;
      availableEnd = req.available_end;

      // 希望時間帯が欠勤枠をカバーしているか判定
      if (availableStart && availableEnd) {
        const parsed = req.parsed_constraints_json
          ? safeJsonParse<ParsedConstraints | null>(req.parsed_constraints_json, null)
          : null;
        const effectiveStart = parsed?.earliest_start && timeToMinutes(parsed.earliest_start) > timeToMinutes(availableStart)
          ? parsed.earliest_start
          : availableStart;
        const effectiveEnd = parsed?.latest_end && timeToMinutes(parsed.latest_end) < timeToMinutes(availableEnd)
          ? parsed.latest_end
          : availableEnd;

        if (
          timeToMinutes(effectiveStart) > targetStartMin ||
          timeToMinutes(effectiveEnd) < targetEndMin
        ) {
          // 希望時間が欠勤枠に収まらない場合は除外
          continue;
        }
      }
    }

    // 週の実働時間を集計
    const weeklyShifts = staffShifts.filter(
      (s) => s.shift_date >= weekStart && s.shift_date <= weekEnd,
    );
    const currentWeeklyMinutes = weeklyShifts.reduce(
      (sum, s) => sum + calcWorkMinutes(s.start_time, s.end_time, s.break_minutes),
      0,
    );
    const projectedWeeklyMinutes = currentWeeklyMinutes + addedWorkMinutes;
    const currentWeeklyHours = Math.round((currentWeeklyMinutes / 60) * 10) / 10;
    const projectedWeeklyHours = Math.round((projectedWeeklyMinutes / 60) * 10) / 10;

    // 連勤日数を計算（targetDate を追加した場合）
    const dateSet = new Set(staffShifts.map((s) => s.shift_date));
    dateSet.add(targetDate);
    let consecutive = 1;
    let cursor = addDaysYYYYMMDD(targetDate, -1);
    while (dateSet.has(cursor)) {
      consecutive++;
      cursor = addDaysYYYYMMDD(cursor, -1);
    }
    cursor = addDaysYYYYMMDD(targetDate, 1);
    while (dateSet.has(cursor)) {
      consecutive++;
      cursor = addDaysYYYYMMDD(cursor, 1);
    }

    const warnings: ComplianceWarning[] = [];
    const hasSkill = staff.role_skills.includes(assignedRole as RoleSkill);
    if (!hasSkill) {
      warnings.push({
        code: 'SKILL_MISMATCH',
        severity: 'warning',
        message: `必要役割「${assignedRole}」の登録スキルがありません。`,
      });
    }

    if (projectedWeeklyMinutes > 40 * 60) {
      warnings.push({
        code: 'WEEKLY_HOURS_EXCEEDED',
        severity: 'error',
        message: `代打に入ると週40時間を超過します（${projectedWeeklyHours}h）。`,
      });
    } else if (projectedWeeklyMinutes > staff.max_hours_per_week * 60) {
      warnings.push({
        code: 'WEEKLY_HOURS_EXCEEDED',
        severity: 'warning',
        message: `週上限（${staff.max_hours_per_week}h）を超過します（${projectedWeeklyHours}h）。`,
      });
    }

    if (staff.is_dependent) {
      const estMonthlyPay = Math.round(projectedWeeklyHours * staff.hourly_wage * 4.33);
      if (projectedWeeklyHours > staff.max_hours_per_week || projectedWeeklyHours > 20 || estMonthlyPay >= 85_800) {
        warnings.push({
          code: 'DEPENDENT_LIMIT_RISK',
          severity: 'warning',
          message: `扶養枠の目安を超過する恐れがあります（週${projectedWeeklyHours}h / 月換算 約¥${estMonthlyPay.toLocaleString()}）。`,
        });
      }
    }

    if (consecutive >= 6) {
      warnings.push({
        code: 'CONSECUTIVE_DAYS',
        severity: consecutive >= 7 ? 'error' : 'warning',
        message: `代打に入ると${consecutive}連勤になります。`,
      });
    }

    // スコアリング（高いほど推奨度が高い）
    let score = 100;
    if (hasSkill) score += 50;
    if (availabilityStatus === 'available') score += 30;
    else if (availabilityStatus === 'partial') score += 20;
    else score -= 10; // unknown

    for (const w of warnings) {
      score -= w.severity === 'error' ? 60 : 20;
    }

    // 週上限に余裕があるスタッフを優遇
    const remainingRatio = Math.max(
      0,
      (staff.max_hours_per_week - projectedWeeklyHours) / Math.max(1, staff.max_hours_per_week),
    );
    score += Math.round(remainingRatio * 15);

    candidates.push({
      staff_id: staff.staff_id,
      display_name: staff.display_name,
      role_skills: staff.role_skills,
      availability_status: availabilityStatus,
      available_start: availableStart,
      available_end: availableEnd,
      raw_memo: req?.raw_memo ?? null,
      current_weekly_hours: currentWeeklyHours,
      projected_weekly_hours: projectedWeeklyHours,
      max_hours_per_week: staff.max_hours_per_week,
      is_dependent: staff.is_dependent,
      consecutive_days_if_assigned: consecutive,
      warnings,
      match_score: score,
    });
  }

  candidates.sort((a, b) => b.match_score - a.match_score || a.staff_id.localeCompare(b.staff_id));

  return {
    breakMinutes,
    candidates,
  };
}

/**
 * 直前チャンクまでの累計実働時間・末尾連勤日数を計算し、次の7日チャンクのプロンプトへ引き継ぐ（匿名IDのみ）
 */
export function buildPriorChunkSummaryForPrompt(
  priorDrafts: NormalizedShiftDraft[],
  chunkStartDate: string,
): Array<{ staff_id: string; accumulated_hours: number; trailing_consecutive_days: number }> {
  const byStaff = new Map<string, NormalizedShiftDraft[]>();
  for (const d of priorDrafts) {
    const list = byStaff.get(d.staff_id) ?? [];
    list.push(d);
    byStaff.set(d.staff_id, list);
  }

  const summaries: Array<{
    staff_id: string;
    accumulated_hours: number;
    trailing_consecutive_days: number;
  }> = [];

  for (const [staffId, list] of byStaff.entries()) {
    const totalMin = list.reduce(
      (sum, d) => sum + calcWorkMinutes(d.start_time, d.end_time, d.break_minutes),
      0,
    );
    const dateSet = new Set(list.map((d) => d.shift_date));
    let trailing = 0;
    let cursor = addDaysYYYYMMDD(chunkStartDate, -1);
    while (dateSet.has(cursor)) {
      trailing++;
      cursor = addDaysYYYYMMDD(cursor, -1);
    }
    summaries.push({
      staff_id: staffId,
      accumulated_hours: Math.round((totalMin / 60) * 10) / 10,
      trailing_consecutive_days: trailing,
    });
  }

  return summaries;
}
