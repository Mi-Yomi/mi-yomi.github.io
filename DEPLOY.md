# Деплой на GitHub Pages

## Настройка (один раз)
1. Открой **Settings** → **Pages** в репозитории
2. **Build and deployment** → **Source**: Deploy from a branch
3. **Branch**: main, **Folder**: /docs
4. **Save**

## После изменений в коде
```bash
npm run build
git add docs
git commit -m "build: update"
git push
```

CI (`.github/workflows/ci.yml`) на каждый push гоняет линт, JS-тесты,
тестовую сборку и юнит-тесты серверного API (`server/test_local_api.py`).

# Деплой серверного API (Azure VM)

Backend (`server/local-api.py` + SQLite) работает на Azure VM `hADES`
(Ubuntu 22.04, публичный IP `20.235.109.146`) и доступен как
`https://hades.20-235-109-146.sslip.io/api` (sslip.io резолвит имя в IP, свой
домен не нужен). Фронтенд на GitHub Pages ходит туда через `VITE_HADES_API_URL`.
Видео-потоки и iframe-плееры через сервер не проксируются — только auth,
пользовательские данные и HDRezka resolver.

## Структура на сервере

| Путь | Что |
|---|---|
| `/opt/hades/app/local-api.py` | код API (root:hades, 640) |
| `/opt/hades/venv/` | Python venv с `server/requirements.txt` |
| `/etc/hades/hades.env` | переменные окружения (root:hades, 640, **не в git**) |
| `/var/lib/hades/hades.sqlite` | база, владелец `hades` |
| `/var/backups/hades/` | ежедневные копии базы (7 последних) |
| `/etc/systemd/system/hades.service` | сервис, `User=hades`, слушает только `127.0.0.1:3101` |
| `/etc/caddy/Caddyfile` | Caddy: HTTPS (Let's Encrypt) → `127.0.0.1:3101` |

Шаблоны всех файлов — в `server/deploy/`. Снаружи открыты только TCP 22, 80 и 443
(правила Azure NSG; 80/443 нужны Caddy для ACME и HTTPS).

## Первичная установка (один раз)

```bash
# на VM: базовые пакеты + Caddy из официального репозитория (caddyserver.com/docs/install)
sudo apt install -y python3-venv python3-pip sqlite3 caddy
```

```bash
# с локального checkout: скопировать server/ и запустить провижининг
server/deploy/deploy.sh azureuser@20.235.109.146
```

`install.sh` создаёт пользователя `hades`, каталоги, venv, ставит зависимости,
юниты systemd, Caddyfile и таймер бэкапа. После первого запуска заполни
`/etc/hades/hades.env` (шаблон — `server/deploy/hades.env.example`) и выполни
`sudo systemctl restart hades`.

## Обновление кода API

```bash
server/deploy/deploy.sh            # tar server/ → VM, install.sh, restart hades
```

Установщик проверяет доступ к PyJWT и поддержку RS256 от имени службы `hades`. При ошибке он останавливается до замены файла API и перезапуска службы. Для проверки уже установленного пакета на VM выполните

```bash
sudo -u hades /opt/hades/venv/bin/python -IB -c 'from jwt import PyJWKSet, PyJWTError, decode, get_unverified_header, algorithms; print("RS256" in algorithms.get_default_algorithms())'
```

Ожидаемый результат — `True`. Если проверка проходит только от root, проверьте права службы на каталог пакета и файлы внутри него.

## Проверка

```bash
curl https://hades.20-235-109-146.sslip.io/api/health
ssh azureuser@20.235.109.146 'systemctl status hades caddy hades-backup.timer; sudo journalctl -u hades -n 50'
```

## Переменные окружения сервера

| Переменная | Назначение | По умолчанию |
|---|---|---|
| `HADES_DB_PATH` | путь к sqlite-базе | `/root/apps/hades-api/hades.sqlite` (на VM: `/var/lib/hades/hades.sqlite`) |
| `HADES_API_HOST` / `HADES_API_PORT` | адрес/порт, на котором слушает API (за Caddy — только localhost) | `127.0.0.1` / `3101` |
| `HADES_PUBLIC_URL` | внешний URL API (используется для Google OAuth callback) | `https://hades.20-235-109-146.sslip.io` |
| `HADES_ADMIN_EMAIL` | email админа — только он получает `is_admin` (= `VITE_ADMIN_EMAIL`) | пусто |
| `HADES_WHITELIST` | `off` = авто-одобрение, иначе новые юзеры ждут одобрения (= `VITE_WHITELIST`) | `on` |
| `HADES_SESSION_TTL_DAYS` | срок жизни сессии в днях | `30` |
| `HADES_AUTH_RATE_LIMIT` / `HADES_AUTH_RATE_WINDOW` | лимит попыток логина на IP / окно (сек) | `20` / `600` |
| `HADES_ALLOWED_ORIGINS` | CORS-origins через запятую | prod + localhost |
| `HADES_TELEGRAM_CLIENT_ID` | публичный числовой Client ID для входа через Telegram | пусто, кнопка скрыта |
| `FIREBASE_PROJECT_ID` | проект Firebase, чьи ID-токены принимает `/api/auth/firebase` (= `VITE_FIREBASE_PROJECT_ID`) | пусто |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | серверный Google OAuth (`/api/auth/google/*`); фронтенд его не использует | пусто |
| `HADES_OAUTH_STATE_SECRET` | подпись OAuth state (`openssl rand -base64 32`) | случайный при старте |
| `HADES_OAUTH_REDIRECT_PREFIXES` | куда Google-callback может вернуть браузер, через запятую | сайт + localhost + `myapp://` (схема мобильного приложения) |
| `HDREZKA_MIRRORS` | совместимые DLE-зеркала через запятую | `https://hd-rezka.one` |

При обновлении со старой версии замените прежний `HDREZKA_MIRRORS` в
`/etc/hades/hades.env` на `https://hd-rezka.one` либо удалите эту переменную,
чтобы использовать новый адрес по умолчанию. Старые `kz.rezka.biz`, `rezka.biz`
и `hdrezka.tv` на 30.10.2026 не прошли проверку. После изменения перезапустите
`hades`. Доступность главной страницы ещё не означает совместимость: resolver
должен найти нужное название и извлечь основной iframe, а не трейлер.

## Вход через Telegram на сайте

1. В [BotFather](https://t.me/BotFather) выберите бота и включите Web Login (Login Widget). В Allowed URLs укажите `https://mi-yomi.github.io`. Оставьте алгоритм RS256.
2. Установите зависимости из `server/requirements.txt` в окружение API. В `/etc/hades/hades.env` укажите только публичный `HADES_TELEGRAM_CLIENT_ID`. Перезапустите `hades`. Боту не нужен доступ к личным сообщениям или телефону. Токен бота и Client Secret для этого способа входа не требуются.
3. Войдите в существующий профиль обычным способом. Откройте «Профиль» и нажмите «Привязать Telegram» под именем или в разделе «Настройки». Подтвердите привязку в Telegram, выйдите и нажмите «Войти через Telegram». Проверьте имя и библиотеку. Для отдельного нового профиля используйте «Создать → Создать через Telegram». Действуют обычные правила одобрения.

В своём профиле владелец видит @ник из подписанного ответа Telegram. Если ника нет, HADES показывает имя или числовой Telegram ID. У старых привязок нажмите «Показать имя» и подтвердите тот же аккаунт. Имя также обновляется при следующем входе через Telegram. Публичные профили HADES не получают эту метку привязки.

Кнопка «Отвязать» запрашивает подтверждение. Она отключает будущие входы через этот Telegram и сохраняет профиль, активные сеансы и библиотеку. Если Telegram служит единственным способом входа, отвязка недоступна. При первой установке этой версии сервер добавляет поля `label` и `link_id` в `telegram_links`. Перед обновлением сохраните резервную копию SQLite.

Сервер проверяет одноразовый запрос и [подпись Telegram](https://core.telegram.org/bots/telegram-login#validating-id-tokens). Привязки хранятся в отдельной таблице `telegram_links`. Перезапуск службы отменяет незавершённые попытки. Чтобы отключить вход через Telegram, очистите значение `HADES_TELEGRAM_CLIENT_ID` и перезапустите службу. Существующие привязки останутся в базе.

## Бэкапы и перенос базы

`hades-backup.timer` раз в сутки запускает `/usr/local/bin/hades-backup`:
консистентная копия через sqlite3 `.backup`, `integrity_check`, gzip, хранятся
7 последних в `/var/backups/hades/`. Вручную: `sudo systemctl start hades-backup.service`.

Восстановление или перенос базы с другого сервера:

```bash
sqlite3 /path/to/hades.sqlite ".backup '/tmp/hades-migration.sqlite'"   # на старом сервере
sudo systemctl stop hades
sudo install -o hades -g hades -m 640 hades-migration.sqlite /var/lib/hades/hades.sqlite
sudo -u hades sqlite3 /var/lib/hades/hades.sqlite 'pragma integrity_check;'   # → ok
sudo systemctl start hades
```

## Клиенты

К этому API ходят оба клиента:

* сайт на GitHub Pages — `VITE_HADES_API_URL` (см. `.env.example`);
* мобильное приложение в `mobile/` — `EXPO_PUBLIC_HADES_API_URL` (см. `mobile/.env.example`).

Supabase больше не используется ни одним из них. Клиент в `mobile/lib/supabase.js`
повторяет форму вызовов Supabase, но работает с HADES API; подробности — в
`mobile/README.md`.

Для локальной проверки установите зависимости в виртуальное окружение командой `python3 -m pip install -r server/requirements.txt` и запустите `python3 server/test_local_api.py`.
