import UserAvatar from '../common/UserAvatar.jsx';
import useReviewThread from '../../hooks/useReviewThread.js';
import { STATUS_MAP } from '../../lib/libraryStatuses.js';
import { savedTitle } from '../../lib/utils.js';
import { useEffect, useRef, useState } from 'react';
import Card from '../common/Card.jsx';
import { useApp } from '../../context/AppContext.jsx';
import { I } from '../../lib/icons.jsx';
import InlinePlayer from '../views/InlinePlayer.jsx';
import AnixartComments from '../views/AnixartComments.jsx';

// One review card: author, rating, text, like/dislike with counts, own
// edit/delete, and an expandable flat comment thread with per-comment likes.
function ReviewCard({ c }) {
    const {
        user, setMovieComments,
        setReviewEditing, setReviewRating, setReviewText, setReviewOpen,
        deleteReview,
    } = useApp();
    const [threadOpen, setThreadOpen] = useState(false);
    const { thread, threadError, pending, draft, setDraft, load, send, remove, react, like } = useReviewThread(c);
    const isMine = user && c.user_id === user.id;
    const commentCount = thread ? thread.length : (c.review_comments?.[0]?.count || 0);
    const rCls = c.rating >= 7 ? 'high' : c.rating >= 5 ? 'mid' : 'low';

    const onToggleThread = () => {
        setThreadOpen(!threadOpen);
        if (!threadOpen && !thread) load();
    };
    const onEdit = () => {
        setReviewEditing(c);
        setReviewRating(c.rating || 7);
        setReviewText(c.content || '');
        setReviewOpen(true);
    };
    const onDelete = async () => {
        if (!confirm('Удалить ваш отзыв?')) return;
        if (await deleteReview(c.id)) setMovieComments(prev => prev.filter(x => x.id !== c.id));
    };

    return (
        <div className="comment-card">
            <div className="comment-header">
                <UserAvatar profile={c.profiles} className="comment-avatar" />
                <div>
                    <div className="comment-author">{c.profiles?.username || 'Аноним'} <span className="comment-tag">#{c.profiles?.tag}</span></div>
                    <div className="comment-date">{c.created_at ? new Date(c.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) : ''}</div>
                </div>
                <div className={`comment-rating-badge ${rCls}`}>{I.star} {c.rating}</div>
            </div>
            <div className="comment-text">{c.content}</div>
            <div className="reaction-row">
                <button className={`reaction-btn ${c.my_reaction === 'like' ? 'liked' : ''}`} disabled={pending} onClick={() => react('like')} aria-label="Нравится" aria-pressed={c.my_reaction === 'like'}>{I.thumbsUp} {c.likes_count > 0 ? c.likes_count : ''}</button>
                <button className={`reaction-btn ${c.my_reaction === 'dislike' ? 'disliked' : ''}`} disabled={pending} onClick={() => react('dislike')} aria-label="Не нравится" aria-pressed={c.my_reaction === 'dislike'}>{I.thumbsDown}</button>
                <button className={`reaction-btn ${threadOpen ? 'open' : ''}`} onClick={onToggleThread} aria-label="Комментарии" aria-expanded={threadOpen}>{I.msg} {commentCount > 0 ? commentCount : ''}</button>
                {isMine && (
                    <span className="rev-own-actions">
                        <button className="reaction-btn" onClick={onEdit} aria-label="Изменить отзыв">{I.edit}</button>
                        <button className="reaction-btn danger" onClick={onDelete} aria-label="Удалить отзыв">{I.trash}</button>
                    </span>
                )}
            </div>

            {threadOpen && (
                <div className="rev-thread">
                    {threadError ? (
                        <div role="alert" className="rev-thread-note">Комментарии не загрузились. <button onClick={load}>Повторить</button></div>
                    ) : !thread ? (
                        <div className="rev-thread-note">Загрузка…</div>
                    ) : !thread.length ? (
                        <div className="rev-thread-note">Комментариев пока нет — будьте первым</div>
                    ) : (
                        thread.map(cm => (
                            <div key={cm.id} className="rev-comment">
                                <UserAvatar profile={cm.profiles} className="rev-comment-avatar" />
                                <div className="rev-comment-bubble">
                                    <div className="rev-comment-head">
                                        <span className="rev-comment-user">{cm.profiles?.username || 'Аноним'}</span>
                                        <span className="rev-comment-date">{cm.created_at ? new Date(cm.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : ''}</span>
                                    </div>
                                    <div className="rev-comment-text">{cm.content}</div>
                                </div>
                                <div className="rev-comment-side">
                                    <button className={`rev-comment-like ${cm.my_reaction === 'like' ? 'liked' : ''}`} disabled={pending} aria-pressed={cm.my_reaction === 'like'} onClick={() => like(cm)} aria-label="Нравится">
                                        {I.thumbsUp}{cm.likes_count > 0 && <span>{cm.likes_count}</span>}
                                    </button>
                                    {user && cm.user_id === user.id && (
                                        <button className="rev-comment-del" disabled={pending} onClick={() => remove(cm.id)} aria-label="Удалить комментарий">{I.trash}</button>
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                    <div className="rev-input-row">
                        <input
                            className="rev-input" aria-label="Комментарий" value={draft} disabled={pending} maxLength={500} placeholder="Написать комментарий…"
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(); }}
                        />
                        <button className="rev-send" onClick={send} disabled={pending || !thread || !draft.trim()} aria-label="Отправить">{I.send}</button>
                    </div>
                </div>
            )}
        </div>
    );
}

// YouTube trailers: lite-embed pattern — a thumbnail until tapped, then an
// autoplaying youtube-nocookie iframe. Re-mounted per title via key={media.id}.
function TrailerSection({ videos }) {
    const [active, setActive] = useState(0);
    const [playing, setPlaying] = useState(false);
    if (!videos?.length) return null;
    const v = videos[Math.min(active, videos.length - 1)];
    return (
        <div className="trailer-section">
            <div className="details-section-label">{I.play} Трейлер</div>
            <div className="trailer-frame">
                {playing ? (
                    <iframe key={v.key}
                        src={`https://www.youtube-nocookie.com/embed/${v.key}?autoplay=1&rel=0`}
                        title={v.name || 'Трейлер'}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                    />
                ) : (
                    <button className="trailer-poster" onClick={() => setPlaying(true)} aria-label="Смотреть трейлер">
                        <img src={`https://i.ytimg.com/vi/${v.key}/hqdefault.jpg`} alt={v.name || 'Трейлер'} loading="lazy" />
                        <span className="trailer-play">{I.play}</span>
                    </button>
                )}
            </div>
            {videos.length > 1 && (
                <div className="trailer-thumbs">
                    {videos.map((t, i) => (
                        <button key={t.key} className={`trailer-thumb ${i === active ? 'active' : ''}`} onClick={() => setActive(i)}>
                            <img src={`https://i.ytimg.com/vi/${t.key}/mqdefault.jpg`} alt="" loading="lazy" />
                            <span>{(t.iso_639_1 || '').toUpperCase()}{t.type === 'Teaser' ? ' · тизер' : ''}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

export default function DetailsOverlay() {
  const {
    detailsOpen,
    detailsError, retryDetails, commentsStatus, retryComments,
    media,
    BACKDROP,
    goBackFromDetails,
    isAnimeContent,
    tg,
    favorites,
    toggleFavorite,
    ratingColor,
    pluralize,
    movieComments,
    setReviewOpen,
    watchlist,
    toggleWatchlist,
    setAddToCollectionItem,
    overviewExpanded,
    setOverviewExpanded,
    recommendations,
    videos,
    openDetails,
    IMG,
    showToast,
    getItemStatus, setStatusPickerItem,
    isHidden, toggleHidden,
  } = useApp();

  // Always start a freshly-opened title at the top (the overlay scrolls internally,
  // so without this it would keep the previous title's scroll position).
  const status = media && STATUS_MAP[getItemStatus(media.id, media.media_type)];
  const visibilityKey = media && (media.media_type || 'movie') + ':' + media.id;
  const hidden = isHidden?.(visibilityKey);
  const overlayRef = useRef(null);
  useEffect(() => {
    if (detailsOpen && overlayRef.current) {
        overlayRef.current.scrollTop = 0;
        overlayRef.current.querySelector('.details-back')?.focus({ preventScroll: true });
    }
  }, [media?.id, media?.media_type, detailsOpen]);

  return (
    // inert: the closed overlay is only translated off-screen, so without it the
    // hidden screen stays reachable for Tab focus and screen readers.
    <div ref={overlayRef} role="region" aria-label="О произведении" className={`overlay ${detailsOpen ? 'open' : ''}`} inert={detailsOpen ? undefined : ''}>
        {!media && (
            <div className="details-backdrop">
                <button className="details-back" onClick={goBackFromDetails} aria-label="Назад">{I.back}</button>
                <div className="details-feedback" role={detailsError ? 'alert' : 'status'}>
                    {detailsError ? 'Не удалось загрузить карточку' : 'Загрузка карточки…'}
                    {detailsError && <button className="hero-btn" onClick={retryDetails}>Повторить</button>}
                </div>
            </div>
        )}
        {media && (
            <>
                <div className="details-backdrop" style={media.backdrop_path ? { backgroundImage: `url(${BACKDROP}${media.backdrop_path})` } : undefined}>
                    <button className="details-back" onClick={goBackFromDetails} aria-label="Назад">{I.back}</button>
                    <button className="details-share" aria-label="Поделиться" onClick={async (e) => {
                        e.stopPropagation();
                        const url = `${window.location.origin}${window.location.pathname}#${media.media_type}/${media.id}`;
                        const shareData = { title: media.title || media.name, text: `Смотри "${media.title || media.name}" на HADES Cinema`, url };
                        if (navigator.share) { try { await navigator.share(shareData); } catch {} }
                        else { try { await navigator.clipboard.writeText(url); showToast('Ссылка скопирована!'); } catch { showToast(url); } }
                        tg?.HapticFeedback?.notificationOccurred?.('success');
                    }}>
                        {I.share}
                    </button>
                    {(() => { const fav = !!savedTitle(favorites, media); return (
                        <button className={`details-fav ${fav ? 'active' : ''}`} onClick={() => toggleFavorite(media, media.media_type)}
                            aria-label={fav ? 'Убрать из избранного' : 'В избранное'} aria-pressed={fav}>{fav ? I.heartFilled : I.heart}</button>
                    ); })()}
                </div>
                <div className="details-body">
                    <div className="dov-head">
                    <div className="details-top-row">
                        <div className="details-top-info">
                            <h1 className="details-title">{media.title || media.name}</h1>
                            {detailsError && (
                                <div className="details-feedback" role="alert">
                                    Не все данные загрузились
                                    <button className="hero-btn" onClick={retryDetails}>Повторить</button>
                                </div>
                            )}
                            {(media.original_title || media.original_name) && (media.original_title || media.original_name) !== (media.title || media.name) && (
                                <div className="details-original-title">{media.original_title || media.original_name}</div>
                            )}
                        </div>
                        {media.vote_average > 0 && (() => {
                            const pct = media.vote_average / 10;
                            const r = 22, c = 2 * Math.PI * r;
                            return (
                                <div className="details-score-ring">
                                    <svg width="52" height="52" viewBox="0 0 52 52">
                                        <circle className="details-score-ring-bg" cx="26" cy="26" r={r} />
                                        <circle className="details-score-ring-fill" cx="26" cy="26" r={r}
                                            stroke={media.vote_average >= 7 ? 'var(--green)' : media.vote_average >= 5 ? 'var(--gold)' : 'var(--accent)'}
                                            strokeDasharray={c} strokeDashoffset={c * (1 - pct)} />
                                    </svg>
                                    <div className={`details-score-value ${ratingColor(media.vote_average)}`}>{media.vote_average.toFixed(1)}</div>
                                </div>
                            );
                        })()}
                    </div>

                    {/* Info Chips */}
                    <div className="details-info-chips">
                        {(media.release_date || media.first_air_date) && <div className="details-info-chip">{I.calendar} {(media.release_date || media.first_air_date || '').split('-')[0]}</div>}
                        {media.runtime > 0 && <div className="details-info-chip">{I.clock} {Math.floor(media.runtime/60)}ч {media.runtime%60}м</div>}
                        {media.number_of_seasons > 0 && <div className="details-info-chip">{I.tv} {media.number_of_seasons} {pluralize(media.number_of_seasons, 'сезон', 'сезона', 'сезонов')}</div>}
                        {media.number_of_episodes > 0 && <div className="details-info-chip">{I.film} {media.number_of_episodes} {pluralize(media.number_of_episodes, 'серия', 'серии', 'серий')}</div>}
                        {media.vote_count > 0 && <div className="details-info-chip">{I.users} {media.vote_count > 999 ? `${(media.vote_count/1000).toFixed(1)}K` : media.vote_count} оценок</div>}
                        {media.status === 'Returning Series' && <div className="details-info-chip highlight">{I.zap} В эфире</div>}
                        {media.status === 'Ended' && <div className="details-info-chip">{I.checkCircle} Завершён</div>}
                        {media.spoken_languages?.length > 0 && <div className="details-info-chip">{I.globe} {media.spoken_languages.map(l => l.iso_639_1?.toUpperCase()).filter(Boolean).slice(0, 3).join(', ')}</div>}
                    </div>

                    {/* Genre Tags */}
                    {media.genres?.length > 0 && (
                        <div className="detail-genre-tags">
                            {media.genres.map(g => <span key={g.id} className="detail-genre-tag">{g.name}</span>)}
                        </div>
                    )}

                    {/* Details block (desktop) — director / writers / country / language */}
                    {(() => {
                        const crew = media.credits?.crew || [];
                        const isTv = media.media_type === 'tv';
                        const directors = isTv
                            ? (media.created_by || []).map(c => c.name)
                            : crew.filter(c => c.job === 'Director').map(c => c.name);
                        const writers = [...new Set(crew.filter(c => c.department === 'Writing' || ['Screenplay', 'Writer', 'Story'].includes(c.job)).map(c => c.name))];
                        const countries = (media.production_countries || []).map(c => c.name);
                        const langs = (media.spoken_languages || []).map(l => l.english_name || l.name);
                        const release = media.release_date || media.first_air_date;
                        const rows = [
                            directors.length && { label: isTv ? 'Создатели' : 'Режиссёр', value: directors.slice(0, 3).join(', ') },
                            writers.length && { label: 'Сценарий', value: writers.slice(0, 3).join(', ') },
                            countries.length && { label: 'Страна', value: countries.slice(0, 3).join(', ') },
                            langs.length && { label: 'Язык', value: langs.slice(0, 3).join(', ') },
                            release && { label: 'Дата выхода', value: new Date(release).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) },
                        ].filter(Boolean);
                        if (!rows.length) return null;
                        return (
                            <div className="dov-meta">
                                <div className="dov-meta-title">{I.info} Детали</div>
                                <dl className="dov-meta-list">
                                    {rows.map(r => (
                                        <div key={r.label} className="dov-meta-row">
                                            <dt>{r.label}</dt><dd>{r.value}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </div>
                        );
                    })()}
                    </div>{/* /dov-head */}

                    {/* Watching is the primary intent — the player/source picker goes
                        before the library-management buttons (mobile order; desktop
                        positions come from grid-template-areas). */}
                    <div className="dov-player">
                        <InlinePlayer key={media.media_type + media.id} />
                    </div>{/* /dov-player */}

                    <div className="dov-actions">
                    <div className="details-action-row">
                        <button className="play-main-btn secondary" onClick={() => setReviewOpen(true)}>{I.edit} Отзыв {movieComments.length > 0 && `(${movieComments.length})`}</button>
                        <button className="play-main-btn secondary" data-status={status?.id} aria-haspopup="dialog" onClick={() => setStatusPickerItem(media)}>
                            <span className="action-icon" key={status?.id}>{I[status?.icon || 'clipboard']}</span> {status?.label || 'Статус'}
                        </button>
                    </div>
                    <div className="details-action-row">
                        <button className={`play-main-btn secondary font-sm ${savedTitle(watchlist, media) ? 'watchlist-active' : ''}`} aria-pressed={!!savedTitle(watchlist, media)} onClick={() => toggleWatchlist(media, media.media_type)}>
                            {I.bookmark} {savedTitle(watchlist, media) ? 'В списке' : 'Мой список'}
                        </button>
                        <button className="play-main-btn secondary font-sm" onClick={() => setAddToCollectionItem(media)}>
                            {I.folder} В коллекцию
                        </button>
                    </div>
                    <div className="details-action-row">
                        <button
                            className={`play-main-btn secondary font-sm ${hidden ? 'watchlist-active' : ''}`}
                            onClick={async () => { const h = await toggleHidden(visibilityKey); showToast(h === null ? 'Не удалось изменить видимость' : h ? 'Скрыто от друзей' : 'Снова видно друзьям'); }}
                        >
                            {hidden ? I.eye : I.ban} {hidden ? 'Показать друзьям' : 'Скрыть от друзей'}
                        </button>
                    </div>
                    </div>{/* /dov-actions */}

                    <div className="dov-watch">
                    <div className="dov-poster">
                        {media.poster_path
                            ? <img className="dov-poster-img" src={`${IMG}${media.poster_path}`} alt={media.title || media.name} />
                            : <div className="dov-poster-ph">{media.title || media.name}</div>}
                    </div>

                    </div>{/* /dov-watch */}

                    <div className="dov-extra">
                    <TrailerSection key={media.id} videos={videos} />

                    {media.overview && (() => {
                        const isLong = media.overview.length > 150;
                        return (
                            <div className="details-overview-section">
                                <div className="details-section-label">{I.info} Описание</div>
                                <p className={`details-overview ${!overviewExpanded && isLong ? 'details-overview-short' : ''}`}>{media.overview}</p>
                                {isLong && <button className="details-overview-toggle" aria-expanded={overviewExpanded} onClick={() => setOverviewExpanded(!overviewExpanded)}>{overviewExpanded ? 'Свернуть' : 'Читать далее'}</button>}
                            </div>
                        );
                    })()}

                    {/* Cast Section */}
                    {media._embedded?.cast?.length > 0 || media.credits?.cast?.length > 0 ? (
                        <div className="detail-cast">
                            <div className="detail-cast-title">{I.users} В ролях</div>
                            <div className="detail-cast-scroll">
                                {(media.credits?.cast || []).slice(0, 12).map(c => (
                                    <div key={c.id} className="detail-cast-card">
                                        {c.profile_path
                                            ? <img className="detail-cast-img" src={`${IMG}${c.profile_path}`} alt={c.name} loading="lazy" />
                                            : <div className="detail-cast-placeholder">{c.name?.[0]}</div>
                                        }
                                        <div className="detail-cast-name">{c.name}</div>
                                        <div className="detail-cast-role">{c.character}</div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : null}

                    {/* Recommendations */}
                    {recommendations.length > 0 && (
                        <div className="recs-section">
                            <div className="recs-title">{I.target} Похожие</div>
                            <div className="recs-scroll">
                                {recommendations.map(r => (
                                    <Card key={r.id} item={r} onSelect={openDetails} onFav={toggleFavorite} isFav={!!savedTitle(favorites, r, r.media_type || media.media_type)} type={r.media_type || media?.media_type || 'movie'} onBookmark={toggleWatchlist} isBookmarked={!!savedTitle(watchlist, r, r.media_type || media.media_type)} />
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Comments Section */}
                    <div className="comments-section">
                        <div className="comments-title">{I.msg} Отзывы <span className="comments-count">{movieComments.length}</span></div>
                        {commentsStatus === 'error' && (
                            <div className="details-feedback" role="alert">
                                Не удалось загрузить отзывы
                                <button className="hero-btn" onClick={retryComments}>Повторить</button>
                            </div>
                        )}
                        {commentsStatus === 'loading' && <div className="comments-empty" role="status">Загружаем отзывы…</div>}
                        {movieComments.length > 0 ? movieComments.map(c => (
                            <ReviewCard key={c.id || c.created_at} c={c} />
                        )) : commentsStatus === 'ready' && (
                            <div className="comments-empty">
                                <div className="comments-empty-icon">{I.msg}</div>
                                <div className="comments-empty-text">Пока нет отзывов</div>
                                <div className="comments-empty-hint">Будьте первым — поделитесь впечатлениями!</div>
                            </div>
                        )}
                    </div>

                    {isAnimeContent && <AnixartComments media={media} />}
                    </div>{/* /dov-extra */}
                </div>
            </>
        )}
    </div>
  );
}
