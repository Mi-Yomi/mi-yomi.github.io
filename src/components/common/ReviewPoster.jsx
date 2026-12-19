import { IMG_SM } from '../../lib/config.js';
import { api } from '../../lib/api/tmdb.js';
import { I } from '../../lib/icons.jsx';
import { savedTitle } from '../../lib/utils.js';
import useVisibleImage from '../../hooks/useVisibleImage.js';

const loadPoster = async path => (await api(path))?.poster_path;

export default function ReviewPoster({ review, favorites, history }) {
    const item = { id: review.movie_id || review.item_id, media_type: review.media_type || 'movie' };
    const known = review.poster_path || savedTitle(favorites, item)?.poster_path || savedTitle(history, item)?.poster_path;
    const lookup = !known && /^\d+$/.test(item.id) ? `/${item.media_type === 'tv' ? 'tv' : 'movie'}/${item.id}` : null;
    const [slot, loaded] = useVisibleImage(lookup, loadPoster);
    if (!known && !loaded) return <div ref={slot} className="friend-review-poster-ph">{I.film}</div>;
    return <img className="friend-review-poster" loading="lazy" decoding="async" src={IMG_SM + (known || loaded)} alt="" />;
}
