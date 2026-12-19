/**
 * Presentation Generator v1.2 — Curated Minimalist Lucide Icon Registry & Semantic Selection Engine
 *
 * Design Direction:
 * - Single primary library: Lucide Icons (24x24 viewBox, stroke-width 2, round linecap/linejoin).
 * - Minimalist outline style only. Zero emojis, 3D, gradients, shadows, or multicolored icons.
 * - Strictly local, zero network/CDN dependencies.
 * - Approved color palette ONLY:
 *   - Primary: Navy (#1E3A5F)
 *   - Secondary: Charcoal (#1E293B)
 *   - Supporting: Medium Grey (#64748B)
 *   - Subtle Container: Light Grey (#F1F5F9)
 * - Deterministic bilingual (EN + ID) semantic resolution; returns undefined when no genuine match exists.
 */

export type IconCategory =
  | 'business_finance'
  | 'marketing_strategy'
  | 'creative_production'
  | 'operations_management'
  | 'technology_digital'
  | 'people_organization';

export type IconRenderMethod = 'native_shape' | 'svg';

export const APPROVED_ICON_COLORS = {
  navy: '1E3A5F',
  charcoal: '1E293B',
  grey: '64748B',
} as const;

export const ICON_CONTAINER_BG = 'F1F5F9';
export const ICON_CONTAINER_BORDER = 'E2E8F0';

export type ApprovedIconColor = (typeof APPROVED_ICON_COLORS)[keyof typeof APPROVED_ICON_COLORS];

export interface CuratedIconDef {
  id: string;
  category: IconCategory;
  preferredMethod: IconRenderMethod;
  /** Lucide 24x24 outline SVG inner elements (vector paths/primitives only, stroke="currentColor") */
  svgElements: string;
  /** English & Indonesian semantic keywords for deterministic resolution */
  keywords: string[];
}

export const CURATED_ICON_REGISTRY: Record<string, CuratedIconDef> = {
  // === Business & Finance ===
  wallet: {
    id: 'wallet',
    category: 'business_finance',
    preferredMethod: 'svg',
    svgElements:
      '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    keywords: ['wallet', 'budget', 'anggaran', 'dana', 'biaya', 'cost', 'expense', 'pengeluaran', 'keuangan', 'finance', 'cash'],
  },
  'bar-chart': {
    id: 'bar-chart',
    category: 'business_finance',
    preferredMethod: 'native_shape',
    svgElements:
      '<line x1="12" x2="12" y1="20" y2="10"/><line x1="18" x2="18" y1="20" y2="4"/><line x1="6" x2="6" y1="20" y2="16"/>',
    keywords: ['chart', 'bar-chart', 'grafik', 'kinerja', 'performance', 'metrics', 'metrik', 'revenue', 'pendapatan', 'omzet', 'sales', 'penjualan', 'snapshot'],
  },
  'trending-up': {
    id: 'trending-up',
    category: 'business_finance',
    preferredMethod: 'svg',
    svgElements:
      '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
    keywords: ['trending-up', 'growth', 'pertumbuhan', 'profit', 'laba', 'trajectory', 'lintasan', 'naik', 'meningkat', 'ekspansi', 'expansion', 'roi'],
  },
  target: {
    id: 'target',
    category: 'business_finance',
    preferredMethod: 'native_shape',
    svgElements:
      '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    keywords: ['target', 'kpi', 'goal', 'tujuan', 'sasaran', 'objective', 'strategi', 'strategy', 'positioning', 'posisi', 'prioritas', 'priority'],
  },
  receipt: {
    id: 'receipt',
    category: 'business_finance',
    preferredMethod: 'svg',
    svgElements:
      '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/>',
    keywords: ['receipt', 'invoice', 'transaksi', 'transaction', 'order', 'pesanan', 'unit', 'pricing', 'harga'],
  },
  calculator: {
    id: 'calculator',
    category: 'business_finance',
    preferredMethod: 'svg',
    svgElements:
      '<rect width="16" height="20" x="4" y="2" rx="2"/><line x1="8" x2="16" y1="6" y2="6"/><line x1="16" x2="16" y1="14" y2="18"/><path d="M8 10h.01"/><path d="M12 10h.01"/><path d="M16 10h.01"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/>',
    keywords: ['calculator', 'estimasi', 'estimate', 'margin', 'forecast', 'proyeksi', 'kalkulasi', 'ratio', 'rasio'],
  },
  coins: {
    id: 'coins',
    category: 'business_finance',
    preferredMethod: 'svg',
    svgElements:
      '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
    keywords: ['coins', 'combined', 'gabungan', 'agregat', 'aggregate', 'total', 'net profit', 'laba bersih', 'capital', 'modal'],
  },

  // === Marketing & Strategy ===
  megaphone: {
    id: 'megaphone',
    category: 'marketing_strategy',
    preferredMethod: 'svg',
    svgElements:
      '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
    keywords: ['megaphone', 'campaign', 'kampanye', 'marketing', 'pemasaran', 'iklan', 'ads', 'promotion', 'promosi', 'awareness'],
  },
  search: {
    id: 'search',
    category: 'marketing_strategy',
    preferredMethod: 'svg',
    svgElements: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    keywords: ['search', 'research', 'riset', 'audit', 'analysis', 'analisis', 'diagnosis', 'diagnosa', 'insight', 'temuan', 'finding'],
  },
  lightbulb: {
    id: 'lightbulb',
    category: 'marketing_strategy',
    preferredMethod: 'svg',
    svgElements:
      '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
    keywords: ['lightbulb', 'idea', 'ide', 'opportunity', 'peluang', 'rekomendasi', 'recommendation', 'innovation', 'inovasi', 'konsep', 'concept', 'kesimpulan', 'conclusion'],
  },
  'message-circle': {
    id: 'message-circle',
    category: 'marketing_strategy',
    preferredMethod: 'svg',
    svgElements: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    keywords: ['message-circle', 'communication', 'komunikasi', 'messaging', 'pesan', 'feedback', 'ulasan', 'review'],
  },
  'share-2': {
    id: 'share-2',
    category: 'marketing_strategy',
    preferredMethod: 'svg',
    svgElements:
      '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>',
    keywords: ['share-2', 'distribution', 'distribusi', 'channel', 'kanal', 'social', 'sosial media', 'referral'],
  },

  // === Creative & Production ===
  camera: {
    id: 'camera',
    category: 'creative_production',
    preferredMethod: 'svg',
    svgElements:
      '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
    keywords: ['camera', 'photo', 'foto', 'photography', 'fotografi', 'visual', 'shooting'],
  },
  video: {
    id: 'video',
    category: 'creative_production',
    preferredMethod: 'svg',
    svgElements:
      '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
    keywords: ['video', 'reel', 'reels', 'film', 'motion', 'commercial'],
  },
  palette: {
    id: 'palette',
    category: 'creative_production',
    preferredMethod: 'svg',
    svgElements:
      '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
    keywords: ['palette', 'creative', 'kreatif', 'design', 'desain', 'brand', 'merek', 'aesthetic', 'style', 'gaya', 'mockup', 'artwork'],
  },
  image: {
    id: 'image',
    category: 'creative_production',
    preferredMethod: 'svg',
    svgElements:
      '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    keywords: ['image', 'gambar', 'wall-art', 'poster', 'frame', 'bingkai', 'listing', 'gallery'],
  },
  'pen-tool': {
    id: 'pen-tool',
    category: 'creative_production',
    preferredMethod: 'svg',
    svgElements:
      '<path d="M15.707 21.293a1 1 0 0 1-1.414 0l-1.586-1.586a1 1 0 0 1 0-1.414l5.586-5.586a1 1 0 0 1 1.414 0l1.586 1.586a1 1 0 0 1 0 1.414z"/><path d="m18 13-1.375-6.874a1 1 0 0 0-.746-.776L3.235 2.028a1 1 0 0 0-1.207 1.207L5.35 15.879a1 1 0 0 0 .776.746L13 18"/><path d="m2.3 2.3 7.286 7.286"/><circle cx="11" cy="11" r="2"/>',
    keywords: ['pen-tool', 'copywriting', 'editorial', 'illustration', 'ilustrasi', 'crafting', 'editing'],
  },
  layers: {
    id: 'layers',
    category: 'creative_production',
    preferredMethod: 'native_shape',
    svgElements:
      '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
    keywords: ['layers', 'portfolio', 'portofolio', 'kategori', 'category', 'catalog', 'katalog', 'multi-brand', 'shop', 'toko', 'produk', 'product'],
  },
  clapperboard: {
    id: 'clapperboard',
    category: 'creative_production',
    preferredMethod: 'svg',
    svgElements:
      '<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    keywords: ['clapperboard', 'production', 'produksi', 'pre-production', 'pra-produksi', 'deliverable', 'aset'],
  },

  // === Operations & Management ===
  workflow: {
    id: 'workflow',
    category: 'operations_management',
    preferredMethod: 'svg',
    svgElements:
      '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
    keywords: ['workflow', 'process', 'proses', 'alur', 'stage', 'tahap', 'pipeline', 'eksekusi', 'execution'],
  },
  calendar: {
    id: 'calendar',
    category: 'operations_management',
    preferredMethod: 'native_shape',
    svgElements:
      '<rect width="18" height="18" x="3" y="4" rx="2" ry="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/>',
    keywords: ['calendar', 'timeline', 'jadwal', 'schedule', 'milestone', 'bulan', 'month', 'periode', 'period', 'roadmap'],
  },
  clock: {
    id: 'clock',
    category: 'operations_management',
    preferredMethod: 'native_shape',
    svgElements: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    keywords: ['clock', 'time', 'waktu', 'capacity', 'kapasitas', 'constraint', 'kendala', 'energi', 'workload', 'delay', 'durasi'],
  },
  package: {
    id: 'package',
    category: 'operations_management',
    preferredMethod: 'svg',
    svgElements:
      '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    keywords: ['package', 'bundle', 'paket', 'inventory', 'stok', 'delivery', 'serah terima', 'sku', 'etsy'],
  },
  truck: {
    id: 'truck',
    category: 'operations_management',
    preferredMethod: 'svg',
    svgElements:
      '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
    keywords: ['truck', 'logistics', 'logistik', 'supply', 'fulfillment', 'pengiriman', 'shipping'],
  },
  settings: {
    id: 'settings',
    category: 'operations_management',
    preferredMethod: 'svg',
    svgElements:
      '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    keywords: ['settings', 'operations', 'operasional', 'system', 'sistem', 'optimization', 'optimasi', 'governance', 'tata kelola'],
  },
  'clipboard-check': {
    id: 'clipboard-check',
    category: 'operations_management',
    preferredMethod: 'svg',
    svgElements:
      '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
    keywords: ['clipboard-check', 'action', 'langkah', 'next steps', 'keputusan', 'decision', 'approval', 'checklist', 'verifikasi', 'verification', 'summary', 'ringkasan'],
  },
  'alert-triangle': {
    id: 'alert-triangle',
    category: 'operations_management',
    preferredMethod: 'svg',
    svgElements:
      '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    keywords: ['alert-triangle', 'risk', 'risiko', 'warning', 'gap', 'kesenjangan', 'missing', 'belum lengkap', 'uncertainty', 'bottleneck'],
  },

  // === Technology & Digital ===
  monitor: {
    id: 'monitor',
    category: 'technology_digital',
    preferredMethod: 'native_shape',
    svgElements:
      '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
    keywords: ['monitor', 'digital', 'platform', 'software', 'saas', 'dashboard', 'desktop'],
  },
  database: {
    id: 'database',
    category: 'technology_digital',
    preferredMethod: 'svg',
    svgElements:
      '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
    keywords: ['database', 'data', 'record', 'catatan', 'analytics', 'analitik', 'tracking', 'attribution', 'atribusi'],
  },
  globe: {
    id: 'globe',
    category: 'technology_digital',
    preferredMethod: 'svg',
    svgElements:
      '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    keywords: ['globe', 'marketplace', 'ecommerce', 'e-commerce', 'online', 'web', 'global', 'market', 'pasar'],
  },
  smartphone: {
    id: 'smartphone',
    category: 'technology_digital',
    preferredMethod: 'svg',
    svgElements: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
    keywords: ['smartphone', 'mobile', 'app', 'aplikasi', 'whatsapp'],
  },

  // === People & Organization ===
  users: {
    id: 'users',
    category: 'people_organization',
    preferredMethod: 'svg',
    svgElements:
      '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    keywords: ['users', 'audience', 'audiens', 'customer', 'pelanggan', 'pembeli', 'buyer', 'team', 'tim', 'segment', 'segmen'],
  },
  'user-check': {
    id: 'user-check',
    category: 'people_organization',
    preferredMethod: 'svg',
    svgElements:
      '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/>',
    keywords: ['user-check', 'owner', 'pemilik', 'pic', 'retention', 'retensi', 'loyalty', 'loyalitas'],
  },
  briefcase: {
    id: 'briefcase',
    category: 'people_organization',
    preferredMethod: 'svg',
    svgElements:
      '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
    keywords: ['briefcase', 'business', 'bisnis', 'executive', 'eksekutif', 'management', 'manajemen', 'b2b', 'corporate', 'profil'],
  },
  'building-2': {
    id: 'building-2',
    category: 'people_organization',
    preferredMethod: 'svg',
    svgElements:
      '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
    keywords: ['building-2', 'company', 'perusahaan', 'organization', 'organisasi', 'outlet', 'cabang', 'store'],
  },
};

export const CURATED_ICON_IDS = Object.keys(CURATED_ICON_REGISTRY);

export function getCuratedIcon(iconId: string | undefined | null): CuratedIconDef | undefined {
  if (!iconId) return undefined;
  const clean = String(iconId).trim().toLowerCase().replace(/[_\s]+/g, '-');
  return CURATED_ICON_REGISTRY[clean];
}

/**
 * Deterministic bilingual (EN + ID) semantic icon resolver.
 * 1. If Gemini suggested a valid curated iconId, return it directly.
 * 2. Otherwise score curated icons against the provided concept/heading/context text.
 * 3. Returns undefined if no genuine semantic match exists (NEVER fills space with a random icon).
 */
export function resolveSemanticIcon(
  suggestedId: string | undefined | null,
  contextText: string,
): CuratedIconDef | undefined {
  const direct = getCuratedIcon(suggestedId);
  if (direct) return direct;

  const haystack = String(contextText || '').toLowerCase();
  if (!haystack.trim()) return undefined;

  let bestDef: CuratedIconDef | undefined;
  let bestScore = 0;

  for (const def of Object.values(CURATED_ICON_REGISTRY)) {
    let score = 0;
    for (const kw of def.keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
      if (re.test(haystack)) {
        // Multi-word or longer exact keywords get higher weight
        score += kw.length >= 7 ? 3 : 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestDef = def;
    }
  }

  // Require a meaningful semantic match (score >= 2); otherwise omit icon cleanly
  return bestScore >= 2 ? bestDef : undefined;
}

export function isApprovedIconColor(hex: string): boolean {
  const clean = String(hex || '').replace(/^#/, '').toUpperCase();
  return Object.values(APPROVED_ICON_COLORS).includes(clean as ApprovedIconColor);
}

/**
 * Builds a clean, valid, self-contained Lucide SVG string for PowerPoint embedding.
 * Zero external references, uniform 2px stroke, approved minimalist monochrome color.
 */
export function buildLucideSvg(
  icon: CuratedIconDef,
  colorHex: ApprovedIconColor = APPROVED_ICON_COLORS.navy,
  strokeWidth = 2,
): string {
  const color = `#${colorHex.replace(/^#/, '').toUpperCase()}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">`,
    icon.svgElements.replace(/currentColor/g, color),
    `</svg>`,
  ].join('');
}

export function validateSvgVectorMarkup(svg: string): { valid: boolean; reason?: string } {
  if (!svg || typeof svg !== 'string') return { valid: false, reason: 'Empty SVG markup' };
  if (!/<svg\b[^>]*viewBox="0 0 24 24"[^>]*>/.test(svg) || !svg.includes('</svg>')) {
    return { valid: false, reason: 'Missing valid <svg viewBox="0 0 24 24"> root element' };
  }
  if (!/<(path|circle|rect|line|polyline|polygon|ellipse)\b/.test(svg)) {
    return { valid: false, reason: 'SVG contains no vector primitives' };
  }
  if (/<script\b|javascript:|https?:\/\/(?!www\.w3\.org\/2000\/svg)/i.test(svg)) {
    return { valid: false, reason: 'SVG contains prohibited script or external URL reference' };
  }
  return { valid: true };
}
