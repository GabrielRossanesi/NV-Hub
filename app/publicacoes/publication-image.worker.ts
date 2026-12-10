import { optimizePublicationInBrowser } from '../../lib/publication-image-browser';

self.onmessage = async ({ data }: MessageEvent<File>) => {
  try {
    self.postMessage({ result: await optimizePublicationInBrowser(data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Não foi possível otimizar a imagem.' });
  }
};
