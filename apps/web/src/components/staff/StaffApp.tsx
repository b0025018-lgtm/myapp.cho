import { useCallback, useEffect, useState } from 'react';
import {
  clearStaffToken,
  fetchStaffMe,
  resolveInitialStaffToken,
  saveStaffToken,
  type StaffMeResponse,
} from '../../lib/staffApi.ts';
import { StaffLayout } from './StaffLayout.tsx';
import { StaffRequestPage } from '../../pages/staff/StaffRequestPage.tsx';
import { StaffConfirmedPage } from '../../pages/staff/StaffConfirmedPage.tsx';

interface StaffAppProps {
  currentPath: '/staff/request' | '/staff/confirmed';
  onNavigate: (path: '/staff/request' | '/staff/confirmed') => void;
}

export function StaffApp({ currentPath, onNavigate }: StaffAppProps) {
  const [token, setToken] = useState<string | null>(() => resolveInitialStaffToken());
  const [me, setMe] = useState<StaffMeResponse | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(Boolean(token));
  const [authError, setAuthError] = useState<string | null>(null);

  const verifyAndLoadMe = useCallback(async (targetToken: string) => {
    setLoadingAuth(true);
    setAuthError(null);
    try {
      const profile = await fetchStaffMe(targetToken);
      saveStaffToken(targetToken);
      setMe(profile);
    } catch (err) {
      clearStaffToken();
      setMe(null);
      setToken(null);
      setAuthError(
        err instanceof Error
          ? err.message
          : 'スタッフトークンの確認に失敗しました。',
      );
    } finally {
      setLoadingAuth(false);
    }
  }, []);

  useEffect(() => {
    if (token) {
      void verifyAndLoadMe(token);
    } else {
      setMe(null);
      setLoadingAuth(false);
    }
  }, [token, verifyAndLoadMe]);

  const handleSubmitToken = (newToken: string) => {
    saveStaffToken(newToken);
    const url = new URL(window.location.href);
    url.searchParams.set('token', newToken);
    window.history.replaceState({}, '', url.pathname + url.search);
    setToken(newToken);
  };

  const handleLogout = () => {
    clearStaffToken();
    const url = new URL(window.location.href);
    url.searchParams.delete('token');
    window.history.replaceState({}, '', url.pathname + url.search);
    setToken(null);
    setMe(null);
    setAuthError(null);
  };

  return (
    <StaffLayout
      currentPath={currentPath}
      onNavigate={onNavigate}
      me={me}
      loadingAuth={loadingAuth}
      authError={authError}
      onSubmitToken={handleSubmitToken}
      onLogout={handleLogout}
    >
      {token && me && currentPath === '/staff/request' && (
        <StaffRequestPage token={token} me={me} />
      )}
      {token && me && currentPath === '/staff/confirmed' && (
        <StaffConfirmedPage token={token} />
      )}
    </StaffLayout>
  );
}
