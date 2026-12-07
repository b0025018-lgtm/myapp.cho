import { useCallback, useEffect, useState } from 'react';
import type { FindSubstituteResponse, SubstituteCandidateDto } from '@choshux/shared';
import {
  formatDateWithWeekday,
  getRoleLabel,
  WARNING_LABELS,
} from '../../lib/dateUtils.ts';
import {
  copyTextToClipboard,
  fetchStoreShifts,
  findAiSubstitutes,
  ManagerApiError,
  updateShift,
  type ShiftWithNameDto,
} from '../../lib/managerApi.ts';

interface ManagerSubstitutePageProps {
  storeId: string;
  onAuthError: (err: ManagerApiError) => void;
}

export function ManagerSubstitutePage({
  storeId,
  onAuthError,
}: ManagerSubstitutePageProps) {
  const [includeDrafts, setIncludeDrafts] = useState(false);
  const [shifts, setShifts] = useState<ShiftWithNameDto[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedShift, setSelectedShift] = useState<ShiftWithNameDto | null>(null);
  const [absenceReason, setAbsenceReason] = useState('');
  const [searching, setSearching] = useState(false);
  const [substituteResult, setSubstituteResult] = useState<FindSubstituteResponse | null>(null);
  const [swappingStaffId, setSwappingStaffId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadShifts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchStoreShifts(
        storeId,
        includeDrafts ? {} : { is_confirmed: true },
      );
      setShifts(res.shifts);
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'シフト一覧の取得に失敗しました。',
      });
    } finally {
      setLoading(false);
    }
  }, [storeId, includeDrafts, onAuthError]);

  useEffect(() => {
    void loadShifts();
  }, [loadShifts]);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2000);
  };

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) markCopied(key);
  };

  const handleSearchSubstitute = async (targetShift: ShiftWithNameDto) => {
    setSelectedShift(targetShift);
    setSubstituteResult(null);
    setFeedback(null);
    setSearching(true);
    try {
      const res = await findAiSubstitutes({
        store_id: storeId,
        shift_id: targetShift.shift_id,
        reason: absenceReason.trim() || undefined,
      });
      setSubstituteResult(res);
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
        text: err instanceof Error ? err.message : '代打候補の検索に失敗しました。',
      });
    } finally {
      setSearching(false);
    }
  };

  const handleReplaceShift = async (candidate: SubstituteCandidateDto) => {
    if (!selectedShift) return;
    const prevName = selectedShift.display_name ?? selectedShift.staff_id;
    if (
      !window.confirm(
        `${selectedShift.shift_date} ${selectedShift.start_time}〜${selectedShift.end_time} の担当を「${prevName}」から「${candidate.display_name}」へ差し替えますか？`,
      )
    ) {
      return;
    }

    setSwappingStaffId(candidate.staff_id);
    setFeedback(null);
    try {
      const updated = await updateShift(storeId, selectedShift.shift_id, {
        staff_id: candidate.staff_id,
        ai_reasoning: `欠勤に伴う代打割り当て（変更前: ${prevName} / ${candidate.recommendation_reason}）`,
      });
      setShifts((prev) =>
        prev.map((s) => (s.shift_id === updated.shift_id ? updated : s)),
      );
      setSelectedShift(updated);
      setSubstituteResult(null);
      setFeedback({
        type: 'ok',
        text: `${updated.shift_date}（${updated.start_time}〜${updated.end_time}）の担当を ${candidate.display_name} さんに差し替えました！`,
      });
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'シフトの差し替えに失敗しました。',
      });
    } finally {
      setSwappingStaffId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* ヘッダー＆フィルタ */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 sm:text-lg">
              欠勤フォロー・AI代打候補検索
            </h2>
            <p className="text-xs text-slate-500">
              欠勤が発生したシフト枠を選ぶと、AIが代打候補の抽出と募集文面の作成を行います
            </p>
          </div>

          <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={includeDrafts}
              onChange={(e) => setIncludeDrafts(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            未確定の下書きシフトも表示
          </label>
        </div>

        <div className="mt-4">
          <label className="block text-xs font-semibold text-slate-700">
            欠勤理由メモ（任意・募集文面に反映）
          </label>
          <input
            type="text"
            value={absenceReason}
            onChange={(e) => setAbsenceReason(e.target.value)}
            placeholder="例: 体調不良のため急遽お休み / 家庭の事情"
            className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
          />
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

      <div className="grid gap-6 lg:grid-cols-12">
        {/* 左側: 欠勤枠選択リスト */}
        <section className="rounded-2xl border border-slate-200 bg-white shadow-xs lg:col-span-5">
          <div className="border-b border-slate-100 px-4 py-3.5">
            <h3 className="text-sm font-bold text-slate-900">
              1. 欠勤が発生したシフト枠を選択（{shifts.length}件）
            </h3>
          </div>

          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">読み込み中...</div>
          ) : shifts.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              確定済みのシフトがありません。「シフト作成・確定」画面で確定するか、「未確定の下書きシフトも表示」にチェックを入れてお試しください。
            </div>
          ) : (
            <div className="max-h-[560px] divide-y divide-slate-100 overflow-y-auto">
              {shifts.map((shift) => {
                const { monthDay, weekday } = formatDateWithWeekday(shift.shift_date);
                const isSelected = selectedShift?.shift_id === shift.shift_id;
                return (
                  <div
                    key={shift.shift_id}
                    className={`p-4 transition ${
                      isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-500">
                          {monthDay}({weekday}) ・ {getRoleLabel(shift.assigned_role)}
                        </p>
                        <p className="text-sm font-bold text-slate-900">
                          {shift.display_name ?? shift.staff_id}
                        </p>
                        <p className="mt-0.5 text-xs font-semibold text-slate-700">
                          {shift.start_time} 〜 {shift.end_time}（休憩 {shift.break_minutes}分）
                        </p>
                      </div>

                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          shift.is_confirmed
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {shift.is_confirmed ? '確定済' : '下書き'}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={searching}
                      onClick={() => void handleSearchSubstitute(shift)}
                      className="mt-3 w-full rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white transition hover:bg-slate-800 disabled:bg-slate-400"
                    >
                      {searching && isSelected
                        ? 'AIが代打候補を探しています...'
                        : 'この枠の代打候補を探す'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 右側: AI募集文面＆候補者リスト */}
        <section className="space-y-4 lg:col-span-7">
          {!selectedShift && !substituteResult && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              左の一覧から欠勤が発生したシフトを選ぶと、ここに代打候補と募集メッセージが表示されます。
            </div>
          )}

          {searching && (
            <div className="rounded-2xl border border-indigo-200 bg-white p-10 text-center text-sm font-semibold text-indigo-700">
              希望状況・保有スキル・週上限・連勤数をチェックして代打候補と募集文面を作成しています...
            </div>
          )}

          {substituteResult && (
            <>
              {/* 全体グループ募集文面 */}
              <div className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-xs sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="inline-block rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                      グループLINE貼付用
                    </span>
                    <h3 className="mt-1 text-sm font-bold text-slate-900">
                      全体代打募集メッセージ
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy('group-msg', substituteResult.group_message)
                    }
                    className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    {copiedKey === 'group-msg' ? 'コピーしました！' : 'ワンタップコピー'}
                  </button>
                </div>

                <pre className="mt-3 whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3.5 font-sans text-xs leading-relaxed text-slate-800">
                  {substituteResult.group_message}
                </pre>
              </div>

              {/* おすすめ代打候補者リスト */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
                <h3 className="text-sm font-bold text-slate-900">
                  2. AIおすすめ代打候補（{substituteResult.candidates.length}名）
                </h3>

                {substituteResult.candidates.length === 0 ? (
                  <p className="mt-3 rounded-xl bg-slate-50 p-4 text-xs text-slate-600">
                    該当時間に希望が合うスタッフがすぐに見つかりませんでした。上の全体募集メッセージを使ってグループ連絡でご確認ください。
                  </p>
                ) : (
                  <div className="mt-3 space-y-3">
                    {substituteResult.candidates.map((cand) => (
                      <article
                        key={cand.staff_id}
                        className="rounded-xl border border-slate-200 bg-slate-50/50 p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[11px] font-bold text-white">
                                推奨 #{cand.priority}
                              </span>
                              <h4 className="text-base font-bold text-slate-900">
                                {cand.display_name}
                              </h4>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  cand.availability_status === 'available'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : cand.availability_status === 'partial'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-200 text-slate-600'
                                }`}
                              >
                                {cand.availability_status === 'available'
                                  ? '〇 出勤可'
                                  : cand.availability_status === 'partial'
                                    ? `▲ ${cand.available_start ?? ''}〜${cand.available_end ?? ''}`
                                    : '希望未提出'}
                              </span>
                            </div>

                            <p className="mt-1 text-xs text-slate-600">
                              週実働: {cand.current_weekly_hours}h →{' '}
                              <strong>
                                {(
                                  cand.current_weekly_hours +
                                  (substituteResult.target_slot.start_time &&
                                  substituteResult.target_slot.end_time
                                    ? Math.round(
                                        ((Number(
                                          substituteResult.target_slot.end_time.split(':')[0],
                                        ) *
                                          60 +
                                          Number(
                                            substituteResult.target_slot.end_time.split(':')[1],
                                          ) -
                                          (Number(
                                            substituteResult.target_slot.start_time.split(':')[0],
                                          ) *
                                            60 +
                                            Number(
                                              substituteResult.target_slot.start_time.split(':')[1],
                                            )) -
                                          substituteResult.target_slot.break_minutes) /
                                          60) *
                                          10,
                                      ) / 10
                                    : 0)
                                ).toFixed(1)}
                                h
                              </strong>{' '}
                              / 上限 {cand.max_hours_per_week}h ・ 連続 {cand.consecutive_days_if_assigned}日
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={swappingStaffId === cand.staff_id}
                            onClick={() => void handleReplaceShift(cand)}
                            className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:bg-indigo-400"
                          >
                            {swappingStaffId === cand.staff_id
                              ? '差し替え中...'
                              : 'この人に差し替える'}
                          </button>
                        </div>

                        <div className="mt-2 flex flex-wrap gap-1">
                          {cand.role_skills.map((skill) => (
                            <span
                              key={skill}
                              className="rounded bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200"
                            >
                              {getRoleLabel(skill)}
                            </span>
                          ))}
                        </div>

                        <p className="mt-2 text-xs text-slate-700">
                          <strong>AI推奨理由: </strong>
                          {cand.recommendation_reason}
                        </p>

                        {cand.warnings.length > 0 && (
                          <div className="mt-2 space-y-1">
                            {cand.warnings.map((w, i) => (
                              <p
                                key={i}
                                className="rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800"
                              >
                                ⚠ {WARNING_LABELS[w.code]}: {w.message}
                              </p>
                            ))}
                          </div>
                        )}

                        {/* 個別打診メッセージ */}
                        <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-600">
                              個別打診メッセージ
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopy(
                                  `ind-${cand.staff_id}`,
                                  cand.individual_message,
                                )
                              }
                              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                            >
                              {copiedKey === `ind-${cand.staff_id}`
                                ? 'コピー済'
                                : '個別文をコピー'}
                            </button>
                          </div>
                          <p className="mt-1.5 whitespace-pre-wrap text-xs text-slate-700">
                            {cand.individual_message}
                          </p>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
