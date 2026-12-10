'use client';

import Button from '../../components/ui/button';
import { PageHeader } from '../../components/ui/page-header';

export default function PublicationsError({ reset }: { reset: () => void }) {
  return <div className="space-y-4">
    <PageHeader title="Controle de Publicações" variant="operational" />
    <section className="space-y-3 rounded-lg border border-border bg-surface p-6" role="alert">
      <h2 className="font-semibold">Não foi possível carregar as publicações</h2>
      <Button type="button" variant="outline" onClick={reset}>Tentar novamente</Button>
    </section>
  </div>;
}
