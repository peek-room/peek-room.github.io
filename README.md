# PeekRoom — Özel Ekran Paylaşımı, Canlı Çizim & Sohbet

**PeekRoom**, tamamen tarayıcı üzerinde çalışan (sunucusuz), **GitHub Pages** ile ücretsiz ve anında yayınlanabilen özel oda tabanlı ekran paylaşımı, canlı çizim, sesli görüşme ve anlık mesajlaşma uygulamasıdır.

## Özellikler

- **Özel Odalar & Davet Linki:** Rastgele veya özel oda kodu oluşturun, tek tıkla `?room=KOD` formatında paylaşım linki kopyalayın.
- **İsteğe Bağlı Oda Şifresi:** Odanızı şifre ile koruyarak sadece izin verdiğiniz kişilerin katılmasını sağlayın.
- **Yüksek Kaliteli Ekran Paylaşımı:** `720p 30/60 FPS` ve `1080p 30/60 FPS` seçenekleri, sistem sesi, tam ekran ve Resim İçinde Resim (PiP) desteği.
- **Sıfır-Donma Ekran Üzeri Çizim (Annotation):** Video akışına müdahale etmeden üst katmanda (overlay canvas) çalışan kalem, otomatik silinen lazer işaretçi ve renk paleti.
- **Oda Sahibi Yetkileri:** Odayı kilitleme, sadece oda sahibi ekran paylaşsın kuralı, misafir çizim izni, mikrofon susturma ve odadan çıkarma.
- **Sinema Modu Mesaj Popup'ı & Bildirim Sesi:** Tam ekranda film/dizi izlerken bile sol altta beliren şık mesaj bildirimleri ve açılıp kapatılabilen Web Audio bildirim sesi.

## GitHub Pages Üzerinde Yayınlama

1. Repo ayarlarından görünürlüğü **Public** yapın.
2. **Settings → Pages** bölümüne gidin.
3. **Source** olarak `Deploy from a branch`, dal olarak `main` ve klasör olarak `/ (root)` seçip **Save** butonuna tıklayın.
4. 1-2 dakika içinde uygulamanız `https://peek-room.github.io/` adresinde canlıya alınacaktır.

## Yerel Olarak Çalıştırma

```bash
python -m http.server 8080
```

Ardından tarayıcıdan `http://localhost:8080` adresini açın.
