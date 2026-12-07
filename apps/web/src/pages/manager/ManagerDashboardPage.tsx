import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ShiftRequestDto, StoreDto } from '@choshux/shared';
import {
  addDays,
  DEFAULT_WEEK_START,
  formatDateWithWeekday,
  getRoleLabel,
  getWeekDates,
} from '../../lib/dateUtils.ts';
import {
  copyTextToClipboard,
  fetchStoreRequests,
  fetchStoreShifts,
  fetchStoreStaff,
  ManagerApiError,
  rotateStaffToken,
  type StaffWithTokenDto,
} from '../../lib/managerApi.ts';

interface ManagerDashboardPageProps {
  storeId: string;
  store: StoreDto | null;
  onAuthError: (err: ManagerApiError) => void;
}

export function ManagerDashboardPage({
  storeId,
  store,
  onAuthError,
}: ManagerDashboardPageProps) {
  const [weekStart, setWeekStart] = useState(DEFAULT_WEEK_START);
  const weekDates = useMemo(() => getWeekDates(weekStart), [weekStart]);
  const weekEnd = weekDates[6];

  const [staffList, setStaffList] = useState<StaffWithTokenDto[]>([]);
  const [requests, setRequests] = useState<ShiftRequestDto[]>([]);
  const [confirmedShiftCount, setConfirmedShiftCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [lineFilter, setLineFilter] = useState<'all' | 'unsubmitted'>('all');
  const [rotatingId, setRotatingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [staffRes, reqRes, shiftRes] = await Promise.all([
        fetchStoreStaff(storeId, true),
        fetchStoreRequests(storeId, weekStart, weekEnd),
        fetchStoreShifts(storeId, { from: weekStart, to: weekEnd, is_confirmed: true }),
      ]);
      setStaffList(staffRes.staff);
      setRequests(reqRes.requests);
      setConfirmedShiftCount(shiftRes.shifts.length);
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'データの取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [storeId, weekStart, weekEnd, onAuthError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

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

  const handleRotateToken = async (staff: StaffWithTokenDto) => {
    if (!window.confirm(`${staff.display_name} さんの専用URLを再発行しますか？（古いURLは無効になります）`)) {
      return;
    }
    setRotatingId(staff.staff_id);
    try {
      const res = await rotateStaffToken(storeId, staff.staff_id);
      setStaffList((prev) =>
        prev.map((s) =>
          s.staff_id === staff.staff_id ? { ...s, access_token: res.access_token } : s,
        ),
      );
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'URLの再発行に失敗しました。');
    } finally {
      setRotatingId(null);
    }
  };

  const staffStatuses = useMemo(() => {
    const reqByStaff = new Map<string, ShiftRequestDto[]>();
    for (const r of requests) {
      const list = reqByStaff.get(r.staff_id) ?? [];
      list.push(r);
      reqByStaff.set(r.staff_id, list);
    }

    return staffList.map((member) => {
      const memberReqs = reqByStaff.get(member.staff_id) ?? [];
      const submittedDays = memberReqs.filter((r) => r.is_submitted).length;
      const availableDays = memberReqs.filter((r) => r.availability_type !== 'unavailable').length;
      const isComplete = submittedDays >= 7;
      const personalUrl = member.access_token
        ? `${window.location.origin}/staff/request?token=${member.access_token}`
        : '';

      return {
        member,
        totalInputDays: memberReqs.length,
        submittedDays,
        availableDays,
        isComplete,
        personalUrl,
      };
    });
  }, [staffList, requests]);

  const completedCount = staffStatuses.filter((s) => s.isComplete).length;
  const incompleteCount = staffStatuses.length - completedCount;

  const weekRangeLabel = useMemo(() => {
    const s = formatDateWithWeekday(weekStart);
    const e = formatDateWithWeekday(weekEnd);
    return `${s.monthDay}(${s.weekday})〜${e.monthDay}(${e.weekday})`;
  }, [weekStart, weekEnd]);

  const lineTemplateText = useMemo(() => {
    const targetList =
      lineFilter === 'unsubmitted'
        ? staffStatuses.filter((s) => !s.isComplete)
        : staffStatuses;

    const header = [
      `【シフト希望提出のお願い】`,
      `${store?.store_name ?? '店舗'} スタッフの皆さんお疲れ様です！`,
      `${weekRangeLabel} 分のシフト希望の入力をお願いします。`,
      `下記のご自身の専用URL（スマホ対応）から「〇 / ▲ / ×」とメモを入力して「OK（提出）」を押してください👇`,
      '',
    ];

    if (targetList.length === 0) {
      return [...header, '（※現在、未提出のスタッフはいません）'].join('\n');
    }

    const lines = targetList.map(
      ({ member, personalUrl, isComplete }) =>
        `■ ${member.display_name} さん${isComplete ? '（提出済）' : ''}\n${personalUrl}`,
    );

    return [...header, ...lines].join('\n');
  }, [lineFilter, staffStatuses, store?.store_name, weekRangeLabel]);

  return (
    <div className="space-y-6">
      {/* 週選択＆サマリーKPI */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 sm:text-lg">
              スタッフ希望の提出状況
            </h2>
            <p className="text-xs text-slate-500">
              各スタッフ専用URLの共有と提出状況の確認ができます
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setWeekStart((p) => addDays(p, -7))}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              ← 前週
            </button>
            <span className="min-w-[140px] text-center text-sm font-bold text-slate-900">
              {weekRangeLabel}
            </span>
            <button
              type="button"
              onClick={() => setWeekStart((p) => addDays(p, 7))}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              次週 →
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl bg-slate-50 p-3">
            <p className="text-xs text-slate-500">登録スタッフ</p>
            <p className="mt-0.5 text-xl font-bold text-slate-900">{staffList.length}名</p>
          </div>
          <div className="rounded-xl bg-emerald-50 p-3">
            <p className="text-xs text-emerald-700">7日分 提出完了</p>
            <p className="mt-0.5 text-xl font-bold text-emerald-900">{completedCount}名</p>
          </div>
          <div className="rounded-xl bg-amber-50 p-3">
            <p className="text-xs text-amber-700">未提出・入力途中</p>
            <p className="mt-0.5 text-xl font-bold text-amber-900">{incompleteCount}名</p>
          </div>
          <div className="rounded-xl bg-indigo-50 p-3">
            <p className="text-xs text-indigo-700">確定済みシフト枠</p>
            <p className="mt-0.5 text-xl font-bold text-indigo-900">{confirmedShiftCount}件</p>
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* LINE貼付用の募集文面＆スタッフ個別URL一覧 */}
      <section className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              LINE貼付用の募集文面＆スタッフ個別URL一覧
            </h3>
            <p className="text-xs text-slate-500">
              グループLINE等にそのまま貼り付けて一括案内できます
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setLineFilter('all')}
                className={`rounded-lg px-3 py-1.5 transition ${
                  lineFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                全員分
              </button>
              <button
                type="button"
                onClick={() => setLineFilter('unsubmitted')}
                className={`rounded-lg px-3 py-1.5 transition ${
                  lineFilter === 'unsubmitted'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                未提出者のみ ({incompleteCount})
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleCopy('line-all', lineTemplateText)}
              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 sm:text-sm"
            >
              {copiedKey === 'line-all' ? 'コピーしました！' : 'ワンタップコピー'}
            </button>
          </div>
        </div>

        <pre className="mt-3 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3.5 font-sans text-xs leading-relaxed text-slate-700">
          {lineTemplateText}
        </pre>
      </section>

      {/* スタッフ別の提出状況＆個別URL */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-100 px-4 py-3.5 sm:px-5">
          <h3 className="text-base font-bold text-slate-900">スタッフ別 提出状況・専用URL</h3>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">読み込み中...</div>
        ) : (
          <>
            {/* PC向けテーブル */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-5 py-3">スタッフ</th>
                    <th className="px-4 py-3">保有スキル</th>
                    <th className="px-4 py-3">提出状況</th>
                    <th className="px-4 py-3">出勤可能日</th>
                    <th className="px-5 py-3 text-right">専用URL操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {staffStatuses.map(({ member, submittedDays, availableDays, isComplete, personalUrl }) => (
                    <tr key={member.staff_id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3.5">
                        <p className="font-bold text-slate-900">{member.display_name}</p>
                        <p className="font-mono text-[11px] text-slate-400">{member.staff_id}</p>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1">
                          {member.role_skills.map((skill) => (
                            <span
                              key={skill}
                              className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                            >
                              {getRoleLabel(skill)}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        {isComplete ? (
                          <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                            7/7日 提出済
                          </span>
                        ) : (
                          <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                            {submittedDays}/7日 提出
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs font-semibold text-slate-700">
                        {availableDays}日
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopy(`url-${member.staff_id}`, personalUrl)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {copiedKey === `url-${member.staff_id}` ? 'コピー済' : 'URLコピー'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy(
                                `msg-${member.staff_id}`,
                                `${member.display_name}さん、お疲れ様です！${weekRangeLabel}分のシフト希望の提出をお願いします👇\n${personalUrl}`,
                              )
                            }
                            className="rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                          >
                            {copiedKey === `msg-${member.staff_id}` ? 'コピー済' : 'LINE用コピー'}
                          </button>
                          <button
                            type="button"
                            disabled={rotatingId === member.staff_id}
                            onClick={() => void handleRotateToken(member)}
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-500 hover:bg-slate-50"
                          >
                            再発行
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* スマホ向けカード一覧 */}
            <div className="divide-y divide-slate-100 md:hidden">
              {staffStatuses.map(({ member, submittedDays, availableDays, isComplete, personalUrl }) => (
                <div key={member.staff_id} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-slate-900">{member.display_name}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        出勤可能: {availableDays}日
                      </p>
                    </div>
                    {isComplete ? (
                      <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                        7/7日 提出済
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                        {submittedDays}/7日 提出
                      </span>
                    )}
                  </div>

                  <div className="mt-2 flex flex-wrap gap-1">
                    {member.role_skills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600"
                      >
                        {getRoleLabel(skill)}
                      </span>
                    ))}
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopy(`url-m-${member.staff_id}`, personalUrl)}
                      className="rounded-lg border border-slate-200 py-2 text-xs font-semibold text-slate-700"
                    >
                      {copiedKey === `url-m-${member.staff_id}` ? 'コピー済' : 'URLコピー'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          `msg-m-${member.staff_id}`,
                          `${member.display_name}さん、${weekRangeLabel}分のシフト希望をお願いします👇\n${personalUrl}`,
                        )
                      }
                      className="rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white"
                    >
                      {copiedKey === `msg-m-${member.staff_id}` ? 'コピー済' : 'LINE用'}
                    </button>
                    <button
                      type="button"
                      disabled={rotatingId === member.staff_id}
                      onClick={() => void handleRotateToken(member)}
                      className="rounded-lg border border-slate-200 py-2 text-xs text-slate-500"
                    >
                      再発行
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
