import { BrandLogo } from '../../components/ui/logo';
import { PortalAuthForm } from './portal-forms';
import styles from './portal-auth.module.css';

const copy = {
  login: { title: 'Entrar no portal' },
  invite: { title: 'Aceitar convite' },
  recovery: { title: 'Recuperar senha', description: 'Informe seu e-mail para receber o link de redefinição.' },
  reset: { title: 'Redefinir senha', description: 'Crie uma nova senha para acessar sua conta.' },
};

export default function PortalAuthPage({ mode }: { mode: keyof typeof copy }) {
  const { title, description } = { description: undefined, ...copy[mode] };

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <div className={styles.brand}>
          <div className={styles.brandIdentity}>
            <BrandLogo theme="mono-white" size={142} />
            <span>Portal do cliente</span>
          </div>
          <BrandLogo className={styles.brandMark} variant="monogram" theme="mono-white" size={414} label="" />
        </div>
        <section className={styles.content} aria-labelledby="portal-auth-title">
          <header className={styles.heading}>
            <h1 id="portal-auth-title">{title}</h1>
            {description && <p>{description}</p>}
          </header>
          <PortalAuthForm mode={mode} />
        </section>
      </div>
    </main>
  );
}
