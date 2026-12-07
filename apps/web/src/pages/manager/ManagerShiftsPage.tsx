import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type {
  RoleSkill,
  ShiftCoverageWarning,
  StaffDto,
  StaffWeeklySummary,
  StoreDto,
} from '@choshux/shared';
import {
  addDays,
  ALL_ROLE_SKILLS,
  buildTimeOptions,
  calcNetHours,
  DEFAULT_WEEK_START,
  formatDateWithWeekday,
  getRoleLabel,
  timeToMinutes,
  WARNING_LABELS,
} from '../../lib/dateUtils.ts';
import {
  confirmShiftsBulk,
  confirmSingleShift,
  createShift,
  deleteShift,
  fetchStoreShifts,
  fetchStoreStaff,
  generateAiShifts,
  ManagerApiError,
  updateShift,
  type ShiftWithNameDto,
} from '../../lib/managerApi.ts';

interface ManagerShiftsPageProps {
  storeId: string;
  store: StoreDto | null;
  onAuthError: (err: ManagerApiError) => void;
}

export function ManagerShiftsPage({
  storeId,
  store,
  onAuthError,
}: ManagerShiftsPageProps) {
  const [periodMode, setPeriodMode] = useState<'weekly' | 'monthly'>('weekly');
  const [fromDate, setFromDate] = useState(DEFAULT_WEEK_START);
  const [toDate, setToDate] = useState(addDays(DEFAULT_WEEK_START, 6));

  const [staffList, setStaffList] = useState<StaffDto[]>([]);
  const [shifts, setShifts] = useState<ShiftWithNameDto[]>([]);
  const [coverageWarnings, setCoverageWarnings] = useState<ShiftCoverageWarning[]>([]);
  const [staffSummaries, setStaffSummaries] = useState<StaffWeeklySummary[]>([]);
  const [summaryNotes, setSummaryNotes] = useState<string>('');
  const [chunksProcessed, setChunksProcessed] = useState<number | null>(null);

  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [confirmingBulk, setConfirmingBulk] = useState(false);
  const [filterDate, setFilterDate] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'draft' | 'confirmed'>('all');

  const [editingShift, setEditingShift] = useState<{
    shift_id?: string;
    staff_id: string;
    shift_date: string;
    start_time: string;
    end_time: string;
    break_minutes: number;
    assigned_role: string;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const openTime = store?.open_time ?? '10:00';
  const closeTime = store?.close_time ?? '23:00';
  const timeOptions = useMemo(
    () =>
      buildTimeOptions(openTime, closeTime, [
        editingShift?.start_time,
        editingShift?.end_time,
      ]),
    [openTime, closeTime, editingShift?.start_time, editingShift?.end_time],
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [staffRes, shiftRes] = await Promise.all([
        fetchStoreStaff(storeId, false),
        fetchStoreShifts(storeId, { from: fromDate, to: toDate }),
      ]);
      setStaffList(staffRes.staff);
      setShifts(shiftRes.shifts);
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'シフト情報の取得に失敗しました。',
      });
    } finally {
      setLoading(false);
    }
  }, [storeId, fromDate, toDate, onAuthError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const switchMode = (mode: 'weekly' | 'monthly') => {
    setPeriodMode(mode);
    setFilterDate('all');
    if (mode === 'weekly') {
      setFromDate(DEFAULT_WEEK_START);
      setToDate(addDays(DEFAULT_WEEK_START, 6));
    } else {
      setFromDate('2026-12-01');
      setToDate('2026-12-31');
    }
  };

  const shiftWeek = (deltaDays: number) => {
    setFilterDate('all');
    setFromDate((prev) => addDays(prev, deltaDays));
    setToDate((prev) => addDays(prev, deltaDays));
  };

  const handleGenerateAi = async () => {
    setFeedback(null);
    setGenerating(true);
    try {
      const res = await generateAiShifts({
        store_id: storeId,
        from: fromDate,
        to: toDate,
        save: true,
      });
      setShifts(res.shifts);
      setCoverageWarnings(res.coverage_warnings);
      setStaffSummaries(res.staff_summaries);
      setSummaryNotes(res.summary_notes);
      setChunksProcessed(res.chunks_processed);
      setFeedback({
        type: 'ok',
        text: `AIが${res.shifts.length}件のシフト案を作成しました（${res.chunks_processed}週間チャンク処理）。労務アラートを確認し、必要に応じて微調整して「OK（最終確定）」を押してください。`,
      });
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        if (err.message.includes('GEMINI_API_KEY')) {
          setFeedback({ type: 'err', text: err.message });
          return;
        }
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'AIシフト生成に失敗しました。',
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleConfirmAll = async () => {
    setFeedback(null);
    setConfirmingBulk(true);
    try {
      const res = await confirmShiftsBulk(storeId, {
        from: fromDate,
        to: toDate,
        is_confirmed: true,
      });
      setShifts((prev) => prev.map((s) => ({ ...s, is_confirmed: true })));
      setFeedback({
        type: 'ok',
        text: `${fromDate}〜${toDate} のシフト（${res.updated_count}件）を最終確定しました！スタッフの「確定シフト」画面にも反映されます。`,
      });
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : '一括確定に失敗しました。',
      });
    } finally {
      setConfirmingBulk(false);
    }
  };

  const handleToggleSingleConfirm = async (shift: ShiftWithNameDto) => {
    try {
      const nextState = !shift.is_confirmed;
      await confirmSingleShift(storeId, shift.shift_id, nextState);
      setShifts((prev) =>
        prev.map((s) =>
          s.shift_id === shift.shift_id ? { ...s, is_confirmed: nextState } : s,
        ),
      );
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : '確定状態の更新に失敗しました。',
      });
    }
  };

  const handleDeleteShift = async (shift: ShiftWithNameDto) => {
    if (!window.confirm(`${shift.shift_date} ${shift.display_name ?? shift.staff_id} のシフトを削除しますか？`)) {
      return;
    }
    try {
      await deleteShift(storeId, shift.shift_id);
      setShifts((prev) => prev.filter((s) => s.shift_id !== shift.shift_id));
      setFeedback({ type: 'ok', text: 'シフトを削除しました。' });
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'シフトの削除に失敗しました。',
      });
    }
  };

  const openCreateModal = () => {
    setEditingShift({
      staff_id: staffList[0]?.staff_id ?? 'staff_01',
      shift_date: filterDate !== 'all' ? filterDate : fromDate,
      start_time: openTime,
      end_time: '18:00',
      break_minutes: 45,
      assigned_role: staffList[0]?.role_skills[0] ?? 'hall',
    });
  };

  const openEditModal = (shift: ShiftWithNameDto) => {
    setEditingShift({
      shift_id: shift.shift_id,
      staff_id: shift.staff_id,
      shift_date: shift.shift_date,
      start_time: shift.start_time,
      end_time: shift.end_time,
      break_minutes: shift.break_minutes,
      assigned_role: shift.assigned_role,
    });
  };

  const suggestedBreak = useMemo(() => {
    if (!editingShift) return 0;
    const dur = timeToMinutes(editingShift.end_time) - timeToMinutes(editingShift.start_time);
    if (dur > 8 * 60) return 60;
    if (dur > 6 * 60) return 45;
    return 0;
  }, [editingShift]);

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingShift) return;
    setSavingEdit(true);
    setFeedback(null);
    try {
      if (editingShift.shift_id) {
        const updated = await updateShift(storeId, editingShift.shift_id, {
          staff_id: editingShift.staff_id,
          shift_date: editingShift.shift_date,
          start_time: editingShift.start_time,
          end_time: editingShift.end_time,
          break_minutes: editingShift.break_minutes,
          assigned_role: editingShift.assigned_role,
        });
        setShifts((prev) =>
          prev.map((s) => (s.shift_id === updated.shift_id ? updated : s)),
        );
        setFeedback({ type: 'ok', text: 'シフトを手動更新しました（休憩チェック再計算済み）。' });
      } else {
        const created = await createShift(storeId, {
          staff_id: editingShift.staff_id,
          shift_date: editingShift.shift_date,
          start_time: editingShift.start_time,
          end_time: editingShift.end_time,
          break_minutes: editingShift.break_minutes,
          assigned_role: editingShift.assigned_role,
          is_confirmed: false,
        });
        setShifts((prev) =>
          [...prev, created].sort(
            (a, b) =>
              a.shift_date.localeCompare(b.shift_date) ||
              a.start_time.localeCompare(b.start_time),
          ),
        );
        setFeedback({ type: 'ok', text: 'シフトを手動追加しました。' });
      }
      setEditingShift(null);
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'シフトの保存に失敗しました。',
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const uniqueDates = useMemo(
    () => Array.from(new Set(shifts.map((s) => s.shift_date))).sort(),
    [shifts],
  );

  const filteredShifts = useMemo(() => {
    return shifts.filter((s) => {
      if (filterDate !== 'all' && s.shift_date !== filterDate) return false;
      if (filterStatus === 'draft' && s.is_confirmed) return false;
      if (filterStatus === 'confirmed' && !s.is_confirmed) return false;
      return true;
    });
  }, [shifts, filterDate, filterStatus]);

  const warningCount = useMemo(
    () => shifts.reduce((acc, s) => acc + s.compliance_warnings.length, 0),
    [shifts],
  );
  const confirmedCount = shifts.filter((s) => s.is_confirmed).length;

  return (
    <div className="space-y-5">
      {/* 1. 期間指定・AIシフト生成コントロール */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 sm:text-lg">
              AIシフト自動作成・労務チェック・確定
            </h2>
            <p className="text-xs text-slate-500">
              週次（7日）または月次（7日単位で分割実行）を選んでAIシフト案を作成できます
            </p>
          </div>

          <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => switchMode('weekly')}
              className={`rounded-lg px-3.5 py-1.5 transition ${
                periodMode === 'weekly'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              週次 (7日間)
            </button>
            <button
              type="button"
              onClick={() => switchMode('monthly')}
              className={`rounded-lg px-3.5 py-1.5 transition ${
                periodMode === 'monthly'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              月次 (1ヶ月)
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            {periodMode === 'weekly' && (
              <button
                type="button"
                onClick={() => shiftWeek(-7)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                ← 前週
              </button>
            )}
            <div className="flex items-center gap-2">
              <input
                type="date"
                aria-label="開始日"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-900"
              />
              <span className="text-xs font-bold text-slate-400">〜</span>
              <input
                type="date"
                aria-label="終了日"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-900"
              />
            </div>
            {periodMode === 'weekly' && (
              <button
                type="button"
                onClick={() => shiftWeek(7)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                次週 →
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleGenerateAi()}
              disabled={generating}
              className="rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:bg-indigo-400 sm:text-sm"
            >
              {generating ? 'AIがシフトを作成中...' : 'AIでシフト自動作成'}
            </button>

            <button
              type="button"
              onClick={() => void handleConfirmAll()}
              disabled={confirmingBulk || shifts.length === 0}
              className="rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 disabled:bg-slate-300 sm:text-sm"
            >
              {confirmingBulk ? '確定処理中...' : 'OK（最終確定する）'}
            </button>
          </div>
        </div>

        {/* 簡易ステータスバー */}
        <div className="mt-4 grid grid-cols-3 gap-2 text-center sm:grid-cols-4 sm:text-left">
          <div className="rounded-xl bg-slate-50 px-3 py-2">
            <p className="text-[11px] text-slate-500">シフト件数</p>
            <p className="text-base font-bold text-slate-900">{shifts.length}件</p>
          </div>
          <div className="rounded-xl bg-emerald-50 px-3 py-2">
            <p className="text-[11px] text-emerald-700">確定済み</p>
            <p className="text-base font-bold text-emerald-900">
              {confirmedCount} / {shifts.length}
            </p>
          </div>
          <div
            className={`rounded-xl px-3 py-2 ${
              warningCount > 0 ? 'bg-amber-50' : 'bg-slate-50'
            }`}
          >
            <p
              className={`text-[11px] ${
                warningCount > 0 ? 'text-amber-700' : 'text-slate-500'
              }`}
            >
              労務アラート
            </p>
            <p
              className={`text-base font-bold ${
                warningCount > 0 ? 'text-amber-900' : 'text-slate-900'
              }`}
            >
              {warningCount}件
            </p>
          </div>
          <div className="hidden rounded-xl bg-indigo-50 px-3 py-2 sm:block">
            <p className="text-[11px] text-indigo-700">チャンク分割</p>
            <p className="text-base font-bold text-indigo-900">
              {chunksProcessed ? `${chunksProcessed}回分割` : '7日単位'}
            </p>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`rounded-2xl border p-4 text-sm font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* AI要約・人員不足・スタッフ別労働時間サマリー */}
      {(summaryNotes || coverageWarnings.length > 0 || staffSummaries.length > 0) && (
        <section className="space-y-3 rounded-2xl border border-indigo-200 bg-white p-4 shadow-xs sm:p-5">
          {summaryNotes && (
            <div>
              <h3 className="text-xs font-bold uppercase text-indigo-700">AI編成メモ</h3>
              <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{summaryNotes}</p>
            </div>
          )}

          {coverageWarnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs font-bold text-amber-900">
                人数・スキル不足の枠（{coverageWarnings.length}件）
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-amber-800">
                {coverageWarnings.slice(0, 8).map((cw, i) => (
                  <li key={`${cw.date}-${i}`}>{cw.message}</li>
                ))}
              </ul>
            </div>
          )}

          {staffSummaries.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-bold text-slate-700">
                スタッフ別 合計実働時間＆上限チェック
              </p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {staffSummaries.map((st) => (
                  <div
                    key={st.staff_id}
                    className={`rounded-xl border p-2.5 text-xs ${
                      st.warnings.length > 0
                        ? 'border-amber-300 bg-amber-50/50'
                        : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">{st.display_name}</span>
                      {st.is_dependent && (
                        <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                          扶養
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-slate-600">
                      実働 <strong>{st.total_work_hours}h</strong> / 上限 {st.max_hours_per_week}h
                    </p>
                    {st.warnings.length > 0 && (
                      <p className="mt-1 text-[10px] font-bold text-amber-700">
                        ⚠ {st.warnings.map((w) => WARNING_LABELS[w.code]).join('・')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 2. 手動追加＆編集フォーム */}
      {editingShift && (
        <form
          onSubmit={handleSaveEdit}
          className="rounded-2xl border border-slate-900 bg-white p-4 shadow-md sm:p-5"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900">
              {editingShift.shift_id ? 'シフトを手動修正' : 'シフトを手動追加'}
            </h3>
            <button
              type="button"
              onClick={() => setEditingShift(null)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              閉じる
            </button>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">スタッフ</label>
              <select
                value={editingShift.staff_id}
                onChange={(e) =>
                  setEditingShift((p) => (p ? { ...p, staff_id: e.target.value } : p))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
              >
                {staffList.map((st) => (
                  <option key={st.staff_id} value={st.staff_id}>
                    {st.display_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600">勤務日</label>
              <input
                type="date"
                value={editingShift.shift_date}
                onChange={(e) =>
                  setEditingShift((p) => (p ? { ...p, shift_date: e.target.value } : p))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600">開始時刻</label>
              <select
                value={editingShift.start_time}
                onChange={(e) =>
                  setEditingShift((p) => (p ? { ...p, start_time: e.target.value } : p))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
              >
                {timeOptions.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600">終了時刻</label>
              <select
                value={editingShift.end_time}
                onChange={(e) =>
                  setEditingShift((p) => (p ? { ...p, end_time: e.target.value } : p))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
              >
                {timeOptions.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600">
                休憩(分) / 法定:{suggestedBreak}分
              </label>
              <input
                type="number"
                min={0}
                step={15}
                value={editingShift.break_minutes}
                onChange={(e) =>
                  setEditingShift((p) =>
                    p ? { ...p, break_minutes: Number(e.target.value) } : p,
                  )
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600">担当役割</label>
              <select
                value={editingShift.assigned_role}
                onChange={(e) =>
                  setEditingShift((p) =>
                    p ? { ...p, assigned_role: e.target.value as RoleSkill } : p,
                  )
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
              >
                {ALL_ROLE_SKILLS.map((skill) => (
                  <option key={skill} value={skill}>
                    {getRoleLabel(skill)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingShift(null)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-600"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={savingEdit}
              className="rounded-lg bg-slate-900 px-5 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              {savingEdit ? '保存中...' : '保存する'}
            </button>
          </div>
        </form>
      )}

      {/* 3. シフト表（PCテーブル / スマホカード） */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="日付で絞り込み"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="all">全日程 ({shifts.length}件)</option>
              {uniqueDates.map((d) => {
                const { monthDay, weekday } = formatDateWithWeekday(d);
                return (
                  <option key={d} value={d}>
                    {monthDay}({weekday})
                  </option>
                );
              })}
            </select>

            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
              {(['all', 'draft', 'confirmed'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setFilterStatus(status)}
                  className={`rounded-md px-2.5 py-1 transition ${
                    filterStatus === status
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500'
                  }`}
                >
                  {status === 'all' ? 'すべて' : status === 'draft' ? '下書き' : '確定済'}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            ＋ 手動追加
          </button>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">シフトを読み込み中...</div>
        ) : filteredShifts.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            該当するシフトはありません。「AIでシフト自動作成」または「＋ 手動追加」から作成できます。
          </div>
        ) : (
          <>
            {/* PC向け表 */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-3">日付</th>
                    <th className="px-4 py-3">スタッフ</th>
                    <th className="px-4 py-3">勤務時間・休憩</th>
                    <th className="px-4 py-3">担当</th>
                    <th className="px-4 py-3">労務アラート / AI理由</th>
                    <th className="px-4 py-3">状態</th>
                    <th className="px-4 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredShifts.map((shift) => {
                    const { monthDay, weekday } = formatDateWithWeekday(shift.shift_date);
                    const netHours = calcNetHours(
                      shift.start_time,
                      shift.end_time,
                      shift.break_minutes,
                    );
                    return (
                      <tr key={shift.shift_id} className="hover:bg-slate-50/60">
                        <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-900">
                          {monthDay}({weekday})
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-bold text-slate-900">
                          {shift.display_name ?? shift.staff_id}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span className="font-semibold text-slate-900">
                            {shift.start_time}〜{shift.end_time}
                          </span>
                          <span className="ml-2 text-xs text-slate-500">
                            休憩{shift.break_minutes}m / 実働{netHours}h
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                            {getRoleLabel(shift.assigned_role)}
                          </span>
                        </td>
                        <td className="max-w-xs px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {shift.compliance_warnings.map((w, idx) => (
                              <span
                                key={idx}
                                title={w.message}
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  w.severity === 'error'
                                    ? 'bg-rose-100 text-rose-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                ⚠ {WARNING_LABELS[w.code]}
                              </span>
                            ))}
                          </div>
                          {shift.ai_reasoning && (
                            <p className="mt-1 line-clamp-2 text-xs text-slate-500">
                              {shift.ai_reasoning}
                            </p>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <button
                            type="button"
                            onClick={() => void handleToggleSingleConfirm(shift)}
                            className={`rounded-full px-2.5 py-1 text-xs font-bold transition ${
                              shift.is_confirmed
                                ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {shift.is_confirmed ? '確定済' : '下書き'}
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(shift)}
                              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              修正
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteShift(shift)}
                              className="rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                            >
                              削除
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* スマホ向けカード一覧 */}
            <div className="divide-y divide-slate-100 md:hidden">
              {filteredShifts.map((shift) => {
                const { monthDay, weekday } = formatDateWithWeekday(shift.shift_date);
                const netHours = calcNetHours(
                  shift.start_time,
                  shift.end_time,
                  shift.break_minutes,
                );
                return (
                  <div key={shift.shift_id} className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-500">
                          {monthDay}({weekday}) ・ {getRoleLabel(shift.assigned_role)}
                        </p>
                        <p className="text-base font-bold text-slate-900">
                          {shift.display_name ?? shift.staff_id}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleToggleSingleConfirm(shift)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                          shift.is_confirmed
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {shift.is_confirmed ? '確定済' : '下書き'}
                      </button>
                    </div>

                    <p className="mt-1.5 text-sm font-semibold text-slate-800">
                      {shift.start_time} 〜 {shift.end_time}{' '}
                      <span className="text-xs font-normal text-slate-500">
                        （休憩 {shift.break_minutes}分 / 実働 {netHours}h）
                      </span>
                    </p>

                    {shift.compliance_warnings.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {shift.compliance_warnings.map((w, idx) => (
                          <p
                            key={idx}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                              w.severity === 'error'
                                ? 'bg-rose-50 text-rose-700'
                                : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            ⚠ {w.message}
                          </p>
                        ))}
                      </div>
                    )}

                    {shift.ai_reasoning && (
                      <p className="mt-1.5 text-xs text-slate-500">{shift.ai_reasoning}</p>
                    )}

                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(shift)}
                        className="flex-1 rounded-lg border border-slate-200 py-2 text-xs font-semibold text-slate-700"
                      >
                        手動修正
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteShift(shift)}
                        className="rounded-lg border border-rose-200 px-4 py-2 text-xs font-semibold text-rose-600"
                      >
                        削除
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
