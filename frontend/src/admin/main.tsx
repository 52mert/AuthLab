import { enableBrowserSession } from '../shared/api/authApi';
import { restoreSession } from '../shared/api/httpClient';
import { monitorSession } from '../shared/auth/sessionMonitor';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../shared/styles/tokens.css';
import { AdminApp } from './AdminApp';

if (location.protocol === 'http:' && location.hostname === 'localhost' && location.port === '5184') {
  location.replace(`http://127.0.0.1:5184${location.pathname}${location.search}${location.hash}`);
} else {
  const rootEl = document.getElementById('root');
  if (!rootEl) {
    throw new Error('Root öğesi bulunamadı.');
  }

  const root = createRoot(rootEl);
  const localPanel = location.origin === 'http://127.0.0.1:5184';
  if (localPanel) enableBrowserSession();
  monitorSession();
  async function start() {
    if (localPanel) {
      root.render(<p role="status">Oturum kontrol ediliyor…</p>);
      try {
        await restoreSession();
      } catch {
        root.render(<div role="alert">Oturum kontrol edilemedi. <button onClick={() => void start()}>Tekrar dene</button></div>);
        return;
      }
    }
    root.render(<StrictMode><AdminApp /></StrictMode>);
  }
  void start();
}
