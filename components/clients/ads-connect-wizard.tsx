'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronDown, ShieldCheck } from 'lucide-react';
import type { AdCredentials } from '../../lib/ads-types';
import Button from '../ui/button';
import Input from '../ui/input';

export type AdsConnectFormProps = {
  busy: boolean;
  error: string;
  onEdit: () => void;
  onSubmit: (accountId: string, credentials: AdCredentials) => Promise<void>;
};

export type AdsConnectField = {
  key: 'accountId' | keyof AdCredentials;
  label: string;
  kind: 'account' | 'client' | 'secret';
  shortLabel: string;
  title: string;
  hint: string;
  href: string;
  linkLabel: string;
  optional?: boolean;
  allowAccountPrefix?: boolean;
};

export type AdsConnectValues = Readonly<Partial<Record<AdsConnectField['key'], string>>>;
type ValidateField<Field extends AdsConnectField> = (field: Field, value: string, values: AdsConnectValues) => string | undefined;

function fieldError<Field extends AdsConnectField>(field: Field, values: AdsConnectValues, validate: ValidateField<Field>) {
  const value = values[field.key]?.trim() ?? '';
  if (!value) return field.optional ? undefined : 'Preencha este campo.';
  if (field.kind === 'secret' && /[\s\u0000-\u001f\u007f]/.test(value)) return 'Cole a credencial sem espaços ou quebras de linha.';
  return validate(field, value, values);
}

export function AdsHelpLink({ href, children }: { href: string; children: string }) {
  return <a href={href} target="_blank" rel="noreferrer" className="rounded-sm font-medium text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
    {children}<ArrowUpRight className="ml-0.5 inline-block size-3 align-text-bottom" aria-hidden="true" />
    <span className="sr-only"> (abre em nova aba)</span>
  </a>;
}

export function AdsSetupGuide({ title, children, footer }: { title: string; children: ReactNode; footer: ReactNode }) {
  return <details className="group rounded-md border border-border bg-surface-subtle">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-md px-4 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
      {title}
      <ChevronDown className="size-4 shrink-0 text-foreground-muted transition-transform group-open:rotate-180" aria-hidden="true" />
    </summary>
    <ol className="list-decimal space-y-3 border-t border-border py-4 pl-9 pr-4 text-sm text-foreground-muted">{children}</ol>
    <p className="mx-4 mb-4 text-sm">{footer}</p>
  </details>;
}

export default function AdsConnectWizard<Field extends AdsConnectField>({ fields, platform, validate, renderHelp, busy, error, onEdit, onSubmit }: AdsConnectFormProps & {
  fields: readonly Field[];
  platform: string;
  validate: ValidateField<Field>;
  renderHelp: (field: Field) => ReactNode;
}) {
  const id = useId();
  const [values, setValues] = useState<AdsConnectValues>({});
  const [touched, setTouched] = useState<Partial<Record<AdsConnectField['key'], boolean>>>({});
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextFocus = useRef<'heading' | 'input' | null>(null);
  const field = fields[step];
  const inputId = `${id}-${field.key}`;
  const optional = field.optional;
  const finalStep = step === fields.length - 1;
  const value = values[field.key] ?? '';
  const errors = fields.map(item => fieldError(item, values, validate));
  const validation = errors[step];
  const isFilled = Boolean(value.trim()) && !validation;
  const completed = fields.map((item, index) => !errors[index] &&
    (Boolean(values[item.key]?.trim()) || (item.optional && reached > index)));
  const progress = Math.round(completed.filter(Boolean).length / fields.length * 100);

  useEffect(() => {
    if (nextFocus.current === 'heading') headingRef.current?.focus();
    if (nextFocus.current === 'input') inputRef.current?.focus();
    nextFocus.current = null;
  }, [step]);

  function goToStep(index: number, focus: 'heading' | 'input' = 'heading') {
    if (index === step) {
      if (focus === 'input') inputRef.current?.focus();
      return;
    }
    nextFocus.current = focus;
    setStep(index);
  }

  return <form className="space-y-5" noValidate onSubmit={event => {
    event.preventDefault();
    if (busy) return;
    const invalidIndex = finalStep ? errors.findIndex(Boolean) : validation ? step : -1;
    if (invalidIndex >= 0) {
      const key = fields[invalidIndex].key;
      setTouched(previous => ({ ...previous, [key]: true }));
      goToStep(invalidIndex, 'input');
      return;
    }
    if (!finalStep) {
      setReached(previous => Math.max(previous, step + 1));
      goToStep(step + 1);
      return;
    }
    const credentials: AdCredentials = {};
    for (const { key } of fields) {
      if (key !== 'accountId') credentials[key] = values[key]?.trim() ?? '';
    }
    void onSubmit(values.accountId?.trim() ?? '', credentials);
  }}>
    <nav aria-label="Etapas da conexão" className="space-y-3">
      <div className="flex justify-between gap-2 text-xs font-medium">
        <span className="text-foreground-muted">Etapa {step + 1} de {fields.length}</span>
        <span className="tabular-nums text-foreground">{progress}% preenchido</span>
      </div>
      <progress aria-label="Progresso do preenchimento" max={100} value={progress}
        className="block h-1.5 w-full appearance-none overflow-hidden rounded-full bg-surface-subtle [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-surface-subtle [&::-webkit-progress-value]:bg-primary" />
      <ol className="flex gap-1 sm:gap-2">
        {fields.map((item, index) => <li key={item.key} className="min-w-0 flex-1">
          <button type="button" aria-current={index === step ? 'step' : undefined}
            aria-label={`Etapa ${index + 1} · ${item.label}${completed[index] ? ' · concluída' : ''}`}
            disabled={busy || index > reached} onClick={() => goToStep(index)}
            className={`flex min-h-11 w-full flex-col items-center justify-center gap-1 rounded-md border px-0.5 py-1.5 text-[11px] leading-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default sm:flex-row sm:gap-1.5 sm:text-xs ${step === index
              ? 'border-primary/45 bg-primary-subtle font-semibold text-foreground'
              : 'border-transparent text-foreground-muted enabled:hover:bg-surface-subtle disabled:opacity-60'}`}>
            {completed[index] ? <Check className="size-3.5 shrink-0 text-success" aria-hidden="true" /> : <span aria-hidden="true">{index + 1}</span>}
            <span className="whitespace-nowrap">{item.shortLabel}</span>
          </button>
        </li>)}
      </ol>
    </nav>

    <section aria-labelledby={`${id}-step`} className="space-y-4">
      <div className="space-y-1">
        <h4 id={`${id}-step`} ref={headingRef} tabIndex={-1} className="text-base font-semibold leading-snug">{field.title}</h4>
        <div id={`${inputId}-hint`} className="space-y-1 text-sm leading-relaxed text-foreground-muted">
          <p>{field.hint}</p>
          <AdsHelpLink href={field.href}>{field.linkLabel}</AdsHelpLink>
        </div>
      </div>
      {renderHelp(field)}
      <fieldset disabled={busy} className="space-y-1">
        <Input
          key={field.key}
          ref={inputRef}
          id={inputId}
          name={field.key}
          label={`${field.label}${optional ? ' · opcional' : ''}`}
          type={field.kind === 'secret' ? 'password' : 'text'}
          inputMode={field.kind === 'account' && !field.allowAccountPrefix ? 'numeric' : undefined}
          autoComplete={field.kind === 'account' ? 'off' : 'new-password'}
          autoCapitalize="none"
          spellCheck={false}
          required={!optional}
          maxLength={field.kind === 'account' ? 34 : 8192}
          value={value}
          error={touched[field.key] ? validation : undefined}
          aria-describedby={`${inputId}-hint ${inputId}-status`}
          onBlur={() => setTouched(previous => ({ ...previous, [field.key]: true }))}
          onChange={event => {
            const nextValue = event.target.value;
            setValues(previous => ({ ...previous, [field.key]: nextValue }));
            onEdit();
          }}
        />
        <p id={`${inputId}-status`} role="status" className="flex items-center gap-1.5 text-xs font-medium text-success empty:sr-only">
          {isFilled && <><Check className="size-3.5 shrink-0" aria-hidden="true" /> {field.kind === 'secret' ? 'Preenchido' : 'Formato correto'}</>}
        </p>
      </fieldset>
    </section>

    {finalStep && error && <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger">{error}</p>}
    <div className="space-y-3 border-t border-border pt-4">
      {finalStep && <p role="status" className="flex items-center gap-2 text-xs leading-relaxed text-foreground-muted">
        <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
        {busy ? 'Verificando o acesso com ' + platform + '…' : 'O NV Hub só salva a conexão após ' + platform + ' confirmar o acesso.'}
      </p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {step > 0 && <Button type="button" variant="outline" disabled={busy} onClick={() => goToStep(step - 1)}>Voltar</Button>}
        <Button type="submit" isLoading={busy}>{finalStep ? busy ? 'Verificando…' : 'Testar e conectar' : optional && !value.trim() ? 'Pular etapa' : 'Avançar'}</Button>
      </div>
    </div>
  </form>;
}
