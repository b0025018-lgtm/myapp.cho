import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ShiftDto } from '@choshux/shared';
import {
  addDays,
  calcNetHours,
  DEFAULT_WEEK_START,
  formatDateWithWeekday,
  getRoleLabel,
} from '../../lib/dateUtils.ts';
import { fetchMyConfirmedShifts } from '../../lib/staffApi.ts';

interface StaffConfirmedPageProps {
  token: string;
}

export function StaffConfirmedPage({ token }: StaffConfirmedPageProps) {
  const [filterMode, setFilterMode] = useState<'week' | 'all'>('week');
  const [weekStart, setWeekStart] = useState<string>(DEFAULT_WEEK_START);
  const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);

  const [shifts, setShifts] = useState<ShiftDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadShifts = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res =
        filterMode === 'week'
          ? await fetchMyConfirmedShifts(token, weekStart, weekEnd)
          : await fetchMyConfirmedShifts(token);
      setShifts(res.shifts);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '確定シフトの読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [token, filterMode, weekStart, weekEnd]);

  useEffect(() => {
    void loadShifts();
  }, [loadShifts]);

  const totalNetHours = useMemo(() => {
    const sum = shifts.reduce(
      (acc, s) => acc + calcNetHours(s.start_time, s.end_time, s.break_minutes),
      0,
    );
    return Math.round(sum * 10) / 10;
  }, [shifts]);

  const weekRangeLabel = useMemo(() => {
    const s = formatDateWithWeekday(weekStart);
    const e = formatDateWithWeekday(weekEnd);
    return `${s.monthDay}(${s.weekday}) 〜 ${e.monthDay}(${e.weekday})`;
  }, [weekStart, weekEnd]);

  return (
    <div className="space-y-4">
      {/* 期間切り替えヘッダー */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setFilterMode('week')}
            className={`rounded-lg py-1.5 text-xs font-bold transition ${
              filterMode === 'week'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            週間表示
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`rounded-lg py-1.5 text-xs font-bold transition ${
              filterMode === 'all'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            すべて表示
          </button>
        </div>

        {filterMode === 'week' && (
          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setWeekStart((prev) => addDays(prev, -7))}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
            >
              ← 前週
            </button>
            <p className="text-sm font-bold text-slate-900">{weekRangeLabel}</p>
            <button
              type="button"
              onClick={() => setWeekStart((prev) => addDays(prev, 7))}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
            >
              次週 →
            </button>
          </div>
        )}

        {/* 合計サマリー */}
        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3">
          <div className="rounded-xl bg-slate-50 px-3 py-2">
            <p className="text-[11px] text-slate-500">確定シフト</p>
            <p className="text-base font-bold text-slate-900">{shifts.length}日</p>
          </div>
          <div className="rounded-xl bg-emerald-50/70 px-3 py-2">
            <p className="text-[11px] text-emerald-700">予定実働合計</p>
            <p className="text-base font-bold text-emerald-900">{totalNetHours}時間</p>
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-medium text-rose-700">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          確定シフトを読み込んでいます...
        </div>
      ) : shifts.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
          <p className="text-sm font-bold text-slate-700">確定済みのシフトはまだありません</p>
          <p className="mt-1.5 text-xs text-slate-500">
            店長がシフトを最終確定すると、ここに自分の出勤スケジュールが表示されます。
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {shifts.map((shift) => {
            const { monthDay, weekday, dayOfWeek } = formatDateWithWeekday(shift.shift_date);
            const netHours = calcNetHours(
              shift.start_time,
              shift.end_time,
              shift.break_minutes,
            );

            return (
              <article
                key={shift.shift_id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`inline-flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold ${
                        dayOfWeek === 0
                          ? 'bg-rose-50 text-rose-600'
                          : dayOfWeek === 6
                            ? 'bg-sky-50 text-sky-600'
                            : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {weekday}
                    </span>
                    <div>
                      <p className="text-base font-bold text-slate-900">
                        {shift.shift_date.slice(0, 4)}/{monthDay}
                      </p>
                      <p className="text-xs font-medium text-slate-500">
                        担当：{getRoleLabel(shift.assigned_role)}
                      </p>
                    </div>
                  </div>

                  <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                    確定済み
                  </span>
                </div>

                <div className="mt-3 flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5">
                  <div>
                    <p className="text-base font-bold tracking-tight text-slate-900">
                      {shift.start_time} 〜 {shift.end_time}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      休憩 {shift.break_minutes}分
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-xs text-slate-500">実働</span>
                    <p className="text-sm font-bold text-emerald-700">{netHours}h</p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
