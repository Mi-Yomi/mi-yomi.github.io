import { useState } from 'react';
import ProfileDialog from './ProfileDialog.jsx';
import { useApp } from '../../context/AppContext.jsx';

export default function ReviewModal() {
  const {
    setReviewOpen,
    reviewRating,
    setReviewRating,
    tg,
    reviewText,
    setReviewText,
    reviewEditing,
    setReviewEditing,
    addReview,
  } = useApp();

  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const publish = async () => {
    if (saving || !reviewText.trim()) return;
    setSaving(true);
    setFailed(false);
    try { if (!await addReview()) setFailed(true); } finally { setSaving(false); }
  };
  const close = () => { if (saving) return; setReviewOpen(false); setReviewEditing(null); setReviewText(''); setReviewRating(7); };

  return (
      <ProfileDialog title={reviewEditing ? 'Изменить отзыв' : 'Ваш отзыв'} onClose={close} busy={saving}>
          <div style={{ textAlign: 'center', marginBottom: 6 }}>
              <div style={{ fontSize: 36, fontWeight: 900, color: reviewRating >= 7 ? 'var(--green)' : reviewRating >= 5 ? 'var(--gold)' : 'var(--accent)' }}>{reviewRating}</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>из 10</div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 4, marginBottom: 20 }}>{[1,2,3,4,5,6,7,8,9,10].map(n => (
              <button key={n} disabled={saving} aria-pressed={n === reviewRating} onClick={() => { setReviewRating(n); tg?.HapticFeedback?.impactOccurred?.('light'); }} style={{
                  width: 28, height: 28, borderRadius: 8,
                  background: reviewRating >= n ? (reviewRating >= 7 ? 'var(--green)' : reviewRating >= 5 ? 'var(--gold)' : 'var(--accent)') : 'var(--surface-2)',
                  border: 'none', color: reviewRating >= n ? (reviewRating >= 7 ? 'white' : 'black') : 'var(--text-muted)',
                  fontWeight: 800, fontSize: 11, cursor: 'pointer', transition: 'all 0.15s',
                  fontFamily: 'inherit'
              }}>{n}</button>
          ))}</div>
          <textarea disabled={saving} className="modal-textarea" aria-label="Текст отзыва" value={reviewText} onChange={e => { if (e.target.value.length <= 500) setReviewText(e.target.value); }} placeholder="Что вам понравилось? Что нет?" maxLength={500} />
          <div className={`char-counter ${reviewText.length > 450 ? (reviewText.length >= 500 ? 'over' : 'warn') : ''}`}>{reviewText.length}/500</div>
          {failed && <p className="review-error" role="alert">Изменения не сохранились. Проверьте соединение и повторите.</p>}
          <div className="modal-actions">
              <button className="modal-btn secondary" disabled={saving} onClick={close}>Отмена</button>
              <button className="modal-btn primary" onClick={publish} disabled={saving || !reviewText.trim()}>{saving ? 'Сохраняем…' : reviewEditing ? 'Сохранить' : 'Опубликовать'}</button>
          </div>
      </ProfileDialog>
  );
}
