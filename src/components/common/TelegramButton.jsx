import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/api/supabase.js';
import { I } from '../../lib/icons.jsx';

let sdk;
function loadTelegram() {
    if (window.Telegram?.Login) return Promise.resolve();
    if (!sdk) sdk = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://oauth.telegram.org/js/telegram-login.js?6';
        script.async = true;
        script.onload = resolve;
        script.onerror = () => { sdk = null; script.remove(); reject(); };
        document.head.appendChild(script);
    });
    return sdk;
}

const labels = { login: 'Войти через Telegram', signup: 'Создать через Telegram', link: 'Привязать Telegram' };

export default function TelegramButton({ action, compact, disabled, onBusy, onStart }) {
    const [challenge, setChallenge] = useState(null);
    const [retry, setRetry] = useState(0);
    const [error, setError] = useState('');
    const [phase, setPhase] = useState('');
    const busy = !!phase;
    const timer = useRef();
    const waiting = useRef(false);
    const link = action === 'link';
    const settingsRow = link && !compact;

    // Prepare before the click so mobile browsers allow the popup.
    useEffect(() => {
        let active = true;
        async function prepare() {
            try {
                const { data, error } = await supabase.auth.startTelegram(action);
                if (!active || error?.status === 503 || error?.status === 404) return;
                if (error) throw error;
                if (data.linked) setChallenge({ ...data, nonce: null });
                if (data.nonce) await loadTelegram();
                if (!active || waiting.current) return;
                setChallenge(data);
                if (data.nonce) timer.current = setTimeout(prepare, 180000);
            } catch {
                if (active) setError('Telegram недоступен. Попробуйте ещё раз.');
            }
        }
        prepare();
        return () => {
            active = false;
            waiting.current = false;
            clearTimeout(timer.current);
            window.Telegram?.Login?.close();
        };
    }, [action, retry]);

    function finish(message) {
        waiting.current = false;
        clearTimeout(timer.current);
        window.Telegram?.Login?.close();
        setPhase('');
        onBusy?.(false);
        setError(message);
        setChallenge(null);
        setRetry(n => n + 1);
    }

    function open() {
        if (!challenge) { setError(''); setRetry(n => n + 1); return; }
        onStart?.();
        setPhase('popup');
        onBusy?.(true);
        setError('');
        waiting.current = true;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => finish('Время ожидания истекло. Разрешите всплывающие окна и повторите вход.'), 120000);
        try {
            window.Telegram.Login.auth({
                client_id: Number(challenge.client_id), nonce: challenge.nonce, lang: 'ru',
                scope: ['profile'],
            }, async result => {
                if (!waiting.current) return;
                waiting.current = false;
                clearTimeout(timer.current);
                if (!result?.id_token) return finish(result?.error === 'popup_closed' ? '' : 'Telegram не подтвердил вход.');
                try {
                    setPhase('checking');
                    const { data, error } = await supabase.auth.finishTelegram(action, challenge.nonce, result.id_token);
                    if (error) return finish(error.message);
                    if (link && !data?.linked) return finish('Не удалось подтвердить привязку. Попробуйте ещё раз.');
                    if (link) {
                        setChallenge(data);
                        setPhase('');
                        if (!data.label) setRetry(n => n + 1);
                    }
                } catch { finish('Не удалось связаться с HADES. Повторите попытку.'); }
            });
        } catch { finish('Не удалось открыть Telegram.'); }
    }

    async function unlink() {
        const account = challenge.label ? ' ' + challenge.label : '';
        if (!window.confirm(`Отвязать Telegram${account}?\n\nЧерез него больше нельзя будет войти в этот профиль. Аккаунт HADES, история и избранное сохранятся.`)) return;
        setPhase('unlink');
        setError('');
        clearTimeout(timer.current);
        try {
            const { data, error } = await supabase.auth.unlinkTelegram(challenge.link_id);
            if (error || data?.linked !== false) return finish(error?.message || 'Не удалось отвязать Telegram.');
            finish('');
        } catch { finish('Не удалось проверить привязку. Обновите профиль.'); }
    }

    if (!challenge && !error) return null;
    const label = phase === 'checking' ? 'Проверяем…' : busy ? 'Ожидаем Telegram…' : labels[action];
    const feedback = <>
        {phase === 'popup' && <button type="button" className="telegram-cancel" onClick={() => finish('')}>Отменить</button>}
        {error && <div role="alert" className="auth-error telegram-error">{error}</div>}
    </>;
    if (challenge?.linked) return <>
        <div className="set-row telegram-row telegram-account">
            <span className="set-row-ic" aria-hidden="true">{I.send}</span>
            <div className="set-row-text">
                <span className="telegram-connected">{I.checkCircle}Telegram привязан</span>
                {challenge.label ? <bdi className="telegram-name">{challenge.label}</bdi> :
                    <button type="button" disabled={busy || !challenge.nonce} onClick={open}>
                        {busy && phase !== 'unlink' ? label : 'Показать имя'}
                    </button>}
                {challenge.can_unlink === false && <span className="telegram-only">Единственный способ входа</span>}
            </div>
            {challenge.can_unlink && <button type="button" className="telegram-unlink"
                disabled={busy} onClick={unlink}>{phase === 'unlink' ? 'Отвязка…' : 'Отвязать'}</button>}
        </div>
        {feedback}
    </>;
    return <>
        <button type="button" className={settingsRow ? 'set-row telegram-row' : 'auth-btn auth-telegram'}
            disabled={disabled || busy} onClick={open}>
            {settingsRow ? <>
                <span className="set-row-ic">{I.send}</span>
                <span className="set-row-text">
                    <span className="set-row-title">{label}</span>
                    <span className="set-row-desc">Вход в этот профиль без пароля</span>
                </span>
            </> : <>
                <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M21.6 3.4c.8-.3 1.4.2 1.2 1.3L19.4 21c-.2 1.1-1 1.3-1.9.7l-5.3-4-2.6 2.5c-.3.3-.5.5-1 .5l.4-5.5L19 6.3c.4-.4-.1-.6-.6-.3L6 13.8l-5.3-1.7c-1.1-.3-1.1-1.1.2-1.6z" />
                </svg>
                {label}
            </>}
        </button>
        {feedback}
    </>;
}
