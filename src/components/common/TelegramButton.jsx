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
                if (!data.linked) await loadTelegram();
                if (!active || waiting.current) return;
                setChallenge(data);
                if (!data.linked) timer.current = setTimeout(prepare, 180000);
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
                scope: action === 'signup' ? ['profile'] : [],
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
                    if (link) { setChallenge({ linked: true }); setPhase(''); }
                } catch { finish('Не удалось связаться с HADES. Повторите попытку.'); }
            });
        } catch { finish('Не удалось открыть Telegram.'); }
    }

    if (!challenge && !error) return null;
    const linked = challenge?.linked;
    const label = linked ? 'Telegram привязан' : phase === 'checking' ? 'Проверяем…' : busy ? 'Ожидаем Telegram…' : labels[action];
    return <>
        <button type="button" className={settingsRow ? 'set-row telegram-row' : 'auth-btn auth-telegram'}
            disabled={disabled || busy || linked} data-linked={linked || undefined} onClick={open}>
            {settingsRow ? <>
                <span className="set-row-ic">{I.send}</span>
                <span className="set-row-text">
                    <span className="set-row-title">{label}</span>
                    <span className="set-row-desc">{linked ? 'Можно входить через Telegram' : 'Вход в этот профиль без пароля'}</span>
                </span>
                {linked && <span className="set-row-ok">{I.checkCircle}</span>}
            </> : <>
                {linked ? I.checkCircle : <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M21.6 3.4c.8-.3 1.4.2 1.2 1.3L19.4 21c-.2 1.1-1 1.3-1.9.7l-5.3-4-2.6 2.5c-.3.3-.5.5-1 .5l.4-5.5L19 6.3c.4-.4-.1-.6-.6-.3L6 13.8l-5.3-1.7c-1.1-.3-1.1-1.1.2-1.6z" />
                </svg>}
                {label}
            </>}
        </button>
        {phase === 'popup' && <button type="button" className="telegram-cancel" onClick={() => finish('')}>Отменить</button>}
        {error && <div role="alert" className="auth-error telegram-error">{error}</div>}
    </>;
}
