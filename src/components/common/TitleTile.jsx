import Poster from './Poster.jsx';
import { savedTitle } from '../../lib/utils.js';
import { useState } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { I } from '../../lib/icons.jsx';
import { IMG } from '../../lib/config.js';
import '../../styles/titles.css';

export default function TitleTile({ item, onRemove }) {
    const { openDetails, setAddToCollectionItem, favorites, toggleFavorite, watchlist } = useApp();
    const [failedPoster, setFailedPoster] = useState(null);
    const type = item.media_type || (item.first_air_date ? 'tv' : 'movie');
    const title = item.title || item.name;
    const year = (item.release_date || item.first_air_date || '').slice(0, 4);
    const liked = !!savedTitle(favorites, item, type);
    return (
        <article className="title-tile">
            <button className="tile-open" onClick={() => openDetails(item, type)}>
                <span className="tile-cover" aria-hidden="true">
                    {item.poster_path && failedPoster !== item.poster_path
                        ? <Poster src={IMG + item.poster_path} onError={() => setFailedPoster(item.poster_path)} />
                        : <span className="tile-empty">{I.film}{title}</span>}
                    <span className="tile-play">{I.play}</span>
                </span>
                <span className="tile-name">{title}</span>{' '}
                <span className="tile-year">{year || (type === 'tv' ? 'Сериал' : 'Фильм')}</span>
            </button>
            <div className="tile-tools">
                <button aria-label={liked ? 'Убрать из избранного' : 'В избранное'} aria-pressed={liked}
                    onClick={() => toggleFavorite(item, type)}>{liked ? I.heartFilled : I.heart}</button>
                <button aria-label="Добавить в список" onClick={() => setAddToCollectionItem({ ...item, media_type: type })}>
                    {savedTitle(watchlist, item, type) ? I.bookmarkFilled : I.plus}
                </button>
                {onRemove && <button aria-label="Убрать из списка" onClick={() => onRemove()}>{I.x}</button>}
            </div>
        </article>
    );
}
