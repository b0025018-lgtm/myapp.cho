import { useState, type FormEvent, type ReactNode } from 'react';
import { getRoleLabel } from '../../lib/dateUtils.ts';
import { extractTokenFromInput, type StaffMeResponse } from '../../lib/staffApi.ts';

interface StaffLayoutProps {
  currentPath: '/staff/request' | '/staff/confirmed';
  onNavigate: (path: '/staff/request' | '/staff/confirmed') => void;
  me: StaffMeResponse | null;
  loadingAuth: boolean;
  authError: string | null;
  onSubmitToken: (token: string) => void;
  onLogout: () => void;
  children: ReactNode;
}

export function StaffLayout({
  currentPath,
  onNavigate,
  me,
  loadingAuth,
  authError,
  onSubmitToken,
  onLogout,
  children,
}: StaffLayoutProps) {
  const [tokenInput, setTokenInput] = useState('');

  const handleTokenSubmit = (e: FormEvent) => {
    e.preventDefault();
    const extracted = extractTokenFromInput(tokenInput);
    if (extracted) {
      onSubmitToken(extracted);
      setTokenInput('');
    }
  };

  // 未認証またはトークンエラー時はスタッフ専用URL/合言葉入力画面のみを表示（他スタッフ情報は一切出さない）
  if (!me) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-10">
        <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-5 text-center">
            <span className="inline-block rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
              スタッフ専用ページ
            </span>
            <h1 className="mt-3 text-xl font-bold text-slate-900">Choshux シフト連絡</h1>
            <p className="mt-1.5 text-sm text-slate-500">
              店長から共有された専用URL（またはアクセスキー）を入力して開いてください。
            </p>
          </div>

          {loadingAuth ? (
            <div className="py-8 text-center text-sm text-slate-500">
              認証情報を確認しています...
            </div>
          ) : (
            <form onSubmit={handleTokenSubmit} className="space-y-4">
              {authError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
                  {authError}
                </div>
              )}

              <div>
                <label
                  htmlFor="staff-token-input"
                  className="block text-xs font-semibold text-slate-700"
                >
                  専用URL または アクセスキー
                </label>
                <input
                  id="staff-token-input"
                  type="text"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="例: tok_s06_shota_2f9b"
                  autoComplete="off"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                />
              </div>

              <button
                type="submit"
                disabled={!tokenInput.trim()}
                className="w-full rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                マイページを開く
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      {/* スマホ向け上部ヘッダー（管理者メニューなし） */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-md items-center justify-between px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-emerald-700">
              {me.store?.store_name ?? '店舗シフト'}
              {me.store ? `（${me.store.open_time}〜${me.store.close_time}）` : ''}
            </p>
            <div className="mt-0.5 flex items-center gap-2">
              <h1 className="truncate text-base font-bold text-slate-900">
                {me.staff.display_name} さん
              </h1>
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {me.staff.role_skills.map((skill) => (
                <span
                  key={skill}
                  className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                >
                  {getRoleLabel(skill)}
                </span>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-50 hover:text-slate-700"
          >
            切替
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-md px-4 py-4">{children}</main>

      {/* スマホ向け下部ナビゲーション（スタッフ用2画面のみ） */}
      <nav
        aria-label="スタッフメニュー"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 backdrop-blur"
      >
        <div className="mx-auto grid max-w-md grid-cols-2">
          <button
            type="button"
            onClick={() => onNavigate('/staff/request')}
            className={`flex flex-col items-center justify-center py-2.5 text-xs font-semibold transition ${
              currentPath === '/staff/request'
                ? 'text-emerald-700'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <span
              className={`mb-0.5 rounded-full px-4 py-1 text-sm ${
                currentPath === '/staff/request' ? 'bg-emerald-100' : ''
              }`}
            >
              希望提出
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('/staff/confirmed')}
            className={`flex flex-col items-center justify-center py-2.5 text-xs font-semibold transition ${
              currentPath === '/staff/confirmed'
                ? 'text-emerald-700'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <span
              className={`mb-0.5 rounded-full px-4 py-1 text-sm ${
                currentPath === '/staff/confirmed' ? 'bg-emerald-100' : ''
              }`}
            >
              確定シフト
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
}
