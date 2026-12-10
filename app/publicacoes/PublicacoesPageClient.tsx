'use client';

// Wrapper de modo DATABASE. NÃO importa o store Zustand — evita hidratação/
// localStorage desnecessários em produção. Os dados iniciais chegam prontos do
// Server Component (page.tsx), então não há fetch client-side no mount nem
// flash de "Nenhuma publicação encontrada".

import PublicacoesView, { PublicationFormPayload } from './PublicacoesView';
import {
  createRealPublication,
  updatePublicationAction,
  archivePublication,
  archivePublications,
  restorePublication,
  restorePublications,
  regeneratePublicationApprovalLinkAction,
} from './actions';
import type { Client, Publication } from '../../types';
import type { SavedView, ViewFilters } from '../../lib/workspace-views';
import { preparePublicationCreative } from './media-actions';

interface PublicacoesPageClientProps {
  plannerEnabled?: boolean;
  plannerIntent?: { publicationId?: string; date?: string; create?: boolean; filters?: ViewFilters };
  savedViews?: SavedView[];
  defaultView?: string;
  initialClients: Client[];
  initialMembers: { name: string }[];
  initialPublications: Publication[];
}

export default function PublicacoesPageClient({
  initialClients,
  initialMembers,
  initialPublications,
  plannerIntent,
  plannerEnabled,
  savedViews,
  defaultView,
}: PublicacoesPageClientProps) {
  return (
    <PublicacoesView
      key={JSON.stringify(plannerIntent)}
      plannerIntent={plannerIntent}
      plannerEnabled={plannerEnabled}
      initialPublications={initialPublications}
      clients={initialClients}
      members={initialMembers}
      savedViews={savedViews}
      defaultView={defaultView}
      prepare={preparePublicationCreative}
      onCreate={(payload: PublicationFormPayload) => createRealPublication(payload)}
      onUpdate={(id: string, payload: PublicationFormPayload) => updatePublicationAction(id, payload)}
      onArchive={(id: string) => archivePublication(id)}
      onArchiveMany={archivePublications}
      onRestore={(id: string) => restorePublication(id)}
      onRestoreMany={restorePublications}
      onRegenerateLink={(id: string) => regeneratePublicationApprovalLinkAction(id)}
    />
  );
}
