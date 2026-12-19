import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/api/supabase.js';
import { api } from '../lib/api/tmdb.js';

export default function useAdmin(user, isAdmin, showToast) {
    const tg = window.Telegram?.WebApp;
    const [adminOpen, setAdminOpen] = useState(false);
    const [curatedLists, setCuratedLists] = useState([]);
    const [adminListTitle, setAdminListTitle] = useState('');
    const [adminListItems, setAdminListItems] = useState([]);
    const [adminSearchQuery, setAdminSearchQuery] = useState('');
    const [adminSearchResults, setAdminSearchResults] = useState([]);
    const [adminEditingId, setAdminEditingId] = useState(null);
    const [adminSaving, setAdminSaving] = useState(false);
    const [pendingUsers, setPendingUsers] = useState([]);
    const [approvalTab, setApprovalTab] = useState('pending');
    const [approvalLoading, setApprovalLoading] = useState(false);
    const directoryVersion = useRef(0);
    const saving = useRef(false);

    const loadCuratedLists = useCallback(async () => {
        const { data } = await supabase.from('curated_lists').select('*').order('created_at', { ascending: false });
        if (data) setCuratedLists(data);
    }, []);

    const editCuratedList = useCallback(list => {
        setAdminSearchQuery('');
        setAdminEditingId(list?.id || null);
        setAdminListTitle(list?.title || '');
        setAdminListItems(list?.items || []);
    }, []);

    const saveCuratedList = async () => {
        const title = adminListTitle.trim();
        if (!isAdmin || !title || !adminListItems.length || saving.current) return;
        saving.current = true;
        setAdminSaving(true);
        try {
            const values = { title, items: adminListItems };
            const query = supabase.from('curated_lists');
            const write = adminEditingId
                ? query.update(values).eq('id', adminEditingId)
                : query.insert({ ...values, created_by: user.id, is_active: true });
            const { data, error } = await write.select('*').single();
            if (error || !data?.id) return showToast('Не удалось сохранить подборку');
            setCuratedLists(prev => adminEditingId ? prev.map(row => row.id === data.id ? data : row) : [data, ...prev]);
            editCuratedList(null);
            showToast(adminEditingId ? 'Подборка обновлена' : 'Подборка создана');
            tg?.HapticFeedback?.notificationOccurred?.('success');
        } finally {
            setAdminSaving(false);
            saving.current = false;
        }
    };

    const deleteCuratedList = async id => {
        if (!isAdmin || !confirm('Удалить эту подборку?')) return;
        const { error, count } = await supabase.from('curated_lists').delete().eq('id', id).select('id');
        if (error || !count) return showToast('Не удалось удалить подборку');
        if (id === adminEditingId) editCuratedList(null);
        setCuratedLists(prev => prev.filter(list => list.id !== id));
    };

    const toggleCuratedListActive = async (id, current) => {
        if (!isAdmin) return;
        const { error, count } = await supabase.from('curated_lists').update({ is_active: !current }).eq('id', id).select('id');
        if (error || !count) return showToast('Не удалось изменить видимость подборки');
        setCuratedLists(prev => prev.map(list => list.id === id ? { ...list, is_active: !current } : list));
    };

    useEffect(() => {
        const term = adminSearchQuery.trim();
        setAdminSearchResults([]);
        if (!adminOpen || !isAdmin || !term) return;
        let cancelled = false;
        const timer = setTimeout(async () => {
            const data = await api(`/search/multi?query=${encodeURIComponent(term)}`);
            if (cancelled) return;
            if (!data) return showToast('Не удалось выполнить поиск');
            const results = (data.results || []).filter(r => ['movie', 'tv'].includes(r.media_type)).slice(0, 8);
            if (!results.length) showToast('Ничего не найдено');
            setAdminSearchResults(results);
        }, 280);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [adminSearchQuery, adminOpen, isAdmin, showToast]);

    const addToAdminList = item => {
        const type = item.media_type || 'movie';
        if (adminListItems.some(i => String(i.id) === String(item.id) && (i.media_type || 'movie') === type)) {
            return showToast('Уже в подборке');
        }
        setAdminListItems(prev => [...prev, {
            id: item.id, media_type: type, title: item.title || item.name,
            poster_path: item.poster_path, backdrop_path: item.backdrop_path,
            vote_average: item.vote_average, release_date: item.release_date || item.first_air_date,
        }]);
        setAdminSearchQuery('');
        setAdminSearchResults([]);
        tg?.HapticFeedback?.impactOccurred?.('light');
    };

    const loadPendingUsers = useCallback(async () => {
        if (!isAdmin) return;
        const version = ++directoryVersion.current;
        setApprovalLoading(true);
        const { data, error } = await supabase.from('profiles')
            .select('id, username, tag, email, has_avatar, status, is_admin, created_at')
            .order('created_at', { ascending: false });
        if (version !== directoryVersion.current) return;
        setApprovalLoading(false);
        if (error) return showToast('Не удалось обновить пользователей');
        setPendingUsers(data.filter(person => !person.is_admin));
    }, [isAdmin, showToast]);

    const setApproval = async (id, status) => {
        if (!isAdmin || approvalLoading) return;
        setApprovalLoading(true);
        const { data, error } = await supabase.from('profiles').update({ status }).eq('id', id).select('id,status').single();
        setApprovalLoading(false);
        if (error || data?.status !== status) return showToast('Не удалось изменить доступ');
        setPendingUsers(prev => prev.map(person => person.id === id ? { ...person, status } : person));
        const approved = status === 'approved';
        tg?.HapticFeedback?.notificationOccurred?.(approved ? 'success' : 'warning');
        showToast(approved ? 'Пользователь одобрен' : 'Пользователь отклонён');
    };

    return {
        adminOpen, setAdminOpen, adminSaving, curatedLists,
        adminListTitle, setAdminListTitle, adminListItems, setAdminListItems,
        adminSearchQuery, setAdminSearchQuery, adminSearchResults, adminEditingId,
        pendingUsers, approvalTab, setApprovalTab, approvalLoading,
        loadCuratedLists, saveCuratedList, deleteCuratedList,
        toggleCuratedListActive, editCuratedList, addToAdminList,
        loadPendingUsers, approveUser: id => setApproval(id, 'approved'), rejectUser: id => setApproval(id, 'rejected'),
    };
}
