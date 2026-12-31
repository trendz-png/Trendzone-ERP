# Windows 11 Pro Prerequisite Guide — Dell Latitude 5300 (Intel)

Detected machine details:
- **Manufacturer / Model**: Dell Inc. Latitude 5300
- **Processor**: Intel (`GenuineIntel`)
- **OS**: Microsoft Windows 11 Pro
- **WSL Default Version**: `2` (already installed)
- **Hardware Virtualization**: Currently **Disabled** (`VirtualizationFirmwareEnabled = False`)
- **Docker Desktop**: Not installed
- **PostgreSQL CLI (`pg_dump`, `pg_restore`, `psql`)**: Not on `PATH`

## 1. Enable Intel Virtualization in Dell BIOS/UEFI
1. Restart the laptop and tap **F2** repeatedly on the Dell logo to enter BIOS Setup.
2. Go to **Virtualization Support → Virtualization**.
3. Check **Enable Intel Virtualization Technology** (and **VT for Direct I/O** if desired).
4. Click **Apply → Exit** and boot back into Windows.
5. Verify in PowerShell:
   ```powershell
   (Get-CimInstance Win32_Processor).VirtualizationFirmwareEnabled
   # Expected output: True
   ```

## 2. Install Docker Desktop (WSL 2 Backend)
1. Download Docker Desktop for Windows from the official Docker site: https://www.docker.com/products/docker-desktop/
2. Run the installer with **Use WSL 2 instead of Hyper-V** enabled.
3. Restart if prompted, launch Docker Desktop, and verify:
   ```powershell
   docker --version
   docker compose version
   ```
4. Start the private TrendzOne ERP staging stack:
   ```powershell
   docker compose -f deploy/docker-compose.staging.yml --env-file .env.staging up -d --build
   ```
   Expected local staging URLs: `http://127.0.0.1:8080` and Mailpit `http://127.0.0.1:8026`.

## 3. Install PostgreSQL 18 Client Tools (`pg_dump`, `pg_restore`, `psql`)
1. Download the official Windows installer from https://www.enterprisedb.com/downloads/postgres-postgresql-downloads (PostgreSQL 18).
2. During setup, select **Command Line Tools** (you do **not** need the full server service since `npm run db` uses embedded PostgreSQL).
3. Add `C:\Program Files\PostgreSQL\18\bin` to your Windows `PATH`, then verify:
   ```powershell
   pg_dump --version
   pg_restore --version
   psql --version
   ```
4. Run `BACKUP-ERP.bat` to create a timestamped backup.
