import ReviewPoster from '../common/ReviewPoster.jsx';
import UserAvatar from '../common/UserAvatar.jsx';
import { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { savedTitle } from '../../lib/utils.js';
import { I } from '../../lib/icons.jsx';
import Card from '../common/Card.jsx';
import ProfileHeader from './ProfileHeader.jsx';
import StatsSection from './StatsSection.jsx';
import SettingsSection from './SettingsSection.jsx';
import MangaProfileSection from './MangaProfileSection.jsx';
import CollectionModal from '../overlays/CollectionModal.jsx';
import { LIBRARY_STATUSES } from '../../lib/libraryStatuses.js';

export default function ProfileTab() {
  const [editor, setEditor] = useState(null);
  const [favoriteLimit, setFavoriteLimit] = useState(30);
  const [libFilter, setLibFilter] = useState('all');
  const {
    favorites, history, reviews, collections, friendRequests, favCount, histCount, revCount, loadMore, loadingMore,
    profileTab, setProfileTab, tg, profileCompletion, userProfile, deferredImages,
    librarySort, setLibrarySort, sortItems, openDetails,
    toggleFavorite, IMG,
    saveCollection, deleteCollection,
    friendSearch, setFriendSearch, searchUser, searchResult,
    sendFriendRequest, loadFriendProfile, acceptFriend, declineFriend, friends,
    libraryByStatus, libraryCounts, setStatusPickerItem,
    mangaEnabled, mangaChaptersRead,
  } = useApp();

  const totalLibCount = useMemo(() =>
    Object.values(libraryCounts).reduce((a, b) => a + b, 0),
  [libraryCounts]);

  const libraryItems = useMemo(() => {
    if (libFilter === 'all') {
      return LIBRARY_STATUSES.flatMap(s => (libraryByStatus[s.id] || []).map(item => ({ ...item, _status: s })));
    }
    const status = LIBRARY_STATUSES.find(s => s.id === libFilter);
    return (libraryByStatus[libFilter] || []).map(item => ({ ...item, _status: status }));
  }, [libFilter, libraryByStatus]);

  const TABS = [
    { id: 'library', label: 'Библиотека', icon: I.bookOpen, count: totalLibCount },
    { id: 'favorites', label: 'Избранное', icon: I.heartFilled },
    { id: 'history', label: 'История', icon: I.clock },
    { id: 'reviews', label: 'Отзывы', icon: I.penTool },
    { id: 'collections', label: 'Коллекции', icon: I.folder, count: collections.length },
    ...(mangaEnabled ? [{ id: 'manga', label: 'Манга', icon: I.bookOpen, count: mangaChaptersRead || undefined }] : []),
    { id: 'stats', label: 'Стата', icon: I.barChart },
    // Incoming requests live inside the friends tab; the badge surfaces them here.
    { id: 'friends', label: 'Друзья', icon: I.users, count: friendRequests.length },
    { id: 'settings', label: null, icon: I.settings },
  ];

  return (
    <div className="tab-content">
        <ProfileHeader />

        {profileCompletion < 100 && (
            <div className="profile-completion">
                <div className="profile-completion-header">
                    <div className="profile-completion-title">Заполненность профиля</div>
                    <div className="profile-completion-pct">{profileCompletion}%</div>
                </div>
                <div className="profile-completion-bar"><div className="profile-completion-fill" style={{width:`${profileCompletion}%`}}></div></div>
                <div className="profile-completion-hint">
                    {!userProfile?.avatar_url && !deferredImages.includes('avatar_url') ? 'Добавьте аватар' : !userProfile?.cover_url && !deferredImages.includes('cover_url') ? 'Добавьте обложку' : favorites.length === 0 ? 'Добавьте фильм в избранное' : reviews.length === 0 ? 'Оставьте отзыв' : 'Добавьте друзей'}
                </div>
            </div>
        )}

        <div className="profile-tabs">
            {TABS.map(t => (
                <button key={t.id} aria-label={t.id === 'settings' ? 'Настройки' : undefined} className={`library-tab ${profileTab === t.id ? 'active' : ''}`} onClick={() => { setProfileTab(t.id); tg?.HapticFeedback?.impactOccurred?.('light'); }}>
                    <span className="tab-icon">{t.icon}</span>
                    {t.label && <span className="tab-label">{t.label}</span>}
                    {t.count > 0 && <span className="watchlist-badge">{t.count}</span>}
                </button>
            ))}
        </div>

        <div style={{ padding: '0 16px' }}>
            {/* Library tab with sub-filters */}
            {profileTab === 'library' && (
                <div>
                    <div className="library-sub-filter">
                        <button className={`library-sub-btn ${libFilter === 'all' ? 'active' : ''}`} onClick={() => setLibFilter('all')}>
                            Все {totalLibCount > 0 && <span className="watchlist-badge">{totalLibCount}</span>}
                        </button>
                        {LIBRARY_STATUSES.map(s => (
                            <button key={s.id} className={`library-sub-btn ${libFilter === s.id ? 'active' : ''}`}
                                style={libFilter === s.id ? { borderColor: s.color, color: s.color } : undefined}
                                onClick={() => setLibFilter(s.id)}>
                                <span className="tab-icon">{I[s.icon]}</span> {s.label}
                                {libraryCounts[s.id] > 0 && <span className="watchlist-badge">{libraryCounts[s.id]}</span>}
                            </button>
                        ))}
                    </div>

                    <div className="library-sort">
                        {[{id:'date',label:'По дате'},{id:'rating',label:'По рейтингу'},{id:'title',label:'По имени'}].map(s => (
                            <button key={s.id} className={`library-sort-btn ${librarySort === s.id ? 'active' : ''}`} onClick={() => setLibrarySort(s.id)}>{s.label}</button>
                        ))}
                    </div>

                    {libraryItems.length > 0 ? (
                        <div className="library-grid">
                            {sortItems(libraryItems, librarySort).map(item => (
                                <div key={item.media_type + ":" + item.item_id} style={{ position: 'relative' }}>
                                    <Card item={{ ...item, id: item.item_id }} onSelect={openDetails} type={item.media_type} />
                                    <button
                                        className="library-status-badge" aria-haspopup="dialog"
                                        aria-label={`Изменить статус «${item.title}» • ${item._status.label}`}
                                        style={{ background: item._status.color }}
                                        onClick={(e) => { e.stopPropagation(); setStatusPickerItem({ ...item, id: item.item_id }); }}
                                    >
                                        <span className="tab-icon" style={{ color: 'white' }}>{I[item._status.icon]}</span>
                                        <span className="status-flag-label">{item._status.shortLabel || item._status.label.slice(0, 5)}</span>
                                    </button>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="library-empty">
                            <div className="library-empty-icon">{I.bookOpen}</div>
                            <div className="library-empty-text">Список пуст</div>
                            <div className="library-empty-hint">Откройте фильм и выберите статус</div>
                        </div>
                    )}
                </div>
            )}

            {/* Favorites & History with sorting */}
            {['favorites', 'history'].includes(profileTab) && (
                <div className="library-sort">
                    {[{id:'date',label:'По дате'},{id:'rating',label:'По рейтингу'},{id:'title',label:'По имени'}].map(s => (
                        <button key={s.id} className={`library-sort-btn ${librarySort === s.id ? 'active' : ''}`} onClick={() => setLibrarySort(s.id)}>{s.label}</button>
                    ))}
                </div>
            )}

            {profileTab === 'favorites' && (favorites.length > 0 ? <div className="library-grid">{sortItems(favorites, librarySort).slice(0, favoriteLimit).map(f => <Card key={f.media_type + ':' + f.item_id} item={{...f, id: f.item_id}} onSelect={openDetails} onFav={toggleFavorite} isFav={true} type={f.media_type} />)}</div> : <div className="library-empty"><div className="library-empty-icon">{I.heart}</div><div className="library-empty-text">Пока ничего не добавлено</div><div className="library-empty-hint">Нажмите на сердце на любом фильме</div></div>)}
            {profileTab === 'history' && (history.length > 0 ? <div className="library-grid">{sortItems(history, librarySort).map(h => <Card key={h.media_type + ':' + h.item_id} item={{...h, id: h.item_id}} onSelect={openDetails} onFav={toggleFavorite} isFav={!!savedTitle(favorites, { id: h.item_id }, h.media_type)} type={h.media_type} />)}</div> : <div className="library-empty"><div className="library-empty-icon">{I.clock}</div><div className="library-empty-text">История пуста</div><div className="library-empty-hint">Начните смотреть — всё появится здесь</div></div>)}

            {profileTab === 'reviews' && (reviews.length > 0 ? reviews.map(r => {
                const rCls = r.rating >= 7 ? 'high' : r.rating >= 5 ? 'mid' : 'low';
                return (
                    <div key={r.id || r.movie_id} className="friend-review-card">
                        <div className="friend-review-top">
                            <button className="card-open" aria-label={'Открыть ' + r.title} onClick={() => openDetails({ id: r.movie_id }, r.media_type || 'movie')} />
                            <ReviewPoster review={r} favorites={favorites} history={history} />
                            <div className="friend-review-info">
                                <div className="friend-review-title">{r.title}</div>
                                <div className="friend-review-year">{r.media_type === 'tv' ? 'Сериал' : 'Фильм'}</div>
                                <div className="friend-review-rating-wrap"><div className={`friend-review-rating ${rCls}`}>{I.star} {r.rating}/10</div></div>
                            </div>
                        </div>
                        <div className="friend-review-body">{r.content}</div>
                        {r.created_at && <div style={{padding:'0 16px 8px',fontSize:10,color:'var(--text-muted)'}}>{new Date(r.created_at).toLocaleDateString('ru-RU', {day:'numeric',month:'long',year:'numeric'})}</div>}
                        <button className="friend-review-action" onClick={() => openDetails({ id: r.movie_id }, r.media_type || 'movie')}>{I.play} {r.media_type === 'tv' ? 'Открыть сериал' : 'Открыть фильм'}</button>
                    </div>
                );
            }) : <div className="library-empty"><div className="library-empty-icon">{I.penTool}</div><div className="library-empty-text">Нет отзывов</div><div className="library-empty-hint">Откройте фильм и оставьте отзыв</div></div>)}

            {profileTab === 'collections' && (
                <div>
                    <button className="collection-create-btn" onClick={() => setEditor({})}>{I.plus} Создать коллекцию</button>
                    {collections.length > 0 ? collections.map(col => (
                        <div key={col.id} className="collection-card">
                            <div className="collection-card-head"><div className="collection-card-title">{col.title}</div><div className="collection-card-count">{(col.items || []).length} шт.</div></div>
                            <div className="collection-card-posters">
                                {(col.items || []).map(item => (
                                    <button className="collection-open" key={(item.media_type || 'movie') + ':' + item.id}
                                        aria-label={'Открыть ' + (item.title || item.name || 'карточку')}
                                        onClick={() => openDetails(item, item.media_type || 'movie')}>
                                        {item.poster_path
                                            ? <img className="collection-card-poster" src={`${IMG}${item.poster_path}`} loading="lazy" alt="" />
                                            : <span className="collection-card-poster-ph">{item.title || item.name}</span>}
                                    </button>
                                ))}
                            </div>
                            <div style={{display:'flex',gap:6,marginTop:10}}>
                                <button style={{flex:1,padding:'8px',borderRadius:8,background:'var(--surface-2)',border:'1px solid var(--border)',color:'var(--text)',fontSize:11,fontWeight:700,cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:4}} onClick={() => setEditor({ list: col })}><span className="tab-icon">{I.edit}</span> Изменить</button>
                                <button style={{padding:'8px 12px',borderRadius:8,background:'rgba(229,9,20,0.1)',border:'1px solid rgba(229,9,20,0.2)',color:'var(--accent)',fontSize:11,fontWeight:700,cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center'}} aria-label={'Удалить коллекцию ' + col.title} onClick={() => deleteCollection(col.id)}><span className="tab-icon">{I.trash}</span></button>
                            </div>
                        </div>
                    )) : <div className="library-empty"><div className="library-empty-icon">{I.folder}</div><div className="library-empty-text">Нет коллекций</div><div className="library-empty-hint">Создайте свою первую коллекцию</div></div>}
                </div>
            )}

            {profileTab === 'manga' && <MangaProfileSection />}

            {profileTab === 'stats' && <StatsSection />}

            {profileTab === 'friends' && (
                <div className="friends-view">
                    <div className="friends-search">
                        <span className="friends-search-icon">{I.userPlus}</span>
                        <input className="friends-search-input" placeholder="Добавить друга — Ник#Тег" value={friendSearch} onChange={e => setFriendSearch(e.target.value)} onKeyDown={e => e.key === 'Enter' && searchUser()} />
                        <button className="friends-search-btn" onClick={searchUser}>Найти</button>
                    </div>
                    {searchResult && searchResult !== 'not_found' && (
                        <div className="friend-card found">
                            <UserAvatar profile={searchResult} className="friend-avatar" />
                            <div className="friend-info"><div className="friend-name">{searchResult.username}</div><div className="friend-tag">#{searchResult.tag}</div></div>
                            <button className="friend-btn accept" onClick={() => sendFriendRequest(searchResult.id)}>{I.userPlus} Добавить</button>
                        </div>
                    )}
                    {searchResult === 'not_found' && <div className="friends-notfound">{I.search} Пользователь не найден</div>}

                    {friendRequests.length > 0 && (
                        <>
                            <div className="friends-heading">{I.inbox} Заявки <span className="watchlist-badge">{friendRequests.length}</span></div>
                            <div className="friends-grid">
                                {friendRequests.map(req => (
                                    <div key={req.requestId} className="friend-card request">
                                        <UserAvatar profile={req} className="friend-avatar" />
                                        <div className="friend-info"><div className="friend-name">{req.username}</div><div className="friend-tag">хочет дружить</div></div>
                                        <div className="friend-actions">
                                            <button className="friend-btn accept icon" onClick={() => acceptFriend(req.requestId)} aria-label="Принять заявку">{I.check}</button>
                                            <button className="friend-btn decline icon" onClick={() => declineFriend(req.requestId)} aria-label="Отклонить заявку">{I.x}</button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </>
                    )}

                    {friends.length > 0 ? (
                        <>
                            <div className="friends-heading">{I.users} Мои друзья <span className="watchlist-badge">{friends.length}</span></div>
                            <div className="friends-grid">
                                {friends.map(f => (
                                    <button type="button" key={f.id} className="friend-card" onClick={() => loadFriendProfile(f)}>
                                        <UserAvatar profile={f} className="friend-avatar" />
                                        <span className="friend-info"><span className="friend-name">{f.username}</span><span className="friend-tag">#{f.tag}</span></span>
                                        <span className="friend-chevron">{I.back}</span>
                                    </button>
                                ))}
                            </div>
                        </>
                    ) : (
                        <div className="library-empty"><div className="library-empty-icon">{I.users}</div><div className="library-empty-text">Пока нет друзей</div><div className="library-empty-hint">Найдите по Ник#Тег выше</div></div>
                    )}
                </div>
            )}

            {((profileTab === 'favorites' && favoriteLimit < favCount) ||
              (profileTab === 'history' && history.length < histCount) ||
              (profileTab === 'reviews' && reviews.length < revCount)) && (
                <button className="library-sort-btn profile-more" disabled={loadingMore} onClick={() => profileTab === 'favorites' ? setFavoriteLimit(n => n + 30) : loadMore(profileTab)}>
                    {loadingMore ? 'Загрузка…' : 'Показать ещё'}
                </button>
            )}
            {profileTab === 'settings' && <SettingsSection />}
        </div>
        {editor && <CollectionModal list={editor.list} onClose={() => setEditor(null)}
            onSave={async title => {
                const saved = await saveCollection(title, editor.list?.items || [], editor.list?.id ?? null);
                if (saved) setEditor(null);
                return saved;
            }} />}
    </div>
  );
}
