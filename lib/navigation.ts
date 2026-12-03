import { Briefcase, Building2, ChartNoAxesCombined, CheckSquare, CreditCard, FileText, History, Landmark, LayoutDashboard, Megaphone, Settings, Target, UserPlus, Users, ShieldCheck } from 'lucide-react';
import type { ComponentType } from 'react';
export interface MenuItem { label: string; href: string; icon: ComponentType<{ className?: string }>; feature?: string; isOperator?: boolean }
export const menuGroups: { title: string; items: MenuItem[] }[] = [
  { title: 'Comercial', items: [
    { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard }, { label: 'Leads', href: '/leads', icon: Target, feature: 'leads' },
    { label: 'Clientes', href: '/clientes', icon: Users, feature: 'clients' }, { label: 'Tráfego pago', href: '/trafego', icon: ChartNoAxesCombined, feature: 'clients' },
    { label: 'Propostas', href: '/propostas', icon: FileText, feature: 'proposals' },
    { label: 'Contratos', href: '/contratos', icon: Briefcase, feature: 'contracts' }, { label: 'Cobranças', href: '/cobrancas', icon: CreditCard, feature: 'charges' },
  ] },
  { title: 'Operações', items: [
    { label: 'Onboarding', href: '/onboarding', icon: UserPlus, feature: 'onboarding' }, { label: 'Publicações', href: '/publicacoes', icon: Megaphone, feature: 'publications' },
    { label: 'Tarefas', href: '/tarefas', icon: CheckSquare, feature: 'tasks' }, { label: 'Pendências', href: '/pendencias', icon: CheckSquare }, { label: 'Histórico', href: '/historico', icon: History, feature: 'history' },
  ] },
  { title: 'Gestão', items: [ { label: 'Financeiro', href: '/financeiro', icon: Landmark, feature: 'financial' }, { label: 'Equipe', href: '/equipe', icon: Users, feature: 'team' }, { label: 'Configurações', href: '/configuracoes', icon: Settings } ] },
  { title: 'Administração', items: [
    { label: 'Visão SaaS', href: '/admin', icon: LayoutDashboard, isOperator: true }, { label: 'Empresas', href: '/empresas', icon: Building2, isOperator: true },
    { label: 'Usuários', href: '/admin/usuarios', icon: Users, isOperator: true }, { label: 'Permissões', href: '/admin/permissoes', icon: ShieldCheck, isOperator: true },
  ] },
];
export const operationShortcuts = ['/dashboard', '/tarefas', '/clientes', '/cobrancas'].map(href => {
  const item = menuGroups.flatMap(group => group.items).find(item => item.href === href)!;
  return { ...item, label: href === '/dashboard' ? 'Visão geral' : item.label };
});
export function activeNavigationHref(pathname: string, links: { href: string }[]) {
  return links.reduce((best, { href }) => href.length > best.length && (pathname === href || pathname.startsWith(`${href}/`)) ? href : best, '');
}
