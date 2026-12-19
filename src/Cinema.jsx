import { lazy, Suspense } from 'react';
import { appContext as AppContext } from './context/AppContext.jsx';
import useAppController from './hooks/useAppController.js';
import './styles/index.css';
import AppHeader from './components/layout/AppHeader.jsx';
import BottomNav from './components/layout/BottomNav.jsx';
import GlobalUi from './components/layout/GlobalUi.jsx';
import HomeTab from './components/views/HomeTab.jsx';
import TvTab from './components/views/TvTab.jsx';
import AnimeTab from './components/views/AnimeTab.jsx';
import MangaTab from './components/views/MangaTab.jsx';
import ProfileTab from './components/views/ProfileTab.jsx';
import FriendProfileView from './components/views/FriendProfileView.jsx';
import StatusPicker from './components/overlays/StatusPicker.jsx';
import ReviewModal from './components/overlays/ReviewModal.jsx';
import CollectionAddMenu from './components/overlays/CollectionAddMenu.jsx';

const SearchOverlay = lazy(() => import('./components/overlays/SearchOverlay.jsx'));
const MyListTab = lazy(() => import('./components/views/MyListTab.jsx'));
const DetailsOverlay = lazy(() => import('./components/overlays/DetailsOverlay.jsx'));
const NameEditModal = lazy(() => import('./components/overlays/NameEditModal.jsx'));
const MoodOverlay = lazy(() => import('./components/overlays/MoodOverlay.jsx'));
const NotificationsPanel = lazy(() => import('./components/overlays/NotificationsPanel.jsx'));
const AdminPanel = lazy(() => import('./components/overlays/AdminPanel.jsx'));
const MangaDetailsOverlay = lazy(() => import('./components/overlays/MangaDetailsOverlay.jsx'));
const MangaReader = lazy(() => import('./components/overlays/MangaReader.jsx'));

function OverlayFallback() {
    return <div className="overlay-loading" role="status">
        <span className="loader-spin" aria-hidden="true" />
        <span className="sr-only">Загрузка…</span>
    </div>;
}

export default function Cinema({ auth, tab, setTab }) {
    const app = useAppController(auth, tab, setTab);
    const {
        isAdmin, viewingFriend,
        showScrollTop, scrollToTop, toasts,
        contentRef, handleContentScroll, mangaTitle, mangaReaderOpen, searchOpen, detailsOpen,
        reviewOpen, nameEditOpen, moodOpen, notifOpen, addToCollectionItem, adminOpen, statusPickerItem,
    } = app;

    return (
        <AppContext.Provider value={app}>
            <AppHeader />
            <main className="content" inert={detailsOpen || mangaTitle || mangaReaderOpen ? '' : undefined} ref={contentRef} onScroll={handleContentScroll}>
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
            <GlobalUi showScrollTop={showScrollTop && !detailsOpen && !mangaTitle && !mangaReaderOpen}
                scrollToTop={scrollToTop} toasts={!notifOpen && !adminOpen ? toasts : null} />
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
            </Suspense>
            <Suspense fallback={<OverlayFallback />}>
                {mangaReaderOpen && <MangaReader />}
            </Suspense>
        </AppContext.Provider>
    );
}
