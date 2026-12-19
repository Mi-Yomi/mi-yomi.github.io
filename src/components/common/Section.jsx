import { savedTitle } from '../../lib/utils.js';
import Card from './Card.jsx';
import SkeletonCards from './SkeletonCards.jsx';
import ScrollRow from './ScrollRow.jsx';

export default function Section({ title, icon, items, onSelect, onFav, favorites, type = 'movie', loading: isLoading, onBookmark, watchlist: wl }) {
    if (!isLoading && !items?.length) return null;
    return (
        <div className="section">
            <div className="section-head"><h2 className="section-title">{icon} {title}</h2></div>
            <ScrollRow>
                {!items?.length
                    ? <SkeletonCards count={5} />
                    : items.map((m, index) => <Card key={m.media_type + ':' + m.id} index={index} item={m} onSelect={onSelect} onFav={onFav} isFav={!!savedTitle(favorites, m, m.media_type || type)} type={type} onBookmark={onBookmark} isBookmarked={!!savedTitle(wl, m, m.media_type || type)} />)
                }
            </ScrollRow>
        </div>
    );
}
