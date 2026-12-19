import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/api/supabase.js';

const DEV_BYPASS = import.meta.env.DEV && import.meta.env.VITE_DEV_BYPASS === 'on';

export default function useSocial(user, showToast) {
    const tg = window.Telegram?.WebApp;
    const [friends, setFriends] = useState([]);
    const [friendRequests, setFriendRequests] = useState([]);
    const [friendSearch, setFriendSearch] = useState('');
    const [searchResult, setSearchResult] = useState(null);
    const [viewingFriend, setViewingFriend] = useState(null);
    const [friendData, setFriendData] = useState({ favorites: [], history: [], reviews: [] });
    const [friendLoadError, setFriendLoadError] = useState(null);
    const [friendsActivity, setFriendsActivity] = useState([]);

    // Notifications
    const [notifications, setNotifications] = useState([]);
    const [notifOpen, setNotifOpen] = useState(false);

    const [collectionRows, setCollections] = useState([]);
    const collections = useMemo(() => collectionRows.filter(row => row.user_id === user?.id), [collectionRows, user]);
    const [addToCollectionItem, setAddToCollectionItem] = useState(null);

    const unreadNotifCount = useMemo(() => notifications.filter(n => !n.is_read).length, [notifications]);

    const avatars = useRef(new Map());
    const loadAvatar = useCallback(id => {
        const cache = avatars.current;
        if (!cache.has(id)) {
            const result = supabase.from('profiles').select('avatar_url').eq('id', id).maybeSingle()
                .then(({ data }) => {
                    if (!data?.avatar_url) cache.delete(id);
                    return data?.avatar_url;
                });
            cache.set(id, result);
        }
        return cache.get(id);
    }, []);
    const directory = useRef(new Map());
    const friendsVersion = useRef(0);
    const activityVersion = useRef(0);
    const profileVersion = useRef(0);

    const loadFriends = useCallback(async (userId, refresh = true) => {
        const version = ++friendsVersion.current;
        const { data: rows, error } = await supabase.from('friendships').select('*')
            .or(`user_id.eq.${userId},friend_id.eq.${userId}`);
        if (version !== friendsVersion.current) return;
        if (error) {
            if (refresh) showToast('Не удалось загрузить друзей');
            return;
        }
        const accepted = rows.filter(r => r.status === 'accepted');
        const incoming = rows.filter(r => r.friend_id === userId && (!r.status || r.status === 'pending'));
        const peer = row => row.user_id === userId ? row.friend_id : row.user_id;
        const ids = [...new Set([...accepted, ...incoming].map(peer).filter(Boolean))];
        const needed = refresh ? ids : ids.filter(id => !directory.current.has(id));
        if (needed.length) {
            const { data, error } = await supabase.from('profiles')
                .select('id, username, tag, has_avatar').in('id', needed);
            if (version !== friendsVersion.current) return;
            if (error) {
                if (refresh) showToast('Не удалось загрузить профили друзей');
                return;
            }
            if (refresh) directory.current.clear();
            data.forEach(profile => directory.current.set(profile.id, profile));
        }
        const contact = row => directory.current.get(peer(row));
        setFriends(accepted.map(contact).filter(Boolean));
        setFriendRequests(incoming.filter(contact).map(row => ({ ...contact(row), requestId: row.id })));
    }, [showToast]);

    const loadFriendsActivity = useCallback(async () => {
        const version = ++activityVersion.current;
        const contact = new Map(friends.map(f => [f.id, f]));
        if (!contact.size) { setFriendsActivity([]); return; }
        const { data } = await supabase.from('history').select('*')
            .in('user_id', [...contact.keys()])
            .gte('watched_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
            .order('watched_at', { ascending: false })
            .limit(20);
        if (!data || version !== activityVersion.current) return;
        setFriendsActivity(data.flatMap(h => {
            const profiles = contact.get(h.user_id) || h.profiles;
            if (profiles?.hidden_items?.includes(String(h.item_id))) return [];
            return [profiles ? { ...h, profiles } : h];
        }));
    }, [friends]);

    const loadFriendProfile = useCallback(async (friend) => {
        const version = ++profileVersion.current;
        setViewingFriend(friend);
        setFriendData({ favorites: [], history: [], reviews: [], profile: null });
        setFriendLoadError(null);
        const [profile, favorites, history, reviews] = await Promise.all([
            supabase.from('profiles').select('cover_url, manga_reading, hidden_items').eq('id', friend.id).single(),
            supabase.from('favorites').select('*').eq('user_id', friend.id).order('created_at', { ascending: false }),
            supabase.from('history').select('*').eq('user_id', friend.id).order('watched_at', { ascending: false }).limit(50),
            supabase.from('reviews').select('*').eq('user_id', friend.id).order('created_at', { ascending: false }),
        ]);
        if (version !== profileVersion.current) return;
        if ([profile, favorites, history, reviews].some(r => r.error)) {
            setFriendLoadError('Часть данных не загрузилась. Откройте профиль ещё раз.');
        }
        if (profile.data) {
            setFriendData({ favorites: favorites.data || [], history: history.data || [], reviews: reviews.data || [], profile: profile.data });
        }
    }, []);

    const searchVersion = useRef(0);
    const searchUser = useCallback(async () => {
        const version = ++searchVersion.current;
        const [name, tag] = friendSearch.trim().split('#');
        if (!name?.trim() || !tag?.trim()) {
            setSearchResult(null);
            return showToast('Введите имя и номер через #');
        }
        const { data, error } = await supabase.from('profiles').select('id, username, tag, has_avatar')
            .ilike('username', name.trim()).eq('tag', tag.trim()).single();
        if (version !== searchVersion.current) return;
        if (error) return showToast('Поиск недоступен. Попробуйте ещё раз');
        setSearchResult(data || 'not_found');
    }, [friendSearch, showToast]);

    const friendSaving = useRef(false);
    const sendFriendRequest = useCallback(async (friendId) => {
        if (!user || friendSaving.current) return;
        if (friendId === user.id) return showToast('Это ваш профиль');
        if (friends.some(f => f.id === friendId)) return showToast('Уже в друзьях');
        friendSaving.current = true;
        const { error } = await supabase.from('friendships').insert({ user_id: user.id, friend_id: friendId, status: 'pending' });
        friendSaving.current = false;
        if (error) return showToast(error.status === 409 ? 'Заявка уже существует' : 'Не удалось отправить заявку');
        setSearchResult(null);
        setFriendSearch('');
        showToast('Заявка отправлена');
        tg?.HapticFeedback?.notificationOccurred?.('success');
    }, [user, tg, friends, showToast]);

    const respondToRequest = useCallback(async (id, accept) => {
        if (!user || friendSaving.current) return;
        friendSaving.current = true;
        const table = supabase.from('friendships');
        const query = accept ? table.update({ status: 'accepted' }) : table.delete();
        const { error, count } = await query.eq('id', id).eq('friend_id', user.id);
        friendSaving.current = false;
        if (error) return showToast('Не удалось ответить на заявку');
        if (count === 0) showToast('Заявка уже обработана');
        else tg?.HapticFeedback?.notificationOccurred?.('success');
        await loadFriends(user.id, false);
    }, [user, tg, loadFriends, showToast]);

    const acceptFriend = id => respondToRequest(id, true);
    const declineFriend = id => respondToRequest(id, false);

    const noticeVersion = useRef(0);
    const [noticeError, setNoticeError] = useState(false);
    const loadNotifications = useCallback(async () => {
        if (!user) return;
        const version = ++noticeVersion.current;
        const { data, error } = await supabase.from('notifications').select('*').eq('user_id', user.id)
            .order('created_at', { ascending: false }).limit(50);
        if (version !== noticeVersion.current) return;
        setNoticeError(!!error);
        if (data) setNotifications(data);
    }, [user]);

    const markNotificationsRead = useCallback(async id => {
        if (!user) return false;
        let query = supabase.from('notifications').update({ is_read: true }).eq('user_id', user.id);
        if (id) query = query.eq('id', id);
        const { error, count } = await query.select('id');
        if (error || count === 0) {
            showToast('Не удалось отметить уведомления');
            return false;
        }
        noticeVersion.current++;
        setNotifications(prev => prev.map(n => (!id || n.id === id) ? { ...n, is_read: true } : n));
        return true;
    }, [user, showToast]);

    const loadCollections = useCallback(async () => {
        if (!user || DEV_BYPASS) return;
        const { data, error } = await supabase.from('user_collections').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).catch(error => ({ error }));
        if (error) showToast('Не удалось загрузить списки');
        else setCollections(data);
    }, [user, showToast]);

    const saveCollection = useCallback(async (title, items, id = null) => {
        if (!user || !title.trim()) return null;
        const patch = { title: title.trim(), items: items || [] };
        const row = { ...patch, user_id: user.id, is_public: true };
        let saved;
        if (DEV_BYPASS) {
            saved = { ...row, id: id || crypto.randomUUID() };
        } else {
            const table = supabase.from('user_collections');
            const query = id ? table.update(patch).eq('id', id).eq('user_id', user.id) : table.insert(row);
            const { data, error } = await query.select().single().catch(error => ({ error }));
            if (error || !data?.id) {
                showToast('Не удалось сохранить список');
                return null;
            }
            saved = data;
        }
        setCollections(prev => id ? prev.map(c => c.id === id ? saved : c) : [saved, ...prev.filter(c => c.id !== saved.id)]);
        showToast(id ? 'Список обновлён' : 'Список создан');
        tg?.HapticFeedback?.notificationOccurred?.('success');
        return saved;
    }, [user, showToast, tg]);

    const deleteCollection = useCallback(async (id) => {
        if (!user || !confirm('Удалить список?')) return;
        if (!DEV_BYPASS) {
            const { error } = await supabase.from('user_collections').delete().eq('id', id).eq('user_id', user.id).catch(error => ({ error }));
            if (error) return showToast('Не удалось удалить список');
        }
        setCollections(prev => prev.filter(c => c.id !== id));
        showToast('Список удалён');
    }, [user, showToast]);

    // The self-hosted API has no realtime transport. Avoid background traffic.
    useEffect(() => {
        if (!user || DEV_BYPASS) return;
        const poll = () => {
            if (document.hidden) return;
            loadFriends(user.id, false);
            loadNotifications();
        };
        const interval = setInterval(poll, 60000);
        return () => clearInterval(interval);
    }, [user, loadFriends, loadNotifications]);

    useEffect(() => {
        if (user) loadFriendsActivity();
    }, [user, loadFriendsActivity]);

    return {
        friends, setFriends,
        friendRequests, setFriendRequests,
        friendSearch, setFriendSearch,
        searchResult, setSearchResult,
        viewingFriend, setViewingFriend,
        friendData, setFriendData,
        friendLoadError, setFriendLoadError,
        friendsActivity, setFriendsActivity,
        notifications, noticeError,
        notifOpen, setNotifOpen,
        unreadNotifCount,
        collections, setCollections,
        addToCollectionItem, setAddToCollectionItem,
        loadAvatar, loadFriends, loadFriendsActivity, loadFriendProfile,
        searchUser, sendFriendRequest, acceptFriend, declineFriend,
        loadNotifications, markNotificationsRead,
        loadCollections, saveCollection, deleteCollection,
    };
}
