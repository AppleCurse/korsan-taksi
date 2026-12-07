# ROTA — Canlıya / Pilot Ortamına Alma Rehberi

Bu rehber, arkadaşların ve pilot kullanıcıların kendi telefon/tarayıcılarından erişebilmesi için uygulamayı Docker veya bir bulut/VPS sunucusu üzerinde HTTPS ile yayına almayı anlatır.

---

## 1. Tek Komutla Docker ile Çalıştırma (VPS / Bulut Sunucu)

Sunucuda `git` ve `docker` (`docker compose`) kurulu olmalıdır:

```bash
git clone https://github.com/AppleCurse/korsan-taksi.git
cd korsan-taksi
cp .env.example .env
docker compose up -d --build
```

Uygulama `http://<SUNUCU_IP>:3000` adresinde ayağa kalkar. Veritabanı (`data/`), belgeler (`uploads/`) ve yedekler (`backups/`) kalıcı disk üzerinde saklanır.

Sağlık kontrolü:
```bash
curl http://localhost:3000/api/health
```

---

## 2. Alan Adı + Ücretsiz Otomatik HTTPS (Caddy ile)

WebSocket (`/api/ws`) ve güvenli çerezler için HTTPS önerilir. Sunucuya Caddy kurup `/etc/caddy/Caddyfile` dosyasına şunu eklemeniz yeterlidir:

```caddy
rota.alanadiniz.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy otomatik olarak Let's Encrypt SSL sertifikası alır ve WebSocket bağlantılarını doğrudan geçirir.

---

## 3. Yönetilen PaaS (Railway / Render / Fly.io)

Depodaki `Dockerfile` doğrudan Railway, Render ve Fly.io tarafından tanınır:
1. GitHub deposunu (`AppleCurse/korsan-taksi` — `main` dalı) bağlayın.
2. Kalıcı disk (Persistent Volume) olarak `/app/data` ve `/app/uploads` dizinlerini bağlayın.
3. Ortam değişkenlerini `.env.example` dosyasına göre girin (`NODE_ENV=production`, `PAYMENT_ENV=test`).

---

## 4. Ticari Açılış Öncesi Zorunlu Dış Bağımlılıklar
- **Ödeme (`6493 sayılı kanun`)**: `PAYMENT_ENV=live` ve `ALLOW_LIVE_COMMERCIAL=true` yapılmadan önce TCMB/BDDK lisanslı ödeme kuruluşu (iyzico Pazaryeri vb.) canlı anahtarları bağlanmalıdır.
- **SMS / E-posta OTP**: Gerçek telefon/e-posta doğrulaması için SMS/SMTP sağlayıcı bilgileri eklenmelidir.
- **Hukuk & Mevzuat**: `docs/LEGAL_AND_COMPLIANCE.md` belgesindeki KVKK, UKOME ve U-ETDS gereksinimleri doğrulanmalıdır.
