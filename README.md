# ROTA — Dijital Ulaşım Pazaryeri

Yolcular ile yasal izinli taksi ve özel transfer şoförlerini **gizlilik esaslı, gerçek zamanlı kontrollü canlı iş havuzu** üzerinden buluşturan komisyon esaslı dijital ulaşım pazaryeri.

## Temel İş Modeli (Kontrollü Canlı Havuz)
1. **Yolcu** talep oluşturur (`POST /api/rides`).
2. Talep **anonim** olarak gerçek zamanlı **Canlı İş Havuzu**'na düşer (`GET /api/pool` + WebSocket `POOL_RIDE_ADDED`).
   - Eşleşme öncesi şoförler yalnızca genel bölge, kategori, yolcu/bagaj sayısı, tahmini mesafe ve fiyat/kazanç bandını görür.
   - Yolcunun adı, telefonu, açık adresleri ve kesin ücreti **backend/API seviyesinde gizlenir**.
3. Onaylı ve online **Şoförler** talebe başvurur (`POST /api/rides/:id/apply`). Mükerrer başvuru engellenir.
4. **Yolcu** başvuran şoförleri (puan, araç, belge onayı, tahmini varış) karşılaştırıp birini seçer (`POST /api/rides/:id/select-driver`).
5. **Atomik Eşleşme** (`BEGIN IMMEDIATE` SQLite transaction): Çift rezervasyon engellenir, iş havuzdan anlık kaldırılır, diğer başvurular reddedilir ve özel bilgiler yalnızca eşleşen şoför ile yolcuya açılır.
6. Yolculuk tamamlandığında (`POST /api/rides/:id/complete`) değiştirilemez finansal defter (`RIDE_PAYMENT`, `PLATFORM_COMMISSION`, `DRIVER_PAYOUT`) kaydedilir.

## Mimari
- `shared/types.ts` — Ortak TypeScript sözleşmeleri ve WebSocket olay tipleri
- `server/` — Node.js 22 (`node:sqlite`), Express 5, `ws` WebSocket sunucusu, JWT kimlik doğrulama, denetim kayıtları ve otomatik testler
- `client/` — React 19, Vite 6, Tailwind CSS v4, mobil öncelikli koyu tema (Yolcu, Şoför ve Yönetici panelleri)

## Kurulum ve Çalıştırma
```bash
npm --prefix server install
npm --prefix client install
npm run build
npm test
```

Geliştirme / canlı çalıştırma:
```bash
# Terminal 1: Backend + WebSocket (:3001)
npm --prefix server run start

# Terminal 2: Frontend (:5173)
npm --prefix client run dev
```

## Demo Hesapları
- **Yolcu**: `ahmet@rota.app` / `Yolcu123!`
- **Şoför 1 (Onaylı & Online)**: `mehmet@rota.app` / `Sofor123!`
- **Şoför 2 (Onaylı & Online)**: `can@rota.app` / `Sofor123!`
- **Şoför 4 (Belge Onayı Bekliyor)**: `burak@rota.app` / `Sofor123!`
- **Yönetici (Admin)**: `admin@rota.app` / `Admin123!`
