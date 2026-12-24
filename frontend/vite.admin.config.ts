import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function adminSpaEntryPlugin(): Plugin {
  const rewriteToAdmin = (url: string | undefined): string | undefined => {
    if (!url) return url;
    const pathname = url.split('?')[0] ?? '';
    if (
      pathname.startsWith('/api/') ||
      pathname.startsWith('/src/') ||
      pathname.startsWith('/@') ||
      pathname.startsWith('/node_modules/') ||
      pathname.includes('.')
    ) {
      return url;
    }
    return '/admin.html';
  };

  return {
    name: 'authlab-admin-entry',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        req.url = rewriteToAdmin(req.url);
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => {
        req.url = rewriteToAdmin(req.url);
        next();
      });
    },
  };
}

/**
 * AuthLab Yerel Yönetim Uygulaması Vite yapılandırması.
 * Güvenlik sınırı:
 * - Yalnızca loopback (127.0.0.1) dinler.
 * - /api/auth -> https://localhost:7285, /api/admin -> https://localhost:7443
 * - TLS doğrulaması (secure: true) kapatılmaz.
 */
export default defineConfig({
  cacheDir: 'node_modules/.vite-admin',
  plugins: [react(), tailwindcss(), adminSpaEntryPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5184,
    strictPort: true,
    proxy: {
      '/api/auth': {
        target: 'https://localhost:7285',
        changeOrigin: true,
        secure: true,
      },
      '/api/admin': {
        target: 'https://localhost:7443',
        changeOrigin: true,
        secure: true,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4174,
    strictPort: true,
  },
  build: {
    outDir: 'dist/admin',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        admin: resolve(__dirname, 'admin.html'),
      },
    },
  },
});
