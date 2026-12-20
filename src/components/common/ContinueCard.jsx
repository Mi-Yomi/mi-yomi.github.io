import { BACKDROP, IMG } from '../../lib/config.js';
import { I } from '../../lib/icons.jsx';
import { formatWatchTime } from '../../lib/utils.js';

export default function ContinueCard({ item, onSelect }) {
    const time = formatWatchTime(item.time);
    return (
        <button type="button" className="continue-card continue-card-wrap" onClick={() => onSelect(item, item.media_type)}>
            {item.backdrop_path || item.poster_path ? <img className="continue-poster" src={item.backdrop_path ? BACKDROP + item.backdrop_path : IMG + item.poster_path} alt="" loading="lazy" /> : <span className="continue-poster" />}
            <span className="continue-overlay">
                <span className="continue-play">{I.play}</span>
                <span className="continue-title">{item.title || item.name}</span>
                <span className="continue-meta">
                    {item.last_source && <span>{item.last_source}</span>}
                    {time && <span className="continue-time">{I.clock} {time}</span>}
                </span>
                {item.percent > 0 && <span className="continue-progress"><span className="continue-progress-bar" style={{ width: item.percent + '%' }} /></span>}
            </span>
            {item.last_season && item.last_episode ? <span className="continue-ep-badge">S{item.last_season}:E{item.last_episode}</span> : null}
        </button>
    );
}
