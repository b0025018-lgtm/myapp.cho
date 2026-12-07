import { useState, type FormEvent, type ReactNode } from 'react';
import type { StoreDto } from '@choshux/shared';

export type ManagerRoutePath =
  | '/manager/dashboard'
  | '/manager/settings'
  | '/manager/shifts'
  | '/manager/substitute';

interface ManagerLayoutProps {
  currentPath: ManagerRoutePath;
  onNavigate: (path: ManagerRoutePath) => void;
  store: StoreDto | null;
  authPromptOpen: boolean;
  authError: string | null;
  onSubmitAdminKey: (key: string) => void;
  onBackToPortal: () => void;
  children: ReactNode;
}

const NAV_ITEMS: ReadonlyArray<{ path: ManagerRoutePath; label: string; shortLabel: string }> = [
  { path: '/manager/dashboard', label: '提出状況・URL配布', shortLabel: '状況' },
  { path: '/manager/shifts', label: 'AIシフト作成・確定', shortLabel: 'シフト' },
  { path: '/manager/substitute', label: '欠勤・代打検索', shortLabel: '代打' },
  { path: '/manager/settings', label: '店舗・スタッフ設定', shortLabel: '設定' },
];

export function ManagerLayout({
  currentPath,
  onNavigate,
  store,
  authPromptOpen,
  authError,
  onSubmitAdminKey,
  onBackToPortal,
  children,
}: ManagerLayoutProps) {
  const [adminKeyInput, setAdminKeyInput] = useState('');

  const handleAuthSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!adminKeyInput.trim()) return;
    onSubmitAdminKey(adminKeyInput.trim());
    setAdminKeyInput('');
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-20 md:pb-10">
      {/* 上部ヘッダー（PC・スマホ共通） */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onBackToPortal}
                className="rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-white transition hover:bg-slate-700"
              >
                Choshux 店長
              </button>
              <span className="truncate text-xs text-slate-500">
                {store ? `${store.open_time}〜${store.close_time}` : ''}
              </span>
            </div>
            <h1 className="mt-0.5 truncate text-base font-bold text-slate-900 sm:text-lg">
              {store ? store.store_name : '店舗管理サイト'}
            </h1>
          </div>

          {/* PC向けナビゲーション */}
          <nav aria-label="店長メニュー（PC）" className="hidden items-center gap-1.5 md:flex">
            {NAV_ITEMS.map((item) => {
              const active = currentPath === item.path;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => onNavigate(item.path)}
                  className={`rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                    active
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* メインコンテンツ */}
      <main className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
        {authPromptOpen ? (
          <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-bold text-slate-900">店長認証が必要です</h2>
            <p className="mt-1 text-xs text-slate-500">
              設定されている管理者キー（ADMIN_API_KEY）を入力してください。
            </p>
            {authError && (
              <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {authError}
              </div>
            )}
            <form onSubmit={handleAuthSubmit} className="mt-4 space-y-3">
              <input
                type="password"
                value={adminKeyInput}
                onChange={(e) => setAdminKeyInput(e.target.value)}
                placeholder="管理者キーを入力"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-slate-900 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!adminKeyInput.trim()}
                className="w-full rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800 disabled:bg-slate-300"
              >
                認証して開く
              </button>
            </form>
          </div>
        ) : (
          children
        )}
      </main>

      {/* スマホ向け下部ナビゲーション */}
      <nav
        aria-label="店長メニュー（スマホ）"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur md:hidden"
      >
        <div className="grid grid-cols-4">
          {NAV_ITEMS.map((item) => {
            const active = currentPath === item.path;
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => onNavigate(item.path)}
                className={`flex flex-col items-center justify-center py-2.5 text-xs font-semibold transition ${
                  active ? 'text-slate-900' : 'text-slate-400 hover:text-slate-700'
                }`}
              >
                <span
                  className={`rounded-full px-3 py-1 ${
                    active ? 'bg-slate-900 text-white' : ''
                  }`}
                >
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
