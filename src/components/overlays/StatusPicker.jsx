import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { I } from '../../lib/icons.jsx';
import { LIBRARY_STATUSES } from '../../lib/libraryStatuses.js';
import '../../styles/my-list.css';

export default function StatusPicker() {
    const { statusPickerItem: item, setStatusPickerItem, getItemStatus, setItemStatus } = useApp();
    const dialog = useRef(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    useEffect(() => { dialog.current.showModal(); }, []);

    const current = getItemStatus(item.id, item.media_type);
    const select = async status => {
        if (busy) return;
        setBusy(true);
        setError(false);
        try {
            if (await setItemStatus(item, item.media_type, status)) {
                dialog.current?.close();
                return;
            }
        } catch { /* Keep the picker open for retry. */ }
        setError(true);
        setBusy(false);
    };

    return (
        <dialog ref={dialog} className="list-editor status-picker" aria-labelledby="status-heading"
            onClose={() => setStatusPickerItem(null)} onCancel={e => { if (busy) e.preventDefault(); }}
            onClick={e => { if (!busy && e.target === dialog.current) dialog.current.close(); }}>
            <form method="dialog">
                <header>
                    <h2 id="status-heading">Статус просмотра</h2>
                    <button aria-label="Закрыть" disabled={busy}>{I.x}</button>
                </header>
                <p className="picker-title">{item.title || item.name}</p>
                {LIBRARY_STATUSES.map(s => (
                    <button type="button" className="picker-row status-picker-item" key={s.id}
                        style={{ '--status-color': s.color }} aria-pressed={current === s.id}
                        disabled={busy} onClick={() => select(s.id)}>
                        {I[s.icon]}<span>{s.label}</span>{current === s.id && I.check}
                    </button>
                ))}
                {current && <p>Нажмите на выбранный статус ещё раз, чтобы снять его.</p>}
                {error && <p role="alert">Не удалось изменить статус. Попробуйте ещё раз.</p>}
                <footer><button disabled={busy}>Отмена</button></footer>
            </form>
        </dialog>
    );
}
