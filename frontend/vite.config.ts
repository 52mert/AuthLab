import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * AuthLab Kullanıcı Uygulaması Vite yapılandırması.
 * Güvenlik sınırı: Yönetim sayfaları, rotaları ve 7443 admin proxy bu yapılandırmaya dahil edilmez.
 * TLS doğrulaması (secure: true) açık tutulur.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: 'localhost',
    port: 5183,
    strictPort: true,
    proxy: {
      '/api/auth': {
        target: 'https://localhost:7285',
        changeOrigin: true,
        secure: true,
      },
    },
  },
  preview: {
    host: 'localhost',
    port: 4173,
    strictPort: true,
  },
  build: {
    outDir: 'dist/user',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        user: resolve(__dirname, 'index.html'),
      },
    },
  },
});
