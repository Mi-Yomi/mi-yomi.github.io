import { useCallback, useMemo, useState } from 'react';
import { supabase } from '../lib/api/supabase.js';
import { LIBRARY_STATUSES } from '../lib/libraryStatuses.js';
import { savedTitle } from '../lib/utils.js';

export default function useLibrary(user, showToast) {
    const tg = window.Telegram?.WebApp;
    const [rows, setLibrary] = useState([]);
    const library = useMemo(() => rows.filter(row => row.user_id === user?.id), [rows, user?.id]);
    const [libraryLoading, setLibraryLoading] = useState(false);

    const loadLibrary = useCallback(async (userId) => {
        if (!userId) return;
        setLibraryLoading(true);
        try {
            const { data, error } = await supabase
                .from('user_library')
                .select('*')
                .eq('user_id', userId)
                .order('updated_at', { ascending: false });
            if (error) {
                console.error('Library load error:', error.message);
                const fallback = await supabase.from('user_library').select('*').eq('user_id', userId);
                if (fallback.data) setLibrary(fallback.data);
            } else {
                setLibrary(data || []);
            }
        } catch (e) { console.error('Library exception:', e); }
        setLibraryLoading(false);
    }, []);

    const getItemStatus = useCallback((id, type) => {
        return savedTitle(library, { id }, type)?.status || null;
    }, [library]);

    const setItemStatus = useCallback(async (item, type = 'movie', status) => {
        if (!user) return false;
        const itemId = String(item.id);
        const remove = getItemStatus(itemId, type) === status;
        const row = {
            user_id: user.id,
            item_id: itemId,
            media_type: type,
            status,
            title: item.title || item.name,
            poster_path: item.poster_path || null,
            backdrop_path: item.backdrop_path || null,
            vote_average: item.vote_average || 0,
            release_date: item.release_date || item.first_air_date || null,
            updated_at: new Date().toISOString(),
        };

        const query = supabase.from('user_library');
        const { error } = remove
            ? await query.delete().eq('user_id', user.id).eq('item_id', itemId).eq('media_type', type)
            : await query.upsert(row, { onConflict: 'user_id,item_id,media_type' });
        if (error) return false;

        setLibrary(prev => {
            const rest = prev.filter(l => l.user_id !== user.id || String(l.item_id) !== itemId || l.media_type !== type);
            return remove ? rest : [row, ...rest];
        });
        showToast(remove ? 'Статус снят' : LIBRARY_STATUSES.find(s => s.id === status)?.label);
        tg?.HapticFeedback?.notificationOccurred?.('success');
        return true;
    }, [user, getItemStatus, showToast, tg]);

    const libraryByStatus = useMemo(() => {
        const map = {};
        LIBRARY_STATUSES.forEach(s => { map[s.id] = []; });
        library.forEach(item => {
            if (map[item.status]) map[item.status].push(item);
            else map.planned.push(item);
        });
        return map;
    }, [library]);

    const libraryCounts = useMemo(() => {
        const counts = {};
        LIBRARY_STATUSES.forEach(s => { counts[s.id] = 0; });
        library.forEach(item => {
            if (counts[item.status] !== undefined) counts[item.status]++;
            else counts.planned++;
        });
        return counts;
    }, [library]);

    return {
        library, setLibrary, libraryLoading,
        loadLibrary,
        getItemStatus, setItemStatus,
        libraryByStatus, libraryCounts,
    };
}
