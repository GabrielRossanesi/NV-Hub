'use server';
import { personal } from '../../lib/calendar/context';
import { execute } from '../../lib/calendar/service';
import { failure } from '../../lib/calendar/google';
import type { CalendarCommand, Reply } from '../../lib/calendar/model';

export async function calendar(org: string, command: CalendarCommand): Promise<Reply> {
  try {
    if (!org || typeof org !== 'string') return { status: 'denied' };
    return await execute(await personal(org), command);
  } catch (error) {
    return { status: failure(error) };
  }
}
