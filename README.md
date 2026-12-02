# NV Hub

Plataforma SaaS B2B multi-tenant de gestão comercial e operacional para agências, consultorias e empresas de serviços recorrentes.

> **Estado da entrega de dezembro de 2026:** administração SaaS, suporte por empresa e Minha conta foram incorporados ao core de Auth, Empresas, Clientes, Tarefas/Planner e Publicações. Módulos sem persistência continuam indisponíveis em produção. A validação e a publicação estão registradas em [Implementação SaaS e Minha conta](docs/implementacao-painel-saas-minha-conta-2026-12-02.md).

---

## Stack Principal

- **Framework:** Next.js `16.4.6` (App Router + `proxy.ts`) · React `19.3.1` · TypeScript `5`
- **Estilização:** Tailwind CSS `4` · `lucide-react`
- **Banco de Dados & ORM:** PostgreSQL (Supabase `sa-east-1`) · Prisma `6.19.3`
- **Autenticação & Multi-Tenancy:** Better Auth `1.7.29` (plugin `organization`)
- **Estado Demo (Sandbox):** Zustand `5.0.14` (desabilitado em produção — fail-closed)
- **Deploy:** Vercel (`gru1` — São Paulo)

---

## Como Executar Localmente

### Pré-requisitos
- Node.js v20+
- PostgreSQL local ou projeto Supabase *(opcional apenas em modo `sandbox`)*

### Passos (modo `database` — padrão)
1. Instale as dependências:
   ```bash
   npm install
   ```
2. Copie [`.env.example`](.env.example) para `.env` (ou `.env.local`) e preencha `DATABASE_URL`, `DIRECT_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` e `NEXT_PUBLIC_APP_URL`.
3. Gere o Prisma Client e aplique as migrations:
   ```bash
   npx prisma generate
   npx prisma migrate deploy
   ```
4. *(Opcional, apenas em desenvolvimento)* Execute o seed inicial não-destrutivo:
   ```bash
   npx tsx prisma/seed.ts
   ```
5. Inicie o servidor:
   ```bash
   npm run dev
   ```
6. Acesse [http://localhost:3000](http://localhost:3000).

> Para rodar o modo demo sem banco de dados localmente, defina `NEXT_PUBLIC_DATA_MODE="sandbox"` no `.env.local` (bloqueado automaticamente em produção).

### Scripts Úteis
```bash
npm run dev                  # Servidor de desenvolvimento (next dev --webpack)
npm run build                # prisma generate && next build
npm run lint                 # ESLint
npx tsc --noEmit             # Checagem de tipos TypeScript
node scripts/test-planner.mjs # Testes unitários do Planner Operacional
npm run perf:db              # Medição de latência do PostgreSQL
```

---

## Documentação do Projeto

### Documentação Viva (referência principal)
| Documento | Conteúdo |
| --- | --- |
| [Escopo do Projeto](docs/project-scope.md) | Visão do produto, perfis/planos, fluxo ponta a ponta, comportamento esperado de cada módulo, requisitos não-funcionais e roadmap (uso interno e externo). |
| [Matriz de Desenvolvimento e QA](docs/status-and-qa-matrix.md) | Status real módulo a módulo (DB real vs. híbrido vs. protótipo), lacunas conhecidas, pendências de código e checklists para marcar 100% pronto para produção. |
| [Arquitetura e Segurança](docs/architecture.md) | Stack, Next.js 16 (`proxy.ts`), modo `data-mode` fail-closed, multi-tenancy, rotas públicas vs. privadas, rate-limit, auditoria e infraestrutura Vercel/Supabase. |
| [Modelo de Dados e Banco](docs/database.md) | Diagrama ER das 13 tabelas atuais, poolers (`DATABASE_URL` vs. `DIRECT_URL`), regras de migrations, seed e scripts de diagnóstico. |
| [Guia de Desenvolvimento](docs/development-guide.md) | Setup completo, padrão oficial para criar/migrar módulos sem Zustand em produção, checklist pré-deploy e observabilidade (`PERF_LOGGING`). |
| [Design System](docs/design-system.md) | Tokens visuais, princípios de interface e componentes reutilizáveis do NV Hub. |
| [Planner Operacional](docs/operational-planner.md) | Especificação funcional e visual do planner unificado de tarefas e publicações em `/tarefas`. |

### Auditorias e Registros Históricos
| Documento | Contexto |
| --- | --- |
| [Migração Supabase (29/09/2026)](docs/supabase-migration-2026-09-29.md) | Registro do corte Railway → Supabase, integridade das 13 tabelas, região `gru1` e procedimento de rollback. |
| [Auditoria de Banco Clean Start](docs/database-clean-start-audit.md) | Diagnóstico pré-migração da camada de banco de dados. |
| [Auditoria de Performance](docs/performance-audit.md) | Análise dos gargalos de carregamento pós-login e latência. |
| [Auditoria Visual do Frontend](docs/frontend-visual-audit.md) | Diagnóstico visual da fase piloto do Dashboard e Design System. |
| [Avaliação de UI/UX Mobile](docs/mobile-ui-ux-audit.md) | Diagnóstico e melhorias de ergonomia e responsividade mobile. |
| [Checklist da Sprint de Correções](task.md) | Registro concluído das 12 entregas de segurança, performance e infra + follow-ups pendentes. |

## Segurança e administração

Os papéis de plataforma são independentes dos vínculos com empresas. A navegação, os formulários e as ações de servidor usam o catálogo de acesso compartilhado. Contas privilegiadas exigem MFA; senhas temporárias exigem troca e revogam sessões anteriores.

As migrations de dezembro adicionam MFA e limites persistentes, preservam hashes de senha e estados/comentários das publicações, identificam credenciais por usuário, revogam links antigos e adicionam conta pessoal, preferências, eventos e permissões por vínculo. Os novos links de aprovação devem ser emitidos novamente pela tela de Publicações.

`DATABASE_URL` configura o runtime; `DIRECT_URL`, as migrations. O uso de um login dedicado sem privilégios elevados é recomendado e tem suporte em `scripts/security-runtime-grants.sql`, mas o script depende de um login criado e autorizado separadamente. Não execute seed destrutivo, reset de banco ou concessão de privilégios para contornar falhas de acesso.

O Gate 2B/2C histórico é fixado ao inventário anterior e deve continuar recusando um schema diferente. Os testes atuais de autorização são `npm run test:security`, `npm run test:account-auth` e `npm run test:profile-photo`. A validação `test:integration -- --validate` é estática e não comprova integração real.
