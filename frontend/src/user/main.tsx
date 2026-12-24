import { monitorSession } from '../shared/auth/sessionMonitor';
import { enableBrowserSession } from '../shared/api/authApi';
import { restoreSession } from '../shared/api/httpClient';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../shared/styles/tokens.css';
import { UserApp } from './UserApp';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root öğesi bulunamadı.');
}

enableBrowserSession();
monitorSession();
const root = createRoot(rootEl);
async function start() {
  if (['/', '/profile', '/login'].includes(window.location.pathname)) {
    root.render(<p role="status">Oturum kontrol ediliyor…</p>);
    try {
      await restoreSession();
    } catch {
      root.render(<div role="alert">Oturum kontrol edilemedi. <button onClick={() => void start()}>Tekrar dene</button></div>);
      return;
    }
  }
  root.render(<StrictMode><UserApp /></StrictMode>);
}
void start();
