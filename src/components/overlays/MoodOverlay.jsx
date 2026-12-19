import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { api } from '../../lib/api/tmdb.js';
import { I } from '../../lib/icons.jsx';
import { moodPath, moods } from '../../../mobile/lib/discovery.js';
import Card from '../common/Card.jsx';

const formats = [
    { id: 'movie', icon: I.film, label: 'Фильм' },
    { id: 'tv', icon: I.tv, label: 'Сериал' },
];
const durations = [
    { id: 'short', icon: I.zap, label: 'До 90 мин' },
    { id: 'medium', icon: I.target, label: '90–120 мин' },
    { id: 'long', icon: I.clock, label: '120+ мин' },
    { id: 'any', icon: I.shuffle, label: 'Без разницы' },
];
const options = Object.entries(moods).map(([id, { label, emoji }]) => ({ id, label, icon: emoji }));

export default function MoodOverlay() {
    const { setMoodOpen, tg, openDetails } = useApp();
    const dialog = useRef(null);
    const title = useRef(null);
    const version = useRef(0);
    const [mood, setMood] = useState(null);
    const [type, setType] = useState(null);
    const [results, setResults] = useState(null);
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);

    useEffect(() => { dialog.current.showModal(); }, []);
    useEffect(() => {
        title.current?.focus();
        dialog.current.scrollTop = 0;
    }, [mood, type, results]);

    const pick = async duration => {
        const current = ++version.current;
        setLoading(true);
        setFailed(false);
        const data = await api(moodPath(mood, type, duration));
        if (version.current !== current) return;
        setLoading(false);
        if (!data) { setFailed(true); return; }
        setResults((data.results || []).slice(0, 6));
    };
    const back = () => {
        version.current++;
        setLoading(false);
        setFailed(false);
        if (results) {
            setResults(null);
            setType(null);
            setMood(null);
        } else if (type) setType(null);
        else setMood(null);
    };
    const choose = id => {
        if (!mood) setMood(id);
        else if (!type) setType(id);
        else pick(id);
        tg?.HapticFeedback?.impactOccurred?.(type ? 'medium' : 'light');
    };
    const choices = !mood ? options : !type ? formats : durations;
    const question = !mood ? 'Какое настроение?' : !type ? 'Фильм или сериал?' :
        type === 'movie' ? 'Сколько времени на фильм?' : 'Подобрать сериал?';

    return (
        <dialog ref={dialog} className="mood-overlay" aria-label="Что посмотреть?" onClose={() => setMoodOpen(false)}>
            <div className="mood-content">
                <div className="mood-header">
                    <button className="mood-close" aria-label="Закрыть подбор" onClick={() => dialog.current.close()}>{I.x}</button>
                    {I.target} Что посмотреть?
                </div>
                {results ? (
                    <div className="mood-results">
                        <h2 className="mood-results-title" tabIndex={-1} ref={title}>Подборка для вас</h2>
                        {results.length > 0 ? (
                            <div className="mood-results-grid">
                                {results.map(r => (
                                    <Card key={r.id} item={{ ...r, media_type: type }} type={type}
                                        onSelect={item => { setMoodOpen(false); openDetails(item, type); }} />
                                ))}
                            </div>
                        ) : <p>Ничего не найдено. Попробуйте другие параметры.</p>}
                    </div>
                ) : (
                    <>
                        <h2 className="mood-step-title" tabIndex={-1} ref={title}>{question}</h2>
                        <p className="mood-step-sub" role="status">
                            {loading ? 'Подбираем…' : failed ? 'Каталог не ответил. Повторите выбор.' :
                                mood ? 'Настроение «' + moods[mood].label + '»' : 'Выберите один вариант'}
                        </p>
                        {type === 'tv' ? (
                            <button className="filter-apply" disabled={loading} onClick={() => pick()}>{I.search} Подобрать</button>
                        ) : (
                            <div className="mood-grid">
                                {choices.map(option => (
                                    <button type="button" disabled={loading} key={option.id} className="mood-card" onClick={() => choose(option.id)}>
                                        <span className="mood-card-emoji mood-card-icon" aria-hidden="true">{option.icon}</span>
                                        <span className="mood-card-label">{option.label}</span>
                                    </button>
                                ))}
                            </div>
                        )}
                    </>
                )}
                {mood && (
                    <button className="mood-back" onClick={back}>
                        {results ? <>{I.refresh} Попробовать снова</> : <>{I.back} Назад</>}
                    </button>
                )}
            </div>
        </dialog>
    );
}
