import { memo, useState } from 'react';
import TelegramButton from '../common/TelegramButton.jsx';
import { useApp } from '../../context/AppContext.jsx';

function PhotoEdit({ type, label }) {
    const { handleProfileImage, showToast } = useApp();
    const [busy, setBusy] = useState(false);
    async function upload(e) {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file || busy) return;
        setBusy(true);
        try {
            const saved = await handleProfileImage(file, type);
            showToast(saved ? 'Изображение сохранено' : 'Не удалось сохранить изображение. Попробуйте ещё раз');
        } catch (err) {
            showToast(err.name === 'Error' ? err.message : 'Не удалось прочитать изображение');
        } finally { setBusy(false); }
    }
    return (
        <label className={`profile-${type}-edit`} title={label} aria-busy={busy}>
            {busy ? <span aria-hidden="true">…</span> : (
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M9 4h6l2 3h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3z" />
                    <circle cx="12" cy="13" r="4" />
                </svg>
            )}
            <input type="file" aria-label={label} accept="image/jpeg,image/png,image/webp,image/gif,image/avif" disabled={busy} onChange={upload} />
        </label>
    );
}

const ProfileHeader = memo(function ProfileHeader() {
    const { userProfile, user, I, setNameEditOpen, favCount, histCount, revCount, friends, profileTab, setProfileTab } = useApp();

    return (
        <>
            <div className="profile-header">
                <div className="profile-cover" style={{ backgroundImage: userProfile?.cover_url ? `url(${userProfile.cover_url})` : '' }}>
                    <PhotoEdit type="cover" label="Изменить обложку" />
                </div>
                <div className="profile-user">
                    <div className="profile-avatar-wrap">
                        {userProfile?.avatar_url ? <img src={userProfile.avatar_url} className="profile-avatar" alt="Ваш аватар" /> : <div className="profile-avatar-placeholder">{(userProfile?.username || user?.email || '?')[0].toUpperCase()}</div>}
                        <PhotoEdit type="avatar" label="Изменить аватар" />
                    </div>
                    <div className="profile-info">
                        <h1><button className="profile-name" aria-label={`Сменить имя ${userProfile?.username || ""}`} onClick={() => setNameEditOpen(true)}>{userProfile?.username} {I.edit}</button></h1>
                        <div className="profile-tag">#{userProfile?.tag}</div>
                    </div>
                </div>
            </div>
            {profileTab !== 'settings' && (
                <div className="profile-telegram" aria-live="polite">
                    <TelegramButton key={user.id} action="link" compact />
                </div>
            )}
            <div className="profile-stats">
                <button type="button" className="profile-stat" aria-pressed={profileTab === 'favorites'} onClick={() => setProfileTab('favorites')}><span className="profile-stat-num">{favCount}</span><span className="profile-stat-label">Избранное</span></button>
                <button type="button" className="profile-stat" aria-pressed={profileTab === 'history'} onClick={() => setProfileTab('history')}><span className="profile-stat-num">{histCount}</span><span className="profile-stat-label">Просмотрено</span></button>
                <button type="button" className="profile-stat" aria-pressed={profileTab === 'reviews'} onClick={() => setProfileTab('reviews')}><span className="profile-stat-num">{revCount}</span><span className="profile-stat-label">Отзывы</span></button>
                <button type="button" className="profile-stat" aria-pressed={profileTab === 'friends'} onClick={() => setProfileTab('friends')}><span className="profile-stat-num">{friends.length}</span><span className="profile-stat-label">Друзья</span></button>
            </div>
        </>
    );
});

export default ProfileHeader;
