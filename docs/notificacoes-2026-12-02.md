# Notificações do NV Hub

Referência consultada: `E:\0. Projetos\NV-Med\src\lib\notifications.ts`, `src/components/Notifications.tsx`, `src/components/Dialog.tsx` e uso no `DoctorProfileEditor.tsx`. O NV Med foi apenas consultado.

O NV Hub utiliza Sonner 2.0.8 com os próprios tokens, temas e componentes. O provedor global está no layout raiz; cada Modal tem uma região local para anunciar erros sem sair do diálogo. Alertas de confirmação de negócio foram preservados.

- Sucesso: 3,5 segundos. Informação: 4,5 segundos. Atenção e erro: 7 segundos.
- Até três notificações temporárias por região, com deduplicação de mensagens iguais.
- `notify.saving()` aguarda 200 ms e retorna uma função de encerramento. Chame-a em `finally`; operações rápidas não fazem o indicador piscar.
- Erros de formulário permanecem próximos aos campos e também são anunciados pelo toast.
- Fechar um diálogo dispensa seus avisos e impede indicadores atrasados de aparecerem depois.
- Mobile respeita margens seguras e a altura do teclado virtual. O botão de dispensa tem alvo de 44 px; há rótulos acessíveis e suporte a movimento reduzido.

Integração: perfil e preferências pessoais, operações de segurança, empresas, usuários/equipe, clientes, tarefas e publicações. As telas de sandbox legadas sem operação real não receberam uma revisão geral.

## Uso

```tsx
const finish = notify.saving();
try {
  await save();
  notify.success('Alterações salvas.');
} catch (error) {
  notify.error(notificationMessage(error));
} finally {
  finish();
}
```

O hook `useOperationNotifications` adapta formulários que já mantêm estados de gravação, erro e sucesso. Limpe o estado anterior ao iniciar nova operação para que mensagens repetidas sejam anunciadas novamente.

## Correção da página inicial administrativa

O papel de plataforma usado para validar preferências passou a vir da conta confirmada no banco. A sessão básica do Auth pode omitir esse campo. As verificações de conta ativa e MFA continuam obrigatórias.

Perfil e preferências agora retornam resultados estruturados para erros esperados. Isso permite informar conflitos e validações ao usuário em produção, preservando a mensagem genérica para falhas do banco, em vez de apresentar a mensagem técnica React 441.

Validação automatizada: `npm run test:security`, `npm run test:notifications`, lint e build com Webpack. A evidência de navegação autenticada fica em `validacao-autenticada-producao-2026-12-02.md`.

A validação autenticada foi concluída em produção: indicador e sucesso em desktop e 360 px, erro de conflito em 1440 e 360 px, dispensa manual, ausência de indicador remanescente e restauração exata de nome e preferências. O teste mobile usa emulação no Opera; teclado virtual e aparelho físico não foram exercitados.
