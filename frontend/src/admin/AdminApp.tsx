import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { authApi } from '../shared/api/authApi';
import { isApiError } from '../shared/api/httpClient';
import { sessionStore, useMemorySession } from '../shared/auth/sessionStore';
import type { SessionNotice, UserProfile } from '../shared/auth/types';
import { AlertBanner } from '../shared/components/AlertBanner';
import { BrandMark } from '../shared/components/BrandHeader';
import { Button } from '../shared/components/Button';
import { adminApi } from './api/adminApi';
import type {
  AdminAccount,
  AdminAuditEvent,
  AdminUserRow,
  AdminUserStatusFilter,
  SectionProbe,
} from './api/types';
import { AdminLoginView } from './components/AdminLoginView';
import { AdminsSection } from './components/AdminsSection';
import { AuditSection } from './components/AuditSection';
import { UsersSection } from './components/UsersSection';

type AdminTab = 'users' | 'audit' | 'admins';

function createInitialProbe<T>(empty: T): SectionProbe<T> {
  return { access: 'loading', refreshing: false, data: empty, error: null };
}

export function AdminApp() {
  const session = useMemorySession();

  const [loginNotice, setLoginNotice] = useState<SessionNotice | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(false);

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<AdminUserStatusFilter>('all');
  const usersRequest = useRef(0);
  const [usersPage, setUsersPage] = useState(1);
  const [usersProbe, setUsersProbe] = useState<SectionProbe<readonly AdminUserRow[]>>(() =>
    createInitialProbe<readonly AdminUserRow[]>([]),
  );
  const [auditProbe, setAuditProbe] = useState<SectionProbe<readonly AdminAuditEvent[]>>(() =>
    createInitialProbe<readonly AdminAuditEvent[]>([]),
  );
  const [adminsProbe, setAdminsProbe] = useState<SectionProbe<readonly AdminAccount[]>>(() =>
    createInitialProbe<readonly AdminAccount[]>([]),
  );

  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [bannerMessage, setBannerMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const bootstrapLockRef = useRef(false);

  const resetDashboardState = useCallback(() => {
    setProfile(null);
    setProfileError(null);
    usersRequest.current++;
    setQuery('');
    setStatusFilter('all');
    setUsersPage(1);
    setUsersProbe(createInitialProbe([]));
    setAuditProbe(createInitialProbe([]));
    setAdminsProbe(createInitialProbe([]));
    setBannerMessage(null);
    setActiveTab('users');
  }, []);

  const loadUsers = useCallback(
    async (page: number, term = '', status: AdminUserStatusFilter = 'all') => {
    const request = ++usersRequest.current;
    setUsersProbe((prev) => ({
      ...prev,
      access: prev.access === 'allowed' ? 'allowed' : 'loading',
      refreshing: true,
      error: null,
    }));
    try {
      const rows = await adminApi.getUsers(page, term, undefined, status);
      if (request !== usersRequest.current) return;
      setQuery(term);
      setStatusFilter(status);
      setUsersPage(page);
      setUsersProbe({ access: 'allowed', refreshing: false, data: rows, error: null });
      return 'allowed' as const;
    } catch (err) {
      if (request !== usersRequest.current) return;
      if (isApiError(err)) {
        if (err.kind === 'unauthorized') {
          const notice = err.sessionNotice ?? sessionStore.consumeEndNotice();
          sessionStore.clear();
          setLoginNotice((prev) => notice ?? prev ?? { tone: 'warning', text: err.message });
          return 'unauthorized' as const;
        }
        if (err.kind === 'forbidden') {
          setUsersProbe({ access: 'forbidden', refreshing: false, data: [], error: null });
          return 'forbidden' as const;
        }
        setUsersProbe((prev) => ({
          access: prev.access === 'allowed' ? 'allowed' : 'error',
          refreshing: false,
          data: prev.data,
          error: err.message,
        }));
        return 'error' as const;
      }
      setUsersProbe((prev) => ({
        access: prev.access === 'allowed' ? 'allowed' : 'error',
        refreshing: false,
        data: prev.data,
        error: 'Kullanıcı listesi alınamadı.',
      }));
      return 'error' as const;
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setAuditProbe((prev) => ({
      ...prev,
      access: prev.access === 'allowed' ? 'allowed' : 'loading',
      refreshing: true,
      error: null,
    }));
    try {
      const rows = await adminApi.getAudit();
      setAuditProbe({ access: 'allowed', refreshing: false, data: rows, error: null });
      return 'allowed' as const;
    } catch (err) {
      if (isApiError(err)) {
        if (err.kind === 'unauthorized') {
          const notice = err.sessionNotice ?? sessionStore.consumeEndNotice();
          sessionStore.clear();
          setLoginNotice((prev) => notice ?? prev ?? { tone: 'warning', text: err.message });
          return 'unauthorized' as const;
        }
        if (err.kind === 'forbidden') {
          setAuditProbe({ access: 'forbidden', refreshing: false, data: [], error: null });
          return 'forbidden' as const;
        }
        setAuditProbe((prev) => ({
          access: prev.access === 'allowed' ? 'allowed' : 'error',
          refreshing: false,
          data: prev.data,
          error: err.message,
        }));
        return 'error' as const;
      }
      setAuditProbe((prev) => ({
        access: prev.access === 'allowed' ? 'allowed' : 'error',
        refreshing: false,
        data: prev.data,
        error: 'Yönetim kayıtları alınamadı.',
      }));
      return 'error' as const;
    }
  }, []);

  const loadAdmins = useCallback(async () => {
    setAdminsProbe((prev) => ({
      ...prev,
      access: prev.access === 'allowed' ? 'allowed' : 'loading',
      refreshing: true,
      error: null,
    }));
    try {
      const rows = await adminApi.getAdmins();
      setAdminsProbe({ access: 'allowed', refreshing: false, data: rows, error: null });
      return 'allowed' as const;
    } catch (err) {
      if (isApiError(err)) {
        if (err.kind === 'unauthorized') {
          const notice = err.sessionNotice ?? sessionStore.consumeEndNotice();
          sessionStore.clear();
          setLoginNotice((prev) => notice ?? prev ?? { tone: 'warning', text: err.message });
          return 'unauthorized' as const;
        }
        if (err.kind === 'forbidden') {
          setAdminsProbe({ access: 'forbidden', refreshing: false, data: [], error: null });
          return 'forbidden' as const;
        }
        setAdminsProbe((prev) => ({
          access: prev.access === 'allowed' ? 'allowed' : 'error',
          refreshing: false,
          data: prev.data,
          error: err.message,
        }));
        return 'error' as const;
      }
      setAdminsProbe((prev) => ({
        access: prev.access === 'allowed' ? 'allowed' : 'error',
        refreshing: false,
        data: prev.data,
        error: 'Ek admin listesi alınamadı.',
      }));
      return 'error' as const;
    }
  }, []);

  // The API still authorizes each request independently.
  const bootstrapAdminSession = useCallback(async () => {
    if (bootstrapLockRef.current) return;
    bootstrapLockRef.current = true;
    setInitializing(true);
    setProfileError(null);
    setBannerMessage(null);

    try {
      let me = await authApi.me();
      // During a rolling update the previous API only exposes roles in the directory.
      if (me.role === undefined) {
        try {
          const rows = await adminApi.getUsers(1, me.id);
          const self = rows.find(row => row.id === me.id);
          if (!self?.role) throw new Error('Missing directory role');
          me = { ...me, role: self.role, adminLimit: self.role === 'Owner' ? 10 : null };
        } catch (err) {
          if (!isApiError(err) || err.kind !== 'forbidden') throw err;
          me = { ...me, role: 'User', adminLimit: null };
        }
      }
      if (!['Moderator', 'Admin', 'Owner'].includes(me.role ?? '')) {
        setLoginNotice({ tone: 'error', text: 'Yönetim erişimi bulunmuyor' });
        sessionStore.clear();
        return;
      }
      setProfile(me);

      const owner = me.role === 'Owner';
      const writer = owner || me.role === 'Admin';
      const reader = writer || me.role === 'Moderator';
      const denied = { access: 'forbidden', refreshing: false, data: [], error: null } as const;
      if (!reader) setUsersProbe(denied);
      if (!writer) setAuditProbe(denied);
      if (!owner) setAdminsProbe(denied);
      const [usersResult, auditResult, adminsResult] = await Promise.all([
        reader ? loadUsers(1) : null,
        writer ? loadAudit() : null,
        owner ? loadAdmins() : null,
      ]);

      if (usersResult === 'allowed') {
        setActiveTab('users');
      } else if (auditResult === 'allowed') {
        setActiveTab('audit');
      } else if (adminsResult === 'allowed') {
        setActiveTab('admins');
      }
    } catch (err) {
      if (isApiError(err) && (err.kind === 'unauthorized' || err.kind === 'forbidden')) {
        const notice = err.sessionNotice ?? sessionStore.consumeEndNotice();
        sessionStore.clear();
        setLoginNotice((prev) => notice ?? prev ?? { tone: 'warning', text: err.message });
        return;
      }
      setProfileError(
        isApiError(err)
          ? err.message
          : 'Oturum profili alınamadı. Yerel API bağlantısını kontrol et.',
      );
      setUsersProbe({ access: 'error', refreshing: false, data: [], error: null });
      setAuditProbe({ access: 'error', refreshing: false, data: [], error: null });
      setAdminsProbe({ access: 'error', refreshing: false, data: [], error: null });
    } finally {
      setInitializing(false);
      bootstrapLockRef.current = false;
    }
  }, [loadAdmins, loadAudit, loadUsers]);

  useEffect(() => {
    if (session && !profile && !initializing && !profileError) {
      void bootstrapAdminSession();
    }
    if (!session) {
      const endNotice = sessionStore.consumeEndNotice();
      if (endNotice) {
        setLoginNotice(endNotice);
      }
      resetDashboardState();
    }
  }, [session, profile, initializing, profileError, bootstrapAdminSession, resetDashboardState]);

  useEffect(() => {
    if (!session || activeTab !== 'users' || usersProbe.access !== 'allowed' ||
        usersProbe.refreshing || !['Owner', 'Admin', 'Moderator'].includes(profile?.role ?? '')) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadUsers(usersPage, query, statusFilter);
    }, 15000);
    return () => clearInterval(timer);
  }, [session, activeTab, usersProbe.access, usersProbe.refreshing, profile?.role, loadUsers, usersPage, query, statusFilter]);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await authApi.logout();
      setLoginNotice({ tone: 'info', text: 'Oturumunuz güvenli şekilde kapatıldı.' });
    } catch {
      setBannerMessage({ tone: 'error', text: 'Oturum kapatılamadı. Tekrar dene.' });
    } finally {
      if (!sessionStore.getSession()) resetDashboardState();
      setLoggingOut(false);
    }
  }

  async function handleMutationSuccess(message: string) {
    setBannerMessage({ tone: 'success', text: message });
    const refreshes: Promise<unknown>[] = [];
    if (usersProbe.access === 'allowed') {
      refreshes.push(loadUsers(usersPage, query, statusFilter));
    }
    if (auditProbe.access === 'allowed') {
      refreshes.push(loadAudit());
    }
    if (adminsProbe.access === 'allowed') {
      refreshes.push(loadAdmins());
    }
    await Promise.all(refreshes);
  }

  const knownAdminIds = useMemo(
    () => new Set(adminsProbe.data.map((a) => a.id)),
    [adminsProbe.data],
  );

  if (!session) {
    return (
      <AdminLoginView
        notice={loginNotice}
        onClearNotice={() => setLoginNotice(null)}
        onLoginSuccess={() => {
          setLoginNotice(null);
          void bootstrapAdminSession();
        }}
      />
    );
  }

  const allForbidden =
    !initializing &&
    usersProbe.access === 'forbidden' &&
    auditProbe.access === 'forbidden' &&
    adminsProbe.access === 'forbidden';

  const hasAccessError =
    Boolean(profileError) ||
    usersProbe.access === 'error' ||
    auditProbe.access === 'error' ||
    adminsProbe.access === 'error' ||
    Boolean(usersProbe.error) ||
    Boolean(auditProbe.error) ||
    Boolean(adminsProbe.error);

  // Erişim hatasında varsayılan olarak yazma işlemleri kapatılır.
  const adminLimit = profile?.adminLimit ?? 0;
  const canManageUsers =
    (profile?.role === 'Owner' || profile?.role === 'Admin') &&
    !hasAccessError &&
    usersProbe.access === 'allowed' &&
    auditProbe.access === 'allowed';

  const canGrantAdmin =
    profile?.role === 'Owner' && adminLimit > 0 &&
    !hasAccessError &&
    usersProbe.access === 'allowed' &&
    adminsProbe.access === 'allowed';

  const canViewSessions =
    profile?.role === 'Owner' || profile?.role === 'Admin' || profile?.role === 'Moderator';

  const visibleTabs: Array<{ id: AdminTab; label: string }> = [];
  if (usersProbe.access === 'allowed') {
    visibleTabs.push({ id: 'users', label: 'Kullanıcılar' });
  }
  if (auditProbe.access === 'allowed') {
    visibleTabs.push({ id: 'audit', label: 'Yönetim kayıtları' });
  }
  if (adminsProbe.access === 'allowed') {
    visibleTabs.push({ id: 'admins', label: `Ek adminler (${adminsProbe.data.length}/${adminLimit})` });
  }

  const scopeLabel = visibleTabs.length && profile
    ? profile.role === 'Moderator' ? 'Moderator görünümü (salt okunur)' : profile.role + ' görünümü'
    : null;

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--al-bg-canvas)] text-[var(--al-text-primary)]">
      <header className="border-b border-[var(--al-border-subtle)] bg-[var(--al-bg-surface)] px-5 py-3.5 sm:px-8">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <BrandMark badge="Yerel Yönetim" />
            {scopeLabel ? (
              <span className="rounded border border-[var(--al-border-default)] bg-[var(--al-bg-canvas)] px-2.5 py-1 text-xs text-[var(--al-text-secondary)]">
                {scopeLabel}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {profile ? (
              <div className="text-right text-xs">
                <div className="font-medium text-[var(--al-text-primary)]">
                  {profile.displayName}
                </div>
                <div className="text-[var(--al-text-muted)]">{profile.email}</div>
              </div>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              loading={loggingOut}
              loadingText="Çıkış yapılıyor..."
              onClick={() => void handleLogout()}
            >
              Çıkış yap
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1180px] flex-1 space-y-6 px-5 py-6 sm:px-8 sm:py-8">
        <h1 className="sr-only-region">AuthLab Yerel Yönetim Paneli</h1>
        {bannerMessage ? (
          <AlertBanner tone={bannerMessage.tone}>{bannerMessage.text}</AlertBanner>
        ) : null}

        {initializing ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border border-[var(--al-border-subtle)] bg-[var(--al-bg-surface)] px-5 py-8 text-sm text-[var(--al-text-secondary)]"
          >
            Yerel yönetim izinleri doğrulanıyor...
          </div>
        ) : allForbidden ? (
          <div className="mx-auto max-w-[460px] space-y-5 py-10">
            <h1 className="m-0 text-xl font-semibold">Yönetim erişimi bulunmuyor</h1>
            <AlertBanner tone="error">
              Bu hesabın yerel yönetim bölümlerine erişim yetkisi yok veya yerel yönetim API
              (localhost:7443) erişimi reddetti.
            </AlertBanner>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleLogout()}
            >
              Oturumu kapat
            </Button>
          </div>
        ) : (
          <>
            {hasAccessError ? (
              <AlertBanner tone="warning" title="Bağlantı veya erişim hatası">
                <div className="space-y-3">
                  <p className="m-0">
                    {profileError ??
                      usersProbe.error ??
                      auditProbe.error ??
                      adminsProbe.error ??
                      'Yerel yönetim API yanıtı alınamadı.'}{' '}
                    Güvenlik gereği yazma işlemleri varsayılan olarak kapatıldı.
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void bootstrapAdminSession()}
                  >
                    Tekrar dene
                  </Button>
                </div>
              </AlertBanner>
            ) : null}

            {visibleTabs.length > 0 ? (
              <>
                <nav
                  role="tablist"
                  aria-label="Yönetim bölümleri"
                  className="flex flex-wrap gap-2 border-b border-[var(--al-border-subtle)] pb-3"
                >
                  {visibleTabs.map((tab) => {
                    const selected = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => {
                          setActiveTab(tab.id);
                          setBannerMessage(null);
                        }}
                        className={`inline-flex min-h-[44px] cursor-pointer items-center rounded-md border px-4 text-sm font-medium transition-colors ${
                          selected
                            ? 'border-[var(--al-accent-border)]/50 bg-[var(--al-accent-soft)] text-[var(--al-accent-bright)]'
                            : 'border-[var(--al-border-subtle)] bg-[var(--al-bg-surface)] text-[var(--al-text-secondary)] hover:border-[var(--al-border-default)] hover:text-[var(--al-text-primary)]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </nav>

                {activeTab === 'users' && usersProbe.access === 'allowed' ? (
                  <UsersSection
                    adminLimit={adminLimit}
                    users={usersProbe.data}
                    query={query}
                    statusFilter={statusFilter}
                    onStatusChange={(status) => {
                      setBannerMessage(null);
                      void loadUsers(1, query, status);
                    }}
                    canViewSessions={canViewSessions}
                    onSearch={(term) => {
                      setBannerMessage(null);
                      void loadUsers(1, term, statusFilter);
                    }}
                    page={usersPage}
                    loading={usersProbe.refreshing}
                    error={usersProbe.error}
                    currentUserId={profile?.id ?? ''}
                    canManageUsers={canManageUsers}
                    canGrantAdmin={canGrantAdmin}
                    knownAdminIds={knownAdminIds}
                    onPageChange={(nextPage) => {
                      void loadUsers(nextPage, query, statusFilter);
                    }}
                    onRefresh={async () => {
                      await loadUsers(usersPage, query, statusFilter);
                    }}
                    onMutationSuccess={handleMutationSuccess}
                  />
                ) : null}

                {activeTab === 'audit' && auditProbe.access === 'allowed' ? (
                  <AuditSection
                    events={auditProbe.data}
                    loading={auditProbe.refreshing}
                    error={auditProbe.error}
                    onRefresh={async () => {
                      await loadAudit();
                    }}
                  />
                ) : null}

                {activeTab === 'admins' && adminsProbe.access === 'allowed' ? (
                  <AdminsSection
                    adminLimit={adminLimit}
                    admins={adminsProbe.data}
                    canEdit={canGrantAdmin}
                    onFindUser={() => setActiveTab('users')}
                    loading={adminsProbe.refreshing}
                    error={adminsProbe.error}
                    onRefresh={async () => {
                      await loadAdmins();
                    }}
                    onMutationSuccess={handleMutationSuccess}
                  />
                ) : null}
              </>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
