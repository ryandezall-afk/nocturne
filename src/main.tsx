import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

/**
 * Android WebView safe-area fallback:
 * On edge-to-edge Android WebViews where `env(safe-area-inset-top)` reports 0px
 * AND native WindowInsets padding has not already shrunk the viewport below screen height,
 * activate `.android-safe-fallback` on <html> so headers and bottom bars never overlap
 * the clock, status icons, camera punch-hole, or gesture navigation bar.
 */
function applyAndroidSafeAreaFallback() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const isAndroid = /Android/i.test(navigator.userAgent);
  if (!isAndroid) return;

  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top, 0px);padding-bottom:env(safe-area-inset-bottom, 0px);';
  document.documentElement.appendChild(probe);
  const style = window.getComputedStyle(probe);
  const envTop = parseFloat(style.paddingTop) || 0;
  probe.remove();

  // If native MainActivity.kt already padded android.R.id.content, window.innerHeight
  // is measurably smaller than window.screen.height (by status + nav bar height).
  const isFullEdgeToEdge =
    window.screen?.height > 0 && window.screen.height - window.innerHeight <= 24;

  if (envTop === 0 && isFullEdgeToEdge) {
    document.documentElement.classList.add('android-safe-fallback');
  } else {
    document.documentElement.classList.remove('android-safe-fallback');
  }
}

applyAndroidSafeAreaFallback();
window.addEventListener('resize', applyAndroidSafeAreaFallback, { passive: true });
window.addEventListener('orientationchange', applyAndroidSafeAreaFallback, { passive: true });

createRoot(document.getElementById('root')!).render(<App />);
