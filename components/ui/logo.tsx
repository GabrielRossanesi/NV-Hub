import Image from 'next/image';

interface LogoProps {
  className?: string;
  iconClassName?: string;
  textClassName?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export function LogoIcon({ className = '', size = 'md' }: { className?: string; size?: LogoProps['size'] }) {
  const sizeMap = {
    sm: 'h-6 w-6',
    md: 'h-9 w-9',
    lg: 'h-12 w-12',
    xl: 'h-16 w-16',
  };

  return (
    <Image
      src="/brand/nv-hub-symbol.svg"
      width={64}
      height={64}
      alt=""
      aria-hidden="true"
      unoptimized
      loading="eager"
      className={`shrink-0 ${sizeMap[size]} ${className}`}
    />
  );
}

export function LogoHorizontal({ className = '', iconClassName = '', textClassName = '', size = 'md' }: LogoProps) {
  const textSizeMap = {
    sm: 'text-sm gap-2',
    md: 'text-lg gap-2.5',
    lg: 'text-2xl gap-3.5',
    xl: 'text-3xl gap-4',
  };

  return (
    <div className={`flex items-center ${textSizeMap[size]} ${className}`}>
      <LogoIcon size={size} className={iconClassName} />
      <div className={`flex flex-col select-none ${textClassName}`}>
        <div className="flex items-baseline gap-[0.22em] whitespace-nowrap text-foreground leading-none">
          <span className="font-bold tracking-[-0.06em]">NV</span>
          <span className="text-primary font-medium tracking-[-0.035em]">Hub</span>
        </div>
      </div>
    </div>
  );
}

export function LogoSidebar({ className = '', isCollapsed = false }: { className?: string; isCollapsed?: boolean }) {
  if (isCollapsed) {
    return (
      <div className={`flex h-11 w-11 items-center justify-center ${className}`}>
        <LogoIcon size="lg" className="h-11 w-11" />
      </div>
    );
  }

  return (
    <div className={`flex select-none items-center gap-3 ${className}`}>
      <span className="flex h-11 w-11 shrink-0 items-center justify-center">
        <LogoIcon size="lg" className="h-11 w-11" />
      </span>
      <div className="nv-sidebar-logo-copy flex min-w-0 flex-col">
        <div className="flex items-baseline gap-[0.22em] whitespace-nowrap text-base leading-none text-foreground">
          <span className="font-bold tracking-[-0.06em]">NV</span>
          <span className="font-medium tracking-[-0.035em] text-primary">Hub</span>
        </div>
      </div>
    </div>
  );
}

export default LogoHorizontal;
