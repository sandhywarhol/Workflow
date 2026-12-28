/**
 * Reusable CompanyLogo Component
 *
 * Displays a company-scoped logo with strict `object-fit: contain` (never stretched or cropped)
 * and a deterministic monogram fallback when no logo is configured or if image decoding fails.
 */
import { CSSProperties, useEffect, useState } from 'react';
import { useCompanyLogo } from '../companyLogos/useCompanyLogo';

export type CompanyLogoSize = 'xs' | 'sm' | 'md' | 'lg';
export type CompanyLogoVariant = 'square' | 'circle' | 'plain';

const SIZE_PX: Record<CompanyLogoSize, number> = {
  xs: 18,
  sm: 24,
  md: 36,
  lg: 72,
};

const FONT_PX: Record<CompanyLogoSize, number> = {
  xs: 8.5,
  sm: 10.5,
  md: 13.5,
  lg: 22,
};

/** Computes deterministic 2-letter uppercase monogram for fallback display. */
export function companyInitials(companyName?: string): string {
  const clean = (companyName || '').trim();
  if (!clean) return 'CO';
  const words = clean.split(/\s+/).filter(Boolean);
  // Skip common Indonesian/English legal prefixes when computing monogram
  const meaningful = words.filter((w) => !/^(pt|cv|ud|tbk|inc|ltd|llc|corp)\.?$/i.test(w));
  const src = meaningful.length > 0 ? meaningful : words;
  if (src.length >= 2) {
    return `${src[0][0] || ''}${src[1][0] || ''}`.toUpperCase();
  }
  return src[0].slice(0, 2).toUpperCase();
}

export interface CompanyLogoProps {
  companyId?: string;
  companyName?: string;
  logoUpdatedAt?: string;
  size?: CompanyLogoSize;
  variant?: CompanyLogoVariant;
  /** Set true when rendered on a dark surface (such as the dark left rail) so dark corporate logos remain crisp. */
  onDarkSurface?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function CompanyLogo({
  companyId,
  companyName,
  logoUpdatedAt,
  size = 'sm',
  variant = 'square',
  onDarkSurface = false,
  className,
  style,
}: CompanyLogoProps) {
  const { objectUrl } = useCompanyLogo(companyId, logoUpdatedAt);
  const [imgFailed, setImgFailed] = useState(false);

  // Reset image error state whenever companyId or objectUrl changes
  useEffect(() => {
    setImgFailed(false);
  }, [companyId, objectUrl]);

  const px = SIZE_PX[size];
  const fontSize = FONT_PX[size];
  const showImage = Boolean(objectUrl) && !imgFailed;
  const radius = variant === 'circle' ? '50%' : variant === 'plain' ? 4 : Math.max(6, Math.round(px * 0.24));

  const containerStyle: CSSProperties = {
    width: px,
    height: px,
    minWidth: px,
    minHeight: px,
    borderRadius: radius,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
    boxSizing: 'border-box',
    ...(showImage
      ? {
          background:
            variant === 'plain'
              ? 'transparent'
              : onDarkSurface
                ? 'rgba(255, 255, 255, 0.94)'
                : '#ffffff',
          border:
            variant === 'plain'
              ? 'none'
              : onDarkSurface
                ? '1px solid rgba(255, 255, 255, 0.25)'
                : '1px solid rgba(15, 23, 42, 0.10)',
          padding: variant === 'plain' ? 0 : size === 'xs' ? 1.5 : size === 'sm' ? 2.5 : size === 'md' ? 4 : 8,
        }
      : {
          background: onDarkSurface ? 'rgba(255, 255, 255, 0.12)' : '#eef2f6',
          border: onDarkSurface ? '1px solid rgba(255, 255, 255, 0.18)' : '1px solid rgba(30, 58, 95, 0.14)',
          color: onDarkSurface ? '#f8fafc' : '#1e3a5f',
          fontWeight: 700,
          fontSize,
          letterSpacing: '0.02em',
          lineHeight: 1,
          userSelect: 'none',
        }),
    ...style,
  };

  return (
    <span
      className={className}
      style={containerStyle}
      data-testid="company-logo"
      data-company-id={companyId || ''}
      data-has-logo={showImage ? 'true' : 'false'}
      aria-label={companyName ? `${companyName} logo` : 'Company logo'}
      title={companyName || undefined}
    >
      {showImage ? (
        <img
          src={objectUrl!}
          alt={companyName ? `${companyName} logo` : 'Company logo'}
          onError={() => setImgFailed(true)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            display: 'block',
          }}
        />
      ) : (
        companyInitials(companyName)
      )}
    </span>
  );
}
