# UlaşımAğı — Belgeli Dijital Ulaşım Pazaryeri (MVP)

UlaşımAğı, yolculuk talebi olan yolcular ile yasal taşıma belgeleri doğrulanmış ulaşım sağlayıcılarını gerçek zamanlı ve komisyon temelli bir pazaryerinde buluşturan tam kapsamlı (Full-Stack) web uygulamasıdır.

> **ÖNEMLİ UYUMLULUK NOTU (`PILOT / TEST ORTAMI`):** Bu sistem varsayılan olarak `ALLOW_LIVE_COMMERCIAL=false` ve `PAYMENT_ENV=TEST` modunda çalışır. Yetkili hukuk/mevzuat onayı alınmadan canlı ticari tahsilat simülasyonu yapılmaz; hukuki/idari doğrulama gerektiren başlıklar [`docs/LEGAL_AND_COMPLIANCE.md`](docs/LEGAL_AND_COMPLIANCE.md) içinde açıkça `UNKNOWN` olarak işaretlenmiştir.

---

## 1. Değişmez Ürün ve Gizlilik Kuralları

1. **İlk Tıklayan Kazanmaz — Seçim Daima Yolcudur:** Sürücüler canlı iş havuzundaki taleplere yalnızca fiyat, tahmini varış süresi (ETA) ve açıklama notu ile başvurur. Eşleşme yalnızca yolcunun başvuran sürücüleri karşılaştırıp açıkça bir sürücüyü seçmesiyle oluşur.
2. **Eşleşme Öncesi Sıfır Özel Veri Sızıntısı:** Eşleşme kesinleşene kadar sürücülere yolcu adı, telefonu, tam açık adresi, kesin koordinatları ve özel notları **sunucu, veritabanı sorgusu, REST DTO ve WebSocket katmanlarında** kesin olarak gösterilmez (`PublicPoolTripDTO`). Başvuru notlarında telefon/e-posta/URL paylaşımı sunucu tarafında engellenir (`400 CONTACT_LEAK_BLOCKED`).
3. **Atomik Eşleşme ve Yarış Durumu Koruması:** Yolcunun sürücü seçimi; `Idempotency-Key` kontrolü, `BEGIN IMMEDIATE` veritabanı kilidi, kısmi benzersiz indeksler (`idx_matches_single_active`, `idx_matches_active_app`), sürücü çakışma kontrolü ve ödeme ön provizyonu (escrow hold) ile 3 fazlı atomik akışta yürütülür.
4. **Belge Doğrulama ve Süre Takibi:** Kimlik, ehliyet, ruhsat, zorunlu trafik sigortası ve yasal taşıma yetki belgesi tam ve geçerli olmayan sürücüler canlı havuzu göremez ve teklif veremez. Belge süresi dolduğu anda sürücü erişimi gerçek zamanlı olarak durdurulur.

---

## 2. Sistem Mimarisi ve Klasör Yapısı

Üç ana uygulama tek bir backend, SQLite (WAL) veritabanı, RBAC katmanı ve gerçek zamanlı WebSocket (`/api/ws`) merkezi üzerinde çalışır:

- **Yolcu Uygulaması (`PASSENGER`):** Kayıt/giriş, iletişim OTP doğrulaması, şifre sıfırlama, talep oluşturma, canlı sürücü tekliflerini karşılaştırma (fiyat/ETA/puan), sürücü seçimi, 4 haneli biniş PIN doğrulaması, canlı durum takibi, iptal/ücret kuralları, geçmiş ödemeler, değerlendirme ve destek talebi.
- **Sürücü Uygulaması (`DRIVER`):** Kayıt/giriş, araç ve IBAN profili, 5 zorunlu yasal belgenin sihirli bayt (magic-byte) doğrulamalı yüklenmesi, çevrimiçi/çevrimdışı durumu, bölge/kategori filtreli gerçek zamanlı anonim iş havuzu, teklif verme/geri çekme, PIN ile yolculuk başlatma, durum ilerletme ve net hakediş takibi.
- **Yönetim ve Operasyon Merkezi (`ADMIN`):** Canlı KPI panosu, anlık **Acil SOS İhbar ve Müdahale** panosu, belge onay/ret kuyruğu (tüm belgeler onaylandığında otomatik sürücü aktivasyonu), canlı operasyon izleme ve müdahale, kullanıcı askıya alma, komisyon/iptal politikası yönetimi, emanet/iade/hakediş mutabakatı, destek biletleri, güvenlik/denetim logları, CSV rapor indirme ve `VACUUM INTO` anlık veritabanı yedeği.
- **Faz 2 Canlı Operasyon & Uyumluluk Modülleri:**
  - **İstanbul Vektör Rota Haritası & Haversine Mesafe/Bütçe Motoru (`IstanbulRouteMap`):** Kıtalararası Boğaz geçişi tespiti, dinamik km/dakika ve kategori bazlı önerilen bütçe hesabı.
  - **Canlı Sürücü Telemetrisi (`/api/trips/:id/telemetry`):** Yalnızca eşleşme kesinleştikten sonra açılan, WebSocket (`trip:telemetry_updated`) destekli canlı araç ilerleme ve kalan süre takibi.
  - **Denetlenebilir Eşleşme İçi Mesajlaşma (`/api/trips/:id/messages`):** Aktif eşleşmede yolcu ve seçilen sürücü arasında gerçek zamanlı, tamamlandığında salt okunur arşive dönüşen güvenli mesajlaşma.
  - **Acil Güvenlik / SOS Alarmı (`/api/trips/:id/sos` & `/api/admin/sos`):** Aktif yolculukta tek tıkla Operasyon Merkezine canlı WebSocket (`admin:sos_alert`) alarmı düşüren acil müdahale akışı.
  - **Dijital Mutabakat Bilgi Fişi (`/api/trips/:id/receipt`) & KVKK m.11 Kişisel Veri Özeti (`/api/auth/kvkk-export`).**

```text
├── docs/
│   ├── ARCHITECTURE_AND_PLAN.md   # Sistem mimarisi, durum makineleri ve modül sınırları
│   └── LEGAL_AND_COMPLIANCE.md    # KVKK, taşımacılık, ödeme, vergi incelemesi ve UNKNOWN listesi
├── src/
│   ├── shared/contracts.ts        # Paylaşımlı Zod şemaları, tipler ve anonim/özel DTO sözleşmeleri
│   ├── server/
│   │   ├── db/                    # node:sqlite WAL veritabanı şeması, işlem kilidi ve pilot seed
│   │   ├── middleware/            # Oturum/RBAC doğrulama, kayan pencereli rate-limit, hata yönetimi
│   │   ├── realtime/wsHub.ts      # Kimlik doğrulamalı WebSocket merkezi ve talep zaman aşımı tarayıcısı
│   │   ├── services/              # Gizlilik koruyucu, atomik eşleşme motoru, ödeme geçidi, güvenlik
│   │   ├── routes/                # auth, driver, trips, admin REST yönlendiricileri
│   │   ├── app.ts                 # Express uygulama fabrikası
│   │   └── index.ts               # Birleşik geliştirme (Vite middleware) ve üretim sunucusu (0.0.0.0:3000)
│   └── client/
│       ├── components/            # Toast bildirim sağlayıcısı
│       ├── lib/                   # Göreli URL API istemcisi ve otomatik yeniden bağlanan WebSocket kancası
│       └── views/                 # AuthView, PassengerPortal, DriverPortal, AdminPortal
└── tests/                         # E2E 12 adım, gizlilik/güvenlik, eşzamanlılık ve React DOM testleri
```

---

## 3. Kurulum, Çalıştırma ve Test Komutları

Sistem **Node.js >= 22.5** (yerleşik `node:sqlite` modülü) üzerinde ek derleme aracı gerektirmeden çalışır.

```bash
# Bağımlılıkları yükle
npm install

# Geliştirme sunucusunu başlat (Backend API + WebSocket + Vite HMR aynı 0.0.0.0:3000 portunda)
npm run dev

# Tip kontrolü (Frontend + Backend)
npm run typecheck

# Üretim derlemesi (dist/client ve dist/server)
npm run build

# Üretim sunucusunu başlat
npm start

# Tüm otomatik test paketlerini çalıştır (E2E, Gizlilik, Yarış Durumu, React UI)
npm test
```

---

## 4. Pilot Test Hesapları ve Ödeme Kartları

Sunucu ilk açılışta (veya `npm run seed` ile) test verilerini otomatik yükler:

| Rol | Ad Soyad | E-posta | Şifre | Durum |
|---|---|---|---|---|
| **Yönetici (`ADMIN`)** | Deniz Korkmaz | `operasyon@ulasimagi.test` | `Admin1234!` | Tam yetkili operasyon yöneticisi |
| **Yolcu (`PASSENGER`)** | Elif Yılmaz | `elif.yilmaz@yolcu.test` | `Yolcu1234!` | 2 sürücü teklifi bekleyen açık talebi mevcut |
| **Yolcu (`PASSENGER`)** | Mert Kaya | `mert.kaya@yolcu.test` | `Yolcu1234!` | Tamamlanmış yolculuk ve ödeme kaydı mevcut |
| **Onaylı Sürücü (`DRIVER`)** | Ahmet Demir | `ahmet.demir@surucu.test` | `Surucu1234!` | 5/5 belge onaylı, çevrimiçi (`34 ULA 101`) |
| **Onaylı Sürücü (`DRIVER`)** | Zeynep Arslan | `zeynep.arslan@surucu.test` | `Surucu1234!` | 5/5 belge onaylı, çevrimiçi (`34 ULA 205`) |
| **Aday Sürücü (`DRIVER`)** | Can Öztürk | `can.ozturk@surucu.test` | `Surucu1234!` | 5 belgesi admin onayı bekliyor (`PENDING`) |

**Test Ödeme Kartı Jetonları (`PAYMENT_ENV=TEST`):**
- `pm_test_card_visa_4242` — Başarılı ön provizyon (Visa **** 4242)
- `pm_test_card_mastercard_5555` — Başarılı ön provizyon (Mastercard **** 5555)
- `pm_test_card_decline` — Yetersiz bakiye / ret testi (`402 PAYMENT_DECLINED` ve atomik geri alma)

---

## 5. Ortam Değişkenleri

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `PORT` | `3000` | HTTP + WebSocket dinleme portu (`0.0.0.0` üzerinde yayınlanır) |
| `DB_PATH` | `./data/marketplace.sqlite` | SQLite WAL veritabanı dosya yolu |
| `PAYMENT_PROVIDER` | `test_escrow` | `test_escrow` \| `stripe` \| `iyzico` |
| `PAYMENT_ENV` | `TEST` | `TEST` \| `LIVE` |
| `ALLOW_LIVE_COMMERCIAL` | `false` | Hukuki izinler doğrulanmadan `true` yapılmamalıdır |
| `STRIPE_SECRET_KEY` | — | `PAYMENT_PROVIDER=stripe` seçildiğinde gerekli API anahtarı |
| `IYZICO_API_KEY` / `IYZICO_SECRET_KEY` | — | `PAYMENT_PROVIDER=iyzico` seçildiğinde gerekli anahtarlar |

---

## 6. Bilinen Hukuki / Operasyonel `UNKNOWN` Başlıkları

Canlı ticari yayına geçmeden önce yetkili hukuk ve mali müşavirlik onayı gerektiren maddeler (`UNKNOWN`):
- `UNKNOWN-1`: Büyükşehir belediyeleri UKOME düzenlemeleri kapsamında dijital ulaşım aracılık/elektronik çağrı merkezi lisans gereklilikleri (5216 s. Kanun).
- `UNKNOWN-2`: Şehir içi/şehirlerarası kategori bazında hangi taşıma yetki belgelerinin (D2, B2, Turizm Güzergah Belgesi, Tahditli Plaka) zorunlu kabul edileceği ve U-ETDS bildirim yükümlülüğü (4925 s. Kanun).
- `UNKNOWN-3`: ETBİS kaydı ve Ticari İletişim/İYS entegrasyonu (6563 s. Kanun).
- `UNKNOWN-4`: KVKK VERBİS sicil kaydı muafiyet/yükümlülük durumu ve saklama-imha süreleri (6698 s. Kanun).
- `UNKNOWN-5`: 6493 s. Kanun kapsamında pazaryeri emanet (escrow) ve alt üye işyeri (sub-merchant) sözleşmesi.
- `UNKNOWN-6`: Sürücü mükellefiyet türüne göre KDV tevkifatı, stopaj ve e-Arşiv / e-Fatura otomasyonu.
