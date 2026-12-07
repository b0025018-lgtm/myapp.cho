import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type {
  RequiredSlot,
  RequiredSlotsByDay,
  RoleSkill,
  StaffDto,
  StoreDto,
  WeekdayKey,
} from '@choshux/shared';
import {
  ALL_ROLE_SKILLS,
  buildTimeOptions,
  getRoleLabel,
  WEEKDAY_ENTRIES,
} from '../../lib/dateUtils.ts';
import {
  createStaff,
  deleteStaff,
  fetchStoreStaff,
  ManagerApiError,
  updateStaff,
  updateStore,
} from '../../lib/managerApi.ts';

interface ManagerSettingsPageProps {
  storeId: string;
  store: StoreDto | null;
  onStoreUpdated: (nextStore: StoreDto) => void;
  onAuthError: (err: ManagerApiError) => void;
}

const EMPTY_SLOTS: RequiredSlotsByDay = {
  mon: [],
  tue: [],
  wed: [],
  thu: [],
  fri: [],
  sat: [],
  sun: [],
};

export function ManagerSettingsPage({
  storeId,
  store,
  onStoreUpdated,
  onAuthError,
}: ManagerSettingsPageProps) {
  const [storeName, setStoreName] = useState(store?.store_name ?? '');
  const [openTime, setOpenTime] = useState(store?.open_time ?? '10:00');
  const [closeTime, setCloseTime] = useState(store?.close_time ?? '23:00');
  const [slotsByDay, setSlotsByDay] = useState<RequiredSlotsByDay>(
    store?.required_slots ?? EMPTY_SLOTS,
  );
  const [activeDay, setActiveDay] = useState<WeekdayKey>('mon');
  const [savingStore, setSavingStore] = useState(false);

  const [staffList, setStaffList] = useState<StaffDto[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(true);

  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [staffForm, setStaffForm] = useState<{
    display_name: string;
    role_skills: RoleSkill[];
    hourly_wage: number;
    max_hours_per_week: number;
    is_dependent: boolean;
  }>({
    display_name: '',
    role_skills: ['hall'],
    hourly_wage: 1200,
    max_hours_per_week: 20,
    is_dependent: false,
  });
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [savingStaff, setSavingStaff] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (store) {
      setStoreName(store.store_name);
      setOpenTime(store.open_time);
      setCloseTime(store.close_time);
      setSlotsByDay(structuredClone(store.required_slots));
    }
  }, [store]);

  const loadStaff = useCallback(async () => {
    setLoadingStaff(true);
    try {
      const res = await fetchStoreStaff(storeId, false);
      setStaffList(res.staff);
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'スタッフ一覧の取得に失敗しました。',
      });
    } finally {
      setLoadingStaff(false);
    }
  }, [storeId, onAuthError]);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  const timeOptions = buildTimeOptions('06:00', '27:00', [openTime, closeTime]);
  const activeDaySlots = slotsByDay[activeDay] ?? [];

  const updateSlot = (index: number, patch: Partial<RequiredSlot>) => {
    setSlotsByDay((prev) => ({
      ...prev,
      [activeDay]: prev[activeDay].map((slot, i) =>
        i === index ? { ...slot, ...patch } : slot,
      ),
    }));
  };

  const adjustSkillCount = (slotIndex: number, skill: RoleSkill, delta: number) => {
    const slot = activeDaySlots[slotIndex];
    if (!slot) return;
    const nextSkills = { ...(slot.required_skills ?? {}) };
    const nextVal = Math.max(0, (nextSkills[skill] ?? 0) + delta);
    if (nextVal === 0) {
      delete nextSkills[skill];
    } else {
      nextSkills[skill] = nextVal;
    }
    updateSlot(slotIndex, { required_skills: nextSkills });
  };

  const handleAddSlot = () => {
    const newSlot: RequiredSlot = {
      start_time: openTime,
      end_time: closeTime,
      label: '新しい時間帯枠',
      required_count: 2,
      required_skills: { hall: 1, kitchen: 1 },
    };
    setSlotsByDay((prev) => ({
      ...prev,
      [activeDay]: [...(prev[activeDay] ?? []), newSlot],
    }));
  };

  const handleRemoveSlot = (index: number) => {
    setSlotsByDay((prev) => ({
      ...prev,
      [activeDay]: prev[activeDay].filter((_, i) => i !== index),
    }));
  };

  const handleCopyDayToWeekdays = () => {
    const source = structuredClone(slotsByDay[activeDay] ?? []);
    setSlotsByDay((prev) => ({
      ...prev,
      mon: structuredClone(source),
      tue: structuredClone(source),
      wed: structuredClone(source),
      thu: structuredClone(source),
    }));
    setFeedback({ type: 'ok', text: '現在の曜日の枠設定を月〜木にコピーしました（保存ボタンで確定します）。' });
  };

  const handleSaveStore = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSavingStore(true);
    try {
      const updated = await updateStore(storeId, {
        store_name: storeName,
        open_time: openTime,
        close_time: closeTime,
        required_slots: slotsByDay,
      });
      onStoreUpdated(updated);
      setFeedback({ type: 'ok', text: '店舗・営業時間・必要スキル枠の設定を保存しました。' });
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : '店舗設定の保存に失敗しました。',
      });
    } finally {
      setSavingStore(false);
    }
  };

  const openAddStaff = () => {
    setEditingStaffId(null);
    setStaffForm({
      display_name: '',
      role_skills: ['hall'],
      hourly_wage: 1200,
      max_hours_per_week: 20,
      is_dependent: false,
    });
    setShowAddStaff(true);
  };

  const openEditStaff = (member: StaffDto) => {
    setShowAddStaff(false);
    setEditingStaffId(member.staff_id);
    setStaffForm({
      display_name: member.display_name,
      role_skills: [...member.role_skills],
      hourly_wage: member.hourly_wage,
      max_hours_per_week: member.max_hours_per_week,
      is_dependent: member.is_dependent,
    });
  };

  const toggleFormSkill = (skill: RoleSkill) => {
    setStaffForm((prev) => {
      const exists = prev.role_skills.includes(skill);
      const next = exists
        ? prev.role_skills.filter((s) => s !== skill)
        : [...prev.role_skills, skill];
      return { ...prev, role_skills: next };
    });
  };

  const handleSubmitStaff = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (staffForm.role_skills.length === 0) {
      setFeedback({ type: 'err', text: 'スキルは1つ以上選択してください。' });
      return;
    }

    setSavingStaff(true);
    try {
      if (editingStaffId) {
        const updated = await updateStaff(storeId, editingStaffId, staffForm);
        setStaffList((prev) =>
          prev.map((s) => (s.staff_id === editingStaffId ? updated : s)),
        );
        setEditingStaffId(null);
        setFeedback({ type: 'ok', text: `${updated.display_name} さんの設定を更新しました。` });
      } else {
        const created = await createStaff(storeId, staffForm);
        setStaffList((prev) => [...prev, created]);
        setShowAddStaff(false);
        setFeedback({
          type: 'ok',
          text: `${created.display_name} さんを追加しました（専用URL用の合言葉も自動発行済み）。`,
        });
      }
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'スタッフ情報の保存に失敗しました。',
      });
    } finally {
      setSavingStaff(false);
    }
  };

  const handleDeleteStaff = async (member: StaffDto) => {
    if (!window.confirm(`${member.display_name} さんを削除しますか？（関連する希望・シフトも削除されます）`)) {
      return;
    }
    setFeedback(null);
    try {
      await deleteStaff(storeId, member.staff_id);
      setStaffList((prev) => prev.filter((s) => s.staff_id !== member.staff_id));
      if (editingStaffId === member.staff_id) setEditingStaffId(null);
      setFeedback({ type: 'ok', text: `${member.display_name} さんを削除しました。` });
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        onAuthError(err);
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'スタッフの削除に失敗しました。',
      });
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`rounded-2xl border p-4 text-sm font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* 1. 店舗基本情報・営業時間・必要人数＆必須スキルタグ */}
      <form
        onSubmit={handleSaveStore}
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 sm:text-lg">
              店舗営業時間・必要スキル枠の設定
            </h2>
            <p className="text-xs text-slate-500">
              曜日・時間帯ごとの必要人数と必須スキルタグをAIシフト作成の基準にします
            </p>
          </div>
          <button
            type="submit"
            disabled={savingStore}
            className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-slate-800 disabled:bg-slate-400"
          >
            {savingStore ? '保存中...' : '店舗設定を保存'}
          </button>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700">店舗名</label>
            <input
              type="text"
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
              required
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">開店時間</label>
            <select
              value={openTime}
              onChange={(e) => setOpenTime(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
            >
              {timeOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">閉店時間</label>
            <select
              value={closeTime}
              onChange={(e) => setCloseTime(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
            >
              {timeOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 曜日タブ */}
        <div className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="grid grid-cols-7 gap-1 rounded-xl bg-slate-100 p-1">
              {WEEKDAY_ENTRIES.map((day) => (
                <button
                  key={day.key}
                  type="button"
                  onClick={() => setActiveDay(day.key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    activeDay === day.key
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {day.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleCopyDayToWeekdays}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                月〜木へコピー
              </button>
              <button
                type="button"
                onClick={handleAddSlot}
                className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100"
              >
                ＋ 時間帯枠を追加
              </button>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {activeDaySlots.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                この曜日の必要人数枠はまだ登録されていません。「＋ 時間帯枠を追加」から登録できます。
              </div>
            ) : (
              activeDaySlots.map((slot, index) => (
                <div
                  key={`${activeDay}-${index}`}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"
                >
                  <div className="grid gap-3 sm:grid-cols-12 sm:items-end">
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        時間帯名
                      </label>
                      <input
                        type="text"
                        value={slot.label}
                        onChange={(e) => updateSlot(index, { label: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold"
                      />
                    </div>

                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        時間帯
                      </label>
                      <div className="mt-1 flex items-center gap-1.5">
                        <select
                          value={slot.start_time}
                          onChange={(e) => updateSlot(index, { start_time: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm"
                        >
                          {timeOptions.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                        <span className="text-xs text-slate-500">〜</span>
                        <select
                          value={slot.end_time}
                          onChange={(e) => updateSlot(index, { end_time: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm"
                        >
                          {timeOptions.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        必要人数
                      </label>
                      <div className="mt-1 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            updateSlot(index, {
                              required_count: Math.max(1, slot.required_count - 1),
                            })
                          }
                          className="h-8 w-8 rounded-lg border border-slate-300 bg-white text-sm font-bold"
                        >
                          -
                        </button>
                        <span className="min-w-[36px] text-center text-sm font-bold">
                          {slot.required_count}名
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateSlot(index, { required_count: slot.required_count + 1 })
                          }
                          className="h-8 w-8 rounded-lg border border-slate-300 bg-white text-sm font-bold"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <div className="sm:col-span-2 sm:text-right">
                      <button
                        type="button"
                        onClick={() => handleRemoveSlot(index)}
                        className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                      >
                        枠を削除
                      </button>
                    </div>
                  </div>

                  {/* 必須スキルタグ */}
                  <div className="mt-3 border-t border-slate-200/80 pt-3">
                    <p className="mb-2 text-[11px] font-semibold text-slate-600">
                      必須スキルタグ（必要な人数を指定）
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {ALL_ROLE_SKILLS.map((skill) => {
                        const count = slot.required_skills?.[skill] ?? 0;
                        return (
                          <div
                            key={skill}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${
                              count > 0
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                : 'border-slate-200 bg-white text-slate-500'
                            }`}
                          >
                            <span>{getRoleLabel(skill)}</span>
                            <button
                              type="button"
                              onClick={() => adjustSkillCount(index, skill, -1)}
                              className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-white text-slate-700 shadow-2xs"
                            >
                              -
                            </button>
                            <span className="min-w-[14px] text-center tabular-nums">{count}</span>
                            <button
                              type="button"
                              onClick={() => adjustSkillCount(index, skill, 1)}
                              className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-white text-slate-700 shadow-2xs"
                            >
                              +
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </form>

      {/* 2. スタッフ情報の設定 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 sm:text-lg">
              スタッフ情報設定（{staffList.length}名）
            </h2>
            <p className="text-xs text-slate-500">
              実名は画面表示のみに使い、AI送信時は匿名ID（staff_01等）へ自動変換されます
            </p>
          </div>
          <button
            type="button"
            onClick={openAddStaff}
            className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 sm:text-sm"
          >
            ＋ スタッフを追加
          </button>
        </div>

        {(showAddStaff || editingStaffId) && (
          <form
            onSubmit={handleSubmitStaff}
            className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4"
          >
            <h3 className="text-sm font-bold text-slate-900">
              {editingStaffId ? 'スタッフ情報を編集' : '新規スタッフを追加'}
            </h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700">表示名（実名）</label>
                <input
                  type="text"
                  required
                  value={staffForm.display_name}
                  onChange={(e) =>
                    setStaffForm((p) => ({ ...p, display_name: e.target.value }))
                  }
                  placeholder="例: 山田 花子"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">時給 (円)</label>
                <input
                  type="number"
                  min={0}
                  step={10}
                  required
                  value={staffForm.hourly_wage}
                  onChange={(e) =>
                    setStaffForm((p) => ({ ...p, hourly_wage: Number(e.target.value) }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">週上限 (時間)</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  step={0.5}
                  required
                  value={staffForm.max_hours_per_week}
                  onChange={(e) =>
                    setStaffForm((p) => ({ ...p, max_hours_per_week: Number(e.target.value) }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="mt-3">
              <label className="block text-xs font-semibold text-slate-700">担当可能スキル</label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {ALL_ROLE_SKILLS.map((skill) => {
                  const selected = staffForm.role_skills.includes(skill);
                  return (
                    <button
                      key={skill}
                      type="button"
                      onClick={() => toggleFormSkill(skill)}
                      className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                        selected
                          ? 'bg-slate-900 text-white'
                          : 'border border-slate-300 bg-white text-slate-600'
                      }`}
                    >
                      {getRoleLabel(skill)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={staffForm.is_dependent}
                  onChange={(e) =>
                    setStaffForm((p) => ({ ...p, is_dependent: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300"
                />
                扶養内希望（AI・労務チェックで週20h・収入目安を配慮）
              </label>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddStaff(false);
                    setEditingStaffId(null);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-600"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={savingStaff}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:bg-emerald-400"
                >
                  {savingStaff ? '保存中...' : editingStaffId ? '更新する' : '追加する'}
                </button>
              </div>
            </div>
          </form>
        )}

        {loadingStaff ? (
          <div className="py-8 text-center text-sm text-slate-500">読み込み中...</div>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {staffList.map((member) => (
              <div
                key={member.staff_id}
                className="flex flex-wrap items-center justify-between gap-3 py-3.5"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900">{member.display_name}</span>
                    <span className="font-mono text-xs text-slate-400">{member.staff_id}</span>
                    {member.is_dependent && (
                      <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                        扶養内
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    <span>時給 ¥{member.hourly_wage.toLocaleString()}</span>
                    <span>/</span>
                    <span>週上限 {member.max_hours_per_week}h</span>
                    <span>/</span>
                    <div className="flex flex-wrap gap-1">
                      {member.role_skills.map((skill) => (
                        <span
                          key={skill}
                          className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700"
                        >
                          {getRoleLabel(skill)}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => openEditStaff(member)}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    編集
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteStaff(member)}
                    className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                  >
                    削除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
