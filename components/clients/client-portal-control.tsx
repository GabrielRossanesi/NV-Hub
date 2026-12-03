'use client';

import { useState } from 'react';
import { Link2 } from 'lucide-react';
import { updateClientPortal } from '../../app/clientes/portal-actions';
import Button from '../ui/button';
import Input from '../ui/input';
import Modal from '../ui/modal';

export default function ClientPortalControl({ workspaceId, clientId, initialExpiry }: { workspaceId: string; clientId: string; initialExpiry: string | null }) {
  const [expires, setExpires] = useState(initialExpiry);
  const [url, setUrl] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const active = !!expires;

  async function update(action: 'generate' | 'revoke') {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await updateClientPortal(workspaceId, clientId, action);
      if (!result.ok) { setError(result.error); return; }
      setExpires(result.expiresAt);
      setUrl(result.path ? new URL(result.path, window.location.origin).toString() : '');
      setMessage(result.path ? 'Link gerado. Copie para enviar ao cliente.' : 'Acesso revogado.');
    } catch { setError('A conexão foi interrompida. Tente novamente.'); }
    finally { setBusy(false); }
  }

  return <>
    <Button variant="outline" size="sm" onClick={() => {
      if (expires && Date.parse(expires) <= Date.now()) setExpires(null);
      setError(''); setMessage(''); setOpen(true);
    }}><Link2 className="mr-1.5 size-4" aria-hidden="true" /> Portal do cliente</Button>
    <Modal isOpen={open} onClose={() => { if (!busy) { setOpen(false); setUrl(''); } }} title="Acesso ao portal" description="O link dá acesso por 30 dias às publicações em aprovação e às decisões já registradas para este cliente. Envie-o apenas aos contatos autorizados.">
      <div className="space-y-4">
        <p className="text-sm text-foreground-muted">{active && expires ? `Acesso ativo até ${new Date(expires).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}. Gerar outro link revoga o anterior.` : 'Sem link ativo.'}</p>
        {url && <div className="flex flex-wrap items-end gap-2">
          <Input label="Link do portal" value={url} readOnly onFocus={event => event.target.select()} />
          <Button size="sm" variant="outline" onClick={async () => {
            try { await navigator.clipboard.writeText(url); setMessage('Link copiado.'); setError(''); }
            catch { setError('Selecione o endereço acima e copie manualmente.'); }
          }}>Copiar link</Button>
        </div>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {message && <p role="status" className="text-sm text-success">{message}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
          {active && <Button variant="outline" disabled={busy} onClick={() => void update('revoke')}>Revogar acesso</Button>}
          <Button isLoading={busy} onClick={() => void update('generate')}>{active ? 'Gerar novo link' : 'Gerar link'}</Button>
        </div>
      </div>
    </Modal>
  </>;
}
