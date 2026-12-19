import { useState } from 'react';
import { supabase } from '../lib/api/supabase.js';
import { useApp } from '../context/AppContext.jsx';

// Each card owns its thread. Returning to a film fetches the latest counts and comments.
export default function useReviewThread(review) {
    const { user, showToast, setMovieComments, tg } = useApp();
    const [thread, setThread] = useState(null);
    const [threadError, setThreadError] = useState(false);
    const [pending, setPending] = useState(false);
    const [draft, setDraft] = useState('');
    const reviewId = review.id;
    const author = user?.id;

    async function load() {
        setThreadError(false);
        const { data, error } = await supabase.from('review_comments')
            .select('*, profiles:user_id(id, username, tag, has_avatar)')
            .eq('review_id', reviewId).order('created_at', { ascending: true });
        if (error) setThreadError(true);
        else setThread(data);
    }

    async function save(query, message) {
        if (pending || !author) return null;
        setPending(true);
        try {
            const { error, data } = await query;
            if (error) {
                showToast(message);
                return null;
            }
            tg?.HapticFeedback?.impactOccurred?.('light');
            return data;
        } finally { setPending(false); }
    }

    async function react(type) {
        const next = review.my_reaction === type ? null : type;
        const votes = supabase.from('review_reactions');
        const saved = await save(next
            ? votes.upsert({ user_id: author, review_id: reviewId, type }, { onConflict: 'user_id,review_id' })
            : votes.delete().eq('user_id', author).eq('review_id', reviewId),
        'Не удалось сохранить реакцию');
        if (!saved) return;
        const delta = Number(next === 'like') - Number(review.my_reaction === 'like');
        setMovieComments(rows => rows.map(row => row.id === reviewId
            ? { ...row, my_reaction: next, likes_count: Math.max(0, (row.likes_count || 0) + delta) }
            : row));
    }

    async function send() {
        const content = draft.trim();
        if (!thread || !content) return;
        const saved = await save(supabase.from('review_comments')
            .insert({ review_id: reviewId, user_id: author, content })
            .select('*, profiles:user_id(id, username, tag, has_avatar)').single(),
        'Комментарий не отправлен. Текст остался в поле');
        if (!saved?.id) return;
        setThread(rows => [...rows, saved]);
        setDraft('');
    }

    async function remove(commentId) {
        const saved = await save(supabase.from('review_comments').delete()
            .eq('id', commentId).eq('user_id', author), 'Не удалось удалить комментарий');
        if (saved) setThread(rows => rows.filter(row => row.id !== commentId));
    }

    async function like(comment) {
        const liked = comment.my_reaction === 'like';
        const votes = supabase.from('review_comment_likes');
        const saved = await save(liked
            ? votes.delete().eq('comment_id', comment.id).eq('user_id', author)
            : votes.upsert({ comment_id: comment.id, user_id: author }, { onConflict: 'user_id,comment_id' }),
        'Не удалось сохранить отметку');
        if (!saved) return;
        setThread(rows => rows.map(row => row.id === comment.id
            ? { ...row, my_reaction: liked ? null : 'like', likes_count: Math.max(0, row.likes_count + (liked ? -1 : 1)) }
            : row));
    }
    return { thread, threadError, pending, draft, setDraft, load, send, remove, react, like };
}
