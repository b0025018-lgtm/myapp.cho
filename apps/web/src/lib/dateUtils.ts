import type { ComplianceWarning, RoleSkill, WeekdayKey } from '@choshux/shared';

export const DEFAULT_WEEK_START = '2026-12-14';

const WEEKDAY_JA = ['日', '月', '火', '水', '木', '金', '土'] as const;

export const ALL_ROLE_SKILLS: readonly RoleSkill[] = [
  'leader',
  'kitchen',
  'hall',
  'drink',
  'register',
  'open_prep',
  'close_work',
];

export const WEEKDAY_ENTRIES: ReadonlyArray<{ key: WeekdayKey; label: string }> = [
  { key: 'mon', label: '月' },
  { key: 'tue', label: '火' },
  { key: 'wed', label: '水' },
  { key: 'thu', label: '木' },
  { key: 'fri', label: '金' },
  { key: 'sat', label: '土' },
  { key: 'sun', label: '日' },
];

export const WARNING_LABELS: Record<ComplianceWarning['code'], string> = {
  BREAK_SHORTAGE: '休憩不足',
  WEEKLY_HOURS_EXCEEDED: '週上限超過',
  DEPENDENT_LIMIT_RISK: '扶養枠注意',
  CONSECUTIVE_DAYS: '連勤注意',
  SKILL_MISMATCH: 'スキル不一致',
  UNDERSTAFFED: '人数不足',
};

export const ROLE_LABELS: Record<RoleSkill | string, string> = {
  leader: 'リーダー',
  kitchen: 'キッチン',
  hall: 'ホール',
  drink: 'ドリンク',
  register: 'レジ',
  open_prep: '開店仕込み',
  close_work: '締め作業',
};

export function getRoleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

export function addDays(dateStr: string, days: number): string {
  const date = new Date(`${dateStr}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function getWeekDates(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

export function formatDateWithWeekday(dateStr: string): {
  monthDay: string;
  weekday: string;
  isWeekend: boolean;
  dayOfWeek: number;
} {
  const date = new Date(`${dateStr}T00:00:00Z`);
  const dayOfWeek = date.getUTCDay();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  return {
    monthDay: `${month}/${day}`,
    weekday: WEEKDAY_JA[dayOfWeek],
    isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
    dayOfWeek,
  };
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function calcNetHours(startTime: string, endTime: string, breakMinutes: number): number {
  const mins = Math.max(0, timeToMinutes(endTime) - timeToMinutes(startTime) - breakMinutes);
  return Math.round((mins / 60) * 10) / 10;
}

/**
 * 営業時間内の30分刻み時刻リストを生成（既存入力値が30分刻みでない場合も含める）
 */
export function buildTimeOptions(
  openTime = '09:00',
  closeTime = '23:30',
  extraTimes: Array<string | null | undefined> = [],
): string[] {
  const startMin = timeToMinutes(openTime);
  const endMin = timeToMinutes(closeTime);
  const set = new Set<number>();

  for (let m = startMin; m <= endMin; m += 30) {
    set.add(m);
  }
  for (const extra of extraTimes) {
    if (extra && /^\d{2}:\d{2}$/.test(extra)) {
      const m = timeToMinutes(extra);
      if (m >= startMin && m <= endMin) {
        set.add(m);
      }
    }
  }

  return Array.from(set)
    .sort((a, b) => a - b)
    .map((m) => {
      const h = Math.floor(m / 60);
      const min = m % 60;
      return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    });
}
