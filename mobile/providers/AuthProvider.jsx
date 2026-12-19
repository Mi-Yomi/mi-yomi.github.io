import { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Alert } from 'react-native';
import { supabase } from '../lib/supabase';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
    const [user, setUser] = useState(null);
    const [userProfile, setUserProfile] = useState(null);
    const [loading, setLoading] = useState(true);
    const [sessionError, setSessionError] = useState(false);
    const version = useRef(0);
    const nextVersion = useCallback(() => ++version.current, []);

    const isAdmin = userProfile?.is_admin === true;
    const userApproved = Boolean(user && userProfile?.id === user.id &&
        (isAdmin || !userProfile.status || userProfile.status === 'approved'));

    const loadProfile = useCallback(async (userId) => {
        const current = version.current;
        const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).single();
        if (current !== version.current) return;
        if (error || data?.id !== userId) {
            setSessionError(true);
        } else {
            setSessionError(false);
            setUserProfile(data);
        }
    }, []);

    const applySession = useCallback(async (session) => {
        const current = nextVersion();
        const account = session?.user;
        const profile = account && session.profile?.id === account.id ? session.profile : null;
        setSessionError(false);
        setUser(account || null);
        setUserProfile(profile);
        if (account && !profile) {
            setLoading(true);
            await loadProfile(account.id);
            if (current !== version.current) return;
        }
        setLoading(false);
        if (profile && session.deferred_images?.length) {
            const { data } = await supabase.from('profiles').select('id,avatar_url,cover_url').eq('id', account.id).single();
            if (current !== version.current || data?.id !== account.id) return;
            setUserProfile(prev => prev && { ...prev, avatar_url: data.avatar_url, cover_url: data.cover_url });
        }
    }, [loadProfile, nextVersion]);

    const restoreSession = useCallback(async () => {
        const current = nextVersion();
        setLoading(true);
        const { data, error } = await supabase.auth.getSession();
        if (current !== version.current) return;
        if (error) {
            setSessionError(true);
            setLoading(false);
        } else {
            await applySession(data.session);
        }
    }, [applySession, nextVersion]);

    useEffect(() => {
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => applySession(session));
        restoreSession();
        return () => {
            nextVersion();
            subscription.unsubscribe();
        };
    }, [applySession, restoreSession, nextVersion]);

    const logout = useCallback(() => supabase.auth.signOut(), []);

    const updateUsername = useCallback(async (username) => {
        const name = username?.trim();
        if (!user || !name) return false;
        const { error, count } = await supabase.from('profiles').update({ username: name }).eq('id', user.id);
        if (error || count === 0) {
            Alert.alert('Не удалось изменить имя', 'Попробуйте ещё раз.');
            return false;
        }
        setUserProfile(prev => prev?.id === user.id ? { ...prev, username: name } : prev);
        return true;
    }, [user]);

    const value = useMemo(() => ({
        user, userProfile, loading, sessionError, restoreSession, isAdmin, userApproved, logout, loadProfile, updateUsername,
    }), [user, userProfile, loading, sessionError, restoreSession, isAdmin, userApproved, logout, loadProfile, updateUsername]);

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
    const ctx = useContext(AuthContext);
    if (!ctx) throw new Error('useAuth must be inside AuthProvider');
    return ctx;
}
