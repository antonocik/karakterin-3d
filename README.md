# Karakterin 3D

Studio web untuk mengubah gambar 2D (foto, ilustrasi, atau maskot) menjadi karakter 3D yang bisa diputar, diatur, dan diekspor. Semua berjalan di browser + satu server Python kecil, tanpa akun dan tanpa layanan pihak ketiga.

![alur](https://img.shields.io/badge/alur-unggah%20%E2%86%92%20potong%20latar%20%E2%86%92%203D-67e8f9)

## Fitur

- **Potong latar otomatis** dengan GrabCut (OpenCV), plus pembersihan morfologi dan tepi anti-alias. PNG transparan langsung dipakai apa adanya.
- **Tiga gaya 3D** yang dibangun prosedural dari gambar:
  - **Plush 3D** — siluet digelembungkan menjadi boneka bertekstur.
  - **Relief 3D** — foto diangkat sesuai peta kedalaman (plakat timbul).
  - **Chibi Karakter** — karakter humanoid dengan warna kulit, rambut, dan pakaian yang diambil dari gambar, plus wajah asli sebagai tekstur.
- **Kontrol real-time**: geser batas tepi potongan, atur intensitas gaya, skala, dan jumlah detail; ganti wireframe, rotasi otomatis, dan empat preset pencahayaan.
- **Ekspor**: simpan PNG viewport atau unduh model **GLB** (siap untuk Blender, Unity, Godot, three.js).
- **Galeri** proyek yang pernah dibuat di server.
- UI bahasa Indonesia, responsif, dan ramah keyboard.

## Menjalankan

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
./run.sh              # atau: uvicorn app.main:app --port 12000
```

Buka `http://localhost:12000`.

Tombol **Coba dengan gambar contoh** memuat maskot bawaan supaya bisa langsung dicoba tanpa menyiapkan file.

## Cara pakai

1. Unggah gambar (PNG/JPG/WEBP/GIF, maks. 25 MB). Satu subjek dengan latar polos memberi hasil paling rapi.
2. Pilih gaya 3D di panel kiri, lalu sesuaikan pengaturan dan pencahayaan.
3. Putar model dengan seret mouse, zoom dengan gulir, klik dua kali untuk fokus.
4. Simpan PNG atau unduh GLB.

## Arsitektur

```
app/
  main.py            FastAPI: unggah, potong ulang, galeri, hapus, sajikan statis
  imaging.py         Pillow/NumPy/SciPy/OpenCV: cutout, depth map, palet warna
  static/
    index.html       Markup + dialog bantuan & galeri
    css/app.css      Tema gelap, layout dua kolom, komponen UI
    js/app.js        Orkestrasi UI: unggah, gaya, pengaturan, ekspor
    js/viewer.js     Scene three.js: kamera, cahaya, bayangan, render loop
    js/api.js        Pembungkus fetch ke API
    js/lib/pixels.js Sampling piksel, palet, jarak warna, alpha bounds
    js/lib/meshes.js Pembangun geometri plush/relief/chibi
    vendor/          three.js r170 + addons (dimuat lokal, tanpa CDN)
data/uploads/        Gambar asli, cutout, depth, dan metadata per proyek
```

### Alur pemrosesan

1. `POST /api/upload` menyimpan gambar, menjalankan `build_cutout`, `build_depth`, dan `extract_palette`.
2. Cutout: GrabCut dengan prior kotak di 320 px → morfologi → komponen terbesar → erosi tepi → alpha lembut.
3. Frontend mengambil cutout + depth sebagai tekstur, membangun geometri di `meshes.js`, lalu merender dengan three.js.
4. Pengaturan hanya membangun ulang mesh (cepat); slider batas tepi memanggil ulang `/api/{id}/cutout`.

### API

| Metode | Path | Keterangan |
| --- | --- | --- |
| `POST` | `/api/upload` | Unggah gambar (multipart `file`), balikan metadata + URL |
| `POST` | `/api/{id}/cutout` | Potong ulang dengan `{ "margin": 3, "feather": 2 }` |
| `GET` | `/api/gallery` | Daftar proyek terbaru |
| `GET` | `/api/{id}` | Metadata satu proyek |
| `DELETE` | `/api/{id}` | Hapus proyek |
| `GET` | `/api/health` | Cek status |

## Batasan

- Potongan latar berbasis warna dan bentuk, bukan deteksi objek. Latar ramai atau warna subjek yang menyatu dengan latar bisa butuh penyesuaian **Batas tepi**.
- Model dibangun dari satu gambar, jadi bagian belakang bersifat dugaan (simetris), bukan rekonstruksi 3D sebenarnya.
- Face crop mode chibi memakai heuristik proporsi; foto potret/dada memberi hasil terbaik.

## Lisensi

Kode aplikasi: MIT. three.js mengikuti lisensi MIT milik three.js.
