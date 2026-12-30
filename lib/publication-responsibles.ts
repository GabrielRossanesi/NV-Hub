import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';

// Only call after checking publication access. Resolve against tenant-wide
// groups, not the displayed page. Tokens fit saved filters even for long names.
export async function publicationResponsibles(db: Pick<Prisma.TransactionClient, 'publication'>,
  organizationId: string, includeArchived: boolean) {
  const rows = await db.publication.groupBy({
    by: ['responsibleUser'],
    where: { organizationId, responsibleUserId: null, responsibleUser: { not: '' },
      ...(!includeArchived && { archivedAt: null, status: { not: 'archived' } }) },
    orderBy: { responsibleUser: 'asc' },
  });
  return rows.map(({ responsibleUser }) => ({
    value: 'legacy:' + createHash('sha256').update(JSON.stringify([organizationId, responsibleUser])).digest('hex'),
    label: responsibleUser,
  }));
}

// Never substitute a name for an explicit ID. Older saved filters by name
// continue to match the stored snapshot, whether linked or not.
export function publicationResponsibleFilter(person: string, legacy: { value: string; label: string }[]): Prisma.PublicationWhereInput {
  if (person === 'all') return {};
  if (person.startsWith('id:')) return { responsibleUserId: person.slice(3) };
  if (/^legacy:[a-f0-9]{64}$/.test(person)) {
    const option = legacy.find(item => item.value === person);
    return option ? { responsibleUserId: null, responsibleUser: option.label } : { id: { in: [] } };
  }
  return { responsibleUser: person };
}
