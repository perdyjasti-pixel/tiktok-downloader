# TikTok Downloader

Website pengunduh video TikTok tanpa watermark kualitas HD, audio MP3, dan slideshow foto — tampilan modern, responsif, mode terang/gelap, dan siap indeks Google.

- **Hak Cipta:** © 2027 TikTok Downloader — **Perdy**
- **Email:** perdyjasti@gmail.com
- **Telepon / WhatsApp:** 081547134566
- **Domain:** `tiksnap.my.id`

## Fitur
- Download video TikTok MP4 **tanpa watermark** & kualitas **HD**
- Ekstrak **audio MP3**
- Dukungan **slideshow foto** (unduh per foto)
- Pratinjau video langsung sebelum unduh
- Mode Terang & Gelap (Dark Mode) + Riwayat lokal (`localStorage`)
- Halaman legal lengkap: `/tentang`, `/kontak`, `/privasi`, `/ketentuan`
- SEO siap Google: `robots.txt`, `sitemap.xml` dinamis, Open Graph, JSON-LD schema, PWA manifest

## Cara Deploy Gratis & Hubungkan `tiksnap.my.id` (Tanpa Kartu Google Cloud)

### Opsi 1: Render (Gratis, cocok untuk streaming download video)
1. Buka https://render.com → Login dengan GitHub (`perdyjasti-pixel`).
2. Klik **New +** → **Web Service** → pilih repo **`tiktok-downloader`**.
3. Pastikan pengaturan:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Environment Variables:** tambahkan `SITE_URL` = `https://tiksnap.my.id`
4. Klik **Deploy Web Service**.
5. Setelah live, buka menu **Settings → Custom Domains** → tambahkan `tiksnap.my.id` → salin DNS Record ke panel DNS IDCloudHost.

### Opsi 2: Vercel
1. Buka https://vercel.com → Login dengan GitHub (`perdyjasti-pixel`).
2. Klik **Add New → Project** → Import **`tiktok-downloader`**.
3. Tambahkan Environment Variable: `SITE_URL` = `https://tiksnap.my.id`.
4. Klik **Deploy**.
5. Buka **Settings → Domains** → tambahkan `tiksnap.my.id` → salin DNS Record ke panel DNS IDCloudHost.

## Setelah Domain Aktif (Publish ke Google)
1. Buka https://search.google.com/search-console → Tambahkan Properti **Domain**: `tiksnap.my.id`.
2. Verifikasi kepemilikan dengan **TXT Record** di IDCloudHost.
3. Buka menu **Sitemaps** → kirim `sitemap.xml`.
4. Buka **Inspeksi URL** → ketik `https://tiksnap.my.id/` → klik **Minta Pengindeksan**.

## Menjalankan Secara Lokal
```bash
npm install
npm start
```
Buka `http://localhost:8080`.
