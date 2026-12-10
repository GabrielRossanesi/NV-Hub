import React from 'react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className = '', variant = 'primary', size = 'md', isLoading, children, disabled, 'aria-busy': ariaBusy, ...props }, ref) => {
    
    const baseStyles = 'nv-button inline-flex items-center justify-center rounded-md font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 enabled:active:scale-[0.98]';
    
    const variants = {
      primary: 'border border-transparent bg-primary text-primary-foreground hover:bg-primary-hover',
      secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80 border border-border/40',
      outline: 'bg-transparent text-foreground border border-border/60 hover:bg-muted/40 hover:border-border/80',
      ghost: 'bg-transparent text-muted-foreground hover:text-foreground hover:bg-muted/50',
      danger: 'border border-transparent bg-danger text-danger-foreground hover:bg-danger/90',
    };

    const sizes = {
      sm: 'h-8 px-3 text-xs tracking-tight',
      md: 'h-10 px-4 py-2 text-sm tracking-tight',
      lg: 'h-12 px-6 text-base tracking-tight',
    };

    return (
      <button
        ref={ref}
        disabled={disabled || isLoading}
        aria-busy={isLoading || ariaBusy}
        className={`${baseStyles} ${variants[variant]} ${sizes[size]} ${className}`}
        {...props}
      >
        {isLoading && (
          <svg aria-hidden="true" className="mr-2 h-4 w-4 animate-spin text-current" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';
export default Button;
