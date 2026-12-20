import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { I } from '../../lib/icons.jsx';
import { Toasts } from '../layout/GlobalUi.jsx';

const icons = {
    friend_request: I.userPlus, friend_accepted: I.userCheck, review_like: I.thumbsUp,
    comment_like: I.thumbsUp, review_comment: I.msg, friend_watched: I.eye,
};

export default function NotificationsPanel() {
    const { setNotifOpen, unreadNotifCount, markNotificationsRead, notifications, noticeError, loadNotifications,
        openDetails, goTab, setProfileTab, toasts, loadFriends, user } = useApp();
    const dialog = useRef(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => { dialog.current.showModal(); }, []);

    const read = async item => {
        if (busy) return;
        if (!item?.is_read) {
            setBusy(true);
            const saved = await markNotificationsRead(item?.id);
            setBusy(false);
            if (!saved || !dialog.current?.open) return;
        }
        if (!item) return;
        dialog.current.close();
        if (item.data?.movie_id) openDetails({ id: item.data.movie_id }, item.data.media_type || 'movie');
        else if (['friend_request', 'friend_accepted'].includes(item.type)) {
            goTab('profile');
            setProfileTab('friends');
            loadFriends(user.id);
        }
    };

    return (
        <dialog className="notif-panel" ref={dialog} aria-labelledby="inbox-title" onClose={() => setNotifOpen(false)}>
            <div className="notif-header">
                <button className="notif-close" aria-label="Закрыть уведомления" onClick={() => dialog.current.close()}>{I.x}</button>
                <h2 id="inbox-title" className="notif-header-title">Уведомления</h2>
                {unreadNotifCount > 0 && <button className="notif-mark-all" disabled={busy} onClick={() => read()}>Прочитать все</button>}
            </div>
            <div className="notif-list" aria-busy={busy}>
                {noticeError && (
                    <div role="alert" className="notif-empty">
                        Не удалось обновить уведомления.
                        <button className="notif-mark-all" onClick={loadNotifications}>Повторить</button>
                    </div>
                )}
                {notifications.map(n => (
                    <button key={n.id} className={`notif-item ${!n.is_read ? 'unread' : ''}`} disabled={busy} onClick={() => read(n)}>
                        <span className="notif-icon">{icons[n.type] || I.bell}</span>
                        <span className="notif-body">
                            <span className="notif-text">{n.title}</span>
                            {n.body && <span>{n.body}</span>}
                            {n.created_at && <time className="notif-time" dateTime={n.created_at}>{new Date(n.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time>}
                        </span>
                    </button>
                ))}
                {!noticeError && !notifications.length && (
                    <div className="notif-empty">
                        <div className="notif-empty-icon">{I.bell}</div>
                        <div className="notif-empty-text">Пока нет уведомлений</div>
                        <div className="notif-empty-hint">Здесь появятся заявки в друзья и ответы на отзывы</div>
                    </div>
                )}
            </div>
            <Toasts toasts={toasts} />
        </dialog>
    );
}
