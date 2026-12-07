import brand from '../../lib/brand.json';

type Theme = 'auto' | 'light' | 'dark' | 'mono-white' | 'mono-dark';
type Variant = 'horizontal' | 'vertical' | 'monogram' | 'wordmark';

export function BrandLogo({
  variant = 'horizontal', theme = 'auto', size, className = '', label = brand.name,
}: { variant?: Variant; theme?: Theme; size?: number; className?: string; label?: string }) {
  const { monogram, wordmark } = brand;
  const markOnly = variant === 'monogram';
  const wordOnly = variant === 'wordmark';
  const vertical = variant === 'vertical';
  const width = markOnly ? monogram.width : wordOnly ? wordmark.width
    : vertical ? Math.max(monogram.width, wordmark.width) : 112 + wordmark.width;
  const height = wordOnly ? wordmark.height : vertical ? monogram.height + 10 + wordmark.height : monogram.height;
  const displayWidth = size ?? (markOnly ? 32 : 132);
  const ink = theme === 'auto' ? 'var(--nv-brand-ink)' : theme === 'dark' || theme === 'mono-white' ? brand.white : brand.navy;
  const accent = theme.startsWith('mono') ? ink : brand.color;
  const wordX = wordOnly ? 0 : vertical ? (width - wordmark.width) / 2 : 112;
  const wordY = wordOnly ? 0 : vertical ? monogram.height + 10 : (height - wordmark.height) / 2;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={displayWidth}
      height={Math.round(displayWidth * height / width)} className={className}
      role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={!label || undefined} focusable="false">
      {!wordOnly && <g transform={vertical ? `translate(${(width - monogram.width) / 2} 0)` : undefined}>
        <path d={monogram.leading} fill={ink} />
        <path d={monogram.accent} fill={accent} />
      </g>}
      {!markOnly && <path transform={`translate(${wordX} ${wordY})`} d={wordmark.path} fill={ink} fillRule="evenodd" />}
    </svg>
  );
}

const iconSizes = { sm: 24, md: 36, lg: 48, xl: 64, sidebar: 44 };
const logoSizes = { sm: 96, md: 120, lg: 156, xl: 192 };
type LogoSize = keyof typeof logoSizes;

export function LogoIcon({ className = '', size = 'md', label = '' }: {
  className?: string; size?: keyof typeof iconSizes; label?: string;
}) {
  return (
    <span className={`inline-grid shrink-0 place-items-center ${className}`}
      style={{ width: iconSizes[size], height: iconSizes[size] }}>
      <BrandLogo variant="monogram" size={Math.round(iconSizes[size] * .78)} label={label} />
    </span>
  );
}

export function LogoHorizontal({ className = '', size = 'md', theme = 'auto' }: {
  className?: string; size?: LogoSize; theme?: Theme;
}) {
  return (
    <div className={`flex items-center ${className}`} style={{ minHeight: iconSizes[size] }}>
      <BrandLogo size={logoSizes[size]} theme={theme} className="max-w-full" />
    </div>
  );
}

export function LogoSidebar() {
  return (
    <div className="flex select-none items-center gap-2">
      <LogoIcon size="sidebar" />
      <div className="nv-sidebar-logo-copy flex min-w-0 flex-col">
        <BrandLogo variant="wordmark" size={73} label="" />
      </div>
    </div>
  );
}

export default LogoHorizontal;
