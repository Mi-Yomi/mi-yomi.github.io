import { memo, useRef, useCallback, useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { BACKDROP } from '../../lib/config.js';
import { I } from '../../lib/icons.jsx';
import { ratingColor, savedTitle, reducedMotion } from '../../lib/utils.js';

const HeroCarousel = memo(function HeroCarousel({
    items: externalItems,
    activeIndex: externalIndex,
    setActiveIndex: externalSetIndex,
    badgePrefix = 'В тренде',
    badgeIcon = I.flame,
    badgeStyle,
    btnStyle,
    defaultType,
}) {
    const { trending, heroIndex, openDetails, favorites, toggleFavorite, watchlist, toggleWatchlist,
        setHeroIndex, dataLoading, catalogError, retryCatalog, tab, detailsOpen, moodOpen, notifOpen } = useApp();
    const root = useRef(null);
    const [paused, setPaused] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const tg = window.Telegram?.WebApp;
    const touchRef = useRef({ startX: 0, startY: 0 });

    const items = externalItems || trending;
    const setIdx = externalSetIndex || setHeroIndex;
    const maxSlides = Math.min(items.length, 5);
    const activeIdx = (externalIndex ?? heroIndex) % (maxSlides || 1);

    useEffect(() => {
        if (paused || detailsOpen || moodOpen || notifOpen || maxSlides < 2) return;
        const tick = () => {
            const el = root.current;
            if (!el || document.hidden || reducedMotion() || el.getBoundingClientRect().bottom <= 0) return;
            if (el.querySelector('.hero-slide:focus-within') ||
                (window.matchMedia?.('(hover: hover)').matches && el.matches(':hover'))) return;
            setIdx(i => (i + 1) % maxSlides);
        };
        const timer = setInterval(tick, tab === 'anime' ? 9000 : tab === 'tv' ? 8000 : 7000);
        return () => clearInterval(timer);
    }, [tab, maxSlides, setIdx, paused, detailsOpen, moodOpen, notifOpen, activeIdx]);

    const handleTouchStart = useCallback((e) => {
        touchRef.current.startX = e.touches[0].clientX;
        touchRef.current.startY = e.touches[0].clientY;
    }, []);

    const handleTouchEnd = useCallback((e) => {
        const dx = e.changedTouches[0].clientX - touchRef.current.startX;
        const dy = e.changedTouches[0].clientY - touchRef.current.startY;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            if (dx < 0) setIdx(prev => (prev + 1) % maxSlides);
            else setIdx(prev => (prev - 1 + maxSlides) % maxSlides);
            tg?.HapticFeedback?.impactOccurred?.('light');
        }
    }, [maxSlides, setIdx, tg]);

    if (!items.length) {
        if (catalogError) return (
            <div className="skeleton-hero catalog-error" role="alert">
                Не удалось загрузить каталог
                <button className="hero-btn" onClick={retryCatalog}>Повторить</button>
            </div>
        );
        return dataLoading ? <div className="skeleton-hero"></div> : null;
    }

    return (
        <div className="hero-carousel" ref={root} role="region" aria-label={badgePrefix} aria-roledescription="карусель" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
            {items.slice(0, 5).map((item, idx) => {
                const type = item.media_type || defaultType || (item.first_air_date ? 'tv' : 'movie');
                return (
                    <div key={type + ':' + item.id} className={`hero-slide ${activeIdx === idx ? 'active' : ''}`}
                        inert={activeIdx === idx ? undefined : ''}
                        onClick={() => openDetails(item, type)}>
                        {item.backdrop_path && (activeIdx === idx || (loaded && !reducedMotion() &&
                            (idx === (activeIdx + 1) % maxSlides || idx === (activeIdx + maxSlides - 1) % maxSlides))) &&
                            <img alt="" className="hero-bg" src={BACKDROP + item.backdrop_path} draggable={false}
                                fetchpriority={activeIdx === idx ? 'high' : 'low'} onLoad={() => setLoaded(true)} />}
                        <div className="hero-grad"></div>
                        <div className="hero-content">
                            <div className="hero-badge" style={badgeStyle ? { background: badgeStyle } : undefined}>
                                {badgeIcon} #{idx + 1} {badgePrefix}
                            </div>
                            <h1 className="hero-title">{item.title || item.name}</h1>
                            <div className="hero-meta">
                                <span className={`rating ${ratingColor(item.vote_average)}`}>{I.star} {item.vote_average?.toFixed(1)}</span>
                                <span>{(item.release_date || item.first_air_date || '').split('-')[0]}</span>
                                <span>{type === 'tv' ? <>{I.tv} Сериал</> : <>{I.film} Фильм</>}</span>
                            </div>
                            {item.overview && <div className="hero-overview">{item.overview}</div>}
                            <div className="hero-btns">
                                <button className="hero-btn" style={btnStyle ? { background: btnStyle, color: 'white' } : undefined}>{I.play} Смотреть</button>
                                <button className="hero-btn secondary hero-list" aria-label="Мой список"
                                    aria-pressed={!!savedTitle(watchlist, item, type)}
                                    onClick={e => { e.stopPropagation(); toggleWatchlist(item, type); }}>
                                    {savedTitle(watchlist, item, type) ? I.check : I.plus} <span>Мой список</span>
                                </button>
                                {(() => { const fav = !!savedTitle(favorites, item, type); return (
                                    <button className="hero-btn secondary" onClick={e => { e.stopPropagation(); toggleFavorite(item, type); }}
                                        aria-label={fav ? 'Убрать из избранного' : 'В избранное'} aria-pressed={fav}>
                                        {fav ? I.heartFilled : I.heart}
                                    </button>
                                ); })()}
                            </div>
                        </div>
                    </div>
                );
            })}
            {maxSlides > 1 && <div className="hero-dots">
                {items.slice(0, 5).map((_, idx) => (
                    <button key={idx} className={`hero-dot ${activeIdx === idx ? 'active' : ''}`}
                        aria-label={`Слайд ${idx + 1}`} aria-current={activeIdx === idx}
                        onClick={(e) => { e.stopPropagation(); setIdx(idx); tg?.HapticFeedback?.impactOccurred?.('light'); }} />
                ))}
                <button type="button" className="hero-cycle" aria-label={paused ? 'Продолжить смену слайдов' : 'Остановить смену слайдов'}
                    onClick={() => setPaused(v => !v)}>
                    {paused ? I.play : <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3" y="2" width="3" height="12" rx="1" /><rect x="10" y="2" width="3" height="12" rx="1" /></svg>}
                </button>
            </div>}
        </div>
    );
});

export default HeroCarousel;
