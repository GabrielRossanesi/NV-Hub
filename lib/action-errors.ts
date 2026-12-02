// Não registrar mensagens do driver: podem incluir URLs, tokens ou dados enviados.
export function logServerError(operation: string, error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? (/^P\d{4}$/.test(error.code) ? error.code : 'UNEXPECTED') : 'UNEXPECTED';
  console.error('nvhub.operation.failed', { operation, code });
}

export function actionError(error: unknown, fallback = 'Não foi possível concluir a operação. Tente novamente.') {
  if (error && typeof error === 'object' && ('code' in error || error.constructor?.name.startsWith('Prisma'))) return fallback;
  return error instanceof Error ? error.message : fallback;
}
