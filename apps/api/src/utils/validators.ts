import type { AvailabilityType, RoleSkill, WeekdayKey } from '@choshux/shared';

const VALID_SKILLS: ReadonlySet<RoleSkill> = new Set([
  'leader',
  'kitchen',
  'hall',
  'drink',
  'register',
  'open_prep',
  'close_work',
]);

const VALID_AVAILABILITY: ReadonlySet<AvailabilityType> = new Set([
  'available',
  'partial',
  'unavailable',
]);

export function isValidTimeHHMM(value: string): boolean {
  // 00:00 〜 29:59（飲食店深夜営業の 24:00, 25:00 表記にも対応）
  return /^([01]\d|2[0-9]):[0-5]\d$/.test(value);
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function isValidDateYYYYMMDD(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function isValidAvailabilityType(value: unknown): value is AvailabilityType {
  return typeof value === 'string' && VALID_AVAILABILITY.has(value as AvailabilityType);
}

export function normalizeRoleSkills(skills: unknown): RoleSkill[] | null {
  if (!Array.isArray(skills)) return null;
  const normalized: RoleSkill[] = [];
  for (const item of skills) {
    if (typeof item !== 'string' || !VALID_SKILLS.has(item as RoleSkill)) {
      return null;
    }
    if (!normalized.includes(item as RoleSkill)) {
      normalized.push(item as RoleSkill);
    }
  }
  return normalized;
}

/**
 * 暗号学的に安全なランダムトークン生成（access_token用）
 */
export function generateSecureToken(prefix = 'tok'): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

/**
 * 暗号学的に安全な一意ID生成
 */
export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/**
 * 労働基準法に基づく必要休憩時間(分)を算出
 * - 6時間超〜8時間以下: 45分以上
 * - 8時間超: 60分以上
 */
export function getRequiredBreakMinutes(startTime: string, endTime: string): number {
  const durationMinutes = timeToMinutes(endTime) - timeToMinutes(startTime);
  if (durationMinutes > 8 * 60) return 60;
  if (durationMinutes > 6 * 60) return 45;
  return 0;
}

export function isValidRoleSkill(value: unknown): value is RoleSkill {
  return typeof value === 'string' && VALID_SKILLS.has(value as RoleSkill);
}

/**
 * YYYY-MM-DD に日数を加算して YYYY-MM-DD を返す（UTC基準でタイムゾーンずれなし）
 */
export function addDaysYYYYMMDD(dateStr: string, days: number): string {
  const date = new Date(`${dateStr}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * from 〜 to の全日付配列（両端含む）を生成する
 */
export function enumerateDatesYYYYMMDD(from: string, to: string): string[] {
  const dates: string[] = [];
  let cursor = from;
  while (cursor <= to) {
    dates.push(cursor);
    cursor = addDaysYYYYMMDD(cursor, 1);
  }
  return dates;
}

/**
 * 日付配列を指定サイズ（デフォルト7日=1週間）のチャンクに分割する
 */
export function chunkDates(dates: string[], chunkSize = 7): Array<{ from: string; to: string; dates: string[] }> {
  const chunks: Array<{ from: string; to: string; dates: string[] }> = [];
  for (let i = 0; i < dates.length; i += chunkSize) {
    const slice = dates.slice(i, i + chunkSize);
    if (slice.length > 0) {
      chunks.push({
        from: slice[0],
        to: slice[slice.length - 1],
        dates: slice,
      });
    }
  }
  return chunks;
}

const WEEKDAY_KEYS: readonly WeekdayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function getWeekdayKey(dateStr: string): WeekdayKey {
  const date = new Date(`${dateStr}T00:00:00Z`);
  return WEEKDAY_KEYS[date.getUTCDay()];
}

/**
 * 指定日付が含まれる週の月曜日〜日曜日の日付範囲を返す
 */
export function getIsoWeekRange(dateStr: string): { weekStart: string; weekEnd: string } {
  const date = new Date(`${dateStr}T00:00:00Z`);
  const day = date.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const weekStart = addDaysYYYYMMDD(dateStr, diffToMon);
  const weekEnd = addDaysYYYYMMDD(weekStart, 6);
  return { weekStart, weekEnd };
}

export function intervalsOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return timeToMinutes(aStart) < timeToMinutes(bEnd) && timeToMinutes(bStart) < timeToMinutes(aEnd);
}
