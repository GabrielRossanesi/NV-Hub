'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { SearchCode } from 'lucide-react';
import { lookupClientCnpj } from '../app/clientes/cnpj-actions';
import { isValidCnpj, normalizeCnpj, type CnpjCompany, type CnpjLookupResult } from '../lib/cnpj';
import Input from './ui/input';
import Button from './ui/button';

export default function CnpjDocumentField({ value, onChange, onAutofill, onLoadingChange, autoLookup, disabled, lookup = lookupClientCnpj }: {
  value: string; onChange: (value: string) => void; onAutofill: (data: CnpjCompany) => void;
  onLoadingChange: (loading: boolean) => void; autoLookup: boolean; disabled: boolean;
  lookup?: (document: string) => Promise<CnpjLookupResult>;
}) {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; success: boolean } | null>(null);
  const requestId = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const valid = isValidCnpj(value);
  const invalidateRequest = useCallback(() => { ++requestId.current; }, []);

  const consult = useCallback(async () => {
    if (disabled || !isValidCnpj(value)) return;
    if (timer.current) clearTimeout(timer.current);
    const id = ++requestId.current;
    setLoading(true);
    onLoadingChange(true);
    setMessage(null);
    try {
      const result = await lookup(value);
      if (requestId.current !== id) return;
      if (!result.success) { setMessage({ text: result.error, success: false }); return; }
      onAutofill(result.data);
      setMessage({ success: true, text: [
        `Encontrado: ${result.data.companyName}.`,
        result.data.registrationStatus ? `Situação cadastral: ${result.data.registrationStatus}.` : '',
        'Campos já preenchidos foram preservados. Revise os dados antes de cadastrar.',
      ].filter(Boolean).join(' ') });
    } catch {
      if (requestId.current === id) setMessage({ success: false, text: 'Não foi possível consultar agora. Tente novamente ou preencha os dados manualmente.' });
    } finally {
      if (requestId.current === id) { setLoading(false); onLoadingChange(false); }
    }
  }, [disabled, value, onAutofill, onLoadingChange, lookup]);

  useEffect(() => {
    if (autoLookup && valid && !disabled) timer.current = setTimeout(() => void consult(), 700);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      invalidateRequest();
      onLoadingChange(false);
    };
  }, [autoLookup, valid, disabled, consult, onLoadingChange, invalidateRequest]);

  return <div className="space-y-2">
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-40 flex-1">
        <Input label="Documento (opcional)" placeholder="CPF ou CNPJ" value={value} maxLength={18} disabled={disabled} autoComplete="off"
          onChange={event => {
            ++requestId.current;
            if (timer.current) clearTimeout(timer.current);
            setLoading(false); onLoadingChange(false); setMessage(null);
            onChange(event.target.value);
          }} />
      </div>
      <Button type="button" variant="outline" disabled={disabled || !valid} isLoading={loading} onClick={() => void consult()} className="gap-2">
        <SearchCode size={16} aria-hidden="true" /> Consultar CNPJ
      </Button>
    </div>
    <p className="text-sm leading-relaxed text-foreground-muted">{normalizeCnpj(value).length === 11 && /^\d+$/.test(normalizeCnpj(value))
      ? 'Para CPF, preencha o nome manualmente. A consulta automática está disponível apenas para CNPJ.'
      : autoLookup ? 'Ao completar um CNPJ válido, os campos vazios são preenchidos. Informe o contato principal manualmente.'
      : 'Consulte o CNPJ para preencher os campos vazios. O nome do contato principal é informado por você.'}</p>
    {loading ? <p role="status" className="text-sm text-foreground-muted">Consultando CNPJ… Você pode continuar preenchendo o formulário.</p>
      : message && <p role={message.success ? 'status' : 'alert'} className={`text-sm leading-relaxed ${message.success ? 'text-success' : 'text-danger'}`}>{message.text}</p>}
    {message?.success && <p className="text-xs text-foreground-muted">Dados públicos via openCNPJ, sujeitos à atualização da base.</p>}
  </div>;
}
