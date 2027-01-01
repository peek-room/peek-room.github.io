# PeekRoom

Tarayıcıda özel oda, ekran ve sistem sesi paylaşımı, sohbet, emoji ve ekran üzerinde canlı çizim.

## Çalışma şekli

GitHub Pages statik arayüzü sunar. LiveKit Cloud ses ve görüntüyü iletir. Cloudflare Worker her oda kodu için bir Durable Object kullanır. Oda açma, şifre kontrolü, kilit ve oturum yenileme burada yapılır. Tarayıcıya yönetici API yetkisi verilmez. Misafir çizim izni ve odadan çıkarma uygulama düzeyindedir. Çıkarma kalıcı yasak değildir.

LiveKit misafiri aynı tarayıcıda ana sayfayı veya aynı daveti açınca son başarılı girişten itibaren 12 saat boyunca oturumunu sürdürebilir. Tarayıcıya yalnızca son misafirin dönüş bileti, adı, oda kodu ve süre bilgisi kaydedilir. Oda sahibi bileti sekmede kalır. Ortak cihazda çıkarken Ayrıl düğmesini kullanın. Ayrılma ve odadan çıkarılma dönüş kaydını temizler. Gizli tarama, site verilerinin silinmesi ve tarayıcı değiştirme bu kaydı taşımayabilir. Sunucu her dönüşte oda ve kilit durumunu denetler. Oda sahibi, geri dönen katılımcıları saatli sohbet bildirimlerinden takip edebilir. Oda sahibi çıkınca giriş kapanır. Bağlantı aniden kesilirse beş dakika boyunca sahipten yenileme beklenir. Parola tarayıcı depolamasına yazılmaz. PeerJS yedek modunda şifreli odaya sayfa yenilendikten sonra tekrar parola girilir.

## Kurulum

1. LiveKit projesi oluşturun. wrangler.toml içindeki Worker adını ayarlayın. Yeni kurulumda LIVEKIT_URL değişkenini tanımlayın ve LIVEKIT_API_KEY ile LIVEKIT_API_SECRET değerlerini Cloudflare Secrets bölümüne ekleyin. Anahtarları depoya koymayın.
2. Node.js 24 ile `node --test room.test.mjs screen.test.mjs session.test.mjs room-tools.test.mjs` ve `npx wrangler deploy --dry-run` çalıştırın. Ardından `npx wrangler deploy` ile Worker ve ROOMS bağlamasını yayınlayın.
3. app.js içindeki LIVEKIT_TOKEN_ENDPOINT adresini kendi Worker adresinizle eşleştirin. GitHub Pages ayarlarında main dalının kökünü yayınlayın. Worker ayrıca dağıtılır. Pages tek başına Worker kodunu çalıştırmaz.
4. Yerel deneme için `python -m http.server 8080` çalıştırıp http://localhost:8080 adresini açın. Varsayılan adres canlı Worker kullanır. PeerJS için adresi boş bırakabilirsiniz.

## Görüntü

Varsayılan hedef 720p 60 FPS. 480p 30, 720p 30 ve 1080p 30/60 seçenekleri de var. Kaliteyi paylaşımı başlatmadan seçin. 60 FPS yayınlarında tarayıcı yeteneklerine göre H.264 veya VP8 seçilir. LiveKit desteklenen tarayıcılarda ana görüntüyle birlikte ihtiyaç halinde düşük veri tüketen ikinci bir kalite sunar. Gösterge yayıncıda WebRTC gönderim hızını, izleyicide son ölçüm aralığında oynatılan kare hızını gösterir. Tarayıcı oynatma sayacı sağlamazsa alıcı WebRTC istatistikleri kullanılır. Sabit bir pencere az kare üretebilir. Hareketli görüntüyle hem gönderen hem alıcı değerlerini kontrol edin. Ağ ve işlemci kapasitesi gerçek hızı etkiler.

Yayıncı seçilen çözünürlüğü korumaya öncelik verir. Kaynak boyutu veya tarayıcı izin vermediğinde görüntü oranını koruyan esnek sınırlara döner. Ağ veya işlemci yükü arttığında FPS düşebilir.
FPS göstergesine dokunarak yayıncıda yakalama, kodlama, gönderim ve varsa işlemci veya ağ sınırını görebilirsiniz. İzleyicide oynatma sayacı çalışmazsa “alım” etiketi WebRTC ölçümünü belirtir. Desteklenmeyen ölçümler için çizgi görünür.

### Akıcı 60 FPS

Sabit kalite seçenekleri çözünürlüğe öncelik verir. LiveKit için isteğe bağlı Akıcı mod 1080p hedefiyle başlar. Üst üste iki ölçümde kodlama geride kaldığında veya ağ ya da işlemci sınırlaması görüldüğünde gönderim boyutu azaltılır. Ölçek kaynak yüksekliğine göre hesaplanır. Uzun süre akıcı oynatıldığında tam boyut yeniden denenir. Düşük kare hızlı kaynakta yeni kare üretilmez.

## Canlı performans ve cihaz ayarları

Katılımcılar sekmesindeki Canlı performans panelini yalnızca oda sahibi görür. İzleyici ölçümleri oda sahibine gönderilir ve sohbet geçmişine yazılmaz. Ön planda video oynatan, arka planda kalan, yeniden bağlanan ve ayrılan kişiler ayrı gösterilir. Yanıt gelmeyen bağlantılar için eski değerler gizlenir. Yayıncının yakalama ve kodlama hızı ayrıca gösterilir.

Gecikme yaklaşık bir değerdir. Tarayıcı destekliyorsa uzaktaki kare yakalama zamanı ile tahmini gösterim zamanı kullanılır. Diğer durumlarda kodlama süresi, ağ gidiş dönüş sürelerinin yarısı ve alıcıdaki gösterim süresi toplanır. Tek yönlü trafiğin asimetrisi ve sunucudaki bekleme bu tahmini etkileyebilir. Veri eksikse çizgi görünür.

LiveKit izleyicisi art arda iki olumsuz ölçümde düşük kaliteyi ister, altı iyi ölçümden sonra ana kaliteyi tekrar ister. Katılımcılar sekmesindeki Mobil veri tasarrufu düşük kaliteyi sürekli ister ve arka planda videoyu durdurur. Ses açık kalabilir. Yayıncının tarayıcısı tek katman gönderiyorsa kalite değişmeyebilir. PeerJS yedek modunda bu seçenek kapalıdır.

Sistem sesi paylaşımı korunur. Mikrofon ve bas-konuş kaldırılmıştır. Worker yeni biletlerde yalnızca ekran görüntüsü ve ekran sesi yayınına izin verir. Titreşimli bildirimler desteklenen tarayıcılarda Katılımcılar sekmesinden isteğe bağlı açılır. Cihaz ayarları yerel olarak saklanır.

Sohbet ve tam ekran mesaj alanı yazma durumunu iletir. Yazılan metin gönderilene kadar cihazda kalır. Okundu bilgisi, mesaj ön plandaki sohbet alanında görünür olduğunda gönderilir. Grup sohbetinde okuyan kişi sayısı gösterilir.
