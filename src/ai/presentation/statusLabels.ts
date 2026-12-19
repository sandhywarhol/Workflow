/**
 * Presentation Generator — Professional Human-Readable Status Labels
 * Delegates to the single centralized `src/statusDictionary.ts` shared across all
 * documents (Proposals, Progress Reports, Final Reports, Storyboards) and Presentations.
 */
import { formatStatusLabel, humanizeStatusText, lookupStatusEntry } from '../../statusDictionary';

export interface StatusBadgeStyle {
  label: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
}

export function formatStatusBadge(rawStatus: string, lang: 'id' | 'en'): StatusBadgeStyle {
  const hit = lookupStatusEntry(rawStatus);
  if (hit) {
    // Keep pill labels compact for slides when needed
    const compactId =
      hit.id === 'Total Agregat dari Sumber' ? 'Total Agregat' : hit.id;
    const compactEn =
      hit.en === 'Source Aggregate Total' ? 'Aggregate Total' : hit.en;
    return {
      label: lang === 'en' ? compactEn : compactId,
      bgColor: hit.bg,
      textColor: hit.text,
      borderColor: hit.border,
    };
  }
  return {
    label: formatStatusLabel(rawStatus, lang),
    bgColor: 'F1F5F9',
    textColor: '475569',
    borderColor: 'CBD5E1',
  };
}

export function humanizeInlineStatusTokens(text: string, lang: 'id' | 'en'): string {
  return humanizeStatusText(text, lang);
}
