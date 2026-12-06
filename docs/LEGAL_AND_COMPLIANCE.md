# Hukuki Uygunluk, KVKK, Taşımacılık ve Ödeme Mevzuatı Değerlendirmesi

> **KRİTİK UYARI:** Bu belge teknik mimarinin yasal gereksinimlere göre yapılandırılması amacıyla hazırlanmıştır; resmi hukuki mütalaa yerine geçmez. Yasal izinler, lisanslı ödeme kuruluşu sözleşmeleri ve vergi mükellefiyeti uzman hukukçular/mali müşavirler tarafından doğrulanmadan **canlı ticari faaliyet başlatılmamalıdır**. Sistem bu doğrultuda varsayılan olarak **`PILOT / TEST ORTAMI`** bayrağıyla çalışmaktadır.

---

## 1. Ulaşım ve Taşımacılık Mevzuatı (Türkiye)

### Teknik Olarak Uygulanan Kontroller
- Platform kendi filosunu işletmez; yalnızca **gerekli yasal izin ve yetki belgelerine sahip taşımacılar** ile yolcuları dijital ortamda buluşturan bir teknoloji/aracılık altyapısı sunar.
- Sürücü doğrulama modülünde 5 zorunlu belge türü (`KIMLIK`, `EHLIYET`, `RUHSAT`, `SIGORTA`, `YETKI_BELGESI`) olmadan ve yönetici onayı + son geçerlilik tarihi (`expires_at > now`) doğrulanmadan hiçbir sürücü **Online olamaz**, canlı iş havuzunu göremez ve taleplere başvuramaz.
- Eşleşme öncesi anonim bölge bazlı talep toplama ve yolcunun önceden teklif/sürücü seçmesi ile **rezervasyonlu/sözleşmeli taşıma** akışı desteklenmektedir.

### Hukuki İnceleme Gerektiren Konular (`UNKNOWN`)
- **`UNKNOWN` — Büyükşehir Belediyesi (UKOME) ve 5216 Sayılı Kanun Uyumu:** İstanbul ve diğer büyükşehirlerde elektronik ulaşım yönetim/aracılık lisansı (ör. İBB Ulaşım Teknolojileri / Elektronik Ulaşım Yönetimi Lisansı) gerekliliği, anlık vs. ileri saatli rezervasyon alt süre sınırları (ör. turizm taşımacılığında minimum ön rezervasyon süresi ve U-ETDS bildirim yükümlülüğü) yetkili ulaşım hukuku uzmanı tarafından doğrulanmalıdır.
- **`UNKNOWN` — 4925 Sayılı Karayolu Taşıma Kanunu ve U-ETDS Entegrasyonu:** D2, B2 veya TÜRSAB belgeli taşımalarda Ulaştırma ve Altyapı Bakanlığı **U-ETDS** (Ulaştırma Elektronik Takip ve Denetim Sistemi) sistemine yolcu/sefer bildirimlerinin platform tarafından mı yoksa yetki belgesi sahibi taşımacı tarafından mı yapılacağı netleştirilmelidir.
- **`UNKNOWN` — 6563 Sayılı Elektronik Ticaretin Düzenlenmesi Hakkında Kanun:** Aracı Hizmet Sağlayıcı (ETBİS kaydı, ticari elektronik ileti İYS entegrasyonu, aracılık sözleşmesi zorunlu unsurları) yükümlülükleri ticari açılış öncesi tamamlanmalıdır.

---

## 2. 6698 Sayılı Kişisel Verilerin Korunması Kanunu (KVKK)

### Teknik Olarak Uygulanan Kontroller
1. **Veri Minimizasyonu ve Eşleşme Öncesi Anonimizasyon:** Eşleşme kesinleşmeden önce yolcunun adı, telefonu, açık adresi, kesin koordinatları ve özel notları hiçbir sürücüye gösterilmez; SQL ve API katmanında maskelenir.
2. **Amaçla Sınırlılık ve Yetki Matrisi:** Özel iletişim ve adres verileri yalnızca aktif eşleşmenin taraflarına açılır. Tüm özel veri okumaları ve yetkisiz erişim girişimleri `security_audit_logs` tablosuna zaman damgası, IP ve kullanıcı kimliği ile kaydedilir.
3. **Aydınlatma ve Açık Rıza Kaydı:** Kayıt esnasında KVKK Aydınlatma Metni onayı (`kvkkConsentAt`) zorunlu tutulur ve veritabanında zaman damgasıyla saklanır.
4. **Güvenli Belge Saklama:** Sürücü kimlik/ehliyet/ruhsat dosyaları genel web dizini dışında (`uploads/`) rastgele UUID adlarıyla saklanır, dosya sihirli baytları (magic bytes) doğrulanır ve yalnızca belge sahibi ile yetkili yönetici indirebilir.

### Hukuki İnceleme Gerektiren Konular (`UNKNOWN`)
- **`UNKNOWN` — VERBİS Kayıt Yükümlülüğü ve Saklama/İmha Politikası:** Veri sorumlusunun yıllık çalışan/mali bilanço kriterlerine göre VERBİS kaydı, yurt içi sunucu barındırma (bulut sağlayıcı açık rıza metinleri) ve yasal zamanaşımı sonrası otomatik veri silme/anonimleştirme süreleri KVKK uzmanınca onaylanmalıdır.

---

## 3. Ödeme Hizmetleri (6493 Sayılı Kanun) ve Vergilendirme

### Teknik Olarak Uygulanan Kontroller
- Platform kart verilerini kendi sunucularında **asla saklamaz** (PCI-DSS kapsam dışı tokenizasyon/ödeme geçidi mimarisi).
- `PaymentProviderService` katmanında `TEST` ve `LIVE` ortamları kesin biçimde ayrılmıştır (`PAYMENT_ENV=test | sandbox | live`). Resmi `Stripe` SDK ve HMAC-SHA256 imzalı `iyzico` pazaryeri alt üye işyeri (sub-merchant) adaptörü entegre edilmiştir.
- Her işlem için brüt tutar, platform komisyonu (baz puan — bps), sürücü net hakedişi, iptal kesintisi ve iade kalemleri değiştirilemez finansal defter (`payment_transactions` ve `payout_records`) olarak tutulur.

### Hukuki ve Mali İnceleme Gerektiren Konular (`UNKNOWN`)
- **`UNKNOWN` — 6493 Sayılı Kanun Emanet Hesabı / Pazaryeri Lisansı:** Türkiye'de yolcudan tahsil edilen tutarın sürücüye aktarılmasında TCMB/BDDK lisanslı bir ödeme kuruluşunun (ör. iyzico Korumalı Pazaryeri Çözümü, Param, Sipay, PayTR) Pazaryeri/Alt Üye İşyeri sözleşmesi zorunludur; platform kendi banka hesabında lisanssız emanet fon tutmamalıdır.
- **`UNKNOWN` — KDV Oranları, Tevkifat ve Elektronik Belge (e-Fatura / e-Arşiv):** Taşıma hizmetinin faturasının taşımacı tarafından yolcuya kesilmesi, platformun ise taşımacıya yalnızca **Aracılık Komisyon Faturası** kesmesi modeli ile elektronik ticaret stopajı (193 sayılı GVK / KVK aracı hizmet sağlayıcı tevkifatı) mali müşavir tarafından onaylanmalıdır.
