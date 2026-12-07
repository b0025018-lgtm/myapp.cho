import { useCallback, useEffect, useState } from 'react';
import type { StoreDto } from '@choshux/shared';
import {
  fetchStore,
  ManagerApiError,
  saveAdminKey,
} from '../../lib/managerApi.ts';
import { ManagerLayout, type ManagerRoutePath } from './ManagerLayout.tsx';
import { ManagerDashboardPage } from '../../pages/manager/ManagerDashboardPage.tsx';
import { ManagerSettingsPage } from '../../pages/manager/ManagerSettingsPage.tsx';
import { ManagerShiftsPage } from '../../pages/manager/ManagerShiftsPage.tsx';
import { ManagerSubstitutePage } from '../../pages/manager/ManagerSubstitutePage.tsx';

interface ManagerAppProps {
  currentPath: ManagerRoutePath;
  onNavigate: (path: string) => void;
}

const DEFAULT_STORE_ID = 'store_01';

export function ManagerApp({ currentPath, onNavigate }: ManagerAppProps) {
  const [store, setStore] = useState<StoreDto | null>(null);
  const [authPromptOpen, setAuthPromptOpen] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadStore = useCallback(async () => {
    try {
      const data = await fetchStore(DEFAULT_STORE_ID);
      setStore(data);
      setAuthPromptOpen(false);
      setAuthError(null);
    } catch (err) {
      if (err instanceof ManagerApiError && (err.status === 401 || err.status === 503)) {
        setAuthPromptOpen(true);
        setAuthError(err.message);
      }
    }
  }, []);

  useEffect(() => {
    void loadStore();
  }, [loadStore]);

  const handleAuthError = useCallback((err: ManagerApiError) => {
    setAuthPromptOpen(true);
    setAuthError(err.message);
  }, []);

  const handleSubmitAdminKey = useCallback(
    (key: string) => {
      saveAdminKey(key);
      setAuthPromptOpen(false);
      setAuthError(null);
      void loadStore();
    },
    [loadStore],
  );

  return (
    <ManagerLayout
      currentPath={currentPath}
      onNavigate={(p) => onNavigate(p)}
      store={store}
      authPromptOpen={authPromptOpen}
      authError={authError}
      onSubmitAdminKey={handleSubmitAdminKey}
      onBackToPortal={() => onNavigate('/')}
    >
      {currentPath === '/manager/dashboard' && (
        <ManagerDashboardPage
          storeId={DEFAULT_STORE_ID}
          store={store}
          onAuthError={handleAuthError}
        />
      )}
      {currentPath === '/manager/settings' && (
        <ManagerSettingsPage
          storeId={DEFAULT_STORE_ID}
          store={store}
          onStoreUpdated={(next) => setStore(next)}
          onAuthError={handleAuthError}
        />
      )}
      {currentPath === '/manager/shifts' && (
        <ManagerShiftsPage
          storeId={DEFAULT_STORE_ID}
          store={store}
          onAuthError={handleAuthError}
        />
      )}
      {currentPath === '/manager/substitute' && (
        <ManagerSubstitutePage
          storeId={DEFAULT_STORE_ID}
          onAuthError={handleAuthError}
        />
      )}
    </ManagerLayout>
  );
}
