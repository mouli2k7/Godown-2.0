# Ubuntu VPS Deployment Guide (India Region, Host-Neutral)

> Step-by-step setup for running the HP Gas Dealership Operations web app and PostgreSQL together on **one Ubuntu LTS VPS (22.04 or 24.04)** in an Indian datacenter so the owner can access reports from home or while travelling.
> **Hosting provider remains TBD** — these instructions work identically on any standard Ubuntu LTS VPS without locking into a vendor.

---

## 1. Server Hardening (Run First as `root`, Then Switch to Non-Root)

### 1.1 Create a non-root sudo user and add your SSH key

```bash
adduser ops
usermod -aG sudo ops
mkdir -p /home/ops/.ssh
chmod 700 /home/ops/.ssh
# Paste your public key (~/.ssh/id_ed25519.pub from your laptop) into /home/ops/.ssh/authorized_keys
nano /home/ops/.ssh/authorized_keys
chown -R ops:ops /home/ops/.ssh
chmod 600 /home/ops/.ssh/authorized_keys
```

Test signing in from your laptop in a **second terminal window** before turning off password login:

```bash
ssh ops@<VPS_IP>
```

### 1.2 Disable root login and SSH password login

Edit `/etc/ssh/sshd_config` (or `/etc/ssh/sshd_config.d/99-hardening.conf`):

```text
PermitRootLogin no
PasswordAuthentication no
PubkeyAuthentication yes
KbdInteractiveAuthentication no
```

Restart SSH cleanly:

```bash
sudo sshd -t && sudo systemctl reload ssh
```

### 1.3 Firewall (`ufw`): allow only ports 22, 80, and 443

PostgreSQL (`5432`) and Node (`3000`) stay closed from the internet.

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp comment 'SSH'
sudo ufw allow 80/tcp comment 'HTTP redirect to HTTPS'
sudo ufw allow 443/tcp comment 'HTTPS'
sudo ufw --force enable
sudo ufw status
```

### 1.4 Brute-force protection (`fail2ban`) and automatic security updates

```bash
sudo apt update && sudo apt install -y fail2ban unattended-upgrades
sudo systemctl enable --now fail2ban
sudo dpkg-reconfigure -plow unattended-upgrades
```

Create `/etc/fail2ban/jail.local` so repeated failed SSH attempts are banned automatically:

```ini
[sshd]
enabled = true
port = 22
maxretry = 5
bantime = 1h
findtime = 10m
```

```bash
sudo systemctl restart fail2ban
```

---

## 2. Install Node.js 20 LTS and Localhost-Only PostgreSQL

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs postgresql postgresql-contrib git rsync curl
node -v
psql --version
```

### 2.1 Verify PostgreSQL listens on `localhost` only

Check `/etc/postgresql/*/main/postgresql.conf`:

```text
listen_addresses = 'localhost'
```

And `/etc/postgresql/*/main/pg_hba.conf` allows local TCP (`127.0.0.1/32` with `scram-sha-256`, no remote `0.0.0.0/0` rules). Reload if changed:

```bash
sudo systemctl enable --now postgresql
sudo systemctl reload postgresql
```

### 2.2 Create separate Migration role (`hpg_migrator`) and Database

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE hpg_migrator LOGIN PASSWORD '<STRONG_MIGRATOR_PASSWORD>' CREATEDB;
CREATE DATABASE hp_gas_ops OWNER hpg_migrator;
SQL
```

> **Two database roles:**
> - `hpg_migrator` is used **only** during deployments (`deploy/vps/deploy.sh`) and manual maintenance (`npm run migrate`).
> - `hpg_app_user` (created next via `setup-app-db-user.js`) has `NOSUPERUSER NOCREATEDB NOCREATEROLE`, **only `SELECT, INSERT`** on `audit_log`, `stock_ledger_entries`, and `trip_revisions` (cannot `UPDATE`, `DELETE`, or `TRUNCATE`), and is the only credential the running Node service uses.

---

## 3. Non-Root App User, Private Repo, Secrets (`.env` mode `600`), and First Migrate

```bash
sudo useradd --system --home /opt/hp-gas-ops --shell /usr/sbin/nologin hpg
sudo mkdir -p /opt/hp-gas-ops/releases /etc/hp-gas-ops /var/backups/hp-gas-ops
sudo chown -R ops:hpg /opt/hp-gas-ops
sudo chown -R hpg:hpg /var/backups/hp-gas-ops
```

Generate a deploy key on the server (`sudo -u ops ssh-keygen -t ed25519`) and add its `.pub` key as a **Read-only Deploy Key** in your **private GitHub repository** settings.

Create `/etc/hp-gas-ops/.env` with strict permissions (`0600` owned by `hpg`):

```bash
sudo cp .env.example /etc/hp-gas-ops/.env
sudo chown hpg:hpg /etc/hp-gas-ops/.env
sudo chmod 600 /etc/hp-gas-ops/.env
sudo nano /etc/hp-gas-ops/.env
```

Set real values in `/etc/hp-gas-ops/.env`:

- `NODE_ENV=production`
- `PORT=3000`
- `TRUST_PROXY=1`
- `DATABASE_URL=postgresql://hpg_app_user:<STRONG_APP_DB_PASSWORD>@127.0.0.1:5432/hp_gas_ops`
- `SESSION_SECRET=<openssl rand -hex 32>`
- `BIOMETRIC_ENCRYPTION_KEY=<openssl rand -hex 32>`
- `BACKUP_ENCRYPTION_KEY=<openssl rand -hex 32>` *(print/save a copy offline!)*
- `BACKUP_DIR=/var/backups/hp-gas-ops`
- `BACKUP_RETENTION_DAYS=30`
- `SCANNER_MODE=none` *(until physical scanner SDK is tested)*
- `REQUIRE_TRUSTED_KIOSK=true`
- `ADMIN_IDLE_TIMEOUT_MINUTES=30`
- `ADMIN_SESSION_HOURS=4`
- `OFFSITE_MODE=rclone` *(or `rsync_ssh` — see Section 5)*
- `OFFSITE_DEST=<your private remote path>`

Run first deploy, create restricted DB role, and seed the Admin account:

```bash
REPO_URL=git@github.com:<OWNER>/<PRIVATE_REPO>.git \
MIGRATION_DATABASE_URL="postgresql://hpg_migrator:<STRONG_MIGRATOR_PASSWORD>@127.0.0.1:5432/hp_gas_ops" \
APP_DB_USER=hpg_app_user \
APP_DB_PASSWORD="<STRONG_APP_DB_PASSWORD>" \
sudo -E ./deploy/vps/deploy.sh

sudo -u hpg bash -c 'set -a; source /etc/hp-gas-ops/.env; set +a; cd /opt/hp-gas-ops/current && ADMIN_NAME="Dealership Admin" ADMIN_USERNAME="admin" ADMIN_PASSWORD="<STRONG_ADMIN_PASSWORD>" npm run seed'
```

---

## 4. `systemd` Service + Reverse Proxy with Automatic HTTPS

### 4.1 Install the `hp-gas-ops` systemd service

```bash
sudo cp /opt/hp-gas-ops/current/deploy/vps/hp-gas-ops.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now hp-gas-ops
sudo systemctl status hp-gas-ops
curl -s http://127.0.0.1:3000/health
```

### 4.2 Option A: Caddy (Recommended — automatic Let's Encrypt HTTPS + HTTP redirect)

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
sudo cp /opt/hp-gas-ops/current/deploy/vps/Caddyfile.example /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile   # Replace domain with yours
sudo systemctl enable --now caddy && sudo systemctl reload caddy
```

### 4.3 Option B: nginx + Let's Encrypt (`certbot`)

```bash
sudo apt install -y nginx certbot python3-certbot-nginx
sudo cp /opt/hp-gas-ops/current/deploy/vps/nginx.conf.example /etc/nginx/sites-available/hp-gas-ops
sudo ln -sf /etc/nginx/sites-available/hp-gas-ops /etc/nginx/sites-enabled/hp-gas-ops
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d ops.yourdealership.example
```

---

## 5. Automated Encrypted Backups (`23:30 IST`), Off-server Copy, Snapshots & Restore Drill

### 5.1 Enable the daily `23:30 IST` backup timer

```bash
sudo cp /opt/hp-gas-ops/current/deploy/vps/hp-gas-backup.service /etc/systemd/system/
sudo cp /opt/hp-gas-ops/current/deploy/vps/hp-gas-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now hp-gas-backup.timer
systemctl list-timers hp-gas-backup.timer
```

> Equivalent crontab fallback for user `hpg` (`23:30 IST = 18:00 UTC`):  
> `0 18 * * * set -a; source /etc/hp-gas-ops/.env; set +a; cd /opt/hp-gas-ops/current && npm run backup && ./deploy/vps/backup-offsite.sh >> /var/backups/hp-gas-ops/backup.log 2>&1`

### 5.2 Configure off-server copy (`deploy/vps/backup-offsite.sh`)

Choose **one** of the two built-in options in `/etc/hp-gas-ops/.env`:
1. **`OFFSITE_MODE=rclone` (Recommended):** Run `sudo -u hpg rclone config` once to connect an encrypted cloud bucket (S3-compatible India bucket or private Drive) and set `OFFSITE_DEST=myremote:hp-gas-ops-backups`.
2. **`OFFSITE_MODE=rsync_ssh`:** Set `OFFSITE_DEST=backupuser@office-nas.example:/srv/hp-gas-backups/` and `OFFSITE_SSH_KEY=/etc/hp-gas-ops/backup_id_ed25519`.

### 5.3 Second layer: VPS provider snapshots

Enable weekly automated **VPS disk snapshots** inside your cloud provider panel as a second safety net for full-OS recovery. Provider snapshots **complement**—never replace—the daily encrypted `pg_dump` files copied off-server.

### 5.4 Monthly Restore Drill Checklist

1. Pick the latest `.sql.enc` + `.sha256` from the **off-server copy** (not only the VPS local disk).
2. Create a scratch database (`createdb hp_gas_restore_drill`).
3. Run `npm run restore -- --file <backup.sql.enc> --target-url postgresql://.../hp_gas_restore_drill`.
4. Verify SHA-256 verification and decryption succeed without errors.
5. Query `stock_ledger_entries` totals and verify `POST /api/auth/login` works against the restored copy.
6. Drop the scratch DB (`dropdb hp_gas_restore_drill`) and log the drill date.

---

## 6. Uptime & Server Health Monitoring

1. **External phone alerts (`/health`):** Sign up for a free uptime monitor (e.g., UptimeRobot / Better Stack / Healthchecks) pointing at `https://<your-domain>/health` checking every 5 minutes for HTTP `200`, configured to alert the owner's phone via app push, SMS, or email.
2. **Daily backup freshness (<26h) & disk monitor:** Enable the daily systemd timer (`hp-gas-monitor.timer` runs `deploy/vps/health-monitor.sh` at 06:00 IST / 00:30 UTC):

```bash
sudo cp /opt/hp-gas-ops/current/deploy/vps/hp-gas-monitor.service /etc/systemd/system/
sudo cp /opt/hp-gas-ops/current/deploy/vps/hp-gas-monitor.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now hp-gas-monitor.timer
```

---

## 7. Deploys & Rollback

- **Normal deploy** (`deploy/vps/deploy.sh`): pulls from the private repo into `/opt/hp-gas-ops/releases/<timestamp>`, runs `npm ci --omit=dev`, **tests new migrations on a temporary cloned database copy first**, applies live migrations, restarts `hp-gas-ops`, verifies `/health`, keeps the previous 5 releases, and auto-rolls back if `/health` fails.
- **Manual rollback:**

```bash
sudo /opt/hp-gas-ops/current/deploy/vps/rollback.sh
```

*(If a bad migration altered schema/data, restore the pre-deploy encrypted backup with `npm run restore` after rolling back the code.)*

---

## 8. First Login Checklist: Admin 2FA & Trusted Kiosk Devices

1. **Enable Admin Two-Step Verification (TOTP):**
   - Sign in remotely over HTTPS -> open **Staff profile** (`staff-profile.html`) -> **Admin two-step verification (TOTP)** -> click **Set up authenticator app (TOTP)**.
   - Scan/enter the secret in Google Authenticator / 2FAS / Aegis, enter the 6-digit code, and **print/save the 8 single-use recovery codes offline**.
   - Note: Admin sessions automatically expire after **30 minutes of inactivity** (4 hours maximum lifetime) and lock for **15 minutes** after **5 failed 2FA checks**.
2. **Register Dealership Kiosk Devices (`Staff accounts -> Trusted kiosk devices`):**
   - Open `https://<your-domain>/pages/staff.html` on the **office entrance tablet** and **godown tablet/phone** (one at a time), enter a device name (e.g. `"Entrance Attendance Tablet"`, `"Godown Dispatch Phone"`), choose its scope (`attendance`, `godown`, or `both`), and click **Trust this device**.
   - That sets an `httpOnly`, `Secure` kiosk token cookie on that physical device. Employees **cannot** submit attendance scans (`POST /api/attendance/scan`) or fingerprint dispatch/return confirmations from unapproved home browsers.
   - If a tablet/phone is lost or replaced, click **Revoke** immediately in **Staff accounts** (logged in Audit Log).
