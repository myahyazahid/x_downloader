# XDownloader v2

Download **video, GIF, dan foto** dari X/Twitter langsung di HP — pilih resolusi, nama file unik,
dan bisa di-*share* langsung dari aplikasi X.

## Fitur
- Tempel link tweet (x.com, twitter.com, mobile, fxtwitter, vxtwitter) → **Download** → pilih resolusi → unduh.
- Kartu tweet: foto profil, nama, isi tweet, statistik (balasan, repost, suka, dilihat).
- Pratinjau video/GIF/foto, tweet dengan banyak media (tab per media) + **Download semua**.
- Perkiraan ukuran file per resolusi, tombol **Salin** link langsung.
- **Nama file unik**: `deskripsi-tweet_kode6_720p.mp4` → tidak ada lagi unduhan dobel di Chrome.
- **Riwayat** 10 tweet terakhir (disimpan di browser).
- **PWA + Share Target**: pasang di HP, lalu di aplikasi X tap *Bagikan → XDownloader*.

## Struktur
```
api/tweet.js      Ambil info tweet & media (FxTwitter + syndication Twitter)
api/download.js   Proxy unduhan dari video.twimg.com / pbs.twimg.com dengan nama file rapi
public/           Halaman (HTML/CSS/JS tanpa build), manifest PWA, service worker, ikon
vercel.json       Output directory: public
```

## Deploy
Import repo ini di Vercel → Framework: **Other**, tanpa build command, Output Directory `public`.

## API
- `GET /api/tweet?id=<id tweet atau link>` → `{ id, url, text, author, stats, media: [{ type, thumb, duration, variants: [{ url, width, height, bitrate, size, approx, filename }] }] }`
- `GET /api/download?url=<url media twimg>&name=<nama file>` → file sebagai attachment
