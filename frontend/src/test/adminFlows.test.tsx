import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AdminApp } from '../admin/AdminApp';
import { sessionStore } from '../shared/auth/sessionStore';

function jsonResponse(body: unknown, status: number): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' } } : {}),
  });
}

function seedAdminSession() {
  sessionStore.setTokens({
    accessToken: 'staff-token',
    refreshToken: 'refresh_token_11111111111111111111111111111',
    expiresIn: 900,
    tokenType: 'Bearer',
  });
}

describe('Yerel yönetim uygulaması yetki ayrımı ve işlemleri', () => {
  it('Normal kullanıcı için erişim reddedildi ekranı gösterir ve yazma isteği atmaz', async () => {
    seedAdminSession();
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === '/api/auth/me') {
        return jsonResponse(
          {
            id: '10000000-0000-0000-0000-000000000001',
            displayName: 'Normal Kullanıcı', role: 'User',
            email: 'normal@test.local',
            emailConfirmed: true,
          },
          200,
        );
      }
      return new Response(null, { status: 403 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminApp />);

    expect(await screen.findByRole('heading', { name: 'Yönetim erişimi bulunmuyor' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Kullanıcılar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Yönetim kayıtları/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Ek adminler/i })).not.toBeInTheDocument();

    // Yetki tespiti için hiçbir POST veya DELETE atılmadı.
    const writeCalls = fetchMock.mock.calls.filter(
      ([, init]) => init?.method && init.method !== 'GET',
    );
    expect(writeCalls).toHaveLength(0);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/auth/me']);
  });

  it('Moderator için yalnızca Kullanıcılar sekmesini gösterir ve yazma butonlarını gizler', async () => {
    seedAdminSession();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/auth/me') {
          return jsonResponse(
            {
              id: '20000000-0000-0000-0000-000000000002',
              displayName: 'Mod Hesap', role: 'Moderator',
              email: 'mod@test.local',
              emailConfirmed: true,
            },
            200,
          );
        }
        if (url === '/api/admin/users?page=1') {
          return jsonResponse(
            [
              {
                id: '30000000-0000-0000-0000-000000000003',
                displayName: 'Test Üye',
                emailConfirmed: true,
                lockoutEnd: null,
              },
            ],
            200,
          );
        }
        return new Response(null, { status: 403 });
      }),
    );

    render(<AdminApp />);

    expect(await screen.findByText('Test Üye')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Kullanıcılar' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Yönetim kayıtları/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Ek adminler/i })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^Oturum/ })).toBeInTheDocument();
    const filter = screen.getByRole('combobox', { name: 'Durum filtresi' });
    expect(within(filter).getAllByRole('option').map(option => option.textContent)).toEqual([
      'Tümü',
      'Askıya alınanlar',
      'Oturum açık',
      'Oturum yok',
    ]);
    expect(screen.queryByRole('button', { name: 'Askıya al' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Oturumları kapat' })).not.toBeInTheDocument();
  });

  it('Admin için sunucuda arama, onay penceresi ve 204 sonrası liste yenileme çalışır', async () => {
    const user = userEvent.setup();
    seedAdminSession();

    let suspended = false;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth/me') {
        return jsonResponse(
          {
            id: '10000000-0000-0000-0000-000000000001',
            displayName: 'Admin Hesap', role: 'Admin',
            email: 'admin@test.local',
            emailConfirmed: true,
          },
          200,
        );
      }
      if (url === '/api/admin/users?page=1' || url === '/api/admin/users?page=1&q=Hedef') {
        return jsonResponse(
          [
            {
              id: '10000000-0000-0000-0000-000000000001',
              displayName: 'Admin Hesap', role: 'Admin',
              emailConfirmed: true,
              lockoutEnd: null,
            },
            {
              id: '40000000-0000-0000-0000-000000000004',
              displayName: 'Hedef Üye', role: 'User', email: 'hedef@test.local',
              emailConfirmed: true,
              lockoutEnd: suspended ? '9999-12-31T23:59:59.9999999+00:00' : null,
            },
          ].slice(url.includes('&q=') ? 1 : 0),
          200,
        );
      }
      if (url === '/api/admin/audit') {
        return jsonResponse([], 200);
      }
      if (url === '/api/admin/admins') {
        return new Response(null, { status: 403 });
      }
      if (
        url === '/api/admin/users/40000000-0000-0000-0000-000000000004/suspend' &&
        init?.method === 'POST'
      ) {
        suspended = true;
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminApp />);

    expect(await screen.findByText('Hedef Üye')).toBeInTheDocument();
    // Ek adminler sekmesi Admin rolü için 403 olduğundan gizli kalmalı
    expect(screen.queryByRole('tab', { name: /Ek adminler/i })).not.toBeInTheDocument();

    const searchInput = screen.getByRole('searchbox');
    await user.type(searchInput, 'Hedef{Enter}');
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/users?page=1&q=Hedef', expect.anything());
    expect(screen.getByText('Hedef Üye')).toBeInTheDocument();
    expect(screen.queryByText('Kendi hesabın korunur')).not.toBeInTheDocument();

    // Satır işlemi onay <dialog> penceresini açar
    await user.click(screen.getByRole('button', { name: 'Askıya al' }));
    const dialog = document.querySelector('dialog[open]') as HTMLElement;
    expect(dialog).toBeTruthy();
    expect(within(dialog).getByText(/Hedef Üye/)).toBeInTheDocument();
    expect(within(dialog).getByText(/tüm aktif oturumları kapatılır/i)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Askıya al' }));

    // 204 sonrası liste yenilenir ve kullanıcı "Askıda" durumuna geçer
    expect(await screen.findByText('Askıda')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Askıdan çıkar' })).toBeInTheDocument();
  });

  it('Owner için Ek Adminler sekmesini açar ve 409 AdminLimitReached hatasını açıklar', async () => {
    const user = userEvent.setup();
    seedAdminSession();

    const targetGuid = '55555555-5555-5555-5555-555555555555';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/auth/me') {
          return jsonResponse(
            {
              id: '00000000-0000-0000-0000-000000000001',
              displayName: 'Owner Hesap', role: 'Owner', adminLimit: 10,
              email: 'owner@test.local',
              emailConfirmed: true,
            },
            200,
          );
        }
        if (url === '/api/admin/users?page=1') {
          return jsonResponse([{id: targetGuid, displayName: 'Aday', role: 'Moderator',
            email: 'aday@test.local', emailConfirmed: true, lockoutEnd: null}], 200);
        }
        if (url === '/api/admin/audit') {
          return jsonResponse([], 200);
        }
        if (url === '/api/admin/admins') {
          return jsonResponse(
            [
              {
                id: '66666666-6666-6666-6666-666666666666',
                displayName: 'Mevcut Ek Admin',
                email: 'ekadmin@test.local',
              },
            ],
            200,
          );
        }
        if (url === `/api/admin/admins/${targetGuid}` && init?.method === 'POST') {
          return jsonResponse({ error: 'AdminLimitReached', limit: 10 }, 409);
        }
        return new Response(null, { status: 404 });
      }),
    );

    render(<AdminApp />);

    const adminsTab = await screen.findByRole('tab', { name: /Ek adminler/i });
    await user.click(adminsTab);

    expect(screen.getByText('Mevcut Ek Admin')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Admin atamak için kullanıcı bul' }));
    expect(screen.getByText('aday@test.local')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Moderatör yap' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Admin yap' }));

    const dialog = document.querySelector('dialog[open]') as HTMLElement;
    expect(dialog).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Admin yap' }));

    await waitFor(() => {
      expect(screen.getByText(/en fazla 10 ek admin/i)).toBeInTheDocument();
    });
  });

  it('Erişim hatasında varsayılan olarak yazma işlemlerini kapatır', async () => {
    seedAdminSession();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/auth/me') {
          return jsonResponse(
            {
              id: '10000000-0000-0000-0000-000000000001',
              displayName: 'Admin Hesap', role: 'Admin',
              email: 'admin@test.local',
              emailConfirmed: true,
            },
            200,
          );
        }
        if (url === '/api/admin/users?page=1') {
          return jsonResponse(
            [
              {
                id: '40000000-0000-0000-0000-000000000004',
                displayName: 'Hedef Üye', role: 'User', email: 'hedef@test.local',
                emailConfirmed: true,
                lockoutEnd: null,
              },
            ],
            200,
          );
        }
        // /audit 500 hatası döndürürse yazma işlemleri varsayılan kapalı olmalı
        return new Response(null, { status: 500 });
      }),
    );

    render(<AdminApp />);

    expect(await screen.findByText(/Bağlantı veya erişim hatası/i)).toBeInTheDocument();
    expect(screen.getByText(/yazma işlemleri varsayılan olarak kapatıldı/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Askıya al' })).not.toBeInTheDocument();
  });

  it('Owner kullanıcıyı terfi ettirir, yetkiyi geri alır ve kayıtta iki adı görür', async () => {
    const user = userEvent.setup();
    seedAdminSession();
    const target = {id: '55555555-5555-5555-5555-555555555555', displayName: 'Ada',
      email: 'ada@test.local', emailConfirmed: true, lockoutEnd: null};
    const owner = {...target, id: 'owner', role: 'Owner', adminLimit: 10, displayName: 'Deniz', email: 'owner@test.local'};
    const changes: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const promoted = changes.length === 1;
      if (url === '/api/auth/me') return jsonResponse(owner, 200);
      if (url === '/api/admin/users?page=1') return jsonResponse([
        {...target, role: promoted ? 'Admin' : 'User'},
        {...target, id: 'other', displayName: 'Unverified', role: 'User', emailConfirmed: false},
      ], 200);
      if (url === '/api/admin/admins') return jsonResponse(promoted ? [target] : [], 200);
      if (url === '/api/admin/audit') return jsonResponse(changes.length ? [{
        id: 1, action: promoted ? 'grant-admin' : 'remove-admin', actorId: owner.id, targetId: target.id,
        actorName: owner.displayName, targetName: target.displayName, createdUtc: '2026-12-22T10:00:00Z',
      }] : [], 200);
      if (url === `/api/admin/admins/${target.id}`) {
        changes.push(init?.method ?? '');
        return new Response(null, {status: 204});
      }
      return new Response(null, {status: 404});
    }));
    render(<AdminApp />);
    await user.click(await screen.findByRole('button', {name: 'Admin yap'}));
    expect(changes).toEqual([]);
    await user.click(within(document.querySelector<HTMLElement>('dialog[open]')!).getByText('Admin yap'));
    await user.click(await screen.findByRole('tab', {name: /Ek adminler .1.10/}));
    await user.click(screen.getByRole('button', {name: 'Admin yetkisini kaldır'}));
    await user.click(screen.getByRole('button', {name: 'Yetkiyi kaldır'}));
    expect(await screen.findByRole('tab', {name: /Ek adminler .0.10/})).toBeInTheDocument();
    expect(changes).toEqual(['POST', 'DELETE']);
    await user.click(screen.getByRole('tab', {name: 'Yönetim kayıtları'}));
    const row = screen.getByText('Ek Admin kaldırıldı').closest('tr')!;
    expect(within(row).getByText('Deniz')).toBeInTheDocument();
    expect(within(row).getByText('Ada')).toBeInTheDocument();
  }, 15000);

  it('Eski API ile kendi dizin kaydını kullanır, Moderator diğer bölümleri istemez', async () => {
    seedAdminSession();
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      if (url === '/api/auth/me') return jsonResponse({ id: 'self', displayName: 'Ada' }, 200);
      if (url.endsWith('&q=self')) return jsonResponse([
        { id: 'other', role: 'Owner' }, { id: 'self', role: 'Moderator' },
      ], 200);
      return jsonResponse([], 200);
    }));
    render(<AdminApp />);
    expect(await screen.findByRole('tab', { name: 'Kullanıcılar' })).toBeInTheDocument();
    expect(calls).toEqual(['/api/auth/me', '/api/admin/users?page=1&q=self', '/api/admin/users?page=1']);
  });

  it('Owner sınırını sunucudan okur ve SQL rol kaydını gösterir', async () => {
    seedAdminSession();
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/auth/me') return jsonResponse({ id: 'me', role: 'Owner', adminLimit: 1 }, 200);
      if (url === '/api/admin/admins') return jsonResponse([{ id: 'a', displayName: 'Ada' }], 200);
      if (url === '/api/admin/audit') return jsonResponse([{ id: 3, action: 'db-add-owner',
        actorId: 'db-trigger', targetId: 'me', createdUtc: '2026-12-23T08:00:00Z' }], 200);
      return jsonResponse([{ id: 'b', displayName: 'Can', role: 'User', emailConfirmed: true, lockoutEnd: null }], 200);
    }));
    render(<AdminApp />);
    expect(await screen.findByRole('tab', { name: 'Ek adminler (1/1)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Admin yap' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Yönetim kayıtları' }));
    expect(screen.getByText('SQL · Owner eklendi')).toBeInTheDocument();
    expect(screen.getByText('Veritabanı tetikleyicisi')).toBeInTheDocument();
  });

  it('Backend reddederse Owner profili tek başına yönetim erişimi vermez', async () => {
    seedAdminSession();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/auth/me'
      ? jsonResponse({ id: 'me', role: 'Owner', adminLimit: 10 }, 200)
      : new Response(null, { status: 403 })));
    render(<AdminApp />);
    expect(await screen.findByRole('heading', { name: 'Yönetim erişimi bulunmuyor' })).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });
});

it.each(['Moderator', 'Admin', 'Owner'])('%s için durum filtresi yetkileri ve arama', async role => {
  seedAdminSession();
  const user = userEvent.setup();
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    if (url.includes('/users?')) return jsonResponse([{ id: 'other', displayName: 'aaa', role: 'User',
      emailConfirmed: true, lockoutEnd: null, hasActiveSession: true, isOnline: true }], 200);
    if (url === '/api/auth/me') return jsonResponse({ id: 'me', role, displayName: 'Test' }, 200);
    return jsonResponse([], 200);
  }));
  render(<AdminApp />);
  const filter = await screen.findByRole('combobox', { name: 'Durum filtresi' });
  expect(screen.getByText(/● Çevrimiçi/)).toBeInTheDocument();
  expect(filter.querySelector('[value="with-session"]') !== null).toBe(true);
  expect(filter.querySelector('[value="without-session"]') !== null).toBe(true);
  await user.selectOptions(filter, 'suspended');
  await user.type(screen.getByRole('searchbox'), 'aaa{Enter}');
  await waitFor(() => expect(calls.some(url => url.includes('q=aaa&status=suspended'))).toBe(true));
  await user.selectOptions(filter, 'with-session');
  await waitFor(() => expect(calls.some(url => url.includes('q=aaa&status=with-session'))).toBe(true));
  if (role === 'Moderator') {
    expect(screen.queryByRole('button', { name: 'Oturumları kapat' })).toBeNull();
  }
});

it('Admin filtre, arama ve sayfa akışını korur; oturum rozetlerini gösterir', async () => {
  seedAdminSession();
  const user = userEvent.setup();
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    if (url === '/api/auth/me') {
      return jsonResponse({ id: 'me', role: 'Admin', displayName: 'Admin Test' }, 200);
    }
    if (url.startsWith('/api/admin/users?')) {
      const params = new URLSearchParams(url.split('?')[1]);
      const page = Number(params.get('page'));
      return jsonResponse(
        Array.from({ length: 25 }, (_, index) => ({
          id: `u-${page}-${index}`,
          displayName: index === 0 ? (page === 1 ? 'Ada Üye' : 'Sayfa İki Üye') : `Üye ${page}-${index}`,
          role: 'User',
          email: `uye${index}@test.local`,
          emailConfirmed: true,
          lockoutEnd: null,
          hasActiveSession: index % 2 === 0,
          isOnline: index === 0,
        })),
        200,
      );
    }
    if (url === '/api/admin/audit') return jsonResponse([], 200);
    if (url === '/api/admin/admins') return new Response(null, { status: 403 });
    return new Response(null, { status: 404 });
  }));

  render(<AdminApp />);
  const firstRow = (await screen.findByText('Ada Üye')).closest('tr')!;
  expect(screen.getByRole('columnheader', { name: /^Oturum/ })).toBeInTheDocument();
  expect(within(firstRow).getByText('Oturum açık')).toBeInTheDocument();
  expect(within(firstRow).getByText('● Çevrimiçi')).toBeInTheDocument();
  const secondRow = screen.getByText('Üye 1-1').closest('tr')!;
  expect(within(secondRow).getByText('Oturum yok')).toBeInTheDocument();
  expect(within(secondRow).queryByText('Çevrimiçi')).toBeNull();

  const waitLoaded = async (expectedUrl: string) => {
    await waitFor(() => expect(calls).toContain(expectedUrl));
    await waitFor(() => expect(screen.queryByText('Liste güncelleniyor…')).not.toBeInTheDocument());
  };

  await user.click(screen.getByRole('button', { name: 'Sonraki sayfa' }));
  await waitLoaded('/api/admin/users?page=2');
  expect(await screen.findByText('Sayfa İki Üye')).toBeInTheDocument();

  const filter = screen.getByRole('combobox', { name: 'Durum filtresi' });
  await user.selectOptions(filter, 'with-session');
  await waitLoaded('/api/admin/users?page=1&status=with-session');
  expect(screen.getByText(/Filtre: Oturum açık/)).toBeInTheDocument();

  await user.type(screen.getByRole('searchbox'), 'Hedef{Enter}');
  await waitLoaded('/api/admin/users?page=1&q=Hedef&status=with-session');
  expect(screen.getByText(/Arama sonucu · Hedef · Filtre: Oturum açık/)).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Sonraki sayfa' }));
  await waitLoaded('/api/admin/users?page=2&q=Hedef&status=with-session');

  await user.selectOptions(filter, 'without-session');
  await waitLoaded('/api/admin/users?page=1&q=Hedef&status=without-session');

  await user.selectOptions(filter, 'all');
  await waitLoaded('/api/admin/users?page=1&q=Hedef');
  expect(screen.queryByText(/Filtre:/)).toBeNull();
});

it('Admin panelinde başarısız web çıkışta hata uyarısını alert rolüyle gösterir ve oturumu korur', async () => {
  sessionStore.setTokens({
    accessToken: 'staff-token',
    sessionId: '11111111-1111-1111-1111-111111111111',
    expiresIn: 900,
    tokenType: 'Bearer',
  });
  const user = userEvent.setup();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/auth/me') {
        return jsonResponse({ id: 'me', role: 'Admin', displayName: 'Admin Test', email: 'admin@test.local', emailConfirmed: true }, 200);
      }
      if (url === '/api/auth/web/logout') {
        return new Response(null, { status: 500 });
      }
      if (url.startsWith('/api/admin/users')) return jsonResponse([], 200);
      if (url === '/api/admin/audit') return jsonResponse([], 200);
      return new Response(null, { status: 403 });
    }),
  );

  render(<AdminApp />);
  await screen.findByRole('tab', { name: 'Kullanıcılar' });
  await user.click(screen.getByRole('button', { name: 'Çıkış yap' }));

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Oturum kapatılamadı. Tekrar dene.');
  expect(sessionStore.getSession()?.sessionId).toBe('11111111-1111-1111-1111-111111111111');
});

it('Admin girişinde yeni deneme eski çıkış bildirimini temizler ve tek hata gösterir', async () => {
  seedAdminSession();
  const user = userEvent.setup();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/auth/me') {
        return jsonResponse({ id: 'me', role: 'Admin', displayName: 'Admin Test', email: 'admin@test.local', emailConfirmed: true }, 200);
      }
      if (url === '/api/auth/logout') {
        return new Response(null, { status: 204 });
      }
      if (url === '/api/auth/login') {
        return jsonResponse({ error: 'StaffRequired' }, 403);
      }
      if (url.startsWith('/api/admin/users')) return jsonResponse([], 200);
      if (url === '/api/admin/audit') return jsonResponse([], 200);
      return new Response(null, { status: 403 });
    }),
  );

  render(<AdminApp />);
  await screen.findByRole('tab', { name: 'Kullanıcılar' });
  await user.click(screen.getByRole('button', { name: 'Çıkış yap' }));

  expect(await screen.findByText('Oturumunuz güvenli şekilde kapatıldı.')).toBeInTheDocument();

  await user.type(screen.getByLabelText('E-posta'), 'normal@test.local');
  await user.type(screen.getByLabelText('Parola'), 'OrnekParola123!');
  await user.click(screen.getByRole('button', { name: 'Yönetim paneline giriş yap' }));

  expect(await screen.findByText('Yönetim yetkin yok.')).toBeInTheDocument();
  expect(screen.queryByText('Oturumunuz güvenli şekilde kapatıldı.')).not.toBeInTheDocument();
});

it('Moderator rolü Admin olarak güncellendiğinde yetkisiz ekranı yerine yetki güncelleme bildirimiyle girişe döner', async () => {
  seedAdminSession();
  const user = userEvent.setup();
  let promoted = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/auth/me') {
        return jsonResponse(
          {
            id: 'mod-1',
            role: 'Moderator',
            displayName: 'aaa',
            email: 'aaa@test.local',
            emailConfirmed: true,
          },
          200,
        );
      }
      if (url.startsWith('/api/admin/users')) {
        if (promoted) {
          return jsonResponse({ error: 'SessionEnded', reason: 'role_changed' }, 401);
        }
        return jsonResponse(
          [
            {
              id: 'mod-1',
              displayName: 'aaa',
              role: 'Moderator',
              emailConfirmed: true,
              lockoutEnd: null,
              hasActiveSession: true,
              isOnline: true,
            },
          ],
          200,
        );
      }
      return new Response(null, { status: 403 });
    }),
  );

  render(<AdminApp />);
  expect(await screen.findByRole('tab', { name: 'Kullanıcılar' })).toBeInTheDocument();

  promoted = true;
  await user.click(screen.getByRole('button', { name: 'Yenile' }));

  expect(
    await screen.findByText('Yetkileriniz güncellendi. Lütfen tekrar giriş yapın.'),
  ).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Yönetim erişimi bulunmuyor' })).not.toBeInTheDocument();
  expect(sessionStore.getSession()).toBeNull();
});
