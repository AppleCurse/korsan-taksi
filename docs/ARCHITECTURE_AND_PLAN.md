# UlaşımAğı — Dijital Ulaşım Aracılık Pazaryeri
## Mimari Tasarım, Ortam Doğrulaması, Görev Dağılımı ve API Sözleşmeleri (FAZ 0 & FAZ 1)

### 1. Çalışma Ortamı Doğrulaması (Gerçek Yetenek Tespiti)
Geliştirme başlangıcında çalışma ortamı doğrudan test edilerek aşağıdaki bulgular doğrulanmıştır:
- **İşletim Sistemi ve Çalışma Zamanı:** Linux x86_64, Node.js `v22.22.3`, npm `10.9.8`, Python `3.11.2`, `build-essential` ve yerel `libsqlite3-0` kurulu.
- **Ajan Çalışma Modeli Doğrulaması:** Mevcut çalışma ortamı, bağımsız alt süreç ajanları (`sub-agent process spawning`) barındırmayan tek oturumlu bir ajan ortamıdır ve oturum takibi tek çalışma dalı (`arena/d29a2a83-korsan-taksi`) üzerinden yürütülmektedir. Talimat gereği (*"Ajanların gerçek çalışma yeteneklerini doğrula. Mevcut ortam desteklemiyorsa çalışıyormuş gibi raporlama yapma"*), sahte alt ajan veya sahte dal raporlaması **yapılmamaktadır**. Bunun yerine 7 uzmanlık alanı kesin dosya/modül sınırlarıyla (`src/shared`, `src/server/{auth,trips,matching,finance,admin,realtime}`, `src/client/{passenger,driver,admin}`, `tests/`) ayrıştırılmış ve bağımsız dosya/araç işlemleri paralel araç çağrılarıyla yürütülmüştür.
- **Tarayıcı / E2E Test Ortamı Doğrulaması:** Sandbox dış ağ erişimi yalnızca paket depolarına (`registry.npmjs.org`, `pypi.org`, `github.com`) açıktır ve sistemde önceden kurulu fiziksel bir Chromium/Firefox ikili dosyası bulunmamaktadır. Bu nedenle:
  1. Tam yığın API + gerçek WebSocket + veritabanı uçtan uca testleri gerçek HTTP/WS sunucusu üzerinde çalıştırılmaktadır.
  2. Arayüz (DOM) ve kullanıcı etkileşim testleri `Vitest` + `@testing-library/react` + `happy-dom` ile **gerçek çalışan backend ve WebSocket sunucusuna bağlanarak** doğrulanmaktadır.
  3. Canlı önizleme sunucusu `0.0.0.0:3000` üzerinde gerçek tarayıcı erişimine sunulmaktadır. Fiziksel mobil/masaüstü tarayıcı piksel/GPU davranışları doğrulanana kadar raporda açıkça `UNKNOWN` olarak işaretlenmektedir.

---

### 2. Modüler Uzmanlık Sınırları (Çakışmasız Dosya Mimarisi)

| Uzmanlık Alanı | Sorumlu Modül / Dizin | Kapsam |
|---|---|---|
| **Üst Mimari & Sözleşmeler** | `src/shared/contracts.ts`, `src/server/index.ts`, `docs/` | Ortak veri şemaları (Zod + TypeScript), entegrasyon, kalite kapıları |
| **Backend & Veritabanı** | `src/server/db/`, `src/server/realtime/wsHub.ts`, `src/server/middleware/` | WAL modlu SQLite, `BEGIN IMMEDIATE` atomik transaction altyapısı, gerçek WebSocket olay dağıtımı, rate-limit, hata yönetimi, yedekleme |
| **Eşleşme & Güvenlik** | `src/server/services/privacyGuard.ts`, `src/server/services/matchingService.ts`, `src/server/routes/auth.ts` | Eşleşme öncesi anonimizasyon, RBAC, oturum güvenliği, belge geçerlilik kontrolü, çakışma önleme, idempotency, yetkisiz erişim loglama |
| **Finans & Ödeme** | `src/server/services/paymentProvider.ts`, `src/server/routes/finance.ts` | Resmi `stripe` SDK + HMAC imzalı `iyzico` pazaryeri adaptörü + Test/Canlı ortam ayrımı, emanet ön provizyon, komisyon/hakediş defteri, iade ve iptal ücretleri |
| **Yolcu Uygulaması** | `src/client/views/PassengerPortal.tsx` | Talep sihirbazı, gerçek zamanlı başvuru karşılaştırma, sürücü seçimi, biniş PIN ve canlı yolculuk takibi, ödeme geçmişi, değerlendirme |
| **Sürücü Uygulaması** | `src/client/views/DriverPortal.tsx` | Araç/profil yönetimi, güvenli belge yükleme, online/offline kontrolü, canlı iş havuzu, bölgesel filtre, teklif verme, aktif yolculuk ve kazançlar |
| **Yönetim Merkezi** | `src/client/views/AdminPortal.tsx`, `src/server/routes/admin.ts` | Operasyon KPI paneli, kullanıcı yönetimi, belge onay/ret kuyruğu, canlı izleme, komisyon ayarları, hakediş ödeme, şikâyet/destek, CSV rapor ve denetim kayıtları |
| **Test & Doğrulama** | `tests/{security-privacy,concurrency-matching,e2e-lifecycle,ui-browser}.test.*` | Güvenlik/gizlilik sızıntı testleri, eşzamanlı yarış durumu (race condition) testleri, 12 adımlı MVP uçtan uca akış ve UI testleri |

---

### 3. Temel Ürün ve Gizlilik Kuralları (Değiştirilemez Mimari İlkeler)
1. **İlk Başvuran Otomatik İşi Alamaz:** Sürücüler yalnızca fiyat teklifi (`proposedPriceTry`), tahmini varış süresi (`etaMinutes`) ve iletişim bilgisi içermeyen kısa not ile başvurur. Kesin seçim yetkisi yalnızca talebi oluşturan yolcudadır.
2. **Eşleşme Öncesi Sıfır Kişisel Veri Sızıntısı (Backend Zorunlu):**
   - `OPEN` durumundaki taleplerde sürücülere ve havuz API/WebSocket yayınlarına **yalnızca**: `id`, `pickupRegion`, `dropoffRegion`, `vehicleCategory`, `passengerCount`, `luggageCount`, `vehicleRequirements`, `scheduledAt`, `isImmediate`, `estimatedDistanceKm`, `passengerOfferTry`, `expiresAt`, `applicationCount` alanları döner.
   - `passengerName`, `passengerPhone`, `pickupExactAddress`, `dropoffExactAddress`, `pickupLat`, `pickupLng`, `dropoffLat`, `dropoffLng`, `privateNotes`, `boardingPin` alanları SQL projeksiyonu ve `privacyGuard` katmanında **kesinlikle filtrelenir**.
   - Eşleşme kesinleştiğinde (`MATCHED` ve sonrası) bu özel alanlar **yalnızca** ilgili yolcuya, seçilen sürücüye ve yetkili operasyon yöneticisine açılır. Diğer sürücülerin veya yetkisiz kullanıcıların erişim girişimleri `HTTP 403` ile reddedilir ve `security_audit_logs` tablosuna kaydedilir.
3. **Atomik Eşleşme ve Çakışma Önleme:**
   - `POST /api/trips/:tripId/select-driver` uç noktası `Idempotency-Key` başlığı ve SQLite `BEGIN IMMEDIATE` kilidi ile çalışır.
   - Aynı talebe eşzamanlı iki seçim isteği geldiğinde yalnızca ilki başarılı olur (`UNIQUE(trip_request_id)` kısıtı + durum kontrolü), tekrarlanan aynı idempotency anahtarı aynı tutarlı yanıtı döner, seçilen sürücünün halihazırda aktif başka bir anlık yolculuğu varsa çakışma engellenir (`409 CONFLICT`).

---

### 4. API Sözleşmeleri Özeti
- **Kimlik ve Oturum (`/api/auth/*`):**
  - `POST /api/auth/register` (Yolcu / Sürücü kayıt + KVKK aydınlatma onayı + doğrulama kodu üretimi)
  - `POST /api/auth/verify-contact` (E-posta / Telefon OTP doğrulaması)
  - `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
  - `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`
  - `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id`
- **Sürücü Profil, Araç ve Belgeler (`/api/driver/*`):**
  - `GET /api/driver/profile`, `PUT /api/driver/vehicle`, `POST /api/driver/availability`
  - `POST /api/driver/documents` (`multipart/form-data`, magic-byte doğrulamalı PDF/PNG/JPEG)
  - `GET /api/driver/documents/:id/download` (Sadece belge sahibi sürücü veya Admin)
  - `GET /api/driver/pool` (Bölge ve kategori filtreli, anonimize canlı iş havuzu)
  - `GET /api/driver/applications`, `GET /api/driver/earnings`
- **Yolculuk Talebi, Başvuru ve Eşleşme (`/api/trips/*`):**
  - `POST /api/trips` (Yolcu talep oluşturma)
  - `GET /api/trips` (Rol bazlı yolculuk listesi)
  - `GET /api/trips/:id` (Yetki denetimli talep detayı; yetkisiz erişim loglanır ve 403 döner)
  - `GET /api/trips/:id/private` (Eşleşme sonrası özel iletişim ve açık adres uç noktası — sıkı yetki kontrolü + güvenlik logu)
  - `POST /api/trips/:id/apply` (Onaylı ve geçerli belgeli sürücü başvurusu)
  - `DELETE /api/trips/:id/applications/:appId` (Sürücü başvuru geri çekme)
  - `POST /api/trips/:id/select-driver` (Atomik yolcu seçimi + ön provizyon + WebSocket yayını)
  - `POST /api/trips/:id/status` (`DRIVER_EN_ROUTE`, `DRIVER_ARRIVED`, `IN_PROGRESS` [PIN doğrulamalı], `COMPLETED`)
  - `POST /api/trips/:id/cancel` (İptal ve havuza yeniden açma / iptal ücreti kuralları)
  - `POST /api/trips/:id/reviews` (Çift yönlü puanlama ve yorum)
- **Destek & Şikâyet (`/api/tickets/*`):**
  - `POST /api/tickets`, `GET /api/tickets`
- **Yönetim ve Operasyon Merkezi (`/api/admin/*`):**
  - `GET /api/admin/dashboard`
  - `GET /api/admin/users`, `PATCH /api/admin/users/:id/status`
  - `GET /api/admin/documents`, `POST /api/admin/documents/:id/review`
  - `GET /api/admin/operations` (Canlı talepler, başvurular, eşleşmeler, yolculuklar)
  - `GET /api/admin/finance`, `PUT /api/admin/settings/commission`, `POST /api/admin/payouts/:id/settle`, `POST /api/admin/payments/:id/refund`
  - `GET /api/admin/tickets`, `PATCH /api/admin/tickets/:id`
  - `GET /api/admin/audit-logs`, `GET /api/admin/reports/export`
  - `POST /api/admin/system/backup`
- **Gerçek Zamanlı WebSocket (`/api/ws`):**
  - Olaylar: `connected`, `pool:trip_created`, `pool:trip_updated`, `pool:trip_removed`, `pool:trip_expired`, `trip:application_created`, `trip:application_withdrawn`, `trip:matched`, `trip:status_changed`, `trip:cancelled`, `driver:document_reviewed`, `admin:alert`.
