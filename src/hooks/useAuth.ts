import { useCallback, useState } from 'react';
import type { AuthStatus, AuthUser, OAuthProvider } from '../services/authService';

export type AccountModalTab = 'profile' | 'admin';

export function useAuth() {
  const [authChecking, setAuthChecking] = useState(true);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [setupRequiresAccessCode, setSetupRequiresAccessCode] = useState(false);
  const [legacyTripCount, setLegacyTripCount] = useState(0);
  const [oauthProviders, setOAuthProviders] = useState<OAuthProvider[]>([]);
  const [authLocked, setAuthLocked] = useState(false);
  const [authMisconfigured, setAuthMisconfigured] = useState(false);
  const [authGateError, setAuthGateError] = useState('');
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [accountModalTab, setAccountModalTab] = useState<AccountModalTab>('profile');

  const applyStatus = useCallback((status: AuthStatus): boolean => {
    setNeedsSetup(status.needsSetup);
    setSetupRequiresAccessCode(status.setupRequiresAccessCode);
    setLegacyTripCount(status.legacyTripCount);
    setOAuthProviders(status.oauthProviders);
    setAuthMisconfigured(status.misconfigured);
    if (status.misconfigured || !status.authenticated || !status.user) {
      setCurrentUser(null);
      setAuthLocked(true);
      setAuthChecking(false);
      return false;
    }
    setCurrentUser(status.user);
    setAuthLocked(false);
    setAuthChecking(false);
    return true;
  }, []);

  const markCheckingDone = useCallback(() => setAuthChecking(false), []);

  const openAccountModal = useCallback((tab: AccountModalTab = 'profile') => {
    setAccountModalTab(tab);
    setShowAccountModal(true);
  }, []);

  const unlock = useCallback((user: AuthUser) => {
    setCurrentUser(user);
    setNeedsSetup(false);
    setAuthMisconfigured(false);
    setAuthGateError('');
    setAuthLocked(false);
  }, []);

  const lock = useCallback(() => {
    setCurrentUser(null);
    setAuthLocked(true);
  }, []);

  return {
    authChecking,
    currentUser,
    needsSetup,
    setupRequiresAccessCode,
    legacyTripCount,
    oauthProviders,
    authLocked,
    authMisconfigured,
    authGateError,
    showAccountModal,
    accountModalTab,
    setCurrentUser,
    setAuthGateError,
    setShowAccountModal,
    applyStatus,
    markCheckingDone,
    openAccountModal,
    unlock,
    lock,
  };
}
