import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AvailabilityType, ParsedConstraints, ShiftRequestDto } from '@choshux/shared';
import {
  addDays,
  buildTimeOptions,
  calcNetHours,
  DEFAULT_WEEK_START,
  formatDateWithWeekday,
  getRoleLabel,
  getWeekDates,
  timeToMinutes,
} from '../../lib/dateUtils.ts';
import {
  fetchMyRequests,
  parseMyMemo,
  saveMyRequests,
  submitMyRequests,
  type StaffMeResponse,
} from '../../lib/staffApi.ts';

interface StaffRequestPageProps {
  token: string;
  me: StaffMeResponse;
}

interface DayDraft {
  target_date: string;
  request_id?: string;
  availability_type: AvailabilityType;
  available_start: string;
  available_end: string;
  raw_memo: string;
  parsed_constraints: ParsedConstraints | null;
  last_parsed_memo: string | null;
  is_submitted: boolean;
}

function makeDefaultDraft(
  dateStr: string,
  openTime: string,
  closeTime: string,
  existing?: ShiftRequestDto,
): DayDraft {
  if (!existing) {
    return {
      target_date: dateStr,
      availability_type: 'unavailable',
      available_start: openTime,
      available_end: closeTime,
      raw_memo: '',
      parsed_constraints: null,
      last_parsed_memo: null,
      is_submitted: false,
    };
  }

  const trimmedMemo = existing.raw_memo?.trim() ?? '';
  return {
    target_date: dateStr,
    request_id: existing.request_id,
    availability_type: existing.availability_type,
    available_start: existing.available_start ?? openTime,
    available_end: existing.available_end ?? closeTime,
    raw_memo: existing.raw_memo ?? '',
    parsed_constraints: existing.parsed_constraints,
    last_parsed_memo: existing.parsed_constraints && trimmedMemo ? trimmedMemo : null,
    is_submitted: existing.is_submitted,
  };
}

export function StaffRequestPage({ token, me }: StaffRequestPageProps) {
  const openTime = me.store?.open_time ?? '10:00';
  const closeTime = me.store?.close_time ?? '23:00';

  const [weekStart, setWeekStart] = useState<string>(DEFAULT_WEEK_START);
  const weekDates = useMemo(() => getWeekDates(weekStart), [weekStart]);
  const weekEnd = weekDates[6];

  const [drafts, setDrafts] = useState<DayDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<'edit' | 'preview'>('edit');
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [submittedBanner, setSubmittedBanner] = useState(false);

  const loadWeekRequests = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);
    setSubmittedBanner(false);
    try {
      const res = await fetchMyRequests(token, weekDates[0], weekDates[6]);
      const byDate = new Map<string, ShiftRequestDto>();
      for (const r of res.requests) {
        byDate.set(r.target_date, r);
      }
      setDrafts(
        weekDates.map((d) => makeDefaultDraft(d, openTime, closeTime, byDate.get(d))),
      );
      setStep('edit');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '希望シフトの読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [token, weekDates, openTime, closeTime]);

  useEffect(() => {
    void loadWeekRequests();
  }, [loadWeekRequests]);

  const updateDay = (targetDate: string, patch: Partial<DayDraft>) => {
    setSubmittedBanner(false);
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.target_date !== targetDate) return d;
        const next: DayDraft = { ...d, ...patch };
        if (patch.raw_memo !== undefined) {
          const trimmed = patch.raw_memo.trim();
          if (!trimmed) {
            next.parsed_constraints = null;
            next.last_parsed_memo = null;
          } else if (trimmed !== d.last_parsed_memo) {
            next.parsed_constraints = null;
          }
        }
        return next;
      }),
    );
  };

  const handleSelectAvailability = (day: DayDraft, nextType: AvailabilityType) => {
    if (nextType === 'available') {
      updateDay(day.target_date, {
        availability_type: 'available',
        available_start: openTime,
        available_end: closeTime,
      });
    } else if (nextType === 'partial') {
      const fallbackStart =
        day.availability_type === 'partial' ? day.available_start : openTime;
      const fallbackEnd =
        day.availability_type === 'partial' ? day.available_end : closeTime;
      updateDay(day.target_date, {
        availability_type: 'partial',
        available_start: fallbackStart,
        available_end: fallbackEnd,
      });
    } else {
      updateDay(day.target_date, {
        availability_type: 'unavailable',
      });
    }
  };

  const validateDrafts = (): string | null => {
    for (const d of drafts) {
      if (d.availability_type !== 'unavailable') {
        if (timeToMinutes(d.available_start) >= timeToMinutes(d.available_end)) {
          const { monthDay, weekday } = formatDateWithWeekday(d.target_date);
          return `${monthDay}(${weekday}) の終了時刻は開始時刻より後にしてください。`;
        }
      }
    }
    return null;
  };

  /**
   * 入力内容を保存し、メモが空でない日だけ parse-memo API を呼んでプレビューへ遷移
   */
  const handleGoPreview = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setSubmittedBanner(false);

    const validationError = validateDrafts();
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    setBusyMessage('入力内容を保存しています...');
    try {
      const savePayload = drafts.map((d) => ({
        target_date: d.target_date,
        availability_type: d.availability_type,
        available_start: d.availability_type === 'unavailable' ? null : d.available_start,
        available_end: d.availability_type === 'unavailable' ? null : d.available_end,
        raw_memo: d.raw_memo.trim() || null,
        parsed_constraints: d.raw_memo.trim() ? d.parsed_constraints : null,
        is_submitted: d.is_submitted,
      }));

      const savedRes = await saveMyRequests(token, savePayload);
      const savedMap = new Map<string, ShiftRequestDto>();
      for (const item of savedRes.requests) {
        savedMap.set(item.target_date, item);
      }

      let updatedDrafts = drafts.map((d) => {
        const saved = savedMap.get(d.target_date);
        return saved
          ? {
              ...d,
              request_id: saved.request_id,
              parsed_constraints: saved.parsed_constraints,
              is_submitted: saved.is_submitted,
            }
          : d;
      });

      // メモが入力されていて、未解析またはメモ内容が変更された日のみ parse-memo API を呼ぶ（節約）
      const daysNeedingParse = updatedDrafts.filter((d) => {
        const memo = d.raw_memo.trim();
        return memo.length > 0 && memo !== d.last_parsed_memo;
      });

      let aiUnavailableNotice = false;

      if (daysNeedingParse.length > 0) {
        setBusyMessage(`自由メモをAIが整理しています（${daysNeedingParse.length}件）...`);
        for (const target of daysNeedingParse) {
          const memo = target.raw_memo.trim();
          try {
            const parsedRes = await parseMyMemo(token, {
              request_id: target.request_id,
              store_id: me.staff.store_id,
              staff_id: me.staff.staff_id,
              target_date: target.target_date,
              raw_memo: memo,
              availability_type: target.availability_type,
              available_start:
                target.availability_type === 'unavailable' ? null : target.available_start,
              available_end:
                target.availability_type === 'unavailable' ? null : target.available_end,
            });

            updatedDrafts = updatedDrafts.map((d) =>
              d.target_date === target.target_date
                ? {
                    ...d,
                    parsed_constraints: parsedRes.parsed_constraints,
                    last_parsed_memo: memo,
                  }
                : d,
            );
          } catch (err) {
            // AIキー未設定等で503/通信エラーの場合も、提出自体は止めずにプレビューへ進める
            aiUnavailableNotice = true;
            console.warn('parse-memo skipped due to error:', err);
          }
        }
      }

      if (aiUnavailableNotice) {
        setInfoMsg(
          'AIメモ解析は現在オフラインのため、入力いただいたメモをそのままプレビューに反映しています。',
        );
      }

      setDrafts(updatedDrafts);
      setStep('preview');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存中にエラーが発生しました。');
    } finally {
      setBusyMessage(null);
    }
  };

  /**
   * 提出前プレビューから「OK（提出）」を押した時の本提出処理
   */
  const handleConfirmSubmit = async () => {
    setErrorMsg(null);
    setBusyMessage('希望シフトを提出しています...');
    try {
      await submitMyRequests(token, weekDates, true);
      setDrafts((prev) => prev.map((d) => ({ ...d, is_submitted: true })));
      setSubmittedBanner(true);
      setStep('edit');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '提出処理に失敗しました。');
    } finally {
      setBusyMessage(null);
    }
  };

  const allSubmitted = drafts.length === 7 && drafts.every((d) => d.is_submitted);
  const availableCount = drafts.filter((d) => d.availability_type !== 'unavailable').length;
  const maxAvailableHours = useMemo(() => {
    let total = 0;
    for (const d of drafts) {
      if (d.availability_type === 'unavailable') continue;
      const start =
        d.parsed_constraints?.earliest_start &&
        timeToMinutes(d.parsed_constraints.earliest_start) > timeToMinutes(d.available_start)
          ? d.parsed_constraints.earliest_start
          : d.available_start;
      const end =
        d.parsed_constraints?.latest_end &&
        timeToMinutes(d.parsed_constraints.latest_end) < timeToMinutes(d.available_end)
          ? d.parsed_constraints.latest_end
          : d.available_end;
      if (timeToMinutes(start) < timeToMinutes(end)) {
        total += calcNetHours(start, end, 0);
      }
    }
    return Math.round(total * 10) / 10;
  }, [drafts]);

  const weekRangeLabel = useMemo(() => {
    const start = formatDateWithWeekday(weekStart);
    const end = formatDateWithWeekday(weekEnd);
    return `${start.monthDay}(${start.weekday}) 〜 ${end.monthDay}(${end.weekday})`;
  }, [weekStart, weekEnd]);

  return (
    <div className="space-y-4">
      {/* 週切り替え＆提出ステータス */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setWeekStart((prev) => addDays(prev, -7))}
            disabled={Boolean(busyMessage)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
          >
            ← 前週
          </button>
          <div className="text-center">
            <p className="text-xs font-medium text-slate-400">希望シフト対象週</p>
            <p className="text-sm font-bold text-slate-900">{weekRangeLabel}</p>
          </div>
          <button
            type="button"
            onClick={() => setWeekStart((prev) => addDays(prev, 7))}
            disabled={Boolean(busyMessage)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
          >
            次週 →
          </button>
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
          <span className="text-slate-500">
            提出状況：
            {allSubmitted ? (
              <span className="ml-1 inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 font-semibold text-emerald-800">
                提出完了
              </span>
            ) : (
              <span className="ml-1 inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-800">
                未提出あり
              </span>
            )}
          </span>
          <span className="font-medium text-slate-600">
            出勤可能 {availableCount}日 / 計{maxAvailableHours}h
          </span>
        </div>
      </section>

      {submittedBanner && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 shadow-xs"
        >
          <p className="font-bold">希望シフトを提出しました！</p>
          <p className="mt-1 text-xs text-emerald-700">
            店長がシフトを作成・確定すると、下の「確定シフト」タブから確認できます。内容を変更したい場合はこのまま修正して再提出できます。
          </p>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-medium text-rose-700">
          {errorMsg}
        </div>
      )}

      {infoMsg && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50 p-3.5 text-xs text-sky-800">
          {infoMsg}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          希望シフトを読み込んでいます...
        </div>
      ) : step === 'edit' ? (
        /* =====================================================================
           STEP 1: 日ごとの入力（〇 / ▲ / × ＋ 自由メモ）
           ===================================================================== */
        <div className="space-y-3">
          {drafts.map((day) => {
            const { monthDay, weekday, isWeekend, dayOfWeek } = formatDateWithWeekday(
              day.target_date,
            );
            const timeOptions = buildTimeOptions(openTime, closeTime, [
              day.available_start,
              day.available_end,
            ]);

            return (
              <article
                key={day.target_date}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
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
                      <p
                        className={`text-base font-bold ${
                          isWeekend ? 'text-slate-900' : 'text-slate-800'
                        }`}
                      >
                        {monthDay}
                      </p>
                    </div>
                  </div>

                  {day.is_submitted ? (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                      提出済
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-500">
                      入力中
                    </span>
                  )}
                </div>

                {/* 3択ボタン：〇(出勤可) / ▲(時間指定) / ×(不可) */}
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectAvailability(day, 'available')}
                    className={`rounded-xl border px-2 py-2.5 text-xs font-bold transition ${
                      day.availability_type === 'available'
                        ? 'border-emerald-600 bg-emerald-600 text-white shadow-xs'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    〇 出勤可
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectAvailability(day, 'partial')}
                    className={`rounded-xl border px-2 py-2.5 text-xs font-bold transition ${
                      day.availability_type === 'partial'
                        ? 'border-amber-500 bg-amber-500 text-white shadow-xs'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    ▲ 時間指定
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectAvailability(day, 'unavailable')}
                    className={`rounded-xl border px-2 py-2.5 text-xs font-bold transition ${
                      day.availability_type === 'unavailable'
                        ? 'border-slate-700 bg-slate-700 text-white shadow-xs'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    × 不可
                  </button>
                </div>

                {/* ステータス別の時間表示・ピッカー */}
                {day.availability_type === 'available' && (
                  <p className="mt-2.5 rounded-xl bg-emerald-50/70 px-3 py-2 text-xs font-medium text-emerald-800">
                    終日いつでもOK（営業時間 {openTime} 〜 {closeTime}）
                  </p>
                )}

                {day.availability_type === 'partial' && (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                    <p className="mb-2 text-[11px] font-semibold text-amber-800">
                      入れる時間帯を選択してください
                    </p>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`${monthDay} 開始時刻`}
                        value={day.available_start}
                        onChange={(e) =>
                          updateDay(day.target_date, { available_start: e.target.value })
                        }
                        className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-2 text-sm font-semibold text-slate-900 focus:border-amber-500 focus:outline-none"
                      >
                        {timeOptions.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      <span className="shrink-0 text-sm font-bold text-slate-500">〜</span>
                      <select
                        aria-label={`${monthDay} 終了時刻`}
                        value={day.available_end}
                        onChange={(e) =>
                          updateDay(day.target_date, { available_end: e.target.value })
                        }
                        className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-2 text-sm font-semibold text-slate-900 focus:border-amber-500 focus:outline-none"
                      >
                        {timeOptions.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {day.availability_type === 'unavailable' && (
                  <p className="mt-2.5 rounded-xl bg-slate-100 px-3 py-2 text-xs text-slate-500">
                    この日はお休み希望として登録されます
                  </p>
                )}

                {/* 自由メモ入力 */}
                <div className="mt-3">
                  <label
                    htmlFor={`memo-${day.target_date}`}
                    className="block text-[11px] font-semibold text-slate-600"
                  >
                    連絡メモ（任意）
                  </label>
                  <input
                    id={`memo-${day.target_date}`}
                    type="text"
                    value={day.raw_memo}
                    onChange={(e) =>
                      updateDay(day.target_date, { raw_memo: e.target.value })
                    }
                    placeholder="例: ゼミ次第で18時〜 / お迎えのため15時厳守"
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
                  />
                  {day.parsed_constraints && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {day.parsed_constraints.earliest_start && (
                        <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700">
                          AI解釈: {day.parsed_constraints.earliest_start}以降
                        </span>
                      )}
                      {day.parsed_constraints.latest_end && (
                        <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700">
                          AI解釈: 〜{day.parsed_constraints.latest_end}まで
                        </span>
                      )}
                      {day.parsed_constraints.is_tentative && (
                        <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700">
                          未確定要素あり
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}

          <div className="pt-2">
            <button
              type="button"
              onClick={() => void handleGoPreview()}
              disabled={Boolean(busyMessage)}
              className="w-full rounded-2xl bg-emerald-600 px-5 py-4 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-wait disabled:bg-emerald-400"
            >
              {busyMessage ?? '入力内容を確認する（提出前プレビュー）'}
            </button>
            <p className="mt-2 text-center text-[11px] text-slate-400">
              ※ メモを入力した日のみAIが条件を読み取り、次の画面で確認できます
            </p>
          </div>
        </div>
      ) : (
        /* =====================================================================
           STEP 2: 提出前プレビュー（出勤可能日カレンダー ＋ OKで提出）
           ===================================================================== */
        <section className="space-y-4">
          <div className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-xs">
            <div className="mb-3">
              <span className="inline-block rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                提出前プレビュー（仮シフト確認）
              </span>
              <h2 className="mt-1.5 text-base font-bold text-slate-900">
                出勤可能日カレンダー
              </h2>
              <p className="text-xs text-slate-500">
                入力内容とAIのメモ解釈に間違いがなければ「OK（提出する）」を押してください。
              </p>
            </div>

            {/* 7日間のカレンダーストリップ */}
            <div className="grid grid-cols-7 gap-1 rounded-xl border border-slate-100 bg-slate-50 p-2">
              {drafts.map((day) => {
                const { monthDay, weekday } = formatDateWithWeekday(day.target_date);
                const mark =
                  day.availability_type === 'available'
                    ? '〇'
                    : day.availability_type === 'partial'
                      ? '▲'
                      : '×';
                const badgeClass =
                  day.availability_type === 'available'
                    ? 'bg-emerald-100 text-emerald-800'
                    : day.availability_type === 'partial'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-200 text-slate-500';

                return (
                  <div
                    key={day.target_date}
                    className="flex flex-col items-center rounded-lg bg-white px-1 py-2 text-center shadow-2xs"
                  >
                    <span className="text-[10px] font-medium text-slate-500">
                      {monthDay.split('/')[1]}({weekday})
                    </span>
                    <span
                      className={`mt-1 inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${badgeClass}`}
                    >
                      {mark}
                    </span>
                    <span className="mt-1 text-[9px] leading-tight text-slate-500">
                      {day.availability_type === 'unavailable'
                        ? '休み'
                        : `${day.parsed_constraints?.earliest_start ?? day.available_start}`}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* 日別プレビュー明細（AI解釈反映） */}
            <div className="mt-4 divide-y divide-slate-100">
              {drafts.map((day) => {
                const { monthDay, weekday } = formatDateWithWeekday(day.target_date);
                const ai = day.parsed_constraints;

                const effectiveStart =
                  ai?.earliest_start &&
                  timeToMinutes(ai.earliest_start) > timeToMinutes(day.available_start)
                    ? ai.earliest_start
                    : day.available_start;
                const effectiveEnd =
                  ai?.latest_end &&
                  timeToMinutes(ai.latest_end) < timeToMinutes(day.available_end)
                    ? ai.latest_end
                    : day.available_end;

                return (
                  <div key={day.target_date} className="py-3 first:pt-1 last:pb-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900">
                        {monthDay}({weekday})
                      </span>

                      {day.availability_type === 'unavailable' ? (
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-500">
                          × 不可（休み）
                        </span>
                      ) : (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            day.availability_type === 'available'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {day.availability_type === 'available' ? '〇' : '▲'}{' '}
                          {effectiveStart} 〜 {effectiveEnd}
                        </span>
                      )}
                    </div>

                    {day.raw_memo.trim() && (
                      <p className="mt-1 text-xs text-slate-600">
                        メモ: 「{day.raw_memo.trim()}」
                      </p>
                    )}

                    {ai && (
                      <div className="mt-1.5 rounded-lg bg-indigo-50/70 px-2.5 py-1.5 text-[11px] text-indigo-900">
                        <span className="font-bold">AI解釈: </span>
                        {ai.notes || '条件を反映しました'}
                        {ai.preferred_role && `（希望役割: ${getRoleLabel(ai.preferred_role)}）`}
                        {ai.max_hours_note && `（週上限目安: ${ai.max_hours_note}h）`}
                        {ai.is_tentative && ' ※未確定の予定あり'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setStep('edit')}
              disabled={Boolean(busyMessage)}
              className="rounded-2xl border border-slate-300 bg-white px-4 py-3.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
            >
              修正に戻る
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmSubmit()}
              disabled={Boolean(busyMessage)}
              className="rounded-2xl bg-emerald-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:bg-emerald-400"
            >
              {busyMessage ? '送信中...' : 'OK（提出する）'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
