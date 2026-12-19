import UserAvatar from '../common/UserAvatar.jsx';
import { memo } from 'react';
import { useApp } from '../../context/AppContext.jsx';

const FriendsActivity = memo(function FriendsActivity() {
    const { friendsActivity, openDetails, IMG } = useApp();

    if (friendsActivity.length === 0) return null;

    return (
        <div className="activity-feed">
            <div className="activity-title"><span className="activity-live-dot"></span> Друзья смотрят</div>
            <div className="activity-scroll">
                {friendsActivity.map((a, i) => (
                    <button key={a.id || i} className="activity-card" onClick={() => openDetails({ ...a, id: a.item_id }, a.media_type)}>
                        <UserAvatar profile={a.profiles} className="activity-avatar" />
                        <span className="activity-info">
                            <span className="activity-user">{a.profiles?.username || 'Друг'}</span>
                            <span className="activity-what">{a.title}{a.last_season ? ` S${a.last_season}:E${a.last_episode}` : ''}</span>
                        </span>
                        {a.poster_path && <img className="activity-poster" src={`${IMG}${a.poster_path}`} loading="lazy" alt="" />}
                    </button>
                ))}
            </div>
        </div>
    );
});

export default FriendsActivity;
