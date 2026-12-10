'use client';
import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Button from '../ui/button';
export function AdminRefresh() { const router = useRouter(); const [pending, start] = useTransition(); return <Button variant="outline" disabled={pending} aria-busy={pending} onClick={() => start(() => router.refresh())}>{pending ? 'Atualizando…' : 'Atualizar'}</Button>; }
