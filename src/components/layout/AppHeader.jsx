import { useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import Navigation from './BottomNav.jsx';
import { I } from '../../lib/icons.jsx';

export default function AppHeader() {
    const {
        tab, goTab, userProfile, query, setQuery, searchOpen, setSearchOpen, detailsOpen,
        viewingFriend, setNotifOpen, unreadNotifCount, friendRequests, mangaTitle, notifOpen, adminOpen,
    } = useApp();
    const header = useRef(null);
    const input = useRef(null);
    const hidden = detailsOpen || mangaTitle || viewingFriend;

    useEffect(() => {
        const content = document.querySelector('.content');
        const onScroll = () => header.current?.classList.toggle('scrolled', Math.max(content?.scrollTop || 0, window.scrollY) > 20);
        content?.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('scroll', onScroll, { passive: true });
        onScroll();
        return () => {
            content?.removeEventListener('scroll', onScroll);
            window.removeEventListener('scroll', onScroll);
        };
    }, []);

    useEffect(() => {
        if (hidden || mangaTitle || notifOpen || adminOpen) return;
        const shortcut = e => {
            if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select, [contenteditable], dialog')) return;
            e.preventDefault();
            input.current?.focus();
            setSearchOpen(true);
        };
        document.addEventListener('keydown', shortcut);
        return () => document.removeEventListener('keydown', shortcut);
    }, [hidden, mangaTitle, notifOpen, adminOpen, setSearchOpen]);

    const onSearchKey = e => {
        if (e.key === 'Escape') {
            e.preventDefault();
            input.current.blur();
        } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
            e.preventDefault();
            setSearchOpen(true);
            const first = document.querySelector('.catalog-search .tile-open') || document.querySelector('.catalog-search button');
            first?.focus();
        }
    };
    return (
        <header ref={header} inert={hidden ? '' : undefined}
            className={`header ${hidden ? 'hidden' : ''} ${searchOpen ? 'searching' : ''} ${tab === 'list' || tab === 'profile' ? 'solid' : ''}`}>
            {searchOpen && <button className="header-back" aria-label="Назад" onClick={() => setSearchOpen(false)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 12H4m7-7-7 7 7 7" /></svg>
            </button>}
            <button className="brand-home" onClick={() => goTab('home')} aria-label="HADES Cinema">HADES</button>
            <Navigation desktop />
            <div className="header-actions">
                <button className="notif-bell" onClick={() => setNotifOpen(true)} aria-label="Уведомления">
                    {I.bell}
                    {unreadNotifCount > 0 && <span className="notif-dot" aria-label={`${unreadNotifCount} непрочитанных`}></span>}
                </button>
                <div role="search" className="header-search">
                    {I.search}
                    <input ref={input} type="search" className="search-input" placeholder="Поиск" aria-label="Поиск"
                        autoComplete="off" value={query} onClick={() => setSearchOpen(true)}
                        onFocus={() => { if (window.innerWidth < 900) setSearchOpen(true); }}
                        onKeyDown={onSearchKey}
                        onChange={e => { setSearchOpen(true); setQuery(e.target.value); }} />
                    {searchOpen && <button aria-label="Очистить поиск" onClick={() => {
                        setQuery('');
                        input.current.focus();
                    }}>{I.x}</button>}
                </div>
                <button className="header-avatar" onClick={() => goTab('profile')}
                    aria-label={friendRequests.length ? `Профиль, заявок в друзья: ${friendRequests.length}` : 'Профиль'}
                    data-initial={userProfile?.avatar_url ? undefined : (userProfile?.username?.[0]?.toUpperCase() || 'U')}
                    aria-current={!searchOpen && tab === 'profile' ? 'page' : undefined}>
                    {userProfile?.avatar_url && <img src={userProfile.avatar_url} alt="" />}
                    {friendRequests.length > 0 && <span className="nav-badge" aria-hidden="true">{friendRequests.length}</span>}
                </button>
            </div>
        </header>
    );
}
