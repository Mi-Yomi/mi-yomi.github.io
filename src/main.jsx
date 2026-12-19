import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import ErrorBoundary from './components/common/ErrorBoundary.jsx';
import App from './App.jsx';
import { reloadForChunkError } from './lib/chunkRecovery.js';
import { hasSavedSession } from './lib/api/supabase.js';
import { warmHome } from './lib/api/tmdb.js';
import './styles/variables.css';
import './styles/base.css';
import './styles/auth.css';

if (hasSavedSession()) warmHome();

window.addEventListener('vite:preloadError', (event) => {
    if (reloadForChunkError(event.payload)) event.preventDefault();
});

ReactDOM.createRoot(document.getElementById('root')).render(
    <ErrorBoundary>
        <App />
    </ErrorBoundary>
);

// vite-plugin-pwa service worker (precached shell, autoUpdate). No-op in dev.
const installShell = () => registerSW({
    immediate: true,
    onNeedReload() {
        // The update is already installed. Don't discard a draft or interrupt playback.
        if (document.querySelector('dialog[open], iframe, video, textarea, .manga-reader, .overlay.open')) return;
        if (Array.from(document.querySelectorAll('input')).some(field => field.value)) return;
        window.location.reload();
    },
});
if ('requestIdleCallback' in window) window.requestIdleCallback(installShell, { timeout: 2500 });
else window.setTimeout(installShell, 1000);

// Drop caches left behind by the old hand-rolled service worker.
if ('caches' in window) {
    caches.delete('hades-v3').catch(() => {});
    caches.delete('tmdb-images-v2').catch(() => {});
}
