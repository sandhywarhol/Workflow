import { ReactNode } from 'react';

const S = ({ children, size = 16 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);

export const IconGrid = () => (
  <S>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.8" />
  </S>
);
export const IconFolder = () => (
  <S>
    <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2V17.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
  </S>
);
export const IconEdit = () => (
  <S>
    <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17z" />
    <path d="M13.5 7.5l3 3" />
  </S>
);
export const IconPulse = () => (
  <S>
    <path d="M3 12h4l2.5-6 4 12 2.5-6H21" />
  </S>
);
export const IconDoc = () => (
  <S>
    <path d="M6.5 3.5h7l4 4v13h-11z" />
    <path d="M13.5 3.5v4h4M9 12.5h6M9 16h6" />
  </S>
);
export const IconPlus = () => (
  <S>
    <path d="M12 5v14M5 12h14" />
  </S>
);
export const IconSearch = () => (
  <S size={14}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4 4" />
  </S>
);
export const IconArrow = () => (
  <S size={13}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </S>
);
export const IconDownload = () => (
  <S size={14}>
    <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />
  </S>
);
export const IconUpload = () => (
  <S size={14}>
    <path d="M12 16V5M7 9l5-5 5 5M5 20h14" />
  </S>
);
export const IconSettings = () => (
  <S size={16}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </S>
);
export const IconImage = () => (
  <S size={14}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.2" />
    <circle cx="8.5" cy="9.5" r="1.4" />
    <path d="M20.5 15.5l-4.5-4.5-6.5 6.5" />
  </S>
);
export const IconSpark = () => (
  <S size={14}>
    <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
  </S>
);
export const IconTarget = () => (
  <S size={14}>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="4" />
    <circle cx="12" cy="12" r="1" />
  </S>
);
export const IconUsers = () => (
  <S size={14}>
    <circle cx="9" cy="8.5" r="3" />
    <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
    <circle cx="16.5" cy="9.5" r="2.2" />
    <path d="M16 14.5a4 4 0 0 1 4.5 4.5" />
  </S>
);
export const IconCompass = () => (
  <S size={14}>
    <circle cx="12" cy="12" r="8.5" />
    <polygon points="15.5,8.5 13.3,13.3 8.5,15.5 10.7,10.7" />
  </S>
);
export const IconList = () => (
  <S size={14}>
    <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
  </S>
);
export const IconCalendar = () => (
  <S size={14}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2.2" />
    <path d="M8 3.5v3M16 3.5v3M3.5 9.5h17" />
  </S>
);
export const IconWallet = () => (
  <S size={14}>
    <rect x="3.5" y="6" width="17" height="13" rx="2.2" />
    <path d="M15.5 12.5h5" />
    <circle cx="16.5" cy="12.5" r="1" />
  </S>
);
export const IconChart = () => (
  <S size={14}>
    <path d="M4 19.5h16M7 16v-5M12 16V7M17 16v-8" />
  </S>
);
export const IconCheck = () => (
  <S size={14}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M8.5 12.3l2.3 2.3 4.7-4.8" />
  </S>
);
export const IconBan = () => (
  <S size={14}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M6.5 6.5l11 11" />
  </S>
);
export const IconInfo = () => (
  <S size={14}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5M12 8h.01" />
  </S>
);
export const IconFlag = () => (
  <S size={14}>
    <path d="M5 20V4.5h11l-2 4 2 4H5" />
  </S>
);
export const IconBriefcase = () => (
  <S size={14}>
    <rect x="3.5" y="7.5" width="17" height="12" rx="2" />
    <path d="M9 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.5v2" />
  </S>
);
export const IconUser = () => (
  <S size={13}>
    <circle cx="12" cy="8.5" r="3.2" />
    <path d="M5.5 19.5a6.5 6.5 0 0 1 13 0" />
  </S>
);
export const IconTag = () => (
  <S size={13}>
    <path d="M12 3.5H5.5a2 2 0 0 0-2 2V12l8.2 8.2a2 2 0 0 0 2.8 0l5.7-5.7a2 2 0 0 0 0-2.8z" />
    <circle cx="8" cy="8" r="1" />
  </S>
);
export const IconStoryboard = () => (
  <S>
    <rect x="3" y="4.5" width="18" height="15" rx="2.2" />
    <path d="M9 4.5v15M15 4.5v15M3 10h18M3 14h18" />
  </S>
);
