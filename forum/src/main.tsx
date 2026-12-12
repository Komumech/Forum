import './utils/compatPolyfill';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.tsx';
import './index.css';
import { AuthProvider } from './context/AuthContext.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { extractErrorMessage, reportErrorAutomatically } from './utils/autoErrorReport';

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', () => {
    try {
      const lastReload = Number(sessionStorage.getItem('forum_chunk_reload_at') || '0');
      if (Date.now() - lastReload > 15000) {
        sessionStorage.setItem('forum_chunk_reload_at', String(Date.now()));
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  });

  window.addEventListener('error', (event) => {
    try {
      const rawError = event.error || event.message;
      const message = extractErrorMessage(rawError, '');
      const stack =
        event.error instanceof Error && typeof event.error.stack === 'string'
          ? event.error.stack
          : event.filename
            ? `${event.filename}:${event.lineno}:${event.colno}`
            : '';
      if (message) {
        void reportErrorAutomatically({
          errorMessage: message,
          source: 'Runtime Error',
          stack,
          ignoreNoise: true,
        });
      }
    } catch {
      // never fail error listener
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    try {
      const message = extractErrorMessage(event.reason, '');
      const stack =
        event.reason instanceof Error && typeof event.reason.stack === 'string'
          ? event.reason.stack
          : '';
      if (message) {
        void reportErrorAutomatically({
          errorMessage: message,
          source: 'Unhandled Async Error',
          stack,
          ignoreNoise: true,
        });
      }
    } catch {
      // never fail rejection listener
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);
