import { memo } from 'react';
import { continueWatching } from '../../lib/continueWatching.js';
import { I } from '../../lib/icons.jsx';
import ContinueCard from './ContinueCard.jsx';
import ScrollRow from './ScrollRow.jsx';

// The version prop also invalidates the memo when a player updates its position.
function ContinueSection({ items, library, onSelect, getProgress }) {
    const activeItems = continueWatching(items, getProgress, library);
    if (!activeItems.length) return null;

    return (
        <div className="section">
            <div className="section-head"><h2 className="section-title">{I.play} Продолжить просмотр</h2></div>
            <ScrollRow>
                {activeItems.map(item => (
                    <ContinueCard key={item.media_type + ':' + item.id} item={item} onSelect={onSelect} />
                ))}
            </ScrollRow>
        </div>
    );
}

export default memo(ContinueSection);
