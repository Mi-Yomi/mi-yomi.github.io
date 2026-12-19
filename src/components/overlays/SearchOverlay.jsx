import { useState } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { I } from '../../lib/icons.jsx';
import { GENRE_NAMES } from '../../lib/utils.js';
import TitleRow from '../common/TitleRow.jsx';
import TitleTile from '../common/TitleTile.jsx';

const genres = Object.entries(GENRE_NAMES).sort(([, a], [, b]) => a.localeCompare(b, 'ru'));
const types = { all: 'Все', movie: 'Фильмы', tv: 'Сериалы' };

function Filters({ filters, apply }) {
    const [from, setFrom] = useState(filters?.from || '');
    const maxYear = new Date().getFullYear() + 5;
    return (
        <form className="catalog-search-filters" onSubmit={event => {
            event.preventDefault();
            apply(Object.fromEntries(new FormData(event.currentTarget)));
        }}>
            <label>Жанр
                <select name="genre" defaultValue={filters?.genre}>
                    <option value="">Все жанры</option>
                    {genres.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
            </label>
            <label>Год от
                <input name="from" type="number" min="1888" max={maxYear} value={from}
                    onChange={event => setFrom(event.target.value)} placeholder="Любой" />
            </label>
            <label>Год до
                <input name="to" type="number" min={from || 1888} max={maxYear}
                    defaultValue={filters?.to} placeholder="Любой" />
            </label>
            <label>Рейтинг
                <select name="rating" defaultValue={filters?.rating}>
                    <option value="">Любой</option>
                    {[5, 6, 7, 8, 9].map(n => <option key={n} value={n}>{n}+</option>)}
                </select>
            </label>
            <label>Сортировка
                <select name="sort" defaultValue={filters?.sort}>
                    <option value="popularity">Популярные</option>
                    <option value="vote_average">По рейтингу</option>
                    <option value="date">Новые</option>
                </select>
            </label>
            <div>
                <button className="catalog-search-pill" type="button" onClick={() => apply(null)}>Сбросить</button>
                <button className="catalog-search-pill" type="submit">Применить</button>
            </div>
        </form>
    );
}

function Suggestions({ selectGenre }) {
    const { searchHistory, setQuery, clearSearchHistory } = useApp();
    return (
        <>
            {searchHistory.length > 0 && (
                <section>
                    <div className="catalog-search-heading">
                        <h2>Недавние запросы</h2>
                        <button onClick={clearSearchHistory}>Очистить</button>
                    </div>
                    <div className="catalog-search-chips">
                        {searchHistory.map(term => (
                            <button key={term} className="catalog-search-pill" onClick={() => setQuery(term)}>
                                {I.clock}<span>{term}</span>
                            </button>
                        ))}
                    </div>
                </section>
            )}
            <section>
                <h2>Жанры</h2>
                <div className="catalog-search-chips">
                    {genres.map(([id, name]) => (
                        <button key={id} className="catalog-search-pill" onClick={() => selectGenre({ genre: id })}>
                            {name}
                        </button>
                    ))}
                </div>
            </section>
        </>
    );
}

function Results() {
    const { query, searchResults, searchFilterType, setSearchFilterType, retrySearch, scrollToTop } = useApp();
    const all = searchFilterType === 'all';
    const visible = all ? ['tv', 'movie'] : [searchFilterType];
    if (query.trim().length === 1) {
        return <p className="catalog-search-message" role="status">Введите хотя бы два символа</p>;
    }
    if (!searchResults) return <p className="catalog-search-message" role="status">Ищем…</p>;
    const pending = visible.filter(type => searchResults[type] === undefined);
    const failed = visible.filter(type => searchResults[type] === null);
    // Append a slower category below the results already under the pointer.
    const found = Object.keys(searchResults).filter(type => visible.includes(type) && searchResults[type]?.length);
    if (!pending.length && !failed.length && !found.length) {
        return <div className="catalog-search-message" role="status">{I.search}Ничего не найдено</div>;
    }
    return (
        <>
            {found.map(type => {
                const items = searchResults[type];
                return (
                    <section key={type}>
                        <div className="catalog-search-heading">
                            <h2>{types[type]}</h2>
                            {all && items.length > 1 && (
                                <button aria-label={'Показать все ' + types[type].toLowerCase()}
                                    onClick={() => { setSearchFilterType(type); scrollToTop(); }}>
                                    Показать все <span aria-hidden="true">›</span>
                                </button>
                            )}
                            {!all && <span>{items.length}</span>}
                        </div>
                        {all ? <TitleRow items={items} /> : (
                            <div className="catalog-search-grid">
                                {items.map(item => <TitleTile key={item.id} item={item} />)}
                            </div>
                        )}
                    </section>
                );
            })}
            {pending.length > 0 && (
                <p className="catalog-search-message" role="status">
                    Ищем {pending.map(type => types[type].toLowerCase()).join(' и ')}…
                </p>
            )}
            {failed.length > 0 && (
                <div className="catalog-search-message" role="alert">
                    Не удалось загрузить {failed.map(type => types[type].toLowerCase()).join(' и ')}
                    <button className="catalog-search-pill" onClick={retrySearch}>Повторить</button>
                </div>
            )}
        </>
    );
}

export default function SearchOverlay() {
    const { query, searchFilters, setSearchFilters, searchFilterType, setSearchFilterType } = useApp();
    const [showFilters, setShowFilters] = useState(false);
    const searching = Boolean(query.trim() || searchFilters);
    const apply = filters => {
        setShowFilters(false);
        setSearchFilters(filters);
        if (!filters && !query.trim()) setSearchFilterType('all');
    };

    return (
        <div className="catalog-search">
            <div className="catalog-search-bar">
                <h1 className={searching ? 'sr-only' : undefined}>Поиск</h1>
                {searching && (
                    <div className="catalog-search-types" role="group" aria-label="Тип контента">
                        {Object.entries(types).map(([id, label]) => (
                            <button key={id} aria-pressed={searchFilterType === id}
                                onClick={() => setSearchFilterType(id)}>{label}</button>
                        ))}
                    </div>
                )}
                <button className="catalog-search-pill" aria-label="Фильтры" aria-expanded={showFilters}
                    onClick={() => setShowFilters(!showFilters)}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
                        <path d="M3 7h4m6 0h8M3 17h8m6 0h4" />
                        <circle cx="10" cy="7" r="3" /><circle cx="14" cy="17" r="3" />
                    </svg>
                    <span>Фильтры</span>
                </button>
            </div>
            {showFilters && <Filters filters={searchFilters} apply={apply} />}
            {!showFilters && searchFilters && (
                <button className="catalog-search-pill catalog-search-reset" aria-label="Сбросить фильтры"
                    onClick={() => apply(null)}>{GENRE_NAMES[searchFilters.genre] || 'Сбросить фильтры'}{I.x}</button>
            )}
            {searching ? <Results /> : <Suggestions selectGenre={apply} />}
        </div>
    );
}
