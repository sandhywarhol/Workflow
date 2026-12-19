---
id: kb-campaign-retention_campaign
title: "Customer Retention Campaign Playbook"
category: "08_CAMPAIGN_PLAYBOOKS"
subcategory: "Customer Retention"
docType: "playbook_campaign"
industries: ["all"]
campaignTypes: ["retention_campaign"]
workflowPhases: ["assessment", "strategy", "proposal", "budget", "production", "activation", "monitoring", "report"]
funnelStages: ["conversion", "retention"]
tags: ["retention campaign", "retensi pelanggan", "campaign strategy", "strategi kampanye", "marketing", "workflow"]
language: "id"
version: "2.0"
priority: "P1"
---

# Customer Retention Campaign Playbook

## 1. Tujuan dan definisi
Meningkatkan repeat purchase, adoption, renewal, loyalty, atau menurunkan churn pada segmen pelanggan yang relevan.

Dokumen ini adalah panduan pengambilan keputusan, bukan template aktivitas universal. Gunakan bersama tujuh dokumen P0 dan satu playbook industri yang relevan. P0 menjadi fondasi prinsip, playbook industri memberi konteks model bisnis, sedangkan playbook campaign memberi pola yang sesuai dengan tujuan kampanye. Jika rekomendasi tampak bertentangan, jelaskan trade-off dan minta keputusan; jangan mengubah fakta atau aturan inti secara diam-diam.

## 2. Kapan digunakan
Gunakan jika tersedia customer base yang sah, pola repeat/churn dapat dianalisis, dan kualitas produk/layanan layak dipertahankan.

## 3. Kapan tidak digunakan
Jangan memilih campaign type hanya karena nama aktivitas atau kanal.  gunakan untuk menutupi masalah kualitas atau mengirim pesan tanpa consent.

## 4. Input wajib dan kualitas bukti
Kumpulkan customer/cohort data, lifecycle stage, frekuensi pembelian/penggunaan, definisi churn, baseline, quality signals, segmentasi, consent, loyalty economics, dan support capacity.

Sebelum menyusun proposal, pisahkan fakta terverifikasi, input pengguna, data historis, asumsi, hipotesis, dan rekomendasi AI. Catat sumber, periode, owner, dan status. Input yang belum tersedia harus ditandai `Needs Confirmation`; rekomendasi yang belum disetujui harus berstatus `Proposed`.

## 5. Pendekatan strategis
Definisikan retention sesuai model bisnis: repeat purchase, active use, renewal, subscription continuation. Segmentasikan onboarding, active, replenishment, lapsed, high-value. Cari penyebab churn; pilih intervensi yang menambah value, bukan diskon otomatis.

Urutan keputusan:
1. Tegaskan masalah bisnis dan perilaku pelanggan yang perlu berubah.
2. Pilih satu objective primer dan outcome bisnis pendukung.
3. Tetapkan audience prioritas, kebutuhan, dan konteks keputusan.
4. Rumuskan proposition, key message, proof, dan CTA.
5. Pilih channel serta pengalaman berdasarkan audience fit, intent, biaya, dan kesiapan operasi.
6. Tentukan baseline, target, event, attribution window, dan metode evaluasi.
7. Jalankan readiness gate dan risk review sebelum aktivasi.

## 6. Aktivasi, channel, dan creative
Bangun journey: welcome, education, milestone, replenishment, renewal, service recovery, loyalty, win-back. Gunakan trigger relevan, frequency cap, suppression, preference center, opt-out. Sinkronkan CRM dan customer service.

Creative brief minimal memuat objective, audience, insight/evidence, proposition, key message, proof, CTA, mandatories, channel context, deliverables, timeline, dan kriteria evaluasi. Nilai creative dari strategic fit, clarity, brand linkage, craft, feasibility, serta hasil pengujian yang tersedia—bukan selera semata.

## 7. Budget dan resource allocation
Biaya CRM, messaging, content, loyalty benefits, service recovery, research, analytics, operational improvement. Evaluasi insentif terhadap incremental gross profit; jangan memberi reward pada pembelian yang akan terjadi tanpa promo.

Gunakan prinsip Budget Planning & Resource Allocation P0. Bedakan secara tegas:
- **Budget Ceiling:** batas maksimum yang diberikan.
- **Proposed Budget:** estimasi yang diajukan, belum otomatis disetujui.
- **Approved Budget:** nilai yang telah disetujui.
- **Committed Cost:** komitmen pengeluaran.
- **Actual Cost:** biaya aktual dengan bukti.
- **Forecast at Completion:** proyeksi biaya akhir.
- **Unallocated Ceiling, Proposed Headroom, Remaining Approved Budget:** ukuran berbeda dan tidak boleh dipertukarkan.

Jangan mengurangi approved budget dengan proposed estimate seolah-olah sudah dibelanjakan. Setiap angka harus memiliki sumber, status, tanggal, dan owner.

## 8. KPI, measurement, dan evaluasi
Repeat rate, retention, churn, renewal, active users, time to second purchase, frequency, cohort revenue, CLV dengan asumsi, reactivation, unsubscribe, complaints, incremental margin. Definisi periode/cohort harus konsisten.

Buat measurement plan sebelum aktivasi: objective, KPI, definisi operasional, formula, baseline, target, data source, owner, frequency, attribution window, segmentasi, dan caveat. Pisahkan output, outcome, dan impact. Target yang belum disetujui tetap Proposed; actual hanya berasal dari data atau bukti operasional. Workflow Core melakukan perhitungan deterministik; AI membantu interpretasi, bukan mengarang angka.

## 9. Risiko dan kesalahan umum
Risiko over-messaging, ketergantungan diskon, CLV menyesatkan, cohort bias, consent failure, contact fatigue, dan menganggap semua churn masalah komunikasi.

Buat risk register berisi likelihood, impact, mitigation, owner, trigger, dan contingency. Prioritaskan risiko yang menggagalkan objective, melanggar aturan, merusak kepercayaan, atau membuat organisasi gagal memenuhi janji.

## 10. Contoh penerapan (ilustratif)
Contoh: kedai kopi mengirim edukasi menu dan reminder relevan kepada pelanggan yang consent. Bandingkan repeat rate dan margin cohort dengan holdout, pantau unsubscribe/keluhan.

Contoh ini hanya ilustrasi, bukan benchmark atau bukti performa. Jangan menyalin target, biaya, atau hasil sebagai fakta untuk project lain.

## 11. Aturan Workflow Agent
Agent harus meminta definisi active customer, repeat window, churn, dan consent. Jangan mengarang CLV/churn reason. Workflow Core menghitung cohort metrics; Gemini menafsirkan.

Aturan lintas playbook:
- Jangan mengarang fakta, baseline, target approved, actual, approval, testimonial, izin, atau hasil.
- Tampilkan status informasi: Confirmed, User-provided, Historical, Derived, Proposed, Assumption, atau Needs Confirmation.
- Campaign type bukan strategi lengkap; kombinasikan dengan industri, model bisnis, audience, funnel, dan objective.
- Jangan menganggap rekomendasi AI telah disetujui atau mengubah status approval tanpa otorisasi.
- Jika input konflik, tampilkan konflik dan minta klarifikasi.
- Simpan knowledge references yang benar-benar digunakan agar dapat ditelusuri.

## 12. Referensi dan batasan
Farris et al., Marketing Metrics; Gupta & Lehmann, Managing Customers as Investments; Lemon & Verhoef, customer journey research.

Referensi adalah titik awal pendalaman, bukan pengganti riset pasar, data perusahaan, regulasi lokal, atau validasi profesional. Periksa relevansi sumber terhadap konteks industri dan negara.
