# ROTA — Kalıcı Veri Mimarisi, Yedekleme ve PostgreSQL Geçiş Planı (FAZ P0.2)

## 1. Altyapı Karşılaştırması: Render Starter + Persistent Disk (SQLite) vs. PostgreSQL

| Kriter | Seçenek A: Render Starter + Persistent Disk + SQLite | Seçenek B: Managed PostgreSQL |
|---|---|---|
| **Veri Kalıcılığı** | Kalıcı (`/var/data` SSD disk, deploy/restart sonrası korunur) | Kalıcı (yönetilen bulut PostgreSQL, otomatik snapshot) |
| **Eşzamanlılık / Ölçek** | Tek sunucu instance'ı (`BEGIN IMMEDIATE` ile seri yazma), ~50–200 aktif sürücü ve 500–2000 günlük yolculuk için yeterli | Çoklu sunucu (horizontal scaling), satır bazlı kilitleme (`SELECT ... FOR UPDATE`), yüksek yazma hacmi |
| **Geçiş Maliyeti ve Risk** | Düşük risk — mevcut `node:sqlite` (`DatabaseSync`) ve 21 testlik atomik motor doğrudan korunur | Yüksek efor — tüm 15+ senkron DB çağrısının asenkron `pg` havuzuna dönüştürülmesi gerekir |
| **Uygulanan Karar** | **P0.2 Acil Üretim Çözümü**: `render.yaml` `plan: starter` + `/var/data` Persistent Disk (`DB_PATH`, `UPLOAD_DIR`, `BACKUP_DIR`) | **P1 Hedef Ölçek**: 50 sürücü / 500 yolcu pilotu sonrası çoklu sunucuya geçerken uygulanacak |

---

## 2. Üretim Depolama Düzeni (Render Starter Disk: `/var/data`)

- **Veritabanı (`DB_PATH`)**: `/var/data/marketplace.sqlite` (WAL modu aktif)
- **Sürücü Belgeleri (`UPLOAD_DIR`)**: `/var/data/uploads` (magic-byte doğrulamalı, `0o600` izinli)
- **Yedekler (`BACKUP_DIR`)**: `/var/data/backups` (`VACUUM INTO` ile tutarlı çevrimiçi SQLite anlık görüntüsü)

---

## 3. Yedekleme ve Geri Yükleme Prosedürü

### Yedek Alma
1. Yönetici panelinden `POST /api/admin/system/backup` çağrılır veya sunucuda:
   ```bash
   sqlite3 /var/data/marketplace.sqlite "VACUUM INTO '/var/data/backups/rota-$(date +%Y%m%d-%H%M%S).sqlite';"
   ```
2. `VACUUM INTO` işlemi WAL günlüklerini tek bir tutarlı `.sqlite` dosyasında birleştirir; canlı trafiği kilitlemez.

### Geri Yükleme
1. Sunucuyu durdurun (`render` servisini suspend edin veya bakım moduna alın).
2. Mevcut bozuk dosyayı yedekleyin ve doğrulanan yedeği geri koyun:
   ```bash
   cp /var/data/marketplace.sqlite /var/data/marketplace.sqlite.corrupt.bak
   rm -f /var/data/marketplace.sqlite-wal /var/data/marketplace.sqlite-shm
   cp /var/data/backups/rota-YYYYMMDD-HHMMSS.sqlite /var/data/marketplace.sqlite
   ```
3. Servisi başlatın ve `/api/health` ile bütünlük kontrolü yapın.

---

## 4. Sıfır Veri Kayıplı PostgreSQL Geçiş Planı (Faz P1)

1. **Şema Eşlemesi**:
   - SQLite `TEXT PRIMARY KEY` -> PostgreSQL `TEXT PRIMARY KEY` (veya `UUID`)
   - SQLite `INTEGER` boolean (`0/1`) -> PostgreSQL `BOOLEAN`
   - SQLite `REAL` tutarlar -> PostgreSQL `NUMERIC(12,2)` (kuruş hassasiyeti)
   - Kısmi benzersiz indeksler (`idx_matches_single_active`, `idx_matches_active_app`) PostgreSQL'de birebir desteklenir.
2. **Kilitleme Eşlemesi**:
   - SQLite `BEGIN IMMEDIATE` -> PostgreSQL `BEGIN` + `SELECT ... FROM trip_requests WHERE id = $1 FOR UPDATE`.
3. **Veri Taşıma Adımları**:
   - `pgloader` veya Node ETL betiği ile `/var/data/marketplace.sqlite` içindeki 20 tablo foreign-key sırasına göre PostgreSQL'e aktarılır.
   - Satır sayıları ve finansal toplamlar (`SUM(gross_amount_try)`, `SUM(commission_amount_try)`) doğrulanmadan canlı trafik yönlendirilmez.
