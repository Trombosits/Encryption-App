# Encrypted Drive — Frontend Popup

Prototipe frontend Chrome Extension (Manifest V3) untuk penelitian **Pengembangan Extension Browser untuk Enkripsi dan Dekripsi File Menggunakan AES-256-GCM dan Argon2id Guna Meningkatkan Keamanan Data pada Cloud Storage**.

## Instalasi
1. Ekstrak ZIP.
2. Buka `chrome://extensions/` di Chrome.
3. Aktifkan Developer mode, klik Load unpacked, pilih folder yang berisi `manifest.json`.
4. Pin Encrypted Drive dari menu extensions lalu klik ikonnya.

## Demo
- Enkripsi: pilih/seret berkas lokal, masukkan password demo minimal 12 karakter, klik Enkripsi & unggah. Hasil simulasi muncul pada daftar Drive di tab Dekripsi.
- Dekripsi Drive: pilih salah satu berkas simulasi, masukkan password demo, klik Dekripsi berkas.
- Dekripsi lokal: pilih sumber Perangkat, pilih berkas `.enc`, isi password demo.
- Koneksi akun, pencarian, progress, validasi input dan hasil merupakan simulasi. Tombol Unduh hasil menampilkan informasi bahwa tidak ada data hasil dekripsi nyata. Data demo hanya bertahan selama popup terbuka. Gunakan password dummy; tidak perlu menggunakan password atau file rahasia.

## Struktur
- `manifest.json` — konfigurasi extension action popup, tanpa permission eksternal.
- `popup.html` — struktur UI dan ikon SVG.
- `popup.css` — tema monokrom, ukuran 400 × 600 px, scroll internal untuk state yang lebih panjang.
- `popup.js` — event handler, state UI, validasi, penyajian daftar dan hasil.
- `adapter.js` — adapter simulasi dan titik integrasi backend/crypto.
- `icons/` — aset ikon Chrome.

## Integrasi untuk tim
Ganti `window.driveAdapter` di `adapter.js` dengan implementasi tim. Interface demo:
- `getAccount()` → `{connected, email}` (sinkron; sesuaikan inisialisasi bila autentikasi async).
- `setConnection(connected)` → Promise status akun.
- `listFiles()` → Promise array `{id, name, size, date}`.
- `encryptAndUpload({file, password, source, onProgress})` → Promise metadata hasil unggah.
- `decrypt({source, file, password, onProgress})` → Promise hasil terverifikasi; `file` adalah File lokal atau metadata Drive.
- `downloadResult(result)` → unduh berkas hasil asli setelah autentikasi berhasil.
- `onProgress({percent,label})` → update UI.

Adapter demo tidak mengimplementasikan AES-256-GCM, Argon2id, autentikasi password, OAuth, Drive API, atau download. Untuk implementasi nyata, sesuaikan pula copy/status `SIMULASI` di `popup.js`/`popup.html` setelah integrasi selesai dan diuji. Tetapkan format file, metadata nama asli (terutama dekripsi lokal), parameter Argon2id, salt, nonce unik, tag autentikasi dan framing chunk sesuai spesifikasi tim; detail chunk 1 MiB/chunked v1 hanya mengikuti mockup referensi, bukan kontrak kriptografi. Ekstensi `.enc` hanya filter demo, bukan validasi format. Minimum 12 karakter adalah kebijakan UI demo, bukan jaminan keamanan. UI dekripsi tidak memverifikasi password; tim perlu memastikan bahwa autentikasi GCM gagal bila password salah atau data berubah, sebelum merilis plaintext. Jangan simpan/log password. Proses nyata harus dapat bertahan ketika action popup tertutup; rancang pemrosesan di konteks extension yang sesuai dan pelaporan status kembali ke popup. Tambahkan izin Chrome dan OAuth sesuai kebutuhan dengan akses Drive minimum; scope `drive.file` tidak berarti akses ke semua berkas Drive.

## Pengujian
Alur utama diuji melalui Chromium headless dengan HTML/CSS/JS yang sama diinjeksi ke halaman: pemilihan file, validasi, perpindahan tab, simulasi unggah/dekripsi, pencarian, koneksi dan pesan unduhan. Instalasi extension melalui toolbar belum diuji langsung karena pembatasan navigasi browser pada lingkungan pengujian.
