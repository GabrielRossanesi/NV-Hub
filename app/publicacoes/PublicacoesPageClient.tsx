'use client';

// Wrapper de modo DATABASE. NÃO importa o store Zustand — evita hidratação/
// localStorage desnecessários em produção. Os dados iniciais chegam prontos do
// Server Component (page.tsx), então não há fetch client-side no mount nem
// flash de "Nenhuma publicação encontrada".

import { useFormOrganization } from '../../hooks/useFormOrganization';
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
import type { publicationPage } from './actions';
import type { SavedView, ViewFilters } from '../../lib/workspace-views';
import { preparePublicationCreative } from './media-actions';

interface PublicacoesPageClientProps {
  plannerEnabled?: boolean;
  plannerIntent?: { publicationId?: string; date?: string; create?: boolean; filters?: ViewFilters };
  savedViews?: SavedView[];
  defaultView?: string;
  org: string;
  initialMembers: { name: string }[];
  initialPublications: Awaited<ReturnType<typeof publicationPage>>;
}

export default function PublicacoesPageClient({
  org,
  initialMembers,
  initialPublications,
  plannerIntent,
  plannerEnabled,
  savedViews,
  defaultView,
}: PublicacoesPageClientProps) {
  const expectedOrg = useFormOrganization();
  return (
    <PublicacoesView
      key={JSON.stringify(plannerIntent)}
      plannerIntent={plannerIntent}
      plannerEnabled={plannerEnabled}
      initialPublications={initialPublications.rows} serverPage={initialPublications} org={org}
      clients={[]}
      members={initialMembers}
      savedViews={savedViews}
      defaultView={defaultView}
      prepare={form => preparePublicationCreative(form, expectedOrg)}
      onCreate={(payload: PublicationFormPayload, intent) => createRealPublication(payload, expectedOrg, intent)}
      onUpdate={(id: string, payload: PublicationFormPayload) => updatePublicationAction(id, payload, expectedOrg)}
      onArchive={(id: string) => archivePublication(id, expectedOrg)}
      onArchiveMany={ids => archivePublications(ids, expectedOrg)}
      onRestore={(id: string) => restorePublication(id, expectedOrg)}
      onRestoreMany={ids => restorePublications(ids, expectedOrg)}
      onRegenerateLink={(id, revision, version) => regeneratePublicationApprovalLinkAction(id, expectedOrg, revision, version)}
    />
  );
}
