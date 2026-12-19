import Poster from './Poster.jsx';
import { memo, useState } from 'react';
import { I } from '../../lib/icons.jsx';
import { IMG_SM, IMG } from '../../lib/config.js';
import { isAnime } from '../../lib/api/tmdb.js';
import { GENRE_NAMES } from '../../lib/utils.js';

const Card = memo(function Card({ item, onSelect, onFav, isFav, type = 'movie', onBookmark, isBookmarked, gridMode = false }) {
    const [loadedPoster, setLoadedPoster] = useState(null);
    const [brokenPoster, setBrokenPoster] = useState(null);

    const year = (item.release_date || item.first_air_date || '').split('-')[0];
    const rating = item.vote_average?.toFixed(1);
    const ratingNum = item.vote_average;
    const isTV = type === 'tv' || item.media_type === 'tv';
    const animeFlag = isAnime(item);
    const ratingCls = ratingNum >= 7 ? 'rating-green' : ratingNum >= 5 ? 'rating-yellow' : 'rating-red';
    const releaseStr = item.release_date || item.first_air_date || '';
    const days = (Date.now() - Date.parse(releaseStr)) / 86400000;
    const isNew = days >= 0 && days < 30;
    const imgBase = gridMode ? IMG : IMG_SM;
    const firstGenre = item.genre_ids?.[0] ? GENRE_NAMES[item.genre_ids[0]] : null;
    const name = item.title || item.name;
    const poster = item.poster_path && imgBase + item.poster_path;

    return (
        <div className="card">
            <button type="button" className="card-open" aria-label={`Открыть ${name}${year ? ', ' + year : ''}`}
                onClick={() => onSelect(item, isTV ? 'tv' : 'movie')} />
            <div className="card-poster-wrap">
                {poster && brokenPoster !== poster ? (
                    <Poster
                        className={`card-poster ${loadedPoster === poster ? 'loaded' : ''}`}
                        src={poster}
                        onLoad={() => setLoadedPoster(poster)}
                        onError={() => setBrokenPoster(poster)}
                    />
                ) : (
                    <div className="card-poster card-poster-ph">{item.title || item.name}</div>
                )}
                {isNew && <div className="card-new-badge">Новинка</div>}
                {onBookmark && (
                    <button className={`card-bookmark ${isBookmarked ? 'active' : ''}`} onClick={e => { e.stopPropagation(); onBookmark(item, isTV ? 'tv' : 'movie'); }}
                        aria-label={isBookmarked ? 'Убрать из моего списка' : 'Добавить в мой список'} aria-pressed={isBookmarked}>
                        <svg viewBox="0 0 24 24" fill={isBookmarked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
                    </button>
                )}
                {rating && rating > 0 && <div className={`card-rating ${ratingCls}`}>{I.star} {rating}</div>}
                {animeFlag ? <div className="card-type anime">Аниме</div> : isTV ? <div className="card-type tv">Сериал</div> : <div className="card-type movie">Фильм</div>}
                {onFav && (
                    <button className={`card-fav ${isFav ? 'active' : ''}`} onClick={e => { e.stopPropagation(); onFav(item, isTV ? 'tv' : 'movie'); }}
                        aria-label={isFav ? 'Убрать из избранного' : 'В избранное'} aria-pressed={isFav}>
                        {isFav ? I.heartFilled : I.heart}
                    </button>
                )}
            </div>
            <div className="card-info">
                <div className="card-title">{item.title || item.name}</div>
                <div className="card-meta">
                    <span>{year || '—'}</span>
                    {firstGenre && <span className="card-genre">{firstGenre}</span>}
                </div>
            </div>
        </div>
    );
});

export default Card;
