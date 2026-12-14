# Tuya Plug Monitor

**Language:** English | [Русский](README-RU.md)

Web dashboard for monitoring and controlling a Tuya smart plug: real-time power chart, electricity cost & period consumption breakdown (up to 365 days), schedule management, Telegram notifications, and **1-minute Schedule Guard** (automatically verifies whether the plug actually turned ON or OFF at the scheduled time, sends alerts on failure or network loss, and retries once per minute until confirmed).

![Tuya Plug Monitor](example.png)

---

## 1. Server Requirements (Linux)

- **Git** and **Node.js v20+** (recommended v22 LTS);
- Accurate system time on the server (NTP). The schedule timezone is configured in the UI (defaults to `Europe/Moscow`), and the server system clock must be synchronized.

### Example: Installing Git & Node.js 22 (Debian / Ubuntu)

```bash
sudo apt update && sudo apt install -y git curl ca-certificates gnupg
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # should be v22.18.0 or higher
```

---

## 2. Installation

Clone the repository onto the server (for example, to `/opt/tuya-plug-monitor`), install dependencies, and build both the frontend and server:

```bash
sudo git clone https://github.com/GSPVK/Tuya-Plug-Monitor /opt/tuya-plug-monitor
cd /opt/tuya-plug-monitor
sudo npm install --legacy-peer-deps
sudo npm run build
```

Installation and build are now complete. Starting the application in the background is configured in the next section via `systemd`.

### Key Operational Notes

1. **Single server instance — any number of devices.** Run the server in **one place only** (on your Linux server). Open the same URL in browsers from your PC and phone — plug state, schedules, cost analytics, and guard logs sync across all tabs in real time via Server-Sent Events (`/api/events`).
2. **Data, retention & keys.** All settings, Tuya credentials, Telegram token, electricity tariff, tiered power history (up to **365 days**), and schedule guard state are persisted on the server inside `./data/`. Do **not** delete `./data/` when updating the app.
3. **Initial setup.** Open **Settings** in the web dashboard to choose the interface language (**English** by default, or **Русский**), enter your Tuya `API Key`, `API Secret`, and `Device ID`, set your electricity tariff, and optionally configure Telegram alerts.
4. **Custom background wallpaper.** Upload any `.jpg`, `.png`, `.webp`, `.gif`, or `.avif` image and adjust scaling, focal alignment, and backdrop overlay under **Settings → Custom Background Image**.

---

## 3. Autostart via systemd (24/7 Background Service)

To start the app automatically on boot and restart on failures, create `/etc/systemd/system/tuya-plug-monitor.service` *(the example uses `www-data`, standard on Debian / Ubuntu; adjust it to an appropriate service user on other distributions)*:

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

Set directory permissions and enable the service:

```bash
sudo mkdir -p /opt/tuya-plug-monitor/data
sudo chown -R www-data:www-data /opt/tuya-plug-monitor
sudo systemctl daemon-reload
sudo systemctl enable --now tuya-plug-monitor
sudo systemctl status tuya-plug-monitor
```

Once the service is running, the web dashboard is available at `http://<SERVER_IP>:3000`.

View live logs:

```bash
journalctl -u tuya-plug-monitor -f
```

---

## 4. Updating on the Server

Your existing `./data/` folder with settings and telemetry history is preserved.

```bash
cd /opt/tuya-plug-monitor
sudo git -c safe.directory=/opt/tuya-plug-monitor pull
sudo npm install --legacy-peer-deps
sudo npm run build
sudo chown -R www-data:www-data /opt/tuya-plug-monitor
sudo systemctl restart tuya-plug-monitor
```

*(The `-c safe.directory=...` flag prevents Git ownership errors when the directory is owned by `www-data` and the update is run with `sudo`. Replace `www-data` if you configured a different user in `systemd`.)*

Check status after restart:

```bash
sudo systemctl status tuya-plug-monitor
```

---

## 5. Firewall & Remote Access Security

### Honest Answer

- **Inside your home LAN or VPN — yes, safe.** Tuya secrets (`api_secret`) and Telegram bot tokens (`telegram_token`) are stored only on the server in `data/settings.json` and sent to the browser masked (`••••1234`).
- **Exposing port `3000` directly to the public internet (`0.0.0.0:3000` on a router or VPS) is NOT SAFE.** The app has no built-in login/password gate, and port `3000` serves unencrypted `HTTP`. Anyone scanning your IP and port `3000` could toggle the plug, alter schedules, or overwrite settings.

Below are 3 safe ways to access the dashboard from your phone and desktop.

### Option A (Recommended for Home): LAN-Only Access (example using `ufw` on Debian / Ubuntu)

If your desktop and phone connect to your home Wi-Fi (commands below use Debian / Ubuntu as an example; on other distributions use `firewalld` or `nftables`):

```bash
sudo apt install -y ufw
sudo ufw allow OpenSSH
# Allow port 3000 ONLY for your home subnet (replace with yours, e.g. 192.168.1.0/24)
sudo ufw allow from 192.168.1.0/24 to any port 3000 proto tcp
sudo ufw enable
sudo ufw status
```

> Do **not** forward port `3000` on your router.

### Option B (Recommended for Remote Access): VPN (Tailscale or WireGuard)

The safest way to connect from mobile data without router port forwarding or exposing the panel publicly:

1. Install **Tailscale** (or WireGuard) on your Linux server and phone/PC.
2. Block external port `3000` access in `ufw`, allowing only the VPN interface:
   ```bash
   sudo ufw allow in on tailscale0 to any port 3000 proto tcp
   ```
3. Open the dashboard securely from anywhere: `http://<VPN-IP>:3000`.

### Option C (For a VPS with a Domain): Nginx + HTTPS + Basic Auth

If you want to expose the dashboard over a public domain name:

1. Keep port `3000` blocked from the public internet in your firewall (for example, in `ufw` only open `80`, `443`, and `OpenSSH`).
2. Install Nginx and create an HTTP Basic Auth password file (Debian / Ubuntu example):
   ```bash
   sudo apt install -y nginx apache2-utils
   sudo htpasswd -c /etc/nginx/.htpasswd admin
   ```
3. Configure `/etc/nginx/sites-available/tuya-monitor` (buffering must be disabled on `/api/events` for live SSE sync):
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
4. Enable HTTPS via Let's Encrypt (Debian / Ubuntu example):
   ```bash
   sudo ln -s /etc/nginx/sites-available/tuya-monitor /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   sudo apt install -y certbot python3-certbot-nginx
   sudo certbot --nginx -d plug.example.com
   ```
