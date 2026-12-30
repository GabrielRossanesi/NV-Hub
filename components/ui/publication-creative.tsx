'use client';

import { useState } from 'react';
import { ImageOff, Play } from 'lucide-react';
import { isPublicationVideo } from '../../lib/publication-media';

type Props = {
  src?: string;
  fallback?: string;
  alt?: string;
  priority?: boolean;
  play?: boolean;
  onReady?: () => void;
  onUnavailable?: () => void;
  emptyLabel?: string;
};

function CreativeSource({ src, fallback, alt = 'Criativo da publicação', priority, play, onReady, onUnavailable, emptyLabel }: Props) {
  const [failed, setFailed] = useState<string[]>([]);
  const [loaded, setLoaded] = useState('');
  const url = [src, fallback].find(candidate => candidate && !failed.includes(candidate));
  const ready = () => { setLoaded(url || ''); onReady?.(); };
  const fail = () => {
    if (!url) return;
    setFailed(current => current.includes(url) ? current : [...current, url]);
    if (![src, fallback].some(candidate => candidate && candidate !== url && !failed.includes(candidate))) onUnavailable?.();
  };
  if (!url) return <div className="flex h-full min-h-16 w-full flex-col items-center justify-center gap-2 p-3 text-center text-foreground-muted">
    <ImageOff className="size-5" aria-hidden="true" /><span className="text-xs">{emptyLabel || 'Mídia indisponível'}</span>
  </div>;
  if (isPublicationVideo(url)) return play
    // The publication caption remains available alongside the original video.
    ? <video src={url} onLoadedData={ready} controls preload={onReady ? 'auto' : 'metadata'} playsInline aria-label={alt} onError={fail} className="h-full max-h-full w-full object-contain" />
    : <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-foreground-secondary">
      <Play className="size-6" aria-hidden="true" /><span className="text-xs">Vídeo</span>
    </div>;
  // Private, local and temporary previews use their respective access-controlled sources.
  // eslint-disable-next-line @next/next/no-img-element
  return <img key={url} src={url} alt={alt} loading={priority ? 'eager' : 'lazy'} decoding="async" fetchPriority={priority ? 'high' : undefined}
    referrerPolicy="no-referrer" className={`h-full max-h-full w-full object-contain ${loaded === url ? '' : 'invisible'}`}
    ref={element => {
      if (!element?.complete) return;
      if (element.naturalWidth > 0 && loaded !== url) ready();
      else if (!element.naturalWidth) fail();
    }}
    onLoad={ready} onError={fail} />;
}

export default function PublicationCreative(props: Props) {
  return <CreativeSource key={JSON.stringify([props.src, props.fallback, props.play])} {...props} />;
}
