import { memo } from 'react';

export function Toasts({ toasts }) {
    return toasts?.length > 0 ? (
        <div className="toast-stack" role="status" aria-live="polite">
            {toasts.map(t => <div key={t.id} className="toast-item">{t.msg}</div>)}
        </div>
    ) : null;
}

const GlobalUi = memo(function GlobalUi({ showScrollTop, scrollToTop, toasts }) {

    return (
        <>
            <button className={`scroll-top-btn ${showScrollTop ? 'visible' : ''}`} disabled={!showScrollTop} onClick={scrollToTop} aria-label="Наверх">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 15l-6-6-6 6"/></svg>
            </button>
            <Toasts toasts={toasts} />
        </>
    );
});

export default GlobalUi;
