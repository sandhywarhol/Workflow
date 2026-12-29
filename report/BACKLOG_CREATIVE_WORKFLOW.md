# Backlog — Creative Workflow

Dicatat pada: 2026-12-29 (pasca verifikasi pra-merge `fix/live-qa-five-issues`).

| ID | Area | Deskripsi Masalah / Peningkatan | Prioritas | Status |
|---|---|---|---|---|
| **BL-01** | **Konteks Bocor (ARAHKAN → Workflow Agent)** | Pada konsultasi umum yang tidak menyebut sesi ARAHKAN (mis. *"Campaign kawasan tanpa rokok untuk karyawan"* atau *"Jadwal distribusi logistik, tanpa promosi"*), ringkasan sesi ARAHKAN perusahaan aktif masih ikut disuntikkan ke prompt Flow C sehingga agent mengaitkan topik baru yang tidak relevan dengan campaign Yogyakarta di ARAHKAN. Perlu pembatasan injeksi konteks ARAHKAN hanya saat relevan secara semantik atau diminta secara eksplisit. | P1 | Open |
| **BL-02** | **KPI Awareness** | Penajaman metrik KPI awareness agar lebih bermakna (mis. *aided/unaided brand recall*, *share of voice*, *qualified community engagement*, *post-event survey*) bukan sekadar *reach* atau jumlah konten, dengan tetap menandai setiap target tanpa baseline sebagai `[Asumsi — belum ada baseline]`. | P2 | Open |
| **BL-03** | **Jadwal Persiapan (Lead Time)** | Validasi realisme jadwal persiapan sebelum hari-H (terutama untuk event offline, perizinan venue, produksi merchandise, dan koordinasi vendor) agar jadwal di draf ARAHKAN tidak terlalu mepet dengan tanggal pelaksanaan. | P2 | Open |
| **BL-04** | **Penyempurnaan B3 / B4** | Menyelaraskan jadwal draf B3 dengan opsi yang dipilih (mis. tidak mencampur "persiapan 7 hari" di Opsi 1 dengan "Hari 1–3" di draf bawahnya) serta memastikan revisi lanjutan B4 secara eksplisit menampilkan tabel perbandingan *sebelum vs sesudah* (Rp50jt → Rp30jt) termasuk item yang dipangkas. | P2 | Open |
| **BL-05** | **Kecepatan & Latensi** | Optimasi kecepatan respons live Gemini 2.5 Flash pada ARAHKAN (saat ini ~9–14 detik per turn) dan Flow C (~6–13 detik), termasuk pengurangan ukuran prompt context assembly, caching retrieval RAG, dan pemangkasan token JSON redundan. | P2 | Open |
