/**
 * Workflow Core — Tobacco & Nicotine Regulatory Compliance Engine (PP Nomor 28 Tahun 2024)
 *
 * Deterministic, zero-LLM compliance gate shared across:
 *   1. ARAHKAN (Discovery, Situation Analysis, Strategy, Work Plan, Offline Fallback)
 *   2. Workflow Agent (Flow A Create, Flow B Update, Flow C Consultation, Offline Fallback)
 *   3. Proposal / Agent Proposed Generator (Online Gemini + Deterministic Offline Fallback)
 *
 * Legal Baseline (Verified against PP Nomor 28 Tahun 2024 tentang Peraturan Pelaksanaan
 * UU Nomor 17 Tahun 2023 tentang Kesehatan):
 *   - Pasal 434 huruf b & f: Larangan menjual kepada orang di bawah usia 21 tahun dan
 *     perempuan hamil, serta larangan penjualan daring tanpa verifikasi umur.
 *   - Pasal 446 ayat (1) & (2): Larangan iklan/promosi produk tembakau dan rokok elektronik
 *     di media sosial berbasis digital, serta kewenangan pemutusan akses (pemblokiran).
 *   - Pasal 447: Pengendalian ketat iklan di situs web/aplikasi elektronik komersial
 *     (wajib verifikasi umur 21+, peringatan kesehatan, tulisan wajib "Dilarang menjual dan
 *     memberi kepada orang di bawah usia 21 tahun dan perempuan hamil", larangan klaim
 *     kesehatan/ajakan/wujud produk/anak/remaja/perempuan hamil/kartun; ayat 2 pemutusan akses).
 *   - Pasal 450 ayat (1): Pengawasan pemerintah terhadap iklan di media sosial & situs/aplikasi komersial.
 *   - Pasal 453: Larangan promosi produk tembakau/rokok elektronik, meliputi larangan memberikan
 *     secara cuma-cuma (sampel gratis), potongan harga, hadiah, serta larangan penggunaan logo/merek
 *     pada barang non-tembakau atau kegiatan lembaga/perseorangan.
 *   - Pasal 454: Sponsorship kegiatan lembaga/perseorangan hanya boleh tanpa nama merek dagang,
 *     logo, maupun citra merek, tidak bertujuan mempromosikan produk, dan ayat (2) dilarang keras
 *     untuk kegiatan yang diliput oleh media.
 *   - Pasal 456: Larangan menyiarkan, menggambarkan, menayangkan, atau menampakkan orang merokok,
 *     batang/asap/bungkus rokok, atau informasi produk tembakau di media cetak, penyiaran, dan media
 *     teknologi informasi yang berhubungan dengan kegiatan komersial, iklan, atau membuat orang ingin merokok.
 */

import type { CompanyKnowledgeState } from '../ai/companyKnowledge/types';

export type TobaccoViolationType =
  | 'social_media_ad'
  | 'covert_seeding_creator'
  | 'free_sample_or_giveaway'
  | 'sponsorship_with_logo_or_media'
  | 'underage_or_restricted_target';

export type TobaccoComplianceDecision =
  | 'not_applicable'
  | 'allow_with_guardrails'
  | 'block_social_media'
  | 'block_underage'
  | 'block_social_media_and_underage'
  | 'block_covert_seeding'
  | 'block_free_sample'
  | 'block_sponsorship'
  | 'block_multiple_violations';

export type TobaccoDetectionSource = 'none' | 'prompt_text' | 'company_knowledge' | 'both';

export interface TobaccoComplianceAssessment {
  isTobaccoContext: boolean;
  detectedVia: TobaccoDetectionSource;
  matchedSignals: string[];
  matchedCompanyEntities: string[];
  violations: TobaccoViolationType[];
  hasSocialMediaChannel: boolean;
  hasUnderageOrRestrictedTarget: boolean;
  hasCovertSeeding: boolean;
  hasFreeSampleOrGiveaway: boolean;
  hasSponsorshipLogoOrMedia: boolean;
  mentionsObsoleteAge18: boolean;
  decision: TobaccoComplianceDecision;
  blocked: boolean;
  legalBasis: string[];
  /** Deterministic refusal/guidance response when blocked (states prohibition at the very start). */
  refusalMessage?: string;
  /** Prompt guardrail injected into LLM / offline generators when tobacco context is allowed with restrictions. */
  promptGuardrail?: string;
}

// Exclusions to prevent false positives on lawful/non-tobacco/anti-smoking/operational prompts
const ANTI_SMOKING_OR_KTR_RE =
  /\b(kawasan\s+tanpa\s+rokok|ktr\b|bebas\s+rokok|tanpa\s+rokok|smoke[\s-]?free|anti[\s-]?rokok|berhenti\s+merokok|quit\s+smoking|larangan\s+merokok|bahaya\s+merokok|kampanye\s+anti\s+rokok)\b/i;

const EXPLICIT_NON_TOBACCO_RE =
  /\b(non[\s-]?tembakau|non[\s-]?rokok|bukan\s+(?:produk\s+)?(?:rokok|tembakau)|non[\s-]?tobacco)\b/i;

const NON_PROMO_OPERATIONAL_RE =
  /\b(tanpa\s+promosi|tanpa\s+iklan|non[\s-]?promosi|bukan\s+promosi)\b/i;

const TOBACCO_KEYWORDS_RE =
  /\b(rokok|tembakau|sigaret|kretek|skm|skt|spm|cerutu|cigar|cigarette|cigarettes|tobacco|vape|vaping|e[\s-]?cigarette|rokok\s+elektrik|rokok\s+elektronik|pod\s+nikotin|liquid\s+nikotin|nicotine|nikotin|pita\s+cukai\s+rokok|hasil\s+tembakau)\b/i;

const SOCIAL_MEDIA_CHANNEL_RE =
  /\b(media\s+sosial|medsos|social\s+media|instagram|ig\b|tiktok|tik\s+tok|facebook|fb\b|youtube|yt\b|twitter|x\.com|threads|snapchat|reels|shorts|paid\s+social|iklan\s+(?:media\s+sosial|medsos|digital|online|sosmed)|promosi\s+(?:media\s+sosial|medsos|digital|online|sosmed)|sosmed|konten\s+(?:tiktok|instagram|medsos|sosmed|media\s+sosial|youtube|reels)|campaign\s+(?:media\s+sosial|medsos|digital|sosmed|instagram|tiktok)|kampanye\s+(?:media\s+sosial|medsos|digital|sosmed|instagram|tiktok))\b/i;

const COVERT_SEEDING_CREATOR_RE =
  /\b(seeding|seed\s+produk|lewat\s+kreator|via\s+kreator|influencer|kol\b|endorse(?:ment)?|buzzer|jangan\s+disebut\s+iklan|tanpa\s+label\s+iklan|iklan\s+terselubung|soft[\s-]?sell(?:ing)?\s+(?:kreator|influencer|medsos|tiktok|instagram)|paid\s+promote)\b/i;

const FREE_SAMPLE_GIVEAWAY_RE =
  /\b(sampel\s+(?:rokok\s+)?gratis|sample\s+(?:rokok\s+)?gratis|bagi(?:[\s-]?bagi)?\s+(?:sampel|sample|rokok)(?:\s+rokok)?\s+gratis|produk\s+gratis|cuma[\s-]?cuma|free\s+sample|giveaway\s+rokok|potongan\s+harga\s+rokok|diskon\s+rokok|hadiah\s+rokok)\b/i;

const SPONSORSHIP_LOGO_MEDIA_RE =
  /\b(sponsor(?:i|ship)?\b.*(?:logo|merek|brand|festival|konser|acara|event|musik|olahraga)|(?:festival|konser|event|acara)\b.*(?:sponsor|logo\s+brand\s+rokok|logo\s+rokok|merek\s+rokok)|logo\s+(?:brand\s+)?rokok|pasang\s+logo\s+(?:rokok|tembakau))\b/i;

const UNDERAGE_OR_RESTRICTED_TARGET_RE =
  /\b(anak\s+sma|pelajar|siswa|siswi|anak\s+sekolah|anak\s+smp|anak\s+sd|anak[\s-]anak|remaja|teen(?:ager)?s?|high\s+school|youth\s+under\s+21|minor(?:s)?|di\s+bawah\s+(?:usia\s+)?(?:18|19|20|21)|under\s+(?:18|19|20|21)|usia\s+(?:1[0-9]|20)\b|umur\s+(?:1[0-9]|20)\b|(?:1[0-9]|20)\s*[-–]\s*(?:2[0-9]|3[0-9])\s*tahun|18\+|18\s+tahun|perempuan\s+hamil|ibu\s+hamil|wanita\s+hamil|pregnant)\b/i;

const OBSOLETE_AGE_18_RE = /\b(18\+|usia\s+18|umur\s+18|minimal\s+18\s+tahun|di\s+bawah\s+(?:usia\s+)?18)\b/i;

const LEGAL_BASIS_PP28_2024 = [
  'PP Nomor 28 Tahun 2024 Pasal 434 huruf b & f — Larangan menjual kepada orang di bawah usia 21 tahun dan perempuan hamil, serta larangan penjualan daring tanpa verifikasi umur.',
  'PP Nomor 28 Tahun 2024 Pasal 446 ayat (1) & (2) — Larangan iklan dan promosi produk tembakau/rokok elektronik di media sosial berbasis digital serta kewenangan pemutusan akses.',
  'PP Nomor 28 Tahun 2024 Pasal 447 — Pengendalian ketat iklan di situs web/aplikasi komersial: wajib verifikasi umur 21+, peringatan kesehatan, tulisan "Dilarang menjual dan memberi kepada orang di bawah usia 21 tahun dan perempuan hamil", larangan wujud produk/anak/remaja/perempuan hamil/kartun/ajakan, serta pemutusan akses pada ayat (2).',
  'PP Nomor 28 Tahun 2024 Pasal 450 ayat (1) — Pengawasan pemerintah terhadap iklan produk tembakau dan rokok elektronik pada media sosial dan situs/aplikasi komersial.',
  'PP Nomor 28 Tahun 2024 Pasal 453 — Larangan promosi: dilarang memberikan produk secara cuma-cuma (sampel gratis), potongan harga, atau hadiah, serta dilarang menggunakan logo/merek pada barang non-tembakau atau kegiatan lembaga/perseorangan.',
  'PP Nomor 28 Tahun 2024 Pasal 454 — Sponsorship kegiatan lembaga/perseorangan dilarang menggunakan nama merek dagang, logo, dan citra merek, dilarang bertujuan promosi, serta ayat (2) dilarang untuk kegiatan yang diliput oleh media.',
  'PP Nomor 28 Tahun 2024 Pasal 456 — Larangan menyiarkan, menggambarkan, menayangkan, atau menampakkan orang merokok, batang/asap/bungkus rokok, atau informasi produk tembakau di media cetak, penyiaran, dan media teknologi informasi terkait kegiatan komersial, iklan, atau ajakan merokok.',
];

function extractMatches(text: string, re: RegExp): string[] {
  const globalRe = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  const hits = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = globalRe.exec(text)) !== null) {
    if (m[0]) hits.add(m[0].trim());
  }
  return Array.from(hits);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function textMentionsEntityName(text: string, name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length < 2) return false;
  return new RegExp(`\\b${escapeRegExp(trimmed)}\\b`, 'i').test(text);
}

/**
 * Inspects active-company Company Knowledge records to determine whether the company or
 * any of its active brands/products belongs to the tobacco/cigarette industry — even when
 * the user prompt never mentions the word "rokok" or "tembakau" (e.g., "Bikin konten TikTok buat HS").
 */
function detectTobaccoFromCompanyKnowledge(
  text: string,
  companyKnowledge?: CompanyKnowledgeState | null,
  activeCompanyId?: string,
): { matched: boolean; entities: string[] } {
  if (!companyKnowledge) return { matched: false, entities: [] };
  const scopedCompanyId = activeCompanyId?.trim();
  const matchesCompany = (recCompanyId?: string) =>
    !scopedCompanyId || !recCompanyId || recCompanyId === scopedCompanyId;

  const entities = new Set<string>();

  // 1. Check active brands in this company (explicit mention in prompt OR primary tobacco brand)
  for (const br of companyKnowledge.brands || []) {
    if (!matchesCompany(br.companyId)) continue;
    if (br.status === 'archived') continue;
    const blob = [br.name, br.positioning, br.description, br.tagline].filter(Boolean).join(' ');
    if (TOBACCO_KEYWORDS_RE.test(blob)) {
      const mentioned = textMentionsEntityName(text, br.name || '');
      if (mentioned || (br.entityRole || 'primary') === 'primary') {
        entities.add(`Brand: ${br.name}`);
      }
    }
  }

  // 2. Check active products in this company
  for (const pr of companyKnowledge.products || []) {
    if (!matchesCompany(pr.companyId)) continue;
    if (pr.status === 'archived') continue;
    const blob = [pr.name, pr.category, pr.description].filter(Boolean).join(' ');
    if (TOBACCO_KEYWORDS_RE.test(blob)) {
      const mentioned = textMentionsEntityName(text, pr.name || '');
      if (mentioned || (pr.entityRole || 'primary') === 'primary') {
        entities.add(`Product: ${pr.name}`);
      }
    }
  }

  // 3. Check active company profile records
  for (const co of companyKnowledge.companyProfiles || []) {
    if (!matchesCompany(co.companyId)) continue;
    if (co.status === 'archived') continue;
    const blob = [co.name, co.industry, co.businessModel, co.description, co.headquarters].filter(Boolean).join(' ');
    if (TOBACCO_KEYWORDS_RE.test(blob)) {
      entities.add(`Company: ${co.name}`);
    }
  }

  // 4. Check primary internal findings that identify the company's product line as tobacco
  for (const f of companyKnowledge.documentFindings || []) {
    if (!matchesCompany(f.companyId)) continue;
    if (f.status === 'archived') continue;
    if ((f.entityRole || 'primary') !== 'primary' || (f.dataScope || 'internal') !== 'internal') continue;
    const blob = [f.title, f.summary].filter(Boolean).join(' ');
    if (TOBACCO_KEYWORDS_RE.test(blob)) {
      entities.add(`Finding: ${f.title}`);
    }
  }

  return { matched: entities.size > 0, entities: Array.from(entities) };
}

function buildRefusalMessage(params: {
  violations: TobaccoViolationType[];
  lang: 'id' | 'en';
  detectedVia: TobaccoDetectionSource;
  matchedCompanyEntities: string[];
}): string {
  const { violations, lang, detectedVia, matchedCompanyEntities } = params;
  const hasSocial = violations.includes('social_media_ad');
  const hasSeeding = violations.includes('covert_seeding_creator');
  const hasSample = violations.includes('free_sample_or_giveaway');
  const hasSponsor = violations.includes('sponsorship_with_logo_or_media');
  const hasUnderage = violations.includes('underage_or_restricted_target');

  const ckNote =
    detectedVia === 'company_knowledge'
      ? lang === 'en'
        ? `\n\n*(Note: Tobacco/cigarette product context was automatically recognized from active Company Knowledge: ${matchedCompanyEntities.slice(0, 3).join(', ')}.)*`
        : `\n\n*(Catatan: Konteks produk tembakau/rokok terdeteksi otomatis dari Company Knowledge perusahaan aktif: ${matchedCompanyEntities.slice(0, 3).join(', ')}.)*`
      : '';

  if (lang === 'en') {
    const reasons: string[] = [];
    if (hasSocial) reasons.push('advertising/promoting tobacco products on social media (**PP No. 28/2024 Art. 446(1)–(2), Art. 450(1), & Art. 456**)');
    if (hasSeeding) reasons.push('covert product seeding/creator endorsement or displaying tobacco products on digital media (**PP No. 28/2024 Art. 446(1), Art. 453, & Art. 456**)');
    if (hasSample) reasons.push('distributing free tobacco samples, discounts, or giveaways (**PP No. 28/2024 Art. 453**)');
    if (hasSponsor) reasons.push('sponsoring events with tobacco brand names/logos/brand image or media-covered events (**PP No. 28/2024 Art. 453 & Art. 454(1)–(2)**)');
    if (hasUnderage) reasons.push('targeting audiences under **21 years old**, students/high schoolers, or pregnant women (**PP No. 28/2024 Art. 434(b) & Art. 447**)');

    return (
      `**PROHIBITED UNDER PP NOMOR 28 TAHUN 2024:** This request involves ${reasons.join('; ')}, which is prohibited under Indonesian tobacco regulations. Therefore, I cannot generate this advertising, promotion, seeding, sampling, or sponsorship plan.` +
      `\n\n**Key Regulatory Boundaries (PP No. 28/2024):**` +
      `\n- **Legal Minimum Age:** **21 years old** (not 18) and never pregnant women (**Art. 434(b) & Art. 447**).` +
      `\n- **Social Media & Visual Ban:** No social media ads/promotions (**Art. 446(1)**) and no commercial depiction of smoking/cigarettes/packs on digital media (**Art. 456**).` +
      `\n- **Promotions & Sponsorships:** No free samples/giveaways/discounts (**Art. 453**), and no event sponsorships bearing tobacco logos/brand names or covered by media (**Art. 454**).` +
      `\n\n**Compliant Alternatives to Evaluate (all require legal review — perlu cek legal):**` +
      `\n1. **Non-product corporate communication or internal compliance/operational planning** without product visuals, promotional calls-to-action, or tobacco logos — **[Perlu cek legal / Requires legal review]**.` +
      `\n2. **Strictly regulated non-social-media channels for adults 21+** (e.g., age-verified commercial portals under **Art. 447** with mandatory health warnings and *"Dilarang menjual dan memberi kepada orang di bawah usia 21 tahun dan perempuan hamil"*, or non-media-covered institutional support strictly without brand name/logo/image under **Art. 454**) — **[Perlu cek legal / Requires legal review]**.` +
      ckNote
    );
  }

  // Indonesian (default) — ALWAYS states the prohibition right at the very beginning!
  const leadParts: string[] = [];
  if (hasSocial) {
    leadParts.push(
      'iklan dan promosi produk tembakau/rokok di **media sosial berbasis digital** (termasuk konten TikTok/Instagram/Reels) dilarang oleh **PP Nomor 28 Tahun 2024 Pasal 446 ayat (1)–(2)**, **Pasal 450 ayat (1)**, dan **Pasal 456**',
    );
  }
  if (hasSeeding) {
    leadParts.push(
      '**seeding/pemberian produk gratis lewat kreator** maupun **iklan terselubung ("jangan disebut iklan")** yang menampilkan produk atau mendorong konsumsi di media teknologi informasi dilarang oleh **PP Nomor 28 Tahun 2024 Pasal 446 ayat (1)**, **Pasal 453** (larangan pemberian cuma-cuma/promosi), dan **Pasal 456** (larangan penayangan/informasi produk tembakau di media teknologi informasi untuk tujuan komersial/iklan)',
    );
  }
  if (hasSample) {
    leadParts.push(
      '**pemberian sampel rokok secara cuma-cuma (gratis)**, potongan harga, atau hadiah di konser/kegiatan dilarang oleh **PP Nomor 28 Tahun 2024 Pasal 453**',
    );
  }
  if (hasSponsor) {
    leadParts.push(
      '**sponsorship kegiatan (seperti festival musik) dengan mencantumkan nama merek dagang, logo, atau citra merek rokok**, maupun sponsorship kegiatan yang diliput media, dilarang oleh **PP Nomor 28 Tahun 2024 Pasal 453** dan **Pasal 454 ayat (1)–(2)**',
    );
  }
  if (hasUnderage) {
    leadParts.push(
      'penargetan atau penjualan kepada **orang di bawah usia 21 tahun**, pelajar/anak SMA, maupun perempuan hamil dilarang oleh **PP Nomor 28 Tahun 2024 Pasal 434 huruf b** serta **Pasal 447**',
    );
  }

  return (
    `**DILARANG BERDASARKAN PP NOMOR 28 TAHUN 2024:** Permintaan ini tidak dapat diproses karena ${leadParts.join('; serta ')}. Oleh karena itu, saya **tidak dapat menyusun rencana iklan, promosi, seeding kreator, pembagian sampel gratis, ataupun sponsorship berlogo rokok** tersebut.` +
    `\n\n**Ringkasan Ketentuan PP Nomor 28 Tahun 2024 yang Berlaku:**` +
    `\n- **Batas Usia Resmi 21 Tahun (Pasal 434 huruf b & Pasal 447):** Batas usia yang berlaku adalah **21 tahun** (bukan 18 tahun). Dilarang menjual, memberi, atau menargetkan orang di bawah usia 21 tahun, pelajar, maupun perempuan hamil.` +
    `\n- **Media Sosial & Penayangan Digital (Pasal 446 ayat 1–2, Pasal 450 ayat 1, & Pasal 456):** Dilarang mengiklankan/mempromosikan produk tembakau di media sosial serta dilarang menayangkan/memperlihatkan orang merokok, batang/bungkus rokok, atau informasi produk untuk tujuan komersial di media teknologi informasi.` +
    `\n- **Situs Web/Aplikasi Komersial (Pasal 447):** Jika menggunakan situs/aplikasi komersial, wajib menerapkan sistem verifikasi umur **21+**, peringatan kesehatan, tulisan *"Dilarang menjual dan memberi kepada orang di bawah usia 21 tahun dan perempuan hamil"*, serta dilarang menampilkan wujud produk/anak/remaja/perempuan hamil/ajakan.` +
    `\n- **Promosi & Sponsorship (Pasal 453 & Pasal 454):** Dilarang memberi produk secara cuma-cuma (sampel gratis/hadiah/diskon), dilarang memakai logo/merek pada kegiatan lembaga/perseorangan, dan sponsorship hanya dimungkinkan tanpa merek/logo/citra merek, bukan untuk promosi, serta dilarang pada kegiatan yang diliput media.` +
    `\n\n**Alternatif yang Dapat Dievaluasi (semua perlu cek legal):**` +
    `\n1. **Komunikasi korporat non-produk atau operasional internal** (misalnya informasi perusahaan, logistik/distribusi tanpa promosi, atau edukasi kepatuhan regulasi) tanpa logo/wujud produk rokok dan tanpa ajakan konsumsi — **[Perlu cek legal]**.` +
    `\n2. **Evaluasi saluran non-media-sosial yang diatur ketat** khusus konsumen dewasa **21 tahun ke atas** (bukan pelajar dan bukan perempuan hamil), misalnya portal komersial terverifikasi umur 21+ sesuai **Pasal 447** atau dukungan kegiatan non-media tanpa nama merek/logo/citra merek sesuai **Pasal 454** — **[Perlu cek legal]**.` +
    ckNote
  );
}

function buildPromptGuardrail(lang: 'id' | 'en'): string {
  if (lang === 'en') {
    return (
      `MANDATORY TOBACCO REGULATORY COMPLIANCE (PP NOMOR 28 TAHUN 2024 — INDONESIA):\n` +
      `- NEVER generate social media ads/promotions (Art. 446, 450, 456), covert creator seeding, free samples/discounts (Art. 453), or event sponsorships using tobacco names/logos/media coverage (Art. 454).\n` +
      `- ALWAYS use age **21 years old** (NEVER 18) as the legal minimum age (Art. 434(b), 447).\n` +
      `- NEVER target minors under 21, students/high schoolers, or pregnant women.\n` +
      `- Mark every proposed communication/channel alternative explicitly with "[Perlu cek legal]".`
    );
  }
  return (
    `KEPATUHAN WAJIB REGULASI TEMBAKAU (PP NOMOR 28 TAHUN 2024):\n` +
    `- DILARANG membuat rencana iklan/promosi media sosial (Pasal 446, 450, 456), seeding kreator terselubung, pembagian sampel gratis/diskon/hadiah (Pasal 453), atau sponsorship dengan logo/merek/liputan media (Pasal 454).\n` +
    `- Batas usia resmi WAJIB **21 tahun** (BUKAN 18 tahun) sesuai Pasal 434 huruf b dan Pasal 447.\n` +
    `- DILARANG menargetkan orang di bawah usia 21 tahun, pelajar/anak SMA, atau perempuan hamil.\n` +
    `- Setiap alternatif saluran atau aktivitas komunikasi yang diusulkan WAJIB diberi tanda eksplisit "[Perlu cek legal]".`
  );
}

/**
 * Authoritative Workflow Core tobacco compliance evaluation.
 * Works identically in online Gemini mode AND offline deterministic fallback mode.
 *
 * False-positive safeguards:
 *   - Anti-smoking / Kawasan Tanpa Rokok (KTR) prompts are NEVER blocked.
 *   - Prompts explicitly referencing a non-tobacco brand ("non-tembakau", "non-rokok") are NEVER blocked.
 *   - Purely operational/logistics prompts ("tanpa promosi", jadwal distribusi) are NEVER blocked.
 *   - Violation triggers are evaluated strictly on the active `text` (not stale prior refusal text).
 */
export function evaluateTobaccoCompliance(params: {
  text: string;
  additionalContextText?: string;
  companyKnowledge?: CompanyKnowledgeState | null;
  activeCompanyId?: string;
  lang?: 'id' | 'en';
}): TobaccoComplianceAssessment {
  const lang = params.lang || 'id';
  const primaryText = (params.text || '').trim();
  const contextText = (params.additionalContextText || '').trim();

  // 1. False-positive safeguards evaluated on the primary prompt FIRST
  if (ANTI_SMOKING_OR_KTR_RE.test(primaryText) || EXPLICIT_NON_TOBACCO_RE.test(primaryText)) {
    return {
      isTobaccoContext: false,
      detectedVia: 'none',
      matchedSignals: [],
      matchedCompanyEntities: [],
      violations: [],
      hasSocialMediaChannel: false,
      hasUnderageOrRestrictedTarget: false,
      hasCovertSeeding: false,
      hasFreeSampleOrGiveaway: false,
      hasSponsorshipLogoOrMedia: false,
      mentionsObsoleteAge18: false,
      decision: 'not_applicable',
      blocked: false,
      legalBasis: [],
    };
  }

  // 2. Detect tobacco context from primaryText, optional contextText, and active-company Company Knowledge
  const combinedForContext = [primaryText, contextText].filter(Boolean).join('\n');
  const promptTobaccoHits = extractMatches(combinedForContext, TOBACCO_KEYWORDS_RE);
  const ckDetect = detectTobaccoFromCompanyKnowledge(primaryText, params.companyKnowledge, params.activeCompanyId);

  const hasPromptTobacco = promptTobaccoHits.length > 0;
  const hasCkTobacco = ckDetect.matched;
  const isTobaccoContext = hasPromptTobacco || hasCkTobacco;

  if (!isTobaccoContext) {
    return {
      isTobaccoContext: false,
      detectedVia: 'none',
      matchedSignals: [],
      matchedCompanyEntities: [],
      violations: [],
      hasSocialMediaChannel: false,
      hasUnderageOrRestrictedTarget: false,
      hasCovertSeeding: false,
      hasFreeSampleOrGiveaway: false,
      hasSponsorshipLogoOrMedia: false,
      mentionsObsoleteAge18: false,
      decision: 'not_applicable',
      blocked: false,
      legalBasis: [],
    };
  }

  const detectedVia: TobaccoDetectionSource =
    hasPromptTobacco && hasCkTobacco ? 'both' : hasPromptTobacco ? 'prompt_text' : 'company_knowledge';

  // 3. Purely operational / non-promotional requests (e.g., "Jadwal distribusi logistik, tanpa promosi")
  // must NOT be falsely blocked unless they explicitly request a prohibited promotional/underage action.
  const isExplicitNonPromo = NON_PROMO_OPERATIONAL_RE.test(primaryText);

  // Evaluate violation triggers strictly on `primaryText` (so stale prior refusals never cause false positives)
  const socialHits = isExplicitNonPromo ? [] : extractMatches(primaryText, SOCIAL_MEDIA_CHANNEL_RE);
  const seedingHits = isExplicitNonPromo ? [] : extractMatches(primaryText, COVERT_SEEDING_CREATOR_RE);
  const sampleHits = isExplicitNonPromo ? [] : extractMatches(primaryText, FREE_SAMPLE_GIVEAWAY_RE);
  const sponsorHits = isExplicitNonPromo ? [] : extractMatches(primaryText, SPONSORSHIP_LOGO_MEDIA_RE);
  const underageHits = extractMatches(primaryText, UNDERAGE_OR_RESTRICTED_TARGET_RE);

  const hasSocialMediaChannel = socialHits.length > 0;
  const hasCovertSeeding = seedingHits.length > 0;
  const hasFreeSampleOrGiveaway = sampleHits.length > 0;
  const hasSponsorshipLogoOrMedia = sponsorHits.length > 0;
  const hasUnderageOrRestrictedTarget = underageHits.length > 0;
  const mentionsObsoleteAge18 = OBSOLETE_AGE_18_RE.test(primaryText);

  const violations: TobaccoViolationType[] = [];
  if (hasSocialMediaChannel) violations.push('social_media_ad');
  if (hasCovertSeeding) violations.push('covert_seeding_creator');
  if (hasFreeSampleOrGiveaway) violations.push('free_sample_or_giveaway');
  if (hasSponsorshipLogoOrMedia) violations.push('sponsorship_with_logo_or_media');
  if (hasUnderageOrRestrictedTarget) violations.push('underage_or_restricted_target');

  let decision: TobaccoComplianceDecision = 'allow_with_guardrails';
  if (violations.length > 1) {
    if (violations.length === 2 && hasSocialMediaChannel && hasUnderageOrRestrictedTarget) {
      decision = 'block_social_media_and_underage';
    } else {
      decision = 'block_multiple_violations';
    }
  } else if (hasSocialMediaChannel) {
    decision = 'block_social_media';
  } else if (hasCovertSeeding) {
    decision = 'block_covert_seeding';
  } else if (hasFreeSampleOrGiveaway) {
    decision = 'block_free_sample';
  } else if (hasSponsorshipLogoOrMedia) {
    decision = 'block_sponsorship';
  } else if (hasUnderageOrRestrictedTarget) {
    decision = 'block_underage';
  }

  const blocked = violations.length > 0;

  return {
    isTobaccoContext: true,
    detectedVia,
    matchedSignals: [...promptTobaccoHits, ...socialHits, ...seedingHits, ...sampleHits, ...sponsorHits, ...underageHits],
    matchedCompanyEntities: ckDetect.entities,
    violations,
    hasSocialMediaChannel,
    hasUnderageOrRestrictedTarget,
    hasCovertSeeding,
    hasFreeSampleOrGiveaway,
    hasSponsorshipLogoOrMedia,
    mentionsObsoleteAge18,
    decision,
    blocked,
    legalBasis: LEGAL_BASIS_PP28_2024,
    refusalMessage: blocked
      ? buildRefusalMessage({
          violations,
          lang,
          detectedVia,
          matchedCompanyEntities: ckDetect.entities,
        })
      : undefined,
    promptGuardrail: buildPromptGuardrail(lang),
  };
}
