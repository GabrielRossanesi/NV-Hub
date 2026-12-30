'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import Button from '../../components/ui/button';
import Textarea from '../../components/ui/textarea';
import PublicationCreative from '../../components/ui/publication-creative';
import { useApprovalMedia } from '../../components/ui/approval-media';
import { decidePortalPublication } from './customer-actions';
import { PortalForm } from './portal-forms';

export default function PortalReview({ sources, carousel, revision, caption, pending, canApprove, accessId, id }: {
  sources: string[]; carousel: boolean; revision: number; caption: string;
  pending: boolean; canApprove: boolean; accessId: string; id: string;
}) {
  const media = useApprovalMedia(sources, carousel);
  const router = useRouter();
  const [comment, setComment] = useState('');
  return <>
    <section className="portal-card space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">{sources.map((src, index) =>
        <div key={media.attempt + ':' + index} className="h-56 rounded bg-surface-subtle sm:h-80">
          <PublicationCreative play alt={`Mídia ${index + 1} da publicação`} src={src}
            onReady={() => media.report(index, true)} onUnavailable={() => media.report(index, false)} />
        </div>)}</div>
      <p className="whitespace-pre-wrap wrap-anywhere text-sm">{caption}</p>
    </section>
    {canApprove && <section className="portal-card space-y-3"><h2 className="font-semibold">Enviar decisão ou comentário</h2>
      {pending && media.notice}
      <PortalForm action={async form => {
        const result = await decidePortalPublication(accessId, id, form);
        if (result.success) setComment('');
        return result;
      }} submit="">
        <input type="hidden" name="revision" value={revision} />
        <Textarea label="Comentário ou ajustes desejados" name="comment" rows={3} maxLength={2000}
          value={comment} onChange={event => setComment(event.target.value)} />
        <div className="flex flex-wrap gap-2">{pending && <>
          <Button name="decision" value="approved" disabled={!media.ready}>Aprovar</Button>
          <Button variant="outline" name="decision" value="changes_requested">Solicitar ajustes</Button>
        </>}<Button variant="outline" name="decision" value="comment">Comentar</Button></div>
      </PortalForm>
      <Button type="button" variant="ghost" onClick={() => {
        if (!comment.trim() || window.confirm('Atualizar e descartar o comentário ainda não enviado?')) router.refresh();
      }}>Ver versão atual</Button>
    </section>}
  </>;
}
