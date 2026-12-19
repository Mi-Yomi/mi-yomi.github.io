import { BACKDROP, IMG } from '../../lib/config.js';
import { I } from '../../lib/icons.jsx';

function ContinueCard({ item, onSelect, storedTime, storedDuration }) {
    const timeStr = (() => {
        if (!storedTime || storedTime < 5) return null;
        const h = Math.floor(storedTime / 3600);
        const m = Math.floor((storedTime % 3600) / 60);
        const s = Math.floor(storedTime % 60);
        if (h > 0) return `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
        return `${m}:${String(s).padStart(2,'0')}`;
    })();
    const realProgress = storedDuration > 0 ? Math.min(95, (storedTime / storedDuration) * 100) : 0;
    return (
        <button type="button" className="continue-card" onClick={() => onSelect(item, item.media_type)}>
            {item.backdrop_path || item.poster_path ? <img className="continue-poster" src={item.backdrop_path ? `${BACKDROP}${item.backdrop_path}` : `${IMG}${item.poster_path}`} alt="" loading="lazy" /> : <span className="continue-poster" />}
            <span className="continue-play">{I.play}</span>
            <span className="continue-overlay">
                <span className="continue-title">{item.title || item.name}</span>
                <span className="continue-meta">
                    {item.last_season ? `S${item.last_season}:E${item.last_episode}` : 'Продолжить'}
                    {timeStr && <span className="continue-time">⏱ {timeStr}</span>}
                </span>
                <span className="continue-progress"><span className="continue-progress-bar" style={{ width: `${realProgress}%` }}></span></span>
            </span>
        </button>
    );
}

export default ContinueCard;
