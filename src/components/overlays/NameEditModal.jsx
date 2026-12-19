import { useState } from 'react';
import ProfileDialog from './ProfileDialog.jsx';
import { useApp } from '../../context/AppContext.jsx';

export default function NameEditModal() {
  const {
    setNameEditOpen,
    newUsername,
    setNewUsername,
    updateUsername, userProfile,
  } = useApp();

  const [error, setError] = useState(false);
  const close = () => {
      setNewUsername(userProfile?.username || '');
      setNameEditOpen(false);
  };

  return (
      <ProfileDialog title="Сменить имя" onClose={close}>
          <input className="auth-input" value={newUsername} onChange={e => setNewUsername(e.target.value)} aria-label="Новое имя" placeholder="Новое имя" style={{ marginBottom: 20 }} />
          {error && <p role="alert">Не удалось сохранить имя. Попробуйте ещё раз.</p>}
          <div className="modal-actions">
              <button className="modal-btn secondary" onClick={close}>Отмена</button>
              <button className="modal-btn primary" disabled={!newUsername.trim()}
                  onClick={async () => { if (!await updateUsername()) setError(true); }}>Сохранить</button>
          </div>
      </ProfileDialog>
  );
}
