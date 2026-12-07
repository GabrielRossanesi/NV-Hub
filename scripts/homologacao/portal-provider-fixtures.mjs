import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';

const capture = process.env.NVHUB_PORTAL_LAB_CAPTURE;
const origin = process.env.BETTER_AUTH_URL;
assert(capture && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin), 'O transporte de teste só pode iniciar em uma origem local.');
const upstream = globalThis.fetch;
const metaAccount = '1000000001';
const googleAccount = '2000000001';
const googleThrottled = '2000000002';

function meta(url, headers) {
  assert.equal(headers.get('authorization'), 'Bearer portal-lab-meta-token');
  assert(url.pathname.includes(`/act_${metaAccount}`));
  if (url.pathname.endsWith(`/act_${metaAccount}`)) return Response.json({ name: 'Conta Meta Sintética', currency: 'BRL', timezone_name: 'UTC' });
  if (url.pathname.endsWith('/campaigns')) return Response.json({ data: [{ id: 'meta-c1', name: 'Campanha Meta Sintética', effective_status: 'ACTIVE' }] });
  if (url.pathname.endsWith('/ads')) return Response.json({ data: [{ id: 'meta-ad1', creative: { title: 'Criativo Sintético' } }] });
  assert(url.pathname.endsWith('/insights'));
  const range = JSON.parse(url.searchParams.get('time_range'));
  assert.equal(range.since, range.until);
  const data = {
    account: [{ reach: '80' }],
    campaign: [{ campaign_id: 'meta-c1', spend: '16', impressions: '100', clicks: '8', actions: [{ action_type: 'lead', value: '2' }] }],
    adset: [{ adset_id: 'meta-set1', adset_name: 'Conjunto Sintético', clicks: '8' }],
    ad: [{ ad_id: 'meta-ad1', ad_name: 'Anúncio Sintético', clicks: '8' }],
  }[url.searchParams.get('level')];
  assert(data);
  return Response.json({ data });
}

function google(url, options, headers) {
  assert.equal(headers.get('authorization'), 'Bearer portal-lab-google-access');
  if (url.pathname.includes(`/customers/${googleThrottled}/`)) return Response.json({}, { status: 429 });
  assert(url.pathname.includes(`/customers/${googleAccount}/`));
  const query = JSON.parse(options.body).query;
  const campaign = { id: '1', name: 'Campanha Google Sintética', status: 'ENABLED', advertisingChannelType: 'SEARCH' };
  if (query.includes('FROM customer')) return Response.json([{ results: [{ customer: { descriptiveName: 'Conta Google Sintética', currencyCode: 'BRL', timeZone: 'UTC', testAccount: true } }] }]);
  if (query.includes('FROM keyword_view')) return Response.json([{ results: [{ campaign, adGroupCriterion: { keyword: { text: 'palavra de teste' } }, metrics: { clicks: '6' } }] }]);
  if (query.includes('FROM search_term_view')) return Response.json([{ results: [{ campaign, searchTermView: { searchTerm: 'busca de teste' }, metrics: { clicks: '5' } }] }]);
  const metrics = query.includes('metrics.') ? { costMicros: '12000000', clicks: '6', impressions: '60', conversions: 1, conversionsValue: 35 } : undefined;
  return Response.json([{ results: [{ campaign, metrics }] }]);
}

globalThis.fetch = async (input, options = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, origin);
  const headers = new Headers(options.headers ?? input.headers);
  if (url.origin === origin) return upstream(input, options);
  if (url.href === 'https://api.resend.com/emails') {
    assert.equal(headers.get('authorization'), 'Bearer portal-lab-resend-key');
    const message = JSON.parse(options.body);
    const invitation = message.subject.startsWith('Convite');
    assert.deepEqual(message.to, [invitation ? 'portal-convite-lab@example.invalid' : 'portal-alfa@example.invalid']);
    if (invitation) {
      const link = message.text.match(/http:\/\/127\.0\.0\.1:\d+\/portal\/convite#[A-Za-z0-9_-]{43}/)?.[0];
      assert(link && new URL(link).origin === origin);
      appendFileSync(capture, `${JSON.stringify({ kind: 'invite-blocked', path: new URL(link).pathname })}\n`, { mode: 0o600 });
      return Response.json({}, { status: 422 });
    }
    assert.equal(message.subject, 'Redefinição de senha do NV Hub');
    appendFileSync(capture, `${JSON.stringify({ kind: 'recovery', text: message.text })}\n`, { mode: 0o600 });
    return Response.json({ id: 'recovery-captured-locally' });
  }
  if (url.href === 'https://oauth2.googleapis.com/token') {
    assert.equal(new URLSearchParams(options.body).get('refresh_token'), 'portal-lab-google-refresh');
    return Response.json({ access_token: 'portal-lab-google-access' });
  }
  if (url.hostname === 'googleads.googleapis.com') return google(url, options, headers);
  if (url.hostname === 'graph.facebook.com') return meta(url, headers);
  throw new Error('Destino externo bloqueado no laboratório do portal.');
};
