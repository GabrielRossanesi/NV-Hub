import { useRef, useState, type KeyboardEvent, type TouchEvent } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, X } from 'lucide-react';
import IconButton from '../../../../components/ui/icon-button';
import PublicationCreative from '../../../../components/ui/publication-creative';
import { isPublicationVideo } from '../../../../lib/publication-media';
import styles from './review.module.css';

export default function Gallery({ sources, format, report }: { report: (index: number, ok: boolean) => void; sources: string[]; format?: 'single_image' | 'carousel' }) {
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [unavailable, setUnavailable] = useState<Set<number>>(new Set());
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const start = useRef<React.Touch | null>(null);
  const src = sources[index];
  const multiple = sources.length > 1;
  const video = Boolean(src && isPublicationVideo(src));
  const canExpand = Boolean(src) && !unavailable.has(index);
  const label = multiple || format === 'carousel' ? 'Carrossel' : video ? 'Vídeo' : src && format === 'single_image' ? 'Imagem' : '';

  function move(step: number) {
    setIndex(current => (current + step + sources.length) % sources.length);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!multiple || event.target instanceof HTMLVideoElement || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      move(event.key === 'ArrowRight' ? 1 : -1);
    }
  }

  function onTouchEnd(event: TouchEvent) {
    const origin = start.current;
    start.current = null;
    if (!multiple || !origin) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - origin.clientX;
    if (Math.abs(dx) > Math.max(44, Math.abs(end.clientY - origin.clientY))) move(dx < 0 ? 1 : -1);
  }

  function expand() {
    preview.current?.querySelector('video')?.pause();
    setExpanded(true);
    dialog.current?.showModal();
  }

  function media(inDialog = false) {
    const creative = <PublicationCreative key={index} src={src} priority play
      alt={multiple ? `Mídia ${index + 1} de ${sources.length}` : 'Mídia da publicação'}
      onReady={() => report(index, true)}
      onUnavailable={() => { report(index, false); setUnavailable(previous => new Set(previous).add(index)); }} />;
    return <div className={styles.media} onTouchStart={event => {
      start.current = event.touches.length === 1 ? event.touches[0] : null;
    }} onTouchEnd={onTouchEnd} onTouchCancel={() => { start.current = null; }}>
      {canExpand && !video && !inDialog
        ? <button type="button" aria-haspopup="dialog" aria-label="Ampliar imagem" onClick={expand}>{creative}</button>
        : creative}
    </div>;
  }

  function navigation() {
    if (!multiple) return null;
    return <div className="flex items-center gap-1">
      <IconButton variant="ghost" label="Mídia anterior" onClick={() => move(-1)}><ChevronLeft size={20} aria-hidden /></IconButton>
      <span className="min-w-12 text-center font-mono text-xs tabular-nums" aria-live="polite" aria-atomic>
        {index + 1} / {sources.length}
      </span>
      <IconButton variant="ghost" label="Próxima mídia" onClick={() => move(1)}><ChevronRight size={20} aria-hidden /></IconButton>
    </div>;
  }

  return <>
    <div ref={preview} role="group" aria-label="Mídia da publicação" onKeyDown={onKeyDown}>
      {media()}
      {(label || canExpand) && <div className={styles.toolbar}>
        <span className="text-body-small font-medium text-foreground-muted">{label}</span>
        {navigation()}
        {canExpand && <IconButton ref={expandButton} variant="ghost" label="Ampliar mídia da publicação" aria-haspopup="dialog" onClick={expand}>
          <Maximize2 size={18} aria-hidden />
        </IconButton>}
      </div>}
    </div>
    <dialog ref={dialog} className={styles.dialog} aria-label="Mídia ampliada" onKeyDown={onKeyDown}
      onClose={() => {
        setExpanded(false);
        if (document.activeElement === document.body) {
          (expandButton.current ?? preview.current?.querySelector('button'))?.focus();
        }
      }} onClick={event => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}>
      <div className={styles.toolbar}>
        <IconButton variant="ghost" label="Fechar visualização" onClick={() => dialog.current?.close()}>
          <X size={20} aria-hidden />
        </IconButton>
        {navigation()}
      </div>
      {expanded && media(true)}
    </dialog>
  </>;
}
