'use client';

import { choiceLabel } from '../../lib/choice-label';
import { useUnsaved } from '../../hooks/useUnsaved';

import { useEffect, useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ImagePlus, Link2, LoaderCircle, X } from 'lucide-react';
import Button from '../../components/ui/button';
import DatePicker from '../../components/ui/date-picker';
import Modal from '../../components/ui/modal';
import Select from '../../components/ui/select';
import Textarea from '../../components/ui/textarea';
import PublicationCreativeView from '../../components/ui/publication-creative';
import { browserPublicationUrl, isPublicationVideo, publicationChannels, publicationImageLimits as limits,
  type PreparedPublicationCreative, type PublicationCreative, type PublicationCreativeInput } from '../../lib/publication-media';
import { optimizePublicationInBrowser } from '../../lib/publication-image-browser';
import { useClientOptions } from '../../components/ui/client-options';
import { ChannelIcon, channelName, ClientMark } from './publication-ui';
import type { Client, Publication } from '../../types';
import type { PublicationActionResult, PublicationFormPayload } from './PublicacoesView';

type Media = PublicationCreative & { key: string; input: PublicationCreativeInput; file?: File };
type Prepare = (form: FormData) => Promise<{ media?: PreparedPublicationCreative; error?: string }>;

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const large = bytes >= 1024 * 1024;
  const amount = (bytes / (large ? 1024 * 1024 : 1024)).toLocaleString('pt-BR', { maximumFractionDigits: large || bytes < 10 * 1024 ? 1 : 0 });
  return `${amount} ${large ? 'MB' : 'KB'}`;
}

function toDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Não foi possível carregar o arquivo.'));
    reader.readAsDataURL(file);
  });
}

function initialMedia(publication?: Publication): Media[] {
  if (!publication) return [];
  const urls = publication.images?.length ? publication.images : [publication.imageUrl];
  const creatives = publication.creatives ?? urls.map(url => ({
    url: browserPublicationUrl(url), source: url.startsWith('data:') ? 'upload' as const : 'external_url' as const,
    originalUrl: browserPublicationUrl(url),
  }));
  return creatives.map((creative, index) => ({ ...creative, key: `saved-${index}`, input: { previousIndex: index } }));
}

export default function PublicationEditor({ publication, recoverIndex, date, clients, members, prepare, onClose, onSave }: {
  publication?: Publication;
  recoverIndex?: number;
  date?: string;
  clients: Client[];
  members: { id?: string; name: string }[];
  prepare?: Prepare;
  onClose: () => void;
  onSave: (payload: PublicationFormPayload) => Promise<PublicationActionResult>;
}) {
  const formId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  const resources = useRef(new Set<string>());
  const generation = useRef(0);
  const replaceLocal = useRef<string | undefined>(undefined);
  const [clientId, setClientId] = useState(publication?.clientId || '');
  const [channels, setChannels] = useState<string[]>(publication?.channels?.length ? publication.channels : [publication?.platform || 'instagram']);
  const [postType, setPostType] = useState(publication?.postType || 'single_image');
  const [scheduledDate, setScheduledDate] = useState(publication?.scheduledDate || date || '');
  const [responsible, setResponsible] = useState(() => {
    if (!prepare) return publication?.responsibleUser ?? members[0]?.name ?? '';
    if (!publication) return members[0] ? 'id:' + members[0].id : '';
    if (publication.responsibleUserId && members.some(m => m.id === publication.responsibleUserId)) return 'id:' + publication.responsibleUserId;
    return publication.responsibleUser ? 'keep' : '';
  });
  const [caption, setCaption] = useState(publication?.caption ?? '');
  const [media, setMedia] = useState(() => initialMedia(publication));
  const [source, setSource] = useState<'upload' | 'external_url'>(recoverIndex !== undefined ? 'external_url' : 'upload');
  const [url, setUrl] = useState(() => recoverIndex !== undefined ? initialMedia(publication)[recoverIndex]?.originalUrl || '' : '');
  const [replaceUrl, setReplaceUrl] = useState<string | undefined>(() => recoverIndex === undefined ? undefined : `saved-${recoverIndex}`);
  const [platform, setPlatform] = useState(channels[0]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [pendingPreview, setPendingPreview] = useState<PublicationCreative | null>(null);
  const [busy, setBusy] = useState('');
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const [formError, setFormError] = useState('');
  useUnsaved(dirty || !!busy);
  const options = useClientOptions(!!prepare, clientId);
  const available = prepare ? options.rows : clients;
  const client = available.find(item => item.id === clientId);
  const preview = pendingPreview || media[Math.min(selectedIndex, media.length - 1)];
  const maxItems = postType === 'carousel' ? limits.count : 1;

  useEffect(() => {
    const urls = resources.current;
    return () => {
      generation.current += 1;
      worker.current?.terminate();
      urls.forEach(item => URL.revokeObjectURL(item));
      urls.clear();
    };
  }, []);

  const release = (item?: PublicationCreative) => {
    if (item && resources.current.delete(item.url)) URL.revokeObjectURL(item.url);
  };
  const close = () => {
    if (saving) return;
    if (discard) { setDiscard(false); return; }
    if (dirty || busy) setDiscard(true);
    else onClose();
  };

  const optimize = (file: File) => {
    if (typeof Worker !== 'function' || typeof OffscreenCanvas === 'undefined') return optimizePublicationInBrowser(file);
    return new Promise<Awaited<ReturnType<typeof optimizePublicationInBrowser>>>((resolve, reject) => {
      const instance = new Worker(new URL('./publication-image.worker.ts', import.meta.url));
      worker.current = instance;
      const stop = () => { instance.terminate(); if (worker.current === instance) worker.current = null; };
      instance.onmessage = ({ data }) => { stop(); if (data.result) resolve(data.result); else reject(new Error(data.error)); };
      instance.onerror = () => { stop(); optimizePublicationInBrowser(file).then(resolve, reject); };
      instance.postMessage(file);
    });
  };

  const insert = (current: Media[], next: Media, key?: string) => {
    const existing = current.findIndex(item => item.key === key);
    const index = existing < 0 && postType === 'single_image' && current.length ? 0 : existing;
    if (index < 0) return [...current, next];
    release(current[index]);
    return current.map((item, position) => position === index ? next : item);
  };

  const addFiles = async (files: File[], replacement?: string) => {
    if (busy || saving || files.length === 0) return;
    const available = replacement || postType === 'single_image' ? 1 : maxItems - media.length;
    if (files.length > available) {
      setMediaError(available > 0 ? `Selecione até ${available} arquivo(s).` : 'Remova uma mídia ou substitua um arquivo do carrossel.');
      return;
    }
    const ticket = generation.current;
    setDirty(true);
    setMediaError('');
    const failures: string[] = [];
    let current = media;
    for (const file of files.slice(0, maxItems)) {
      let draftPreview: PublicationCreative | undefined;
      try {
        setBusy(`Otimizando ${file.name}…`);
        const result = await optimize(file);
        if (generation.current !== ticket) return;
        const objectUrl = URL.createObjectURL(result.file);
        resources.current.add(objectUrl);
        draftPreview = { url: objectUrl, name: result.file.name, source: 'upload', bytes: result.file.size,
          originalBytes: file.size, width: result.width, height: result.height };
        setPendingPreview(draftPreview);
        let stored: PreparedPublicationCreative | undefined;
        if (prepare) {
          setBusy('Validando a imagem otimizada…');
          const body = new FormData();
          body.set('file', result.file);
          body.set('originalBytes', String(file.size));
          const response = await prepare(body);
          if (!response.media) throw new Error(response.error || 'Não foi possível preparar a imagem.');
          stored = response.media;
        }
        if (generation.current !== ticket) return;
        const next: Media = { ...draftPreview, ...(stored ? { bytes: stored.bytes, width: stored.width, height: stored.height } : {}),
          key: crypto.randomUUID(), input: stored ? { draftId: stored.draftId } : { url: objectUrl }, file: result.file };
        current = insert(current, next, replacement);
        setMedia(current);
        setSelectedIndex(current.indexOf(next));
      } catch (error) {
        if (generation.current !== ticket) return;
        release(draftPreview);
        failures.push(error instanceof Error ? error.message : 'Não foi possível preparar a imagem.');
      } finally {
        if (generation.current === ticket) setPendingPreview(null);
      }
    }
    setMediaError([...new Set(failures)].join(' '));
    setBusy('');
  };

  const capture = async () => {
    if (busy || saving || !url.trim()) return;
    if (postType === 'carousel' && media.length >= maxItems && !replaceUrl) { setMediaError('O carrossel já tem 10 mídias.'); return; }
    const ticket = generation.current;
    setDirty(true);
    setMediaError('');
    setBusy('Capturando imagem externa…');
    try {
      const inputUrl = url.trim();
      const body = new FormData();
      body.set('url', inputUrl);
      const browserUrl = browserPublicationUrl(inputUrl);
      const acceptsDirect = isPublicationVideo(browserUrl) || (!prepare && browserUrl.startsWith('https:'));
      const result = acceptsDirect ? undefined : await prepare?.(body);
      if (generation.current !== ticket) return;
      const stored = result?.media;
      if (!acceptsDirect && !stored) throw new Error(result?.error || 'Informe uma URL HTTPS válida.');
      const next: Media = { ...(stored || { url: browserUrl, originalUrl: browserUrl, source: 'external_url' as const }),
        key: crypto.randomUUID(), input: stored ? { draftId: stored.draftId } : { url: browserUrl } };
      const updated = insert(media, next, replaceUrl);
      setMedia(updated);
      setSelectedIndex(updated.indexOf(next));
      setUrl('');
      setReplaceUrl(undefined);
    } catch (error) {
      if (generation.current === ticket) setMediaError(error instanceof Error ? error.message : 'Não foi possível capturar a imagem.');
    } finally {
      if (generation.current === ticket) setBusy('');
    }
  };

  const move = (index: number, direction: number) => {
    const updated = [...media];
    [updated[index], updated[index + direction]] = [updated[index + direction], updated[index]];
    setMedia(updated);
    setSelectedIndex(index + direction);
    setDirty(true);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || saving) return;
    setFormError('');
    if (!client || !channels.length || !scheduledDate || !caption.trim()) {
      setFormError('Informe o cliente, ao menos uma rede social, a data e a legenda.');
      return;
    }
    if (url.trim()) { setFormError('Adicione a URL informada ou limpe o campo para salvar.'); urlInput.current?.focus(); return; }
    if (media.length < (postType === 'carousel' ? 2 : 1) || media.length > maxItems) {
      setFormError(postType === 'carousel' ? 'Adicione de 2 a 10 mídias.' : 'Mantenha uma mídia para imagem única.');
      return;
    }
    setSaving(true);
    try {
      const images = prepare ? [] : await Promise.all(media.map(item => item.file ? toDataUrl(item.file) : item.url));
      const result = await onSave({
        clientId, clientName: client.name, companyName: client.companyName, caption, postType, scheduledDate,
        responsibleUser: responsible, channels,
        platform: publication?.platform && publication.channels?.length === channels.length &&
          channels.every((value, index) => publication.channels?.[index] === value) ? publication.platform : channels[0],
        imageUrl: images[0] || '', images,
        imageSource: media[0].source, imageFileName: media[0].name, imageSize: media[0].bytes,
        imageMimeType: media[0].bytes ? 'image/webp' : undefined,
        creativeInputs: prepare ? media.map(item => item.input) : undefined, expectedVersion: publication?.updatedAt,
      });
      if (!result.success) setFormError(result.error || 'Não foi possível salvar a publicação.');
    } catch {
      setFormError('Não foi possível salvar a publicação. Tente novamente.');
    } finally { setSaving(false); }
  };

  return <Modal isOpen onClose={close} title={publication ? 'Editar publicação' : 'Nova publicação'} size="wide"
    footer={discard ? <>
      <p role="alert" className="mr-auto self-center text-sm text-foreground-secondary">Descartar as alterações desta publicação?</p>
      <Button type="button" variant="ghost" onClick={() => setDiscard(false)}>Continuar editando</Button>
      <Button type="button" variant="danger" onClick={onClose}>Descartar</Button>
    </> : <>
      {formError && <p role="alert" className="w-full self-center text-sm text-danger sm:mr-auto sm:w-auto">{formError}</p>}
      <Button type="button" variant="ghost" onClick={close}>Cancelar</Button>
      <Button type="submit" form={formId} disabled={!!busy} isLoading={saving}>{publication ? 'Salvar alterações' : 'Cadastrar publicação'}</Button>
    </>}>
    <form id={formId} onSubmit={submit} onChange={() => setDirty(true)} className="pub-editor grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <fieldset disabled={saving} className="min-w-0 space-y-5">
        <legend className="pb-3 text-base font-semibold">Configuração</legend>
        <div>{options.tools}<Select label="Cliente" value={clientId} onChange={event => setClientId(event.target.value)}
          options={[{ value: '', label: 'Selecione o cliente' }, ...available.map(item => ({ value: item.id, label: choiceLabel(item.companyName, item.id) }))]} required /></div>
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-medium">Redes sociais</legend>
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(publicationChannels).map(([key, label]) => (key !== 'other' || channels.includes(key)) &&
              <button key={key} type="button" aria-pressed={channels.includes(key)} className="pub-channel flex min-h-11 items-center gap-2 rounded-md border px-2.5 text-left text-xs font-medium"
                onClick={() => { setDirty(true); setChannels(values => values.includes(key) ? values.filter(value => value !== key) : [...values, key]); }}>
                <span className="shrink-0"><ChannelIcon channel={key} /></span><span className="flex-1">{label}</span>
                {channels.includes(key) && <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
              </button>)}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Tipo de publicação" value={postType} onChange={event => { setPostType(event.target.value as typeof postType); setMediaError(''); }}
            options={[{ value: 'single_image', label: 'Mídia única' }, { value: 'carousel', label: 'Carrossel' }]} />
          <DatePicker label="Previsão de postagem" value={scheduledDate} onChange={event => { setScheduledDate(event.target.value); setDirty(true); }} />
        </div>
        <Select label="Responsável" value={responsible} onChange={event => setResponsible(event.target.value)}
          options={[{ value: '', label: 'Sem responsável' }, ...(prepare ? [
            ...(publication?.responsibleUser ? [{ value: 'keep', label: 'Manter ' + choiceLabel(publication.responsibleUser, publication.responsibleUserId) }] : []),
            ...members.map(m => ({ value: 'id:' + m.id, label: choiceLabel(m.name, m.id) })),
          ] : Array.from(new Set([...members.map(item => item.name), ...(responsible ? [responsible] : [])])).map(name => ({ value: name, label: name })))]} />
        <div className="space-y-1">
          <Textarea label="Legenda" value={caption} onChange={event => setCaption(event.target.value)} rows={6} maxLength={10000} required />
          <p className="text-right text-xs tabular-nums text-foreground-muted">{caption.length.toLocaleString('pt-BR')} / 10.000</p>
        </div>
      </fieldset>

      <fieldset disabled={saving} className="min-w-0 space-y-3 lg:border-l lg:border-border lg:pl-6">
        <legend className="pb-3 text-base font-semibold lg:pl-6">Criativo</legend>
        <div className="pub-segment inline-flex max-w-full rounded-md bg-surface-subtle p-1" role="group" aria-label="Origem da mídia">
          <button type="button" aria-pressed={source === 'upload'} onClick={() => setSource('upload')}>Upload local</button>
          <button type="button" aria-pressed={source === 'external_url'} onClick={() => setSource('external_url')}>URL externa</button>
        </div>
        <input ref={fileInput} id={`${formId}-file`} type="file" accept="image/png,image/jpeg,image/webp,.jpg,.jpeg,.png,.webp"
          multiple={postType === 'carousel'} className="hidden" onChange={event => {
            void addFiles(Array.from(event.target.files || []), replaceLocal.current);
            event.target.value = '';
          }} />
        {source === 'upload' ? <button type="button" disabled={!!busy} aria-busy={!!busy}
          data-dragging={dragging}
          className="pub-drop flex min-h-24 w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-3 py-3"
          onDragOver={event => { event.preventDefault(); if (!busy && !saving) setDragging(true); }}
          onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); void addFiles(Array.from(event.dataTransfer.files)); }}
          onClick={() => { replaceLocal.current = undefined; fileInput.current?.click(); }}>
          <ImagePlus className="size-5 text-foreground-muted" aria-hidden="true" />
          <span className="text-sm font-semibold">{postType === 'carousel' ? 'Selecione ou arraste imagens' : 'Selecione ou arraste uma imagem'}</span>
          <span className="text-xs text-foreground-muted">PNG, JPG ou WebP de até 20 MB</span>
        </button> : <div className="space-y-1">
          <label htmlFor={`${formId}-url`} className="text-sm font-medium">{replaceUrl ? 'URL de substituição' : 'URL da mídia'}</label>
          <div className="flex flex-wrap gap-2">
            <input ref={urlInput} id={`${formId}-url`} value={url} onChange={event => setUrl(event.target.value)} maxLength={4096}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void capture(); } }}
              placeholder="https://…" inputMode="url" className="pub-input h-10 min-w-36 flex-1 rounded-md border px-3 text-sm" />
            <Button type="button" variant="outline" disabled={!!busy || !url.trim()} onClick={() => void capture()}><Link2 className="mr-2 size-4" aria-hidden="true" />Adicionar URL</Button>
          </div>
          {replaceUrl && <Button type="button" variant="ghost" size="sm" onClick={() => { setReplaceUrl(undefined); setUrl(''); }}>Cancelar substituição</Button>}
        </div>}
        {busy && <p role="status" className="flex items-center gap-2 text-sm text-foreground-secondary"><LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" /><span className="wrap-anywhere">{busy}</span></p>}
        {mediaError && <p role="alert" className="text-sm text-danger">{mediaError}</p>}
        {media.length > 0 && <ol aria-label="Mídias do criativo" className="divide-y divide-border rounded-lg border border-border">
          {media.map((item, index) => <li key={item.key} className="flex min-w-0 flex-wrap items-center justify-between gap-2 p-2.5">
            <button type="button" aria-pressed={preview === item} className="min-w-32 flex-1 rounded-sm text-left text-sm focus-visible:outline-2 focus-visible:outline-primary"
              onClick={() => setSelectedIndex(index)}>
              <span className="block truncate font-medium">{index + 1}. {item.name || (isPublicationVideo(item.url) ? 'Vídeo externo' : item.originalUrl?.startsWith('https:') ? 'Imagem externa' : 'Imagem')}</span>
              {item.bytes !== undefined && <span className="block text-xs text-foreground-muted">
                <Check className="mr-1 inline size-3 text-success" aria-hidden="true" />
                {item.originalBytes ? `${formatBytes(item.originalBytes)} → ` : ''}{formatBytes(item.bytes)}
                {item.originalBytes && item.originalBytes > item.bytes ? ` · ${Math.round(100 * (1 - item.bytes / item.originalBytes))}% menor` : ''}
                <meter className="ml-2 w-12 align-middle" min={0} max={limits.optimized} value={item.bytes} aria-label="Tamanho em relação ao limite de 500 KB" />
              </span>}
            </button>
            <div className="flex flex-wrap items-center gap-0.5">
              {media.length > 1 && <><button type="button" className="pub-icon" aria-label={`Mover mídia ${index + 1} para cima`} disabled={!!busy || index === 0} onClick={() => move(index, -1)}><ArrowUp className="size-4" /></button>
                <button type="button" className="pub-icon" aria-label={`Mover mídia ${index + 1} para baixo`} disabled={!!busy || index === media.length - 1} onClick={() => move(index, 1)}><ArrowDown className="size-4" /></button></>}
              <Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={() => {
                if (source === 'upload') { replaceLocal.current = item.key; fileInput.current?.click(); }
                else { setReplaceUrl(item.key); setUrl(item.originalUrl || ''); urlInput.current?.focus(); }
              }}>Substituir</Button>
              <button type="button" className="pub-icon" aria-label={`Remover mídia ${index + 1}`} disabled={!!busy} onClick={() => {
                release(item); setMedia(media.filter(value => value.key !== item.key)); setSelectedIndex(Math.max(0, index - 1)); setDirty(true);
                if (replaceUrl === item.key) { setReplaceUrl(undefined); setUrl(''); }
              }}><X className="size-4" /></button>
            </div>
          </li>)}
        </ol>}
        <div className="space-y-2 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Prévia aproximada</h3>
            {publication?.revision && <p className="text-xs text-foreground-muted">Revisão {publication.revision}. Salvar cria outra revisão e invalida o link anterior.</p>}
            {channels.length > 1 && <select aria-label="Rede social da prévia" className="pub-input min-h-9 max-w-full rounded-md border px-2 text-xs"
              value={channels.includes(platform) ? platform : channels[0]} onChange={event => setPlatform(event.target.value)}>
              {channels.map(item => <option key={item} value={item}>{channelName(item)}</option>)}
            </select>}
          </div>
          <div className="overflow-hidden rounded-lg border border-border bg-surface">
            <div className="flex items-center gap-2.5 px-3 py-2.5">
              <ClientMark client={client} name={client?.companyName || ''} />
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{client?.companyName || 'Selecione o cliente'}</p>
                {channels.length > 0 && <p className="text-xs text-foreground-muted">{channelName(channels.includes(platform) ? platform : channels[0])}</p>}</div>
            </div>
            <div className="pub-preview relative bg-surface-subtle" style={preview?.width && preview.height ? { aspectRatio: `${preview.width} / ${preview.height}` } : undefined}>
              <PublicationCreativeView src={preview?.url} fallback={browserPublicationUrl(preview?.originalUrl)} play priority emptyLabel={!preview ? 'Adicione uma mídia para abrir a prévia' : undefined} />
              {media.length > 1 && <span className="absolute bottom-2 right-2 rounded border border-border bg-surface px-2 py-1 text-xs tabular-nums">{Math.min(selectedIndex + 1, media.length)} / {media.length}</span>}
            </div>
            {caption && <p className="max-h-32 overflow-y-auto whitespace-pre-wrap wrap-anywhere px-3 py-3 text-sm leading-relaxed">{caption}</p>}
          </div>
        </div>
      </fieldset>
    </form>
  </Modal>;
}
