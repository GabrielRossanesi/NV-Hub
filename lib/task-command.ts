import { writeTask } from '../app/tarefas/actions';

export class TaskConflict extends Error {}

export async function submitTask(organizationId: string, command: Parameters<typeof writeTask>[1]) {
  let result;
  try { result = await writeTask(organizationId, command); }
  catch { throw new Error('Não foi possível confirmar a gravação. Confira a tarefa antes de tentar novamente.'); }
  if (result.success) return;
  if (result.conflict) throw new TaskConflict(result.error);
  throw new Error(result.error);
}
