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
    const rating = item.vote_average > 0 ? Number(item.vote_average).toFixed(1) : null;
    const isTV = (item.media_type || type) === 'tv';
    const kind = isTV ? 'tv' : 'movie';
    const animeFlag = isAnime(item);
    const bookmarkLabel = isBookmarked ? 'Убрать из моего списка' : 'Добавить в мой список';
    const favoriteLabel = isFav ? 'Убрать из избранного' : 'В избранное';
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
                onClick={() => onSelect(item, kind)} />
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
                {rating && <span className="card-rating">{I.star} {rating}</span>}
                {(onBookmark || onFav) && (
                    <div className="card-actions" role="group" aria-label={name}>
                        {onBookmark && (
                            <button type="button" className={`card-bookmark ${isBookmarked ? 'active' : ''}`}
                                aria-label={bookmarkLabel} title={bookmarkLabel} aria-pressed={!!isBookmarked}
                                onClick={() => onBookmark(item, kind)}>
                                {isBookmarked ? I.bookmarkFilled : I.bookmark}
                            </button>
                        )}
                        {onFav && (
                            <button type="button" className={`card-fav ${isFav ? 'active' : ''}`}
                                aria-label={favoriteLabel} title={favoriteLabel} aria-pressed={!!isFav}
                                onClick={() => onFav(item, kind)}>
                                {isFav ? I.heartFilled : I.heart}
                            </button>
                        )}
                    </div>
                )}
            </div>
            <div className="card-info">
                <div className="card-title">{name}</div>
                <div className="card-meta">
                    <span>{animeFlag ? 'Аниме' : isTV ? 'Сериал' : 'Фильм'}</span>
                    {year && <span>{year}</span>}
                    {isNew ? <span className="card-new-badge">Новинка</span>
                        : firstGenre && <span className="card-genre">{firstGenre}</span>}
                </div>
            </div>
        </div>
    );
});

export default Card;
