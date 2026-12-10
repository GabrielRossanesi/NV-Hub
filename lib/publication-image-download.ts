import { Resolver } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { publicationImageFormat, publicationImageLimits } from './publication-media';

const blocked = new BlockList();
const blockedIpv4: [string, number][] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
];
for (const [network, bits] of blockedIpv4) blocked.addSubnet(network, bits);
blocked.addAddress('168.63.129.16');
const blockedIpv6: [string, number][] = [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
];
for (const [network, bits] of blockedIpv6) blocked.addSubnet(network, bits, 'ipv6');
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

export class PublicationImageHttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super('Não foi possível acessar a imagem externa. Use outro link ou envie o arquivo.');
    this.status = status;
  }
}

export function isPublicPublicationAddress(address: string) {
  if (address.includes('%')) return false;
  const family = isIP(address);
  if (family === 4) return !blocked.check(address);
  return family === 6 && globalIpv6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

export function parsePublicationImageUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096) throw new Error('Informe uma URL HTTP ou HTTPS válida.');
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Informe uma URL HTTP ou HTTPS válida.'); }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port || !hostname
    || (isIP(hostname) ? !isPublicPublicationAddress(hostname)
      : !hostname.includes('.') || /\.(?:localhost|local|internal|lan|home|arpa|test|invalid|example)$/.test(hostname))) {
    throw new Error('O endereço informado não pode ser acessado pelo NV Hub.');
  }
  url.hash = '';
  return { url, hostname };
}

async function resolvePublicAddresses(hostname: string, signal: AbortSignal) {
  if (isIP(hostname)) return [hostname];
  const resolver = new Resolver({ timeout: 1500, tries: 1 });
  const cancel = () => resolver.cancel();
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const results = await Promise.allSettled([resolver.resolve4(hostname), resolver.resolve6(hostname)]);
    const addresses = results.flatMap(result => {
      if (result.status === 'fulfilled') return result.value;
      if (result.reason?.code === 'ENODATA' || result.reason?.code === 'ENOTFOUND') return [];
      throw result.reason;
    });
    if (!addresses.length || addresses.some(address => !isPublicPublicationAddress(address))) {
      throw new Error('O endereço informado não pode ser acessado pelo NV Hub.');
    }
    return addresses;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

function openImage(url: URL, address: string, signal: AbortSignal) {
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const family = isIP(address);
  return new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing = request(url, {
      agent: false,
      signal,
      family,
      lookup: (_hostname, _options, callback) => callback(null, address, family),
      headers: { Accept: 'image/png,image/jpeg,image/webp', 'Accept-Encoding': 'identity' },
    }, resolve);
    outgoing.once('error', reject);
    outgoing.setTimeout(4000, () => outgoing.destroy(new Error('Tempo de conexão excedido.')));
    outgoing.end();
  });
}

export async function downloadPublicationImage(input: string) {
  const signal = AbortSignal.timeout(8500);
  let destination = parsePublicationImageUrl(input);
  const originalUrl = destination.url.href;
  for (let redirect = 0; redirect <= 3; redirect += 1) {
    const { url, hostname } = destination;
    const addresses = await resolvePublicAddresses(hostname, signal);
    const response = await openImage(url, addresses[0], signal);
    try {
      if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0) && response.headers.location && redirect < 3) {
        destination = parsePublicationImageUrl(new URL(response.headers.location, url).href);
        continue;
      }
      if (response.statusCode !== 200) throw new PublicationImageHttpError(response.statusCode ?? 0);
      if (Number(response.headers['content-length']) > publicationImageLimits.original) throw new Error('A imagem externa excede 20 MB.');
      if (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity') {
        throw new Error('O servidor retornou um formato de transferência não aceito.');
      }
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of response) {
        size += chunk.length;
        if (size > publicationImageLimits.original) throw new Error('A imagem externa excede 20 MB.');
        chunks.push(chunk);
        if (size >= 12 && size - chunk.length < 12 && !publicationImageFormat(Buffer.concat(chunks, 12))) {
          throw new Error('Escolha uma URL que retorne uma imagem PNG, JPG ou WebP.');
        }
      }
      return { originalUrl, content: Buffer.concat(chunks, size) };
    } finally {
      response.destroy();
    }
  }
  throw new Error('Não foi possível capturar a imagem externa.');
}
