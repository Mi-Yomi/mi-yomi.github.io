import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/api/supabase.js';
import { ADMIN_EMAIL, WHITELIST_ENABLED } from '../lib/config.js';
import { toBase64 } from '../lib/utils.js';

/**
 * Local dev bypass — set VITE_DEV_BYPASS=on in .env to skip Supabase login
 * and open the app straight away. Catalog (movies/series/anime) still loads
 * from TMDB; Supabase-backed features (watchlist/social) stay empty locally.
 * Gated behind an env flag so production builds are never affected.
 */
// `import.meta.env.DEV` is true only under `vite dev` and false in any production
// build, so the bypass can never leak into the deployed site even if VITE_DEV_BYPASS
// is left on in an env file.
const DEV_BYPASS = import.meta.env.DEV && import.meta.env.VITE_DEV_BYPASS === 'on';
const DEV_UUID = '00000000-0000-0000-0000-000000000000';
const DEV_USER = { id: DEV_UUID, email: ADMIN_EMAIL || 'dev@hades.local' };
const DEV_PROFILE = {
    id: DEV_UUID, email: DEV_USER.email, username: 'Dev',
    tag: '0000', status: 'approved', is_admin: true,
};

const _isAdminEmail = email => !!(ADMIN_EMAIL && email === ADMIN_EMAIL);
const _withAdminView = (profile, emailIsAdmin) =>
    emailIsAdmin ? { ...profile, is_admin: true, status: 'approved' } : profile;

async function profileImage(file, limit) {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'].includes(file.type)) {
        throw new Error('Выберите JPG, PNG, WEBP, GIF или AVIF');
    }
    if (file.size > 16 * 1024 * 1024) throw new Error('Размер файла должен быть до 16 МБ');
    const src = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = src;
        await img.decode();
        // Preserve animations. Downsample static photos before uploading them as profile data.
        if (file.type === 'image/gif' || file.type === 'image/webp') {
            if (file.size > 4 * 1024 * 1024) throw new Error('Для GIF и WEBP выберите файл до 4 МБ');
        } else {
            const scale = Math.min(1, limit / Math.max(img.naturalWidth, img.naturalHeight));
            if (scale < 1 || file.size > 512 * 1024) {
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
                canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.85));
                if (blob && blob.size < file.size) return toBase64(blob);
            }
        }
        return toBase64(file);
    } finally { URL.revokeObjectURL(src); }
}

function useProfileImage(userId, field, setProfile) {
    useEffect(() => {
        if (!userId) return;
        let active = true;
        supabase.from('profiles').select(field).eq('id', userId).maybeSingle()
            .then(({ data }) => {
                if (!active || !data?.[field]) return;
                setProfile(prev => prev?.id === userId && !prev[field] ? { ...prev, [field]: data[field] } : prev);
            })
            .catch(() => { /* Keep the initials if the image is unavailable. */ });
        return () => { active = false; };
    }, [userId, field, setProfile]);
}

export default function useAuth(tab) {
    const tg = window.Telegram?.WebApp;
    const [user, setUser] = useState(DEV_BYPASS ? DEV_USER : null);
    const [userProfile, setUserProfile] = useState(DEV_BYPASS ? DEV_PROFILE : null);
    const [loading, setLoading] = useState(!DEV_BYPASS);
    const [deferredImages, setDeferredImages] = useState([]);
    const [startupError, setStartupError] = useState(false);
    const [nameEditOpen, setNameEditOpen] = useState(false);
    const [newUsername, setNewUsername] = useState('');
    const [refreshingStatus, setRefreshingStatus] = useState(false);

    // --- Admin detection (multiple fallbacks) ---
    const isAdmin = useMemo(() => {
        if (userProfile?.is_admin === true) return true;
        if (ADMIN_EMAIL && user?.email === ADMIN_EMAIL) return true;
        return false;
    }, [userProfile, user]);

    // --- Approval logic ---
    const userApproved = useMemo(() => {
        if (!userProfile) return false;
        if (isAdmin) return true;
        if (!WHITELIST_ENABLED) return true;
        if (!userProfile.status) return true;
        return userProfile.status === 'approved';
    }, [userProfile, isAdmin]);

    const imageOwner = field => userApproved && deferredImages.includes(field) && !userProfile[field] ? userProfile.id : null;
    useProfileImage(imageOwner('avatar_url'), 'avatar_url', setUserProfile);
    useProfileImage(tab === 'profile' && imageOwner('cover_url'), 'cover_url', setUserProfile);

    useEffect(() => {
        if (DEV_BYPASS) return;
        let active = true;
        const acceptSession = session => {
            const next = session?.user ?? null;
            const profile = session?.profile;
            const mismatch = !!profile && (!next?.id || profile.id !== next.id);
            setStartupError(mismatch);
            setNameEditOpen(false);
            setUser(mismatch ? null : next);
            setUserProfile(profile && !mismatch ? _withAdminView(profile, _isAdminEmail(next.email)) : null);
            setNewUsername(mismatch ? '' : profile?.username || '');
            setDeferredImages(Array.isArray(session?.deferred_images) ? session.deferred_images : []);
            setLoading(false);
        };
        supabase.auth.getSession().then(({ data: { session }, error }) => {
            if (!active) return;
            if (error) { setStartupError(true); setLoading(false); }
            else acceptSession(session);
        }).catch(() => {
            if (active) { setStartupError(true); setLoading(false); }
        });
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            active = false;
            acceptSession(session);
        });
        return () => { active = false; subscription.unsubscribe(); };
    }, []);

    const loadUserProfile = useCallback(async (userId, userEmail, isActive = () => true) => {
        if (DEV_BYPASS) return;
        const read = () => supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
        const emailIsAdmin = _isAdminEmail(userEmail);
        const { data: existing, error } = await read();
        if (!isActive()) return;
        if (error) throw new Error(error.message);
        let profile = existing;
        // Only an explicit empty row set means the profile is missing.
        if (profile === null) {
            const { data: created, error: insertError } = await supabase.from('profiles').insert({
                id: userId, email: userEmail,
                username: userEmail?.split('@')[0] || 'User',
                tag: Math.floor(1000 + Math.random() * 9000).toString(),
                status: (emailIsAdmin || !WHITELIST_ENABLED) ? 'approved' : 'pending',
                is_admin: emailIsAdmin,
            }).select().single();
            // Another client may have created it in the meantime.
            profile = insertError ? (await read()).data : created;
        }
        if (!isActive()) return;
        setDeferredImages([]);
        if (profile?.id !== userId) throw new Error('Не удалось получить профиль');
        setUserProfile(_withAdminView(profile, emailIsAdmin));
        setNewUsername(profile.username || '');
    }, []);

    useEffect(() => {
        if (!user || DEV_BYPASS || userProfile?.id === user.id) return;
        let active = true;
        loadUserProfile(user.id, user.email, () => active).catch(() => { if (active) setStartupError(true); });
        return () => { active = false; };
    }, [user, userProfile?.id, loadUserProfile]);

    const updateUsername = useCallback(async () => {
        const username = newUsername.trim();
        if (!user || !username) return false;
        const { error } = await supabase.from('profiles').update({ username }).eq('id', user.id).select('id');
        if (error) return false;
        setUserProfile(prev => ({ ...prev, username }));
        setNewUsername(username);
        setNameEditOpen(false);
        return true;
    }, [user, newUsername]);

    // Bare legacy IDs apply to both a film and a series. The API splits them
    // on first edit and updates just the requested title, even across devices.
    const isHidden = useCallback(key => {
        const keys = userProfile?.hidden_items;
        if (!key || !Array.isArray(keys)) return false;
        const legacy = /^(?:movie|tv):(\d+)$/.exec(key)?.[1];
        return keys.some(k => String(k) === key || (legacy && String(k) === legacy));
    }, [userProfile?.hidden_items]);

    const changingVisibility = useRef(false);
    const toggleHidden = useCallback(async key => {
        if (!user || !key || changingVisibility.current) return null;
        const hidden = !isHidden(key);
        changingVisibility.current = true;
        try {
            const { data, error } = await supabase.from('profiles')
                .update({ hidden_change: { key, hidden } }).eq('id', user.id).select('hidden_items').single();
            const keys = data?.hidden_items;
            if (error || !Array.isArray(keys) || keys.includes(key) !== hidden) return null;
            setUserProfile(prev => prev?.id === user.id ? { ...prev, hidden_items: keys } : prev);
            return hidden;
        } finally {
            changingVisibility.current = false;
        }
    }, [user, isHidden]);

    const handleLogout = useCallback(() => {
        if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
        return supabase.auth.signOut();
    }, []);

    const handleProfileImage = useCallback(async (file, type) => {
        if (!user || !file || !['cover', 'avatar'].includes(type)) return false;
        const field = type + '_url';
        const image = await profileImage(file, type === 'cover' ? 1200 : 400);
        const { error, count } = await supabase.from('profiles').update({ [field]: image }).eq('id', user.id).select('id');
        if (error || count === 0) return false;
        setUserProfile(prev => prev?.id === user.id ? { ...prev, [field]: image } : prev);
        return true;
    }, [user]);

    const refreshApprovalStatus = useCallback(async () => {
        if (!user) return;
        setRefreshingStatus(true);
        try {
            const { data, error } = await supabase
                .from('profiles')
                .select('*')
                .eq('id', user.id)
                .maybeSingle();

            if (error) {
                console.warn('[HADES] Status refresh failed:', error.message);
            }

            if (data) {
                const emailIsAdmin = _isAdminEmail(user.email);
                const profile = _withAdminView(data, emailIsAdmin);
                setUserProfile(profile);
                if (profile.status === 'approved' || profile.is_admin) {
                    tg?.HapticFeedback?.notificationOccurred?.('success');
                } else if (profile.status === 'rejected') {
                    tg?.HapticFeedback?.notificationOccurred?.('error');
                }
            }
        } catch (e) { console.error('[HADES] Status refresh error:', e); }
        setRefreshingStatus(false);
    }, [user, tg]);

    return {
        tg,
        user, setUser,
        userProfile, setUserProfile, deferredImages,
        loading, setLoading, startupError,
        isAdmin, userApproved,
        nameEditOpen, setNameEditOpen,
        newUsername, setNewUsername,
        refreshingStatus,
        loadUserProfile,
        updateUsername,
        toggleHidden, isHidden,
        handleLogout,
        handleProfileImage,
        refreshApprovalStatus,
    };
}
