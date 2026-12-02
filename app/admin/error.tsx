'use client';
import Button from '../../components/ui/button';
export default function Error({ reset }: { reset: () => void }) { return <section role="alert" className="space-y-3 py-10"><h2 className="text-lg font-semibold">Não foi possível carregar esta área</h2><p className="text-sm text-foreground-muted">Confira sua conexão e seu acesso. Se o problema persistir, solicite a verificação do serviço de dados.</p><Button variant="outline" onClick={reset}>Tentar novamente</Button></section>; }
