# Tuya Plug Monitor

**Язык / Language:** [English](README.md) | Русский

Веб-панель мониторинга и управления умной розеткой Tuya: график энергопотребления, расчёт расхода и стоимости электроэнергии по периодам (история до 365 дней), управление расписаниями, уведомления в Telegram и **минутный контроль выполнения расписания** (автоматически проверяет, действительно ли розетка включилась или выключилась в заданное время, шлёт тревогу при сбое или потере сети и повторяет попытку раз в минуту до подтверждения).

![Tuya Plug Monitor](example.png)

---

## 1. Требования для сервера (Linux)

- **Git** и **Node.js v20+** (рекомендуется v22 LTS);
- Точное системное время на сервере (NTP). Часовой пояс расписания настраивается в интерфейсе (по умолчанию `Europe/Moscow`), но системные часы сервера должны быть синхронизированы.

### Пример установки Git и Node.js 22 (на Debian / Ubuntu)

```bash
sudo apt update && sudo apt install -y git curl ca-certificates gnupg
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # должно быть v22.18.0 или выше
```

---

## 2. Установка проекта

Склонируйте репозиторий на сервер (например, в `/opt/tuya-plug-monitor`), установите зависимости и выполните сборку фронтенда и сервера:

```bash
sudo git clone https://github.com/GSPVK/Tuya-Plug-Monitor /opt/tuya-plug-monitor
cd /opt/tuya-plug-monitor
sudo npm install --legacy-peer-deps
sudo npm run build
```

На этом установка и сборка завершены. Запуск приложения в фоне настраивается в следующем разделе через `systemd`.

### Важные нюансы работы

1. **Один серверный инстанс — сколько угодно устройств.** Запускайте сервер только **в одном месте** (на вашем Linux-сервере). С компьютера и телефона открывайте этот же адрес в браузере — состояние, расписание, аналитика стоимости и журнал контроля синхронизируются между всеми вкладками в реальном времени через Server-Sent Events (`/api/events`).
2. **Данные и ключи.** Все настройки, ключи Tuya, токен Telegram, тариф электроэнергии, история нагрузки (до **365 дней**) и состояние контроля расписания сохраняются на сервере в папке `./data/`. При обновлении проекта папку `data/` удалять не нужно.
3. **Первичная настройка.** После открытия веб-панели перейдите во вкладку «Настройки» (по умолчанию интерфейс на английском — вверху настроек можно переключить язык на русский), введите `API Key`, `API Secret` и `Device ID` от вашей розетки Tuya, укажите тариф и при необходимости настройте Telegram.
4. **Кастомный задний фон.** Загрузите любую картинку (`.jpg`, `.png`, `.webp`, `.gif`, `.avif`) и настройте масштаб, выравнивание и подложку в разделе **Настройки → Кастомный фон интерфейса**.

---

## 3. Автозапуск через systemd (фоновый сервис 24/7)

Чтобы приложение запускалось автоматически при старте Linux и перезапускалось при сбоях, создайте службу `/etc/systemd/system/tuya-plug-monitor.service` *(в примере используется пользователь `www-data`, стандартный для Debian / Ubuntu; при необходимости замените его на нужного пользователя вашей системы)*:

```ini
[Unit]
Description=Tuya Plug Monitor
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/tuya-plug-monitor
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=/usr/bin/node /opt/tuya-plug-monitor/dist-server/server.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Выдайте права на каталог данных и включите службу:

```bash
sudo mkdir -p /opt/tuya-plug-monitor/data
sudo chown -R www-data:www-data /opt/tuya-plug-monitor
sudo systemctl daemon-reload
sudo systemctl enable --now tuya-plug-monitor
sudo systemctl status tuya-plug-monitor
```

После запуска службы веб-панель доступна по адресу `http://<IP_СЕРВЕРА>:3000`.

Просмотр логов в реальном времени:

```bash
journalctl -u tuya-plug-monitor -f
```

---

## 4. Обновление на сервере

Существующая папка `./data/` с настройками и историей при обновлении сохраняется.

```bash
cd /opt/tuya-plug-monitor
sudo git -c safe.directory=/opt/tuya-plug-monitor pull
sudo npm install --legacy-peer-deps
sudo npm run build
sudo chown -R www-data:www-data /opt/tuya-plug-monitor
sudo systemctl restart tuya-plug-monitor
```

*(Флаг `-c safe.directory=...` предотвращает ошибку прав Git, если каталог принадлежит `www-data`, а обновление запускается через `sudo`. Если в `systemd` указан другой пользователь, подставьте его вместо `www-data`.)*

Проверка работы после перезапуска:

```bash
sudo systemctl status tuya-plug-monitor
```

---

## 5. Открытие порта и удалённый доступ: безопасно ли это?

### Честный ответ

- **Внутри домашней локальной сети (LAN) или VPN — да, безопасно.** Ключи Tuya (`api_secret`) и токен Telegram (`telegram_token`) хранятся только на сервере в `data/settings.json` и в браузер отдаются в замаскированном виде (`••••1234`).
- **Открывать порт `3000` напрямую в публичный интернет (`0.0.0.0:3000` на роутере или VPS) — НЕБЕЗОПАСНО.** В самом приложении нет встроенной авторизации по логину и паролю, а трафик по порту `3000` идёт по незашифрованному `HTTP`. Любой, кто найдёт ваш IP и порт `3000` сканером сети, сможет включать/выключать розетку, менять расписание и перезаписывать настройки.

Ниже — 3 безопасных способа открыть доступ с телефона и компьютера.

---

### Вариант A (рекомендуется для дома): доступ только в локальной сети (пример с `ufw` на Debian / Ubuntu)

Если компьютер и телефон подключаются к домашнему Wi-Fi (пример команд для Debian / Ubuntu; на других дистрибутивах используйте аналогичные правила для `firewalld` или `nftables`):

```bash
sudo apt install -y ufw
sudo ufw allow OpenSSH
# Разрешаем порт 3000 ТОЛЬКО для вашей домашней подсети (замените подсеть на свою, например 192.168.1.0/24)
sudo ufw allow from 192.168.1.0/24 to any port 3000 proto tcp
sudo ufw enable
sudo ufw status
```

> На роутере порт `3000` пробрасывать **не нужно**.

---

### Вариант B (рекомендуется для доступа вне дома): VPN (Tailscale или WireGuard)

Самый надёжный способ заходить с телефона из мобильной сети без проброса портов на роутере и без публикации панели в интернет:

1. Установите **Tailscale** (или WireGuard) на Linux-сервер и на телефон/ПК.
2. Запретите внешний доступ к порту `3000` в `ufw`, разрешив только интерфейс Tailscale:
   ```bash
   sudo ufw allow in on tailscale0 to any port 3000 proto tcp
   ```
3. Открывайте панель из любой точки мира по защищённому туннелю: `http://<Tailscale-IP>:3000`.

---

### Вариант C (для VPS с доменом): Nginx + HTTPS + пароль (Basic Auth)

Если нужно открывать панель через доменное имя в интернете:

1. Закройте порт `3000` от внешнего мира в файрволе (например, в `ufw` не добавляйте правило `ufw allow 3000`, оставьте открытыми только `80`, `443` и `OpenSSH`).
2. Установите Nginx и создайте файл паролей для входа в панель (пример для Debian / Ubuntu):
   ```bash
   sudo apt install -y nginx apache2-utils
   sudo htpasswd -c /etc/nginx/.htpasswd admin
   ```
3. Настройте сайт в `/etc/nginx/sites-available/tuya-monitor` (важно отключить буферизацию для `/api/events`, чтобы работала живая синхронизация между устройствами):
   ```nginx
   server {
       listen 80;
       server_name plug.example.com;

       auth_basic "Tuya Plug Monitor";
       auth_basic_user_file /etc/nginx/.htpasswd;

       location /api/events {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Connection "";
           proxy_buffering off;
           proxy_cache off;
           proxy_read_timeout 86400s;
       }

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
       }
   }
   ```
4. Включите HTTPS-сертификат через Let's Encrypt (пример для Debian / Ubuntu):
   ```bash
   sudo ln -s /etc/nginx/sites-available/tuya-monitor /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   sudo apt install -y certbot python3-certbot-nginx
   sudo certbot --nginx -d plug.example.com
   ```
