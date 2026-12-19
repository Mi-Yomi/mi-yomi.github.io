import Poster from '../common/Poster.jsx';
import { savedTitle } from '../../lib/utils.js';
import { memo } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { I } from '../../lib/icons.jsx';
import ScrollRow from '../common/ScrollRow.jsx';

const UpcomingSection = memo(function UpcomingSection() {
    const { upcoming, IMG, watchlist, toggleWatchlist, openDetails } = useApp();

    if (upcoming.length === 0) return null;

    return (
        <div className="section">
            <div className="section-head"><h2 className="section-title">{I.calendar} Скоро в кино</h2></div>
            <ScrollRow>
                {upcoming.map(m => {
                    const daysUntil = Math.ceil((new Date(m.release_date) - new Date()) / (1000 * 60 * 60 * 24));
                    const inWatchlist = !!savedTitle(watchlist, m, 'movie');
                    return (
                        <div key={m.id} className="upcoming-card">
                            <button className="card-open" aria-label={'Открыть ' + m.title} onClick={() => openDetails(m, 'movie')} />
                            {m.poster_path && <Poster className="upcoming-poster" src={IMG + m.poster_path} />}
                            <div className="upcoming-countdown">{daysUntil <= 0 ? 'Уже вышел' : `${daysUntil} дн.`}</div>
                            <button className={`upcoming-remind ${inWatchlist ? 'active' : ''}`} onClick={() => toggleWatchlist(m, 'movie')} aria-label={(inWatchlist ? 'Убрать из моего списка — ' : 'В мой список — ') + m.title} aria-pressed={inWatchlist}>
                                {inWatchlist ? I.check : I.bookmark}
                            </button>
                            <div className="upcoming-info">
                                <div className="upcoming-title">{m.title}</div>
                                <div className="upcoming-date">{new Date(m.release_date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}</div>
                            </div>
                        </div>
                    );
                })}
            </ScrollRow>
        </div>
    );
});

export default UpcomingSection;
