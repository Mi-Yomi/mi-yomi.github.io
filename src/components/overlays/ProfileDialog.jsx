import { useEffect, useRef } from 'react';

export default function ProfileDialog({ title, onClose, children }) {
    const dialog = useRef(null);
    useEffect(() => { dialog.current.showModal(); }, []);
    return (
        <dialog className="modal-box" ref={dialog} aria-label={title} onClose={onClose}
            onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}>
            <div className="modal-content">
                <div className="modal-title">{title}</div>
                {children}
            </div>
        </dialog>
    );
}
