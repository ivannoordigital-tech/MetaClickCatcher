# Changelog

Semua perubahan penting pada proyek **Click Catcher** akan didokumentasikan dalam file ini.

Format changelog ini mengacu pada standar [Keep a Changelog](https://keepachangelog.com/id/1.0.0/).

---

## [1.1.0] - 2026-08-14

### 🔒 Keamanan (Security)
- **Zero Client-Side Key Exposure**: Menambahkan endpoint internal `POST /api/track` pada Fastify server sebagai *backend proxy*. `TRACKING_API_KEY` dan URL internal backend kini 100% tersimpan aman di server dan tidak lagi diekspos ke browser / *view-source*.

### ⚡ Performa & Skalabilitas (Performance)
- **In-Memory Template Caching**: Merombak rute `GET /go` agar membaca dan menyuntikkan konfigurasi HTML hanya satu kali saat *startup* server (`prepareHtmlTemplate`), bukan membaca disk sinkronus (`fs.readFileSync`) per request. Kecepatan respon kini sub-milidetik (O(1)).
- **Anti-Caching Headers**: Menambahkan header `Cache-Control: no-store, no-cache, must-revalidate` pada respon `/go` untuk mencegah browser mobile menyimpan cache usang saat konfigurasi diubah.

### 🛡️ Resiliensi & Operasional (Resilience & Ops)
- **Graceful Shutdown**: Menambahkan penanganan sinyal `SIGINT` dan `SIGTERM` untuk menutup koneksi Fastify secara rapi (`fastify.close()`) saat server di-restart atau scaling container, mencegah putusnya proses redirect pengguna.
- **Docker Healthcheck**: Menambahkan instruksi `HEALTHCHECK` terintegrasi dengan endpoint `/health` (`wget --spider`) pada [`Dockerfile`](file:///c:/Users/Ivan/.gemini/antigravity/scratch/wa-click-catcher/Dockerfile).
- **Environment Sanity Checks**: Menambahkan deteksi dini saat startup jika `TRACKING_API_BASE_URL`, `TRACKING_API_KEY`, atau `DEFAULT_WHATSAPP_PHONE` kosong di `.env`.
- **Base URL Sanitization**: Pembersihan otomatis *trailing slash* (`/`) pada `TRACKING_API_BASE_URL` untuk mencegah request gagal dengan error *double slash* (`//api/tracking/click`).
- **CORS Support**: Integrasi plugin `@fastify/cors` untuk mendukung integrasi *cross-origin*.

### 🐛 Perbaikan Bug (Bug Fixes)
- **Perbaikan Cookie `_fbc`**: Memperbaiki bug *operator precedence* pada script klien [`public/go.html`](file:///c:/Users/Ivan/.gemini/antigravity/scratch/wa-click-catcher/public/go.html) yang sebelumnya menimpa cookie Facebook yang valid dengan string baru berakhiran `.null`.
- **Sanitasi Nomor WhatsApp**: Menambahkan filter regex `rawPhone.replace(/[^\d+]/g, '')` pada parameter `?phone=` di frontend agar nomor dengan spasi/strip tidak merusak tautan `wa.me`.
- **CSS Hover State Fix**: Menyesuaikan keyframes animasi pada tombol *fallback* di [`public/go.html`](file:///c:/Users/Ivan/.gemini/antigravity/scratch/wa-click-catcher/public/go.html) agar efek hover dan active berfungsi mulus tanpa tertimpa `animation-fill-mode`.

---

## [1.0.0] - 2026-08-14

### Ditambahkan (Added)
- Rilis awal microservice Click Catcher untuk atribusi iklan Meta (`fbclid`, UTM) dan pengalihan ke WhatsApp.
- Arsitektur *fail-open* dengan batas timeout maksimal 2 detik.
- Halaman antarmuka redirect minimalis dengan fallback tombol manual.
- Konfigurasi multi-stage build Dockerfile.
