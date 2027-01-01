# Simple Karaoke

Karaoke sederhana di PC: lagu dari YouTube, mikrofon bisa dipilih, ada grafik gelombang suara.

## Menjalankan

Butuh [Node.js](https://nodejs.org) 18 atau lebih baru. Tidak perlu `npm install`.

Klik dua kali `start.bat`, atau:

```powershell
node server.js
```

Lalu buka http://localhost:3000 di Chrome atau Edge.

## Cara pakai

1. Cari judul lagu (atau tempel link YouTube), lalu tekan **＋** untuk masuk antrean. Lagu yang sudah lewat tetap ada di daftar (diredupkan), lagu yang sedang diputar ditandai, dan **Kosongkan** menghapus semuanya. Pilih **Karaoke** atau **Biasa** sebelum mencari; volume musik, mic, dan gema diatur dalam satu baris di bawah video.
2. Tekan **Aktifkan mic**, izinkan akses, lalu pilih mikrofon.
3. Centang **Keluarkan suara mic ke speaker** kalau suara mic ingin terdengar. Pakai headphone agar tidak berdengung.
4. Pilih speaker atau headphone lewat pengaturan suara Windows.

## Mesin suara: Browser atau Native

Di bagian Mikrofon ada dua pilihan:

- **Browser**: mic diproses di dalam browser.
- **Native** (khusus Windows): mic diproses `native/MicEngine.cs` langsung lewat WASAPI, jedanya lebih pendek. Musik tetap diputar browser. 

Mesin native dikompilasi otomatis saat pertama dipakai, memakai compiler C# bawaan Windows. Tidak ada yang perlu diunduh.

## Mengunci output mic

Pilih speaker di **Output mic** supaya suara mic tetap keluar di sana walaupun default Windows berpindah (misalnya saat headset Bluetooth tersambung). Kalau perangkat itu tercabut, mic dimatikan. Musik YouTube tetap mengikuti output Windows.

## Catatan

- Suara mic lewat browser punya sedikit jeda. Besarnya tergantung perangkat; headset Bluetooth biasanya paling terasa.
- Pencarian membaca halaman hasil YouTube, jadi bisa berhenti bekerja kalau YouTube mengubah halamannya. Tempel link tetap bisa dipakai.
- Sebagian video melarang diputar di luar YouTube; lagu itu otomatis dilewati.
