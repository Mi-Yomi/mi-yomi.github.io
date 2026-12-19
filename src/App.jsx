import { lazy, Suspense } from 'react';
import { useApp } from './context/AppContext.jsx';
import ErrorBoundary from './components/common/ErrorBoundary.jsx';
import Auth from './components/common/Auth.jsx';
import AppHeader from './components/layout/AppHeader.jsx';
import BottomNav from './components/layout/BottomNav.jsx';
import GlobalUi from './components/layout/GlobalUi.jsx';
import PendingScreen from './components/screens/PendingScreen.jsx';
import HomeTab from './components/views/HomeTab.jsx';
import TvTab from './components/views/TvTab.jsx';
import AnimeTab from './components/views/AnimeTab.jsx';
import MangaTab from './components/views/MangaTab.jsx';
import ProfileTab from './components/views/ProfileTab.jsx';
import FriendProfileView from './components/views/FriendProfileView.jsx';

const SearchOverlay = lazy(() => import('./components/overlays/SearchOverlay.jsx'));
const MyListTab = lazy(() => import('./components/views/MyListTab.jsx'));
const DetailsOverlay = lazy(() => import('./components/overlays/DetailsOverlay.jsx'));
const ReviewModal = lazy(() => import('./components/overlays/ReviewModal.jsx'));
const NameEditModal = lazy(() => import('./components/overlays/NameEditModal.jsx'));
const MoodOverlay = lazy(() => import('./components/overlays/MoodOverlay.jsx'));
const NotificationsPanel = lazy(() => import('./components/overlays/NotificationsPanel.jsx'));
const CollectionAddMenu = lazy(() => import('./components/overlays/CollectionAddMenu.jsx'));
const AdminPanel = lazy(() => import('./components/overlays/AdminPanel.jsx'));
const StatusPicker = lazy(() => import('./components/overlays/StatusPicker.jsx'));
const MangaDetailsOverlay = lazy(() => import('./components/overlays/MangaDetailsOverlay.jsx'));
const MangaReader = lazy(() => import('./components/overlays/MangaReader.jsx'));

function OverlayFallback() {
    return null;
}

export default function App() {
    const {
        loading, startupError, user, userProfile, isAdmin, userApproved, tab, viewingFriend,
        contentRef, handleContentScroll, mangaTitle, mangaReaderOpen, searchOpen, detailsOpen,
        reviewOpen, nameEditOpen, moodOpen, notifOpen, addToCollectionItem, adminOpen, statusPickerItem,
    } = useApp();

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

    if (loading || (user && userProfile?.id !== user.id)) {
        return <div className="loader" role="status"><div className="loader-spin"></div><div className="loader-brand">HADES</div></div>;
    }

    if (!user) return <Auth />;

    if (userProfile && !isAdmin && !userApproved) {
        return <PendingScreen />;
    }

    return (
        <ErrorBoundary>
            <AppHeader />
            <main className="content" ref={contentRef} onScroll={handleContentScroll}>
                <Suspense fallback={<div className="loader" role="status">Загрузка…</div>}>
                    {searchOpen ? <SearchOverlay /> : <>
                        {tab === 'home' && <HomeTab />}
                        {tab === 'tv' && <TvTab />}
                        {tab === 'list' && <MyListTab />}
                        {tab === 'anime' && <AnimeTab />}
                        {tab === 'manga' && <MangaTab />}
                        {tab === 'profile' && !viewingFriend && <ProfileTab />}
                        {viewingFriend && <FriendProfileView />}
                    </>}
                </Suspense>
            </main>
            <BottomNav />
            <GlobalUi />
            <Suspense fallback={<OverlayFallback />}>
                {detailsOpen && <DetailsOverlay />}
                {reviewOpen && <ReviewModal />}
                {nameEditOpen && <NameEditModal />}
                {moodOpen && <MoodOverlay />}
                {notifOpen && <NotificationsPanel />}
                {addToCollectionItem && <CollectionAddMenu />}
                {adminOpen && isAdmin && <AdminPanel />}
                {statusPickerItem && <StatusPicker />}
                {mangaTitle && <MangaDetailsOverlay />}
                {mangaReaderOpen && <MangaReader />}
            </Suspense>
        </ErrorBoundary>
    );
}
