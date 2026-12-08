import type { ReactNode } from 'react';
import { BrandLogo } from './logo';
import styles from './auth-page.module.css';

export function AuthPage({ audience, title, description, children }: {
  audience: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <div className={styles.brand}>
          <div className={styles.brandIdentity}>
            <BrandLogo theme="mono-white" size={142} />
            <span>{audience}</span>
          </div>
          <BrandLogo className={styles.brandMark} variant="monogram" theme="mono-white" size={414} label="" />
        </div>
        <section className={styles.content} aria-labelledby="auth-page-title">
          <header className={styles.heading}>
            <h1 id="auth-page-title">{title}</h1>
            {description && <p>{description}</p>}
          </header>
          {children}
        </section>
      </div>
    </main>
  );
}
