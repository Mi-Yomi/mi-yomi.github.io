import { useEffect, useRef } from 'react';

export default function ProfileDialog({ title, onClose, children, busy = false }) {
    const dialog = useRef(null);
    useEffect(() => { dialog.current.showModal(); }, []);
    return (
        <dialog className="modal-box" ref={dialog} aria-label={title} onClose={onClose}
            aria-busy={busy} onCancel={e => { if (busy) e.preventDefault(); }}
            onClick={e => { if (!busy && e.target === dialog.current) dialog.current.close(); }}>
            <div className="modal-content">
                <div className="modal-title">{title}</div>
                {children}
            </div>
        </dialog>
    );
}
