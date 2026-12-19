import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { savedTitle } from '../../lib/utils.js';
import { I } from '../../lib/icons.jsx';
import '../../styles/my-list.css';

export default function CollectionAddMenu() {
    const { collections, addToCollectionItem: item, setAddToCollectionItem, watchlist, toggleWatchlist, saveCollection } = useApp();
    const dialog = useRef(null);
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    useEffect(() => { dialog.current.showModal(); }, []);

    const type = item.media_type || 'movie';
    const saved = !!savedTitle(watchlist, item, type);
    const title = item.title || item.name;
    const entry = {
        id: item.id, title, media_type: type, poster_path: item.poster_path,
        vote_average: item.vote_average, release_date: item.release_date || item.first_air_date,
    };

    const submit = async action => {
        if (busy) return;
        setBusy(true);
        setError(false);
        try {
            if (await action()) setAddToCollectionItem(null);
            else setError(true);
        } catch { setError(true); }
        finally { setBusy(false); }
    };

    return (
        <dialog className="list-editor list-picker" ref={dialog} aria-labelledby="picker-heading"
            onClose={() => setAddToCollectionItem(null)} onCancel={e => { if (busy) e.preventDefault(); }}
            onClick={e => { if (!busy && e.target === dialog.current) dialog.current.close(); }}>
            <form onSubmit={e => { e.preventDefault(); submit(() => saveCollection(name, [entry])); }}>
                <header>
                    <h2 id="picker-heading">Выбрать список</h2>
                    <button type="button" aria-label="Закрыть" disabled={busy} onClick={() => dialog.current.close()}>{I.x}</button>
                </header>
                <p className="picker-title">{title}</p>
                <button type="button" className="picker-row" disabled={busy} aria-pressed={saved}
                    onClick={() => submit(() => toggleWatchlist(item, type))}>
                    {I.bookmark}<span>Мой список</span>{saved ? I.check : I.plus}
                </button>
                {collections.map(list => {
                    const items = list.items || [];
                    const included = items.some(i => String(i.id) === String(item.id) && (i.media_type || 'movie') === type);
                    return (
                        <button type="button" key={list.id} className="picker-row" disabled={busy || included} aria-pressed={included}
                            onClick={() => submit(() => saveCollection(list.title, [...items, entry], list.id))}>
                            {I.film}<span>{list.title}{list.is_public && <small> · Публичный</small>}</span>{included ? I.check : I.plus}
                        </button>
                    );
                })}
                <input aria-label="Название нового списка" placeholder="Название нового списка" required maxLength={60}
                    value={name} disabled={busy} onChange={e => setName(e.target.value)} />
                <p>Новый список будет виден другим пользователям.</p>
                {error && <p role="alert">Не удалось сохранить. Повторите попытку.</p>}
                <footer><button type="submit" disabled={!name.trim() || busy}>Создать и добавить</button></footer>
            </form>
        </dialog>
    );
}
