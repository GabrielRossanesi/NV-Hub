import { Prisma } from '@prisma/client';
import prisma from './prisma';

// Repete apenas conflitos de serialização; nunca repete falhas de validação.
export async function serializable<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>, options: { timeout?: number } = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await prisma.$transaction(operation, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, ...options }); }
    catch (error) {
      if (attempt >= 2 || !error || typeof error !== 'object' || !('code' in error) || error.code !== 'P2034') throw error;
    }
  }
}
