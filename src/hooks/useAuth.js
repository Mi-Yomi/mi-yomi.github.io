import { useCallback, useEffect, useMemo, useState } from 'react';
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

    /**
     * Toggle whether an item is hidden from friends. `key` is `String(item_id)` for
     * movies/series or `m:{slug}` for manga. Persisted in profiles.hidden_items;
     * friends' profile views filter their visible items against this list.
     * Returns the new hidden state (true = now hidden).
     */
    const toggleHidden = useCallback(async (key) => {
        if (!user || !key) return false;
        const cur = Array.isArray(userProfile?.hidden_items) ? userProfile.hidden_items : [];
        const willHide = !cur.includes(key);
        const next = willHide ? [...cur, key] : cur.filter(k => k !== key);
        const { error } = await supabase.from('profiles').update({ hidden_items: next }).eq('id', user.id).select('id');
        if (error) return null;
        setUserProfile(prev => ({ ...prev, hidden_items: next }));
        return willHide;
    }, [user, userProfile]);

    const isHidden = useCallback((key) => (userProfile?.hidden_items || []).includes(key), [userProfile]);

    const handleLogout = useCallback(async () => {
        await supabase.auth.signOut();
        setUser(null);
        setUserProfile(null);
    }, []);

    const handleProfileImage = useCallback(async (e, type) => {
        const file = e.target.files?.[0];
        if (!file || !user) return;
        const maxSize = 512 * 1024;
        let uploadFile = file;
        if (file.size > maxSize && ['image/jpeg', 'image/png'].includes(file.type)) {
            try {
                const bitmap = await createImageBitmap(file);
                const maxDim = type === 'cover' ? 1200 : 400;
                const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
                const canvas = new OffscreenCanvas(bitmap.width * scale, bitmap.height * scale);
                const ctx = canvas.getContext('2d');
                ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
                if (blob.size < file.size) uploadFile = new File([blob], `${type}.webp`, { type: blob.type });
            } catch {}
        }
        const path = `${user.id}/${type}_${Date.now()}`;
        const { error: uploadError } = await supabase.storage
            .from('avatars')
            .upload(path, uploadFile, { upsert: true, contentType: uploadFile.type });
        if (uploadError) {
            const base64 = await toBase64(uploadFile);
            setUserProfile(prev => ({ ...prev, [`${type}_url`]: base64 }));
            await supabase.from('profiles').update({ [`${type}_url`]: base64 }).eq('id', user.id).select('id');
            return;
        }
        const { data: urlData } = supabase.storage.from('avatars').getPublicUrl(path);
        const publicUrl = urlData?.publicUrl;
        if (publicUrl) {
            setUserProfile(prev => ({ ...prev, [`${type}_url`]: publicUrl }));
            await supabase.from('profiles').update({ [`${type}_url`]: publicUrl }).eq('id', user.id).select('id');
        }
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
