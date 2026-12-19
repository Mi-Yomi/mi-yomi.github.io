import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { IMG_SM } from '../../lib/config.js';
import { I } from '../../lib/icons.jsx';
import { pluralize } from '../../lib/utils.js';
import CollectionModal from '../overlays/CollectionModal.jsx';
import TitleTile from '../common/TitleTile.jsx';
import '../../styles/my-list.css';

const itemKey = item => `${item.media_type || 'movie'}:${item.item_id ?? item.id}`;
const itemYear = item => Number((item.release_date || item.first_air_date || '').slice(0, 4)) || 0;
const filters = { all: 'Все', movie: 'Фильмы', tv: 'Сериалы', unwatched: 'Не смотрел' };

export default function MyListTab() {
    const { user, supabase, watchlist, collections, library, history, histCount, toggleWatchlist, saveCollection, deleteCollection } = useApp();
    const [selected, setSelected] = useState(null);
    const [filter, setFilter] = useState('all');
    const [sort, setSort] = useState('recent');
    const [editor, setEditor] = useState(null);
    const [olderHistory, setOlderHistory] = useState([]);
    const rail = useRef(null);

    // The profile only loads the most recent page of history.
    const needsHistory = user && histCount > history.length && (watchlist.length > 0 || collections.some(c => c.items?.length));
    useEffect(() => {
        if (!needsHistory) return;
        let active = true;
        supabase.from('history').select('item_id,media_type').eq('user_id', user.id)
            .order('watched_at', { ascending: false }).range(history.length, histCount - 1)
            .then(({ data }) => { if (active) setOlderHistory(data?.map(itemKey) ?? null); })
            .catch(() => { if (active) setOlderHistory(null); });
        return () => { active = false; };
    }, [user, supabase, histCount, history.length, needsHistory]);

    const main = { id: null, title: 'Мой список', items: watchlist };
    const current = collections.find(c => c.id === selected) || main;
    const items = (current.items || []).map(item => ({ ...item, id: item.item_id ?? item.id }));
    const seen = new Set([...history, ...library.filter(l => l.status !== 'planned')].map(itemKey));
    if (needsHistory) olderHistory?.forEach(key => seen.add(key));
    const groups = {
        all: items,
        movie: items.filter(i => i.media_type !== 'tv'),
        tv: items.filter(i => i.media_type === 'tv'),
        unwatched: items.filter(i => !seen.has(itemKey(i))),
    };
    // Personal bookmarks arrive newest first. Custom lists append new titles.
    const visible = groups[filter];
    if (sort === 'name') visible.sort((a, b) => (a.title || a.name || '').localeCompare(b.title || b.name || '', 'ru'));
    else if (sort === 'year') visible.sort((a, b) => itemYear(b) - itemYear(a));
    else if (current.id) visible.reverse();

    const selectList = id => { setSelected(id); setFilter('all'); };
    const save = async title => {
        const saved = await saveCollection(title, editor.list?.items || [], editor.list?.id ?? null);
        if (!saved) return false;
        selectList(saved.id);
        setEditor(null);
        requestAnimationFrame(() => rail.current?.querySelector('[aria-pressed=true]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }));
        return true;
    };
    const remove = item => {
        if (!current.id) return toggleWatchlist(item, item.media_type || 'movie');
        return saveCollection(current.title, current.items.filter(i => itemKey(i) !== itemKey(item)), current.id);
    };

    return (
        <section className="my-list" aria-labelledby="my-list-heading">
            <h1 id="my-list-heading">Мой список</h1>
            <div className="list-rail" ref={rail} role="group" aria-label="Ваши списки">
                {[main, ...collections].map(list => {
                    const count = list.items?.length || 0;
                    const covers = (list.items || []).filter(i => i.poster_path).slice(0, 3);
                    return (
                        <button key={list.id || 'main'} className="list-cover" aria-pressed={current.id === list.id} onClick={e => {
                            selectList(list.id);
                            e.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
                        }}>
                            <span className="list-art">
                                {covers.length ? covers.map(i => <img key={itemKey(i)} src={IMG_SM + i.poster_path} alt="" loading="lazy" />) : I.bookmark}
                            </span>
                            <strong>{list.title}</strong>
                            <small>{count} {pluralize(count, 'название', 'названия', 'названий')}</small>
                        </button>
                    );
                })}
                <button className="list-cover list-add" onClick={() => setEditor({})}>{I.plus} Новый список</button>
            </div>
            {current.id && <div className="list-actions">
                <button onClick={() => setEditor({ list: current })}>{I.edit} Переименовать</button>
                <button onClick={() => deleteCollection(current.id)}>{I.trash} Удалить</button>
            </div>}
            <div className="list-filters" role="group" aria-label="Фильтры списка">
                {Object.entries(filters).map(([key, label]) => (
                    <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                        {label} <span>{groups[key].length}</span>
                    </button>
                ))}
                <label className="list-sort">
                    <select aria-label="Сортировка" value={sort} onChange={e => setSort(e.target.value)}>
                        <option value="recent">Сначала новые</option>
                        <option value="name">По названию</option>
                        <option value="year">По году</option>
                    </select>
                    {I.back}
                </label>
            </div>
            {needsHistory && !olderHistory && filter === 'unwatched' && <p role="status">Удалось проверить только недавнюю историю.</p>}
            {visible.length ? (
                <div className="list-grid">
                    {visible.map(item => <TitleTile key={itemKey(item)} item={item} onRemove={() => remove(item)} />)}
                </div>
            ) : (
                <div className="list-empty" role="status">
                    {I.bookmark}
                    {filter === 'all' ? <>
                        <h2>Список пока пуст</h2>
                        <p>Добавляйте фильмы и сериалы в этот список из поиска или карточки фильма.</p>
                    </> : <p>В этом списке нет подходящих фильмов и сериалов.</p>}
                </div>
            )}
            {editor && <CollectionModal list={editor.list} onSave={save} onClose={() => setEditor(null)} />}
        </section>
    );
}
