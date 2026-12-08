import { AuthPage } from '../../components/ui/auth-page';
import { PortalAuthForm } from './portal-forms';

const copy = {
  login: { title: 'Entrar no portal' },
  invite: { title: 'Aceitar convite' },
  recovery: { title: 'Recuperar senha', description: 'Informe seu e-mail para receber o link de redefinição.' },
  reset: { title: 'Redefinir senha', description: 'Crie uma nova senha para acessar sua conta.' },
};

export default function PortalAuthPage({ mode }: { mode: keyof typeof copy }) {
  const { title, description } = { description: undefined, ...copy[mode] };

  return (
    <AuthPage audience="Portal do cliente" title={title} description={description}>
      <PortalAuthForm mode={mode} />
    </AuthPage>
  );
}
