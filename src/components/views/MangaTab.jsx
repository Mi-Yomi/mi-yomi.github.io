import { useEffect } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { I } from '../../lib/icons.jsx';

function MangaCard({ item, onOpen }) {
    return (
        <div className="manga-card">
            <button className="card-open" aria-label={'Открыть ' + item.title} onClick={() => onOpen(item)} />
            <div className="manga-card-poster">
                {item.cover
                    ? <img src={item.cover} alt={item.title} loading="lazy" decoding="async" referrerPolicy="origin" />
                    : <div className="manga-card-ph">{item.title}</div>}
                {item.rating > 0 && <div className="manga-card-rating">{I.star} {item.rating.toFixed(1)}</div>}
                {item.type && <div className="manga-card-type">{item.type}</div>}
            </div>
            <div className="manga-card-title">{item.title}</div>
            {item.meta && <div className="manga-card-meta">{item.meta}</div>}
            {item.chapters != null && !item.meta && <div className="manga-card-meta">{item.chapters} гл.</div>}
        </div>
    );
}

export default function MangaTab() {
    const {
        mangaFeed, mangaFeedTab, mangaFeedLoading, mangaFeedError, loadMangaFeed,
        mangaQuery, setMangaQuery, mangaResults, mangaSearching, mangaSearchError,
        openManga, mangaProgress, mangaLibrary,
    } = useApp();

    useEffect(() => {
        if (!mangaFeed.length && !mangaFeedLoading && !mangaFeedError) loadMangaFeed(mangaFeedTab);
    }, [mangaFeed.length, mangaFeedLoading, mangaFeedError, mangaFeedTab, loadMangaFeed]);

    const TABS = [
        { id: 'updated', label: 'Обновления' },
        { id: 'popular', label: 'Популярное' },
        { id: 'new', label: 'Новинки' },
    ];

    const continueList = Object.entries(mangaProgress || {}).map(([dir, p]) => ({ ...p, dir })).sort((a, b) => b.ts - a.ts).slice(0, 12);
    const libList = Object.values(mangaLibrary || {}).sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 12);
    const searching = mangaQuery.trim().length > 0;

    return (
        <div className="tab-content manga-tab">
            <h1 className="sr-only">Манга</h1>
            <div className="manga-search-bar">
                <span className="manga-search-icon">{I.search}</span>
                <input
                    className="manga-search-input" aria-label="Поиск манги"
                    placeholder="Поиск манги, манхвы, маньхуа..."
                    value={mangaQuery}
                    onChange={(e) => setMangaQuery(e.target.value)}
                />
                {mangaQuery && <button className="manga-search-clear" onClick={() => setMangaQuery('')} aria-label="Очистить">{I.x}</button>}
            </div>

            {searching ? (
                <div className="manga-section">
                    {mangaSearchError ? <div className="manga-empty" role="alert">Поиск недоступен. Попробуйте ещё раз.</div>
                        : <div className="manga-section-title" role="status">{mangaSearching ? 'Поиск…' : `Найдено: ${mangaResults.length}`}</div>}
                    <div className="manga-grid">
                        {mangaResults.map((m, i) => <MangaCard key={`${m.dir}-${i}`} item={m} onOpen={openManga} />)}
                    </div>
                    {!mangaSearching && !mangaSearchError && mangaResults.length === 0 && (
                        <div className="manga-empty"><div className="manga-empty-icon">{I.search}</div>Ничего не найдено</div>
                    )}
                </div>
            ) : (
                <>
                    {continueList.length > 0 && (
                        <div className="manga-section">
                            <div className="manga-section-title">{I.bookOpen} Продолжить чтение</div>
                            <div className="manga-grid">
                                {continueList.map((p, i) => (
                                    <MangaCard key={`${p.dir}-${i}`} item={{ dir: p.dir, title: p.title, cover: p.cover, meta: `Гл. ${p.chapter}` }} onOpen={openManga} />
                                ))}
                            </div>
                        </div>
                    )}

                    {libList.length > 0 && (
                        <div className="manga-section">
                            <div className="manga-section-title">{I.folder} Моя библиотека</div>
                            <div className="manga-grid">
                                {libList.map((m, i) => <MangaCard key={`${m.dir}-${i}`} item={m} onOpen={openManga} />)}
                            </div>
                        </div>
                    )}

                    <div className="manga-feed-tabs">
                        {TABS.map((t) => (
                            <button
                                key={t.id} aria-pressed={mangaFeedTab === t.id}
                                className={`manga-feed-tab ${mangaFeedTab === t.id ? 'active' : ''}`}
                                onClick={() => loadMangaFeed(t.id)}
                            >
                                {t.label}
                            </button>
                        ))}
                    </div>

                    {mangaFeedError && (
                        <div role="alert" className="manga-empty">
                            Не удалось загрузить мангу
                            <button className="manga-reader-nav primary" onClick={() => loadMangaFeed(mangaFeedTab)}>Повторить</button>
                        </div>
                    )}
                    <div className="manga-grid">
                        {mangaFeedLoading
                            ? Array.from({ length: 12 }).map((_, i) => <div key={i} className="manga-card-skeleton" />)
                            : mangaFeed.map((m, i) => <MangaCard key={`${m.dir}-${i}`} item={m} onOpen={openManga} />)}
                    </div>
                </>
            )}
        </div>
    );
}
