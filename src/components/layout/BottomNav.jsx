import { useApp } from '../../context/AppContext.jsx';
import { I } from '../../lib/icons.jsx';

const sections = [
    ['home', 'Главная', I.home],
    ['tv', 'Сериалы', I.tv],
    ['list', 'Мой список', I.bookmark],
    ['anime', 'Аниме', I.sparkles],
    ['manga', 'Манга', I.bookOpen],
];

export default function Navigation({ desktop = false }) {
    const { tab, goTab, mangaEnabled, viewingFriend, detailsOpen, mangaTitle, searchOpen } = useApp();
    const hidden = !desktop && (detailsOpen || mangaTitle || viewingFriend);
    return (
        <nav className={desktop ? 'header-nav' : `nav ${hidden ? 'hidden' : ''}`}
            aria-label="Разделы" inert={hidden ? '' : undefined}>
            {sections.map(([id, label, icon]) => {
                if (id === 'manga' && !mangaEnabled) return null;
                const current = tab === id && !viewingFriend && !searchOpen;
                return (
                    <button key={id} className={`${desktop ? 'header-nav-item' : 'nav-item'}${current ? ' active' : ''}`}
                        onClick={() => goTab(id)} aria-current={current ? 'page' : undefined}>
                        {!desktop && icon}<span>{label}</span>
                    </button>
                );
            })}
        </nav>
    );
}
