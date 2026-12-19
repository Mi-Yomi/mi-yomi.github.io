import ContinueCard from './ContinueCard.jsx';
import ScrollRow from './ScrollRow.jsx';
import { memo } from 'react';

// The version prop from HomeTab also invalidates this memo after remote hydration.
function ContinueSection({ title, icon, items, onSelect, getProgress }) {
    const activeItems = (items || []).flatMap(m => {
        const itemId = m.item_id || m.id;
        const stored = getProgress?.(itemId, m.media_type);
        if (!(stored?.duration > 0)) return [];
        const percent = stored.time / stored.duration * 100;
        return percent >= 1 && percent < 90 ? [{ m, itemId, stored }] : [];
    }).sort((a, b) => (b.stored.ts || 0) - (a.stored.ts || 0)).slice(0, 5);

    if (!activeItems.length) return null;

    return (
        <div className="section">
            <div className="section-head"><h2 className="section-title">{icon} {title}</h2></div>
            <ScrollRow>
                {activeItems.map(({ m, itemId, stored }) => {
                    return (
                        <div key={m.media_type + ':' + itemId} className="continue-card-wrap">
                            <ContinueCard
                                item={{...m, id: itemId}}
                                onSelect={onSelect}
                                storedTime={stored.time}
                                storedDuration={stored.duration}
                            />
                            {m.last_season && (
                                <div className="continue-ep-badge">S{m.last_season}:E{m.last_episode}</div>
                            )}
                            {m.last_source && (
                                <div className="continue-src-badge">{m.last_source}</div>
                            )}
                        </div>
                    );
                })}
            </ScrollRow>
        </div>
    );
}

export default memo(ContinueSection);
