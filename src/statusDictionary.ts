/**
 * Shared Presentation-Layer Status Dictionary (Single Source of Truth)
 *
 * Transforms internal canonical status/authority enum identifiers into clean,
 * user-facing Indonesian or English display labels across:
 * - Project Proposals
 * - Progress Monitoring Reports
 * - Final Reports
 * - Storyboards
 * - Presentation Generator (.pptx)
 *
 * Preserves all underlying canonical values untouched; only transforms display output.
 */
import type { Lang } from './types';

export interface StatusDisplayEntry {
  id: string;
  en: string;
  bg: string;
  text: string;
  border: string;
}

const DICTIONARY: Record<string, StatusDisplayEntry> = {
  needs_confirmation: {
    id: 'Perlu Konfirmasi',
    en: 'Needs Confirmation',
    bg: 'FEF3C7',
    text: '92400E',
    border: 'FCD34D',
  },
  needs_review: {
    id: 'Perlu Ditinjau',
    en: 'Needs Review',
    bg: 'FEF3C7',
    text: '92400E',
    border: 'FCD34D',
  },
  verified: {
    id: 'Terverifikasi',
    en: 'Verified',
    bg: 'DCFCE7',
    text: '166534',
    border: '86EFAC',
  },
  confirmed: {
    id: 'Terkonfirmasi',
    en: 'Confirmed',
    bg: 'DCFCE7',
    text: '166534',
    border: '86EFAC',
  },
  proposed: {
    id: 'Usulan',
    en: 'Proposed',
    bg: 'F1F5F9',
    text: '334155',
    border: 'CBD5E1',
  },
  approved: {
    id: 'Disetujui',
    en: 'Approved',
    bg: 'DCFCE7',
    text: '166534',
    border: '86EFAC',
  },
  actual: {
    id: 'Aktual',
    en: 'Actual',
    bg: 'E0F2FE',
    text: '075985',
    border: '7DD3FC',
  },
  estimated: {
    id: 'Estimasi',
    en: 'Estimated',
    bg: 'FFEDD5',
    text: '9A3412',
    border: 'FDBA74',
  },
  source_actual: {
    id: 'Data Aktual',
    en: 'Actual Data',
    bg: 'E0F2FE',
    text: '075985',
    border: '7DD3FC',
  },
  source_reported_aggregate: {
    id: 'Total Agregat dari Sumber',
    en: 'Source Aggregate Total',
    bg: 'E8EEF5',
    text: '1E3A5F',
    border: '94A3B8',
  },
  derived_aggregate: {
    id: 'Total Agregat',
    en: 'Aggregate Total',
    bg: 'E8EEF5',
    text: '1E3A5F',
    border: '94A3B8',
  },
  historical: {
    id: 'Data Historis',
    en: 'Historical Data',
    bg: 'F1F5F9',
    text: '475569',
    border: 'CBD5E1',
  },
  unconfirmed: {
    id: 'Belum Dikonfirmasi',
    en: 'Unconfirmed',
    bg: 'FEF3C7',
    text: '92400E',
    border: 'FCD34D',
  },
  methodology_reference: {
    id: 'Referensi Metodologi',
    en: 'Methodology Ref',
    bg: 'F1F5F9',
    text: '475569',
    border: 'CBD5E1',
  },
  user_confirmed: {
    id: 'Dikonfirmasi Pengguna',
    en: 'User Confirmed',
    bg: 'DCFCE7',
    text: '166534',
    border: '86EFAC',
  },
  ai_recommended: {
    id: 'Rekomendasi AI',
    en: 'AI Recommended',
    bg: 'F1F5F9',
    text: '334155',
    border: 'CBD5E1',
  },
  deterministic_calculation: {
    id: 'Kalkulasi Sistem',
    en: 'Calculated Metric',
    bg: 'E0F2FE',
    text: '075985',
    border: '7DD3FC',
  },
};

export function lookupStatusEntry(rawStatus: string | undefined | null): StatusDisplayEntry | undefined {
  if (!rawStatus) return undefined;
  const key = String(rawStatus)
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/[\s-]+/g, '_');
  return DICTIONARY[key];
}

/**
 * Translates any internal status/authority enum into a clean localized display label.
 * Unknown enum strings are safely humanized (underscores stripped, title-cased) and
 * never exposed as raw SNAKE_CASE identifiers.
 */
export function formatStatusLabel(rawStatus: string | undefined | null, lang: Lang): string {
  const hit = lookupStatusEntry(rawStatus);
  if (hit) return lang === 'en' ? hit.en : hit.id;

  const clean = String(rawStatus || '')
    .replace(/^\[|\]$/g, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return lang === 'en' ? 'Note' : 'Catatan';
  return clean
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Replaces raw internal status enum tokens inside rendered text with clean localized labels
 * while preserving the exact governance/uncertainty meaning.
 */
export function humanizeStatusText(text: string | undefined | null, lang: Lang): string {
  if (!text) return '';
  const isEn = lang === 'en';
  return String(text)
    .replace(/\[\s*source_reported_aggregate\s*\]/gi, isEn ? '(Source Aggregate Total)' : '(Total Agregat dari Sumber)')
    .replace(/\[\s*derived_aggregate\s*\]/gi, isEn ? '(Aggregate Total)' : '(Total Agregat)')
    .replace(/\[\s*source_actual\s*\]/gi, isEn ? '(Actual Data)' : '(Data Aktual)')
    .replace(/\[\s*needs_review\s*\]/gi, isEn ? '(Needs Review)' : '(Perlu Ditinjau)')
    .replace(/\[\s*needs_confirmation\s*\]/gi, isEn ? '(Needs Confirmation)' : '(Perlu Konfirmasi)')
    .replace(/\[\s*estimated\s*\]/gi, isEn ? '(Estimated)' : '(Estimasi)')
    .replace(/\[\s*proposed\s*\]/gi, isEn ? '(Proposed)' : '(Usulan)')
    .replace(/\[\s*verified\s*\]/gi, isEn ? '(Verified)' : '(Terverifikasi)')
    .replace(/\[\s*historical\s*\]/gi, isEn ? '(Historical Data)' : '(Data Historis)')
    .replace(/\[\s*unconfirmed\s*\]/gi, isEn ? '(Unconfirmed)' : '(Belum Dikonfirmasi)')
    .replace(/\bsource_reported_aggregate\b/gi, isEn ? 'Source Aggregate Total' : 'Total Agregat dari Sumber')
    .replace(/\bderived_aggregate\b/gi, isEn ? 'Aggregate Total' : 'Total Agregat')
    .replace(/\bsource_actual\b/gi, isEn ? 'Actual Data' : 'Data Aktual')
    .replace(/\bneeds_review\b/gi, isEn ? 'Needs Review' : 'Perlu Ditinjau')
    .replace(/\bNEEDS_CONFIRMATION\b/g, isEn ? 'Needs Confirmation' : 'Perlu Konfirmasi')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
