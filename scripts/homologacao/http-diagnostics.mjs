// Public protocol: reconstruct exclusively from closed enums and bounded integers.
// Never copy Error.message, bodies, headers, URLs, environment or credentials.
export const HTTP_CASES = ['login real por HTTP e get-session', 'página protegida sem sessão redireciona', 'owner abre clientes, tarefas e publicações', 'organizacao C isolada por HTTP e selecao cruzada negada', 'viewer acessa leitura por HTTP', 'seleção de organização nega B e permite quota', 'plugin não permite criação de organização', 'signup público desabilitado', 'primeiro acesso redireciona e bloqueia seleção de organização', 'sign-out invalida sessão real', 'proposta fictícia permanece 404'];
export const EVENTS = ['stage','case-start','case-passed','case-failed','retry','server-starting','server-spawned','server-ready','server-exited','server-stop-requested','server-stopped','server-start-failed','server-stop-failed','cleanup-failed','complete','failed'];
export const STAGES = ['prepare','provision','build','server-start','case','request','login','response','assertion','server-stop','disconnect','complete'];
export const REASONS = ['none','assertion-failed','timeout','cookie-missing','server-failed','operation-failed','rate-limit-budget','rate-limit-header'];
const bounded = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
export function sanitizeDiagnostic(v) {
  if (!v || Object.keys(v).sort().join(',') !== 'assertion,event,exit,group,lastPassed,pid,reason,stage,status,waitMs' || !EVENTS.includes(v.event) || !STAGES.includes(v.stage) || !REASONS.includes(v.reason) || !bounded(v.group,0,11) || !bounded(v.lastPassed,0,11) || !(v.status === null || bounded(v.status,100,599)) || !(v.pid === null || bounded(v.pid,1,2147483647)) || !(v.exit === null || bounded(v.exit,-2147483648,2147483647)) || !bounded(v.waitMs,0,30000) || !(v.assertion === 'none' || /^HTTP(?:0[1-9]|1[01])\.A(?:0[1-9]|[1-9][0-9]{1,2})$/.test(v.assertion))) throw new Error('http-diagnostic-invalid');
  if (v.assertion !== 'none' && Number(v.assertion.slice(4,6)) !== v.group) throw new Error('http-diagnostic-invalid');
  return Object.fromEntries(['event','group','lastPassed','stage','status','assertion','reason','pid','exit','waitMs'].map(k => [k,v[k]]));
}
export function diagnosticLine(v) {
  const s=sanitizeDiagnostic(v);
  return 'HTTP_DIAGNOSTIC '+Object.entries(s).map(([k,value])=>`${k}=${value === null ? 'none' : value}`).join(' ');
}
export function parseDiagnosticLine(line) {
  const match=/^HTTP_DIAGNOSTIC event=([a-z-]+) group=(\d{1,2}) lastPassed=(\d{1,2}) stage=([a-z-]+) status=(none|\d{3}) assertion=(none|HTTP\d{2}\.A\d{2,3}) reason=([a-z-]+) pid=(none|\d{1,10}) exit=(none|-?\d{1,10}) waitMs=(\d{1,5})$/.exec(line);
  if(!match) throw new Error('http-diagnostic-invalid');
  const [,event,group,lastPassed,stage,status,assertion,reason,pid,exit,waitMs]=match;
  return sanitizeDiagnostic({event,group:+group,lastPassed:+lastPassed,stage,status:status==='none'?null:+status,assertion,reason,pid:pid==='none'?null:+pid,exit:exit==='none'?null:+exit,waitMs:+waitMs});
}
export function failureReason(error) {
  if(error?.code === 'ERR_ASSERTION') return 'assertion-failed';
  if(error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'timeout';
  if(error?.message === 'real-login-cookie-missing') return 'cookie-missing';
  if(error?.message === 'http-rate-limit-budget') return 'rate-limit-budget';
  if(error?.message === 'http-rate-limit-header') return 'rate-limit-header';
  if(['owned-server-stopped','local-server-timeout','local-server-exited','owned-server-stop-timeout','local-server-start-failed','local-port-not-free'].includes(error?.message)) return 'server-failed';
  return 'operation-failed';
}
export function createDiagnostics(output) {
  const state={group:0,lastPassed:0,stage:'prepare',status:null,assertion:'none'};let sequence=0;
  const emit=(event,extra={})=>output(diagnosticLine({...state,reason:'none',pid:null,exit:null,waitMs:0,...extra,event}));
  return {state,emit,stage(stage){state.stage=stage;emit('stage');},begin(group){Object.assign(state,{group,stage:'case',status:null,assertion:'none'});sequence=0;emit('case-start');},passed(){state.lastPassed=state.group;emit('case-passed');},assertions(original){return new Proxy(original,{get(target,key){const value=Reflect.get(target,key);if(typeof value!=='function')return value;return (...args)=>{const previousStage=state.stage;state.stage='assertion';state.assertion=state.group?`HTTP${String(state.group).padStart(2,'0')}.A${String(++sequence).padStart(2,'0')}`:'none';const result=value.apply(target,args);state.stage=previousStage;state.assertion='none';return result;};}});}};
}

export function captureHttpOutput(emit) {
  let pending='',invalid=false;const events=[];
  const line=value=>{
    if(!value)return;
    if(HTTP_CASES.some(name=>value===`PASS HTTP: ${name}`) || value==='HTTP_AUTHENTICATED_OK: 11 grupos; E2E visual continua separado.')return;
    try {
      const event=parseDiagnosticLine(value);
      if(events.length>=512)throw new Error('limit');
      events.push(event);emit(diagnosticLine(event));
    }catch{invalid=true;}
  };
  return {events,push(chunk){pending+=chunk;let index;while((index=pending.indexOf('\n'))>=0){line(pending.slice(0,index).replace(/\r$/,''));pending=pending.slice(index+1);}if(pending.length>4096){invalid=true;pending='';}},finish(){line(pending);pending='';return {valid:!invalid,events};}};
}

export function httpCompletionVerified(events) {
  if(events.some(e=>['case-failed','failed','cleanup-failed','server-start-failed','server-stop-failed'].includes(e.event)))return false;
  const passed=events.filter(e=>e.event==='case-passed');
  const stopIndex=events.findIndex(e=>e.event==='server-stop-requested');
  if(stopIndex<0 || events.slice(0,stopIndex).some(e=>e.event==='server-exited'))return false;
  return passed.length===11 && passed.every((e,i)=>e.group===i+1 && e.lastPassed===i+1) && events.some(e=>e.event==='complete' && e.group===11 && e.lastPassed===11) && events.some(e=>e.event==='server-ready') && events.some(e=>e.event==='server-stopped') && events.some(e=>e.event==='stage' && e.stage==='disconnect');
}

// Only rejected sign-in requests (429) may be repeated. No header => stop.
// Total waiting <=30s, at most three requests. Date form uses injectable clock.
export async function loginWithRateLimit(perform,{sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now,onWait=()=>{},maxWaitMs=30000}={}) {
  if(!bounded(maxWaitMs,0,30000))throw new Error('http-rate-limit-budget');
  let waited=0;
  for(let attempt=0;attempt<3;attempt++) {
    const response=await perform();
    if(response.status!==429 || attempt===2)return response;
    const raw=response.headers.get('retry-after') ?? response.headers.get('x-retry-after');
    let ms;
    if(typeof raw==='string' && /^\d+$/.test(raw))ms=Number(raw)*1000;
    else if(typeof raw==='string' && /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(raw))ms=Math.max(0,Date.parse(raw)-now());
    else throw new Error('http-rate-limit-header');
    if(!Number.isSafeInteger(ms) || ms<0 || waited+ms>maxWaitMs)throw new Error('http-rate-limit-budget');
    // Discard the rejected response without reading or logging its body.
    await response.body?.cancel();
    onWait(ms);await sleep(ms);waited+=ms;
  }
}
