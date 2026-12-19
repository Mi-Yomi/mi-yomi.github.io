import { useEffect, useState } from 'react';
import { getChapterComments, getTitleComments } from '../../lib/api/mangalib.js';

export default function MangaComments({ mangaId, chapterId, emptyText = 'Комментариев пока нет' }) {
    const [comments, setComments] = useState(null);
    useEffect(() => {
        let active = true;
        setComments(null);
        const result = chapterId ? getChapterComments(chapterId) : getTitleComments(mangaId);
        result.then(rows => { if (active) setComments(rows); });
        return () => { active = false; };
    }, [mangaId, chapterId]);

    if (!comments) return <div className="manga-comments-loading" role="status">Загрузка комментариев…</div>;
    if (!comments?.length) return <div className="manga-comments-empty">{emptyText}</div>;
    return (
        <div className="manga-comments">
            {comments.map((c) => (
                <div key={c.id} className="manga-comment">
                    <div className="manga-comment-avatar">
                        {c.avatar
                            ? <img src={c.avatar} alt="" loading="lazy" referrerPolicy="origin" />
                            : (c.user[0] || '?').toUpperCase()}
                    </div>
                    <div className="manga-comment-body">
                        <div className="manga-comment-head">
                            <span className="manga-comment-user">{c.user}</span>
                            {c.date && <span className="manga-comment-date">{new Date(c.date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })}</span>}
                        </div>
                        <div className="manga-comment-text">{c.text}</div>
                        {(c.up > 0 || c.down > 0) && (
                            <div className="manga-comment-votes">▲ {c.up} · ▼ {c.down}</div>
                        )}
                    </div>
                </div>
            ))}
        </div>
    );
}
