import { useCallback, useEffect, useMemo, useState } from 'react';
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

    // Reactions
    const [myReactions, setMyReactions] = useState({});

    const unreadNotifCount = useMemo(() => notifications.filter(n => !n.is_read).length, [notifications]);

    const loadFriends = useCallback(async (userId) => {
        const { data: f } = await supabase.from('friendships').select('*, friend:friend_id(id, username, tag, avatar_url), user:user_id(id, username, tag, avatar_url)').or(`user_id.eq.${userId},friend_id.eq.${userId}`).eq('status', 'accepted');
        if (f) setFriends(f.map(row => row.user_id === userId ? row.friend : row.user));
        const { data: r } = await supabase.from('friendships').select('*, user:user_id(username, tag, avatar_url)').eq('friend_id', userId).eq('status', 'pending');
        if (r) setFriendRequests(r.map(row => ({ ...row.user, requestId: row.id })));
    }, []);

    const loadFriendsActivity = useCallback(async (_userId) => {
        const friendIds = friends.map(f => f.id);
        if (friendIds.length === 0) { setFriendsActivity([]); return; }
        const { data } = await supabase.from('history')
            .select('*, profiles:user_id(username, avatar_url, hidden_items)')
            .in('user_id', friendIds)
            .gte('watched_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
            .order('watched_at', { ascending: false })
            .limit(20);
        if (data) setFriendsActivity(data.filter((h) => !((h.profiles?.hidden_items) || []).includes(String(h.item_id))));
    }, [friends]);

    const loadFriendProfile = useCallback(async (friend) => {
        setViewingFriend(friend);
        setFriendData({ favorites: [], history: [], reviews: [], profile: null });
        setFriendLoadError(null);
        try {
            const profResult = await supabase.from('profiles').select('*').eq('id', friend.id).single();
            let favResult = await supabase.from('favorites').select('*').eq('user_id', friend.id).order('created_at', { ascending: false });
            if (favResult.error) favResult = await supabase.from('favorites').select('*').eq('user_id', friend.id);
            let histResult = await supabase.from('history').select('*').eq('user_id', friend.id).order('watched_at', { ascending: false }).limit(50);
            if (histResult.error) histResult = await supabase.from('history').select('*').eq('user_id', friend.id).limit(50);
            let revResult = await supabase.from('reviews').select('*').eq('user_id', friend.id).order('created_at', { ascending: false });
            if (revResult.error) revResult = await supabase.from('reviews').select('*').eq('user_id', friend.id);
            const errors = [];
            if (favResult.error) errors.push('favorites: ' + favResult.error.message);
            if (histResult.error) errors.push('history: ' + histResult.error.message);
            if (revResult.error) errors.push('reviews: ' + revResult.error.message);
            if (errors.length > 0) {
                console.warn('Friend data errors:', errors);
                setFriendLoadError('Некоторые данные недоступны. Проверьте RLS-политики в Supabase.');
            }
            setFriendData({ favorites: favResult.data || [], history: histResult.data || [], reviews: revResult.data || [], profile: profResult.data || null });
        } catch (e) {
            console.error('Error loading friend profile:', e);
            setFriendLoadError('Ошибка загрузки профиля друга: ' + e.message);
        }
    }, []);

    const searchUser = useCallback(async () => {
        if (!friendSearch.includes('#')) return;
        const [name, tag] = friendSearch.split('#');
        const { data } = await supabase.from('profiles').select('*').ilike('username', name).eq('tag', tag).single();
        setSearchResult(data || 'not_found');
    }, [friendSearch]);

    const sendFriendRequest = useCallback(async (friendId) => {
        if (!user) return;
        await supabase.from('friendships').insert({ user_id: user.id, friend_id: friendId });
        setSearchResult(null);
        setFriendSearch('');
        tg?.HapticFeedback?.notificationOccurred?.('success');
    }, [user, tg]);

    const acceptFriend = useCallback(async (requestId) => {
        await supabase.from('friendships').update({ status: 'accepted' }).eq('id', requestId);
        tg?.HapticFeedback?.notificationOccurred?.('success');
        if (user) loadFriends(user.id);
    }, [user, tg, loadFriends]);

    const declineFriend = useCallback(async (requestId) => {
        await supabase.from('friendships').delete().eq('id', requestId);
        if (user) loadFriends(user.id);
    }, [user, loadFriends]);

    // Notifications
    const loadNotifications = useCallback(async () => {
        if (!user) return;
        try {
            const { data } = await supabase.from('notifications').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(50);
            if (data) setNotifications(data);
        } catch (e) { console.warn('Failed to load notifications:', e.message); }
    }, [user]);

    const markAllNotificationsRead = useCallback(async () => {
        if (!user) return;
        try {
            await supabase.from('notifications').update({ is_read: true }).eq('user_id', user.id).eq('is_read', false);
            setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
        } catch (e) { console.warn('Failed to mark notifications read:', e.message); }
    }, [user]);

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
        setCollections(prev => id ? prev.map(c => c.id === id ? saved : c) : [saved, ...prev]);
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

    // Reactions
    const loadMyReactions = useCallback(async () => {
        if (!user) return;
        try {
            const { data } = await supabase.from('review_reactions').select('*').eq('user_id', user.id);
            if (data) {
                const map = {};
                data.forEach(r => { map[r.review_id] = r.type; });
                setMyReactions(map);
            }
        } catch (e) { console.warn('Failed to load reactions:', e.message); }
    }, [user]);

    const toggleReaction = useCallback(async (reviewId, type) => {
        if (!user) return;
        const current = myReactions[reviewId];
        try {
            if (current === type) {
                await supabase.from('review_reactions').delete().eq('user_id', user.id).eq('review_id', reviewId);
                setMyReactions(prev => { const n = { ...prev }; delete n[reviewId]; return n; });
            } else {
                await supabase.from('review_reactions').upsert({ user_id: user.id, review_id: reviewId, type }, { onConflict: 'user_id,review_id' });
                setMyReactions(prev => ({ ...prev, [reviewId]: type }));
            }
            tg?.HapticFeedback?.impactOccurred?.('light');
        } catch (e) { console.warn('Failed to toggle reaction:', e.message); }
    }, [user, myReactions, tg]);

    // --- Comments under reviews (flat threads). Optimistic updates:
    // state updates immediately, Supabase write happens in the background.
    const [reviewComments, setReviewComments] = useState({});               // reviewId -> comments[]
    const [reviewCommentsLoading, setReviewCommentsLoading] = useState({}); // reviewId -> bool

    const loadReviewComments = useCallback(async (reviewId) => {
        setReviewCommentsLoading(prev => ({ ...prev, [reviewId]: true }));
        try {
            const { data } = await supabase.from('review_comments')
                .select('*, profiles:user_id(username, tag, avatar_url), review_comment_likes(user_id)')
                .eq('review_id', reviewId)
                .order('created_at', { ascending: true });
            if (data) {
                setReviewComments(prev => ({
                    ...prev,
                    [reviewId]: data.map(({ review_comment_likes: likes, ...c }) => ({
                        ...c,
                        likedByMe: (likes || []).some(l => l.user_id === user?.id),
                    })),
                }));
            }
        } catch (e) { console.warn('Failed to load review comments:', e.message); }
        setReviewCommentsLoading(prev => ({ ...prev, [reviewId]: false }));
    }, [user]);

    const addReviewComment = useCallback(async (reviewId, content, userProfile) => {
        const text = (content || '').trim();
        if (!user || !text) return false;
        const tempId = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `local-${Date.now()}`;
        const optimistic = {
            id: tempId, review_id: reviewId, user_id: user.id, content: text,
            likes_count: 0, likedByMe: false, created_at: new Date().toISOString(),
            profiles: { username: userProfile?.username, tag: userProfile?.tag, avatar_url: userProfile?.avatar_url },
        };
        setReviewComments(prev => ({ ...prev, [reviewId]: [...(prev[reviewId] || []), optimistic] }));
        const { data, error } = await supabase.from('review_comments')
            .insert({ review_id: reviewId, user_id: user.id, content: text })
            .select('*, profiles:user_id(username, tag, avatar_url)')
            .single();
        if (error) console.warn('Review comment insert failed (kept locally):', error.message);
        else if (data) setReviewComments(prev => ({ ...prev, [reviewId]: (prev[reviewId] || []).map(c => (c.id === tempId ? { ...data, likedByMe: false } : c)) }));
        tg?.HapticFeedback?.impactOccurred?.('light');
        return true;
    }, [user, tg]);

    const deleteReviewComment = useCallback(async (reviewId, commentId) => {
        setReviewComments(prev => ({ ...prev, [reviewId]: (prev[reviewId] || []).filter(c => c.id !== commentId) }));
        const { error } = await supabase.from('review_comments').delete().eq('id', commentId);
        if (error) console.warn('Review comment delete failed:', error.message);
    }, []);

    const toggleCommentLike = useCallback(async (reviewId, comment) => {
        if (!user) return;
        const liked = comment.likedByMe;
        setReviewComments(prev => ({
            ...prev,
            [reviewId]: (prev[reviewId] || []).map(c => (c.id === comment.id
                ? { ...c, likedByMe: !liked, likes_count: Math.max(0, (c.likes_count || 0) + (liked ? -1 : 1)) }
                : c)),
        }));
        try {
            if (liked) await supabase.from('review_comment_likes').delete().eq('comment_id', comment.id).eq('user_id', user.id);
            else await supabase.from('review_comment_likes').insert({ comment_id: comment.id, user_id: user.id });
            tg?.HapticFeedback?.impactOccurred?.('light');
        } catch (e) { console.warn('Comment like failed:', e.message); }
    }, [user, tg]);

    // Supabase Realtime for notifications
    useEffect(() => {
        if (!user) return;
        const channel = supabase
            .channel('notifications-realtime')
            .on('postgres_changes', {
                event: 'INSERT', schema: 'public', table: 'notifications',
                filter: `user_id=eq.${user.id}`,
            }, (payload) => {
                setNotifications(prev => [payload.new, ...prev]);
            })
            .subscribe();
        return () => { supabase.removeChannel(channel); };
    }, [user]);

    // Supabase Realtime for friend requests
    useEffect(() => {
        if (!user) return;
        const channel = supabase
            .channel('friendships-realtime')
            .on('postgres_changes', {
                event: '*', schema: 'public', table: 'friendships',
                filter: `friend_id=eq.${user.id}`,
            }, () => { loadFriends(user.id); })
            .on('postgres_changes', {
                event: '*', schema: 'public', table: 'friendships',
                filter: `user_id=eq.${user.id}`,
            }, () => { loadFriends(user.id); })
            .subscribe();
        const friendInterval = setInterval(() => loadFriends(user.id), 60000);
        return () => { supabase.removeChannel(channel); clearInterval(friendInterval); };
    }, [user, loadFriends]);

    useEffect(() => {
        if (user) loadFriendsActivity(user.id);
    }, [user, friends, loadFriendsActivity]);

    return {
        friends, setFriends,
        friendRequests, setFriendRequests,
        friendSearch, setFriendSearch,
        searchResult, setSearchResult,
        viewingFriend, setViewingFriend,
        friendData, setFriendData,
        friendLoadError, setFriendLoadError,
        friendsActivity, setFriendsActivity,
        notifications, setNotifications,
        notifOpen, setNotifOpen,
        unreadNotifCount,
        collections, setCollections,
        addToCollectionItem, setAddToCollectionItem,
        myReactions, setMyReactions,
        loadFriends, loadFriendsActivity, loadFriendProfile,
        searchUser, sendFriendRequest, acceptFriend, declineFriend,
        loadNotifications, markAllNotificationsRead,
        loadCollections, saveCollection, deleteCollection,
        loadMyReactions, toggleReaction,
        reviewComments, reviewCommentsLoading,
        loadReviewComments, addReviewComment, deleteReviewComment, toggleCommentLike,
    };
}
