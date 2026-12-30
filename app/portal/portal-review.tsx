'use client';

import { useUnsaved } from '../../hooks/useUnsaved';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import Button from '../../components/ui/button';
import Textarea from '../../components/ui/textarea';
import Gallery from '../publicacao/[id]/aprovacao/gallery';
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
  useUnsaved(!!comment.trim());
  return <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(18rem,1fr)]">
    <section className="portal-card min-w-0 space-y-3">
      <Gallery key={media.attempt} sources={sources} report={media.report} format={carousel ? 'carousel' : 'single_image'} />
      {caption && <><h2 className="font-semibold">Legenda</h2>
        <p className="whitespace-pre-wrap wrap-anywhere text-base leading-relaxed">{caption}</p></>}
    </section>
    {canApprove && <section className="portal-card min-w-0 space-y-3"><h2 className="font-semibold">{pending ? 'Revisão ' + revision : 'Comentários'}</h2>
      {pending && <p className="text-sm text-foreground-secondary">A aprovação não publica nas redes sociais.</p>}
      {pending && media.notice}
      <PortalForm onSuccess="Resposta registrada no histórico." action={async form => {
        const result = await decidePortalPublication(accessId, id, form);
        if (result.success) setComment('');
        return result;
      }} submit="">
        <input type="hidden" name="revision" value={revision} />
        <Textarea label="Comentário ou ajustes desejados" name="comment" rows={3} maxLength={2000}
          value={comment} onChange={event => setComment(event.target.value)} />
        <div className="flex flex-wrap gap-2">{pending && <>
          <Button name="decision" value="approved" disabled={!media.ready}>Aprovar</Button>
          <Button variant="outline" name="decision" value="changes_requested" disabled={!comment.trim()}>Solicitar ajustes</Button>
        </>}<Button variant="outline" name="decision" value="comment" disabled={!comment.trim()}>Comentar</Button></div>
      </PortalForm>
      <Button type="button" variant="ghost" onClick={() => {
        if (!comment.trim() || window.confirm('Atualizar e descartar o comentário ainda não enviado?')) {
          setComment('');
          router.refresh();
        }
      }}>Ver versão atual</Button>
    </section>}
  </div>;
}
