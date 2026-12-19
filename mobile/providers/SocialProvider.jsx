import { Alert, AppState } from 'react-native';
import { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthProvider';
import * as Haptics from 'expo-haptics';

const SocialContext = createContext(null);

export function SocialProvider({ children }) {
    const { user: account, userApproved } = useAuth();
    const user = userApproved ? account : null;
    const [friends, setFriends] = useState([]);
    const [friendRequests, setFriendRequests] = useState([]);
    const [friendsActivity, setFriendsActivity] = useState([]);
    const [collections, setCollections] = useState([]);
    const [friendSearch, changeFriendSearch] = useState('');
    const [searchResult, setSearchResult] = useState(null);

    const searchVersion = useRef(0);

    const loadFriends = useCallback(async () => {
        if (!user) return;
        const [accepted, pending] = await Promise.all([
            supabase.from('friendships').select('*, friend:friend_id(id, username, tag, avatar_url), user:user_id(id, username, tag, avatar_url)')
                .or(`user_id.eq.${user.id},friend_id.eq.${user.id}`).eq('status', 'accepted'),
            supabase.from('friendships').select('*, user:user_id(username, tag, avatar_url)').eq('friend_id', user.id).eq('status', 'pending'),
        ]);
        if (accepted.data) setFriends(accepted.data.map(row => row.user_id === user.id ? row.friend : row.user).filter(f => f?.id));
        if (pending.data) setFriendRequests(pending.data.map(row => ({ ...row.user, requestId: row.id })));
    }, [user]);

    useEffect(() => {
        const byId = new Map(friends.map(friend => [friend.id, friend]));
        setFriendsActivity([]);
        if (!byId.size) return;
        let cancelled = false;
        supabase.from('history').select('*')
            .in('user_id', [...byId.keys()])
            .gte('watched_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
            .order('watched_at', { ascending: false })
            .limit(20)
            .then(({ data }) => {
                if (data && !cancelled) setFriendsActivity(data.map(row => ({ ...row, profiles: byId.get(row.user_id) })));
            });
        return () => { cancelled = true; };
    }, [friends]);

    const loadCollections = useCallback(async () => {
        if (!user) return;
        const { data } = await supabase.from('user_collections').select('*').eq('user_id', user.id).order('created_at', { ascending: false });
        if (data) setCollections(data);
    }, [user]);

    const saveCollection = useCallback(async (title, items, id = null) => {
        if (!user || !title.trim()) return;
        try {
            const query = supabase.from('user_collections');
            const { error } = id
                ? await query.update({ title: title.trim(), items }).eq('id', id).eq('user_id', user.id)
                : await query.insert({ user_id: user.id, title: title.trim(), items: items || [], is_public: true });
            if (error) return false;
            loadCollections();
            return true;
        } catch { return false; }
    }, [user, loadCollections]);

    const deleteCollection = useCallback(async (id) => {
        if (!user) return;
        const { error } = await supabase.from('user_collections').delete().eq('id', id).eq('user_id', user.id);
        if (error) return Alert.alert('Не удалось удалить коллекцию');
        loadCollections();
    }, [user, loadCollections]);

    const respond = useCallback(async (requestId, accept) => {
        if (!user) return;
        const query = supabase.from('friendships');
        const { error, count } = await (accept ? query.update({ status: 'accepted' }) : query.delete())
            .eq('id', requestId).eq('friend_id', user.id).eq('status', 'pending');
        if (error || count === 0) {
            Alert.alert('Не удалось изменить заявку', 'Обновите список и попробуйте ещё раз.');
            return false;
        }
        if (accept) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        await loadFriends();
        return true;
    }, [user, loadFriends]);
    const acceptFriend = useCallback(id => respond(id, true), [respond]);
    const declineFriend = useCallback(id => respond(id, false), [respond]);

    const setFriendSearch = useCallback(value => {
        searchVersion.current++;
        changeFriendSearch(value);
        setSearchResult(null);
    }, []);

    const searchUser = useCallback(async () => {
        const current = ++searchVersion.current;
        const [name, tag] = friendSearch.trim().split('#');
        if (!name || !tag) return Alert.alert('Введите имя и тег', 'Например, Киноман#1234');
        const { data, error } = await supabase.from('profiles').select('id,username,tag,avatar_url').ilike('username', name).eq('tag', tag).single();
        if (current !== searchVersion.current) return;
        if (error) return Alert.alert('Не удалось найти пользователя', 'Попробуйте ещё раз.');
        setSearchResult(data || 'not_found');
    }, [friendSearch]);

    const sendFriendRequest = useCallback(async (friendId) => {
        if (!user || !friendId) return;
        if (friendId === user.id) return Alert.alert('Это ваш профиль');
        const { error } = await supabase.from('friendships').insert({ user_id: user.id, friend_id: friendId });
        if (error) return Alert.alert(error.status === 409 ? 'Заявка или дружба уже есть' : 'Не удалось отправить заявку');
        setFriendSearch('');
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }, [user, setFriendSearch]);

    useEffect(() => {
        if (!user) return;
        const refresh = () => { loadFriends(); loadCollections(); };
        refresh();
        const subscription = AppState.addEventListener('change', state => {
            if (state === 'active') refresh();
        });
        return () => subscription.remove();
    }, [user, loadFriends, loadCollections]);

    const value = useMemo(() => ({
        friends, friendRequests, friendsActivity, collections,
        friendSearch, setFriendSearch, searchResult, setSearchResult, loadFriends, loadCollections,
        saveCollection, deleteCollection, acceptFriend, declineFriend, sendFriendRequest, searchUser,
    }), [friends, friendRequests, friendsActivity, collections, friendSearch,
        setFriendSearch, searchResult, loadFriends, loadCollections, saveCollection, deleteCollection,
        acceptFriend, declineFriend, sendFriendRequest, searchUser]);

    return <SocialContext.Provider value={value}>{children}</SocialContext.Provider>;
}

export function useSocial() {
    const ctx = useContext(SocialContext);
    if (!ctx) throw new Error('useSocial must be inside SocialProvider');
    return ctx;
}
