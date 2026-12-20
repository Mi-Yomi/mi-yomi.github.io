import { useApp } from '../../context/AppContext.jsx';
import { savedTitle } from '../../lib/utils.js';
import { MOSFILM_FEATURED } from '../../lib/mosfilm.js';
import { I } from '../../lib/icons.jsx';
import Card from '../common/Card.jsx';
import ContinueSection from '../common/ContinueSection.jsx';
import Section from '../common/Section.jsx';
import ScrollRow from '../common/ScrollRow.jsx';
import HeroCarousel from './HeroCarousel.jsx';
import UpcomingSection from './UpcomingSection.jsx';
import FriendsActivity from './FriendsActivity.jsx';

export default function HomeTab() {
  const {
    HOME_GENRES, homeGenre, setHomeGenre, tg,
    viewingHistory, library, getStoredProgress, openDetails, progressVersion,
    watchlist, curatedLists, toggleWatchlist,
    forYou, favorites, toggleFavorite,
    filteredPopular, filteredTopRated, dataLoading, filterByGenre,
  } = useApp();

  return (
    <div className="tab-content">
        <HeroCarousel />

        <div className="genre-chips">
            {HOME_GENRES.map(g => (
                <button key={g.id} aria-pressed={homeGenre === g.id} className={`genre-chip ${homeGenre === g.id ? 'active' : ''}`}
                    onClick={() => { setHomeGenre(g.id); tg?.HapticFeedback?.impactOccurred?.('light'); }}>
                    {g.label}
                </button>
            ))}
        </div>

        {viewingHistory.length > 0 && <ContinueSection items={viewingHistory} library={library} onSelect={openDetails} getProgress={getStoredProgress} version={progressVersion} />}

        {forYou.length > 0 && <Section title="Подобрано для вас" icon={I.sparkles} items={filterByGenre(forYou)} onSelect={openDetails} onFav={toggleFavorite} favorites={favorites} onBookmark={toggleWatchlist} watchlist={watchlist} />}

        <FriendsActivity />

        {watchlist.length > 0 && <Section title={<>{I.bookmark} Мой список <span className="watchlist-badge">{watchlist.length}</span></>} icon="" items={watchlist.map(w => ({...w, id: w.item_id}))} onSelect={openDetails} onFav={toggleFavorite} favorites={favorites} onBookmark={toggleWatchlist} watchlist={watchlist} />}

        {curatedLists.filter(cl => cl.is_active).map(cl => (
            <div key={cl.id} className="section">
                <div className="section-head">
                    <h2 className="section-title">{I.trophy} {cl.title} <span className="curated-badge">ПОДБОРКА</span></h2>
                </div>
                <ScrollRow>
                    {(cl.items || []).map(item => (
                        <Card key={(item.media_type || 'movie') + ':' + item.id} item={item} onSelect={openDetails} onFav={toggleFavorite} isFav={!!savedTitle(favorites, item)} type={item.media_type} onBookmark={toggleWatchlist} isBookmarked={!!savedTitle(watchlist, item)} />
                    ))}
                </ScrollRow>
            </div>
        ))}

        <UpcomingSection />

        <Section title="Популярные" icon={I.flame} items={filteredPopular} onSelect={openDetails} onFav={toggleFavorite} favorites={favorites} loading={dataLoading} onBookmark={toggleWatchlist} watchlist={watchlist} />
        <Section title="Классика Мосфильма · RUTUBE" icon={I.film} items={filterByGenre(MOSFILM_FEATURED)} onSelect={openDetails} onFav={toggleFavorite} favorites={favorites} onBookmark={toggleWatchlist} watchlist={watchlist} />
        <Section title="Топ рейтинга" icon={I.star} items={filteredTopRated} onSelect={openDetails} onFav={toggleFavorite} favorites={favorites} loading={dataLoading} onBookmark={toggleWatchlist} watchlist={watchlist} />
    </div>
  );
}
