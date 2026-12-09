import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

const isExtensionSource = (value: unknown): boolean =>
  typeof value === 'string' &&
  (value.includes('chrome-extension://') ||
    value.includes('moz-extension://') ||
    value.includes('safari-extension://'));

// Prevent third-party browser extension injection errors (e.g. extensions attempting to overwrite getter-only window.fetch)
// from disrupting the application's error boundary or preview runtime.
if (typeof window !== 'undefined') {
  window.addEventListener(
    'error',
    (event) => {
      const stack =
        event.error && typeof event.error === 'object' && 'stack' in event.error
          ? String((event.error as { stack?: unknown }).stack)
          : '';
      if (isExtensionSource(event.filename) || isExtensionSource(stack)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true
  );

  window.addEventListener(
    'unhandledrejection',
    (event) => {
      const reason = event.reason;
      const stack =
        reason && typeof reason === 'object' && 'stack' in reason
          ? String((reason as { stack?: unknown }).stack)
          : String(reason ?? '');
      if (isExtensionSource(stack)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true
  );
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
