import { lazy, Suspense, useEffect, useState } from 'react';
import Auth from './components/common/Auth.jsx';
import PendingScreen from './components/screens/PendingScreen.jsx';
import useAuth from './hooks/useAuth.js';
import { hasSavedSession } from './lib/api/supabase.js';

// Returning users fetch the catalog UI in parallel with session verification.
// First-time visitors start the download when they interact with the login form.
const loadCinema = () => import('./Cinema.jsx');
const Cinema = lazy(loadCinema);
const prepare = () => { loadCinema().catch(() => { /* Retry on render via Suspense. */ }); };
if (hasSavedSession()) prepare();

function Loading() {
    return <div className="loader" role="status"><div className="loader-spin"></div><div className="loader-brand">HADES</div></div>;
}

export default function App() {
    const [tab, setTab] = useState('home');
    const auth = useAuth(tab);
    const { user, userProfile, userApproved, loading, startupError } = auth;
    useEffect(() => {
        if (!user) setTab('home');
    }, [user]);

    if (startupError) {
        return (
            <main className="auth-container">
                <p role="alert">Не удалось загрузить аккаунт. Проверьте соединение.</p>
                <div className="auth-form">
                    <button className="auth-btn" onClick={() => window.location.reload()}>Повторить</button>
                </div>
            </main>
        );
    }

    if (loading || (user && userProfile?.id !== user.id)) return <Loading />;
    if (!user) return <Auth onPrepare={prepare} />;
    if (!userApproved) return <PendingScreen auth={auth} />;

    return (
        <Suspense fallback={<Loading />}>
            <Cinema key={user.id} auth={auth} tab={tab} setTab={setTab} />
        </Suspense>
    );
}
