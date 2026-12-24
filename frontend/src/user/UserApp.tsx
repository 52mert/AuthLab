import { useCallback, useEffect, useState } from 'react';
import { sessionStore, useMemorySession } from '../shared/auth/sessionStore';
import { ConfirmEmailPage } from './pages/ConfirmEmailPage';
import { DesignPreviewPage } from './pages/DesignPreviewPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { LoginPage, type FlashMessage } from './pages/LoginPage';
import { ProfilePage } from './pages/ProfilePage';
import { RegisterPage } from './pages/RegisterPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';

type UserRoute =
  | '/login'
  | '/register'
  | '/confirm-email'
  | '/forgot-password'
  | '/reset-password'
  | '/profile'
  | '/design-preview';

interface NavigationState {
  readonly email?: string;
  readonly flash?: FlashMessage;
}

function resolveRoute(pathname: string, hasSession: boolean): UserRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  switch (clean) {
    case '/register':
      return '/register';
    case '/confirm-email':
      return '/confirm-email';
    case '/forgot-password':
      return '/forgot-password';
    case '/reset-password':
      return '/reset-password';
    case '/design-preview':
      return '/design-preview';
    case '/profile':
      return hasSession ? '/profile' : '/login';
    case '/login':
      return hasSession ? '/profile' : '/login';
    case '/':
    default:
      return hasSession ? '/profile' : '/login';
  }
}

export function UserApp() {
  const session = useMemorySession();
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);
  const [handoffEmail, setHandoffEmail] = useState<string>('');
  const [flash, setFlash] = useState<FlashMessage | null>(null);

  const navigate = useCallback((targetPath: string, state?: NavigationState) => {
    setHandoffEmail(state?.email ?? '');
    setFlash(state?.flash ?? null);
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
    setPathname(targetPath);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname);
      setFlash(null);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!session) {
      const endNotice = sessionStore.consumeEndNotice();
      if (endNotice) {
        setFlash(endNotice);
      }
    }
  }, [session]);

  const route = resolveRoute(pathname, session !== null);

  useEffect(() => {
    const clean = window.location.pathname.replace(/\/+$/, '') || '/';
    if (clean !== route) {
      window.history.replaceState(null, '', route);
      setPathname(route);
    }
  }, [route]);

  switch (route) {
    case '/register':
      return <RegisterPage onNavigate={navigate} />;
    case '/confirm-email':
      return <ConfirmEmailPage initialEmail={handoffEmail} onNavigate={navigate} />;
    case '/forgot-password':
      return <ForgotPasswordPage initialEmail={handoffEmail} onNavigate={navigate} />;
    case '/reset-password':
      return <ResetPasswordPage initialEmail={handoffEmail} onNavigate={navigate} />;
    case '/profile':
      return <ProfilePage onNavigate={navigate} />;
    case '/design-preview':
      return <DesignPreviewPage onNavigate={navigate} />;
    case '/login':
    default:
      return (
        <LoginPage
          flash={flash}
          onClearFlash={() => setFlash(null)}
          onNavigate={navigate}
          onLoginSuccess={() => navigate('/profile')}
        />
      );
  }
}
