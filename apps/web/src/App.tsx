import { useCallback, useEffect, useState } from 'react';
import { StaffApp } from './components/staff/StaffApp.tsx';
import { ManagerApp } from './components/manager/ManagerApp.tsx';
import type { ManagerRoutePath } from './components/manager/ManagerLayout.tsx';

function normalizePath(pathname: string): string {
  if (pathname === '/staff' || pathname === '/staff/') {
    return '/staff/request';
  }
  if (pathname === '/manager' || pathname === '/manager/') {
    return '/manager/dashboard';
  }
  return pathname;
}

export default function App() {
  const [pathname, setPathname] = useState<string>(() =>
    normalizePath(window.location.pathname),
  );

  useEffect(() => {
    if (window.location.pathname === '/staff' || window.location.pathname === '/staff/') {
      window.history.replaceState({}, '', `/staff/request${window.location.search}`);
    } else if (
      window.location.pathname === '/manager' ||
      window.location.pathname === '/manager/'
    ) {
      window.history.replaceState({}, '', `/manager/dashboard${window.location.search}`);
    }

    const handlePopState = () => {
      setPathname(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    const targetUrl = new URL(nextPath, window.location.origin);
    // /staff 配下の遷移では既存の ?token=... を保持する
    if (nextPath.startsWith('/staff')) {
      const currentToken = new URLSearchParams(window.location.search).get('token');
      if (currentToken && !targetUrl.searchParams.has('token')) {
        targetUrl.searchParams.set('token', currentToken);
      }
    }
    window.history.pushState({}, '', targetUrl.pathname + targetUrl.search);
    setPathname(normalizePath(targetUrl.pathname));
    window.scrollTo({ top: 0 });
  }, []);

  // /staff 配下はスマホ完結のスタッフ専用サイトとして完全独立（管理者メニュー等は一切表示しない）
  if (pathname.startsWith('/staff')) {
    const staffPath: '/staff/request' | '/staff/confirmed' =
      pathname === '/staff/confirmed' ? '/staff/confirmed' : '/staff/request';
    return <StaffApp currentPath={staffPath} onNavigate={navigate} />;
  }

  // /manager 配下は店長用管理サイト（スマホ・PC両対応）
  if (pathname.startsWith('/manager')) {
    const managerPath: ManagerRoutePath =
      pathname === '/manager/settings'
        ? '/manager/settings'
        : pathname === '/manager/shifts'
          ? '/manager/shifts'
          : pathname === '/manager/substitute'
            ? '/manager/substitute'
            : '/manager/dashboard';
    return <ManagerApp currentPath={managerPath} onNavigate={navigate} />;
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Choshux AIシフト自動作成</h1>
            <p className="text-sm text-slate-500">飲食店・小売店向け シフト管理システム</p>
          </div>
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
            全機能実装済み
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-8">
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-900/15 bg-white p-6 shadow-xs">
            <span className="inline-block rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white">
              店長向け（スマホ・PC対応）
            </span>
            <h2 className="mt-3 text-lg font-bold text-slate-900">店長用サイト（/manager）</h2>
            <p className="mt-1.5 text-sm text-slate-600">
              提出状況確認とLINE募集文面コピー、店舗・スタッフ設定、AIシフト生成＆確定、欠勤時の代打検索ができます。
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => navigate('/manager/dashboard')}
                className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800"
              >
                ダッシュボードを開く
              </button>
              <button
                type="button"
                onClick={() => navigate('/manager/shifts')}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                AIシフト作成
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-white p-6 shadow-xs">
            <span className="inline-block rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
              スタッフ向け（スマホ専用）
            </span>
            <h2 className="mt-3 text-lg font-bold text-slate-900">スタッフ用サイト（/staff）</h2>
            <p className="mt-1.5 text-sm text-slate-600">
              希望シフトの提出（〇 / ▲ / ×・自由メモ）、提出前プレビュー、確定済みシフトの確認ができます。
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => navigate('/staff/request')}
                className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700"
              >
                希望提出ページへ
              </button>
              <button
                type="button"
                onClick={() => navigate('/staff/confirmed')}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                確定シフト確認
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
