import { useEffect, useRef, useState } from 'react';
import { I } from '../../lib/icons.jsx';
import '../../styles/my-list.css';

export default function CollectionModal({ list, onSave, onClose }) {
    const dialog = useRef(null);
    const [name, setName] = useState(list?.title || '');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(false);
    useEffect(() => {
        dialog.current.showModal();
        dialog.current.querySelector('input').focus();
    }, []);

    const submit = async e => {
        e.preventDefault();
        if (saving || !name.trim()) return;
        setSaving(true);
        setError(false);
        try {
            if (await onSave(name.trim())) return;
            setError(true);
        } catch { setError(true); }
        finally { setSaving(false); }
    };

    return (
        <dialog className="list-editor" ref={dialog} aria-labelledby="list-heading"
            onCancel={e => { if (saving) e.preventDefault(); }} onClose={onClose}
            onClick={e => { if (!saving && e.target === dialog.current) dialog.current.close(); }}>
            <form onSubmit={submit}>
                <header>
                    <h2 id="list-heading">{list ? 'Переименовать список' : 'Новый список'}</h2>
                    <button type="button" aria-label="Закрыть" disabled={saving} onClick={() => dialog.current.close()}>{I.x}</button>
                </header>
                <input aria-label="Название списка" placeholder="Название списка" required maxLength={60}
                    value={name} onChange={e => setName(e.target.value)} disabled={saving} />
                {(!list || list.is_public) && <p>Этот список виден другим пользователям.</p>}
                {error && <p role="alert">Не удалось сохранить список. Повторите попытку.</p>}
                <footer>
                    <button type="button" disabled={saving} onClick={() => dialog.current.close()}>Отмена</button>
                    <button type="submit" disabled={saving || !name.trim()}>{saving ? 'Сохраняю…' : list ? 'Сохранить' : 'Создать'}</button>
                </footer>
            </form>
        </dialog>
    );
}
