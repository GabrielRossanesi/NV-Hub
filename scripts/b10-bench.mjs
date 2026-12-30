// CI only. No application URL, login, cookies or SQL text are printed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from 'better-auth/crypto';

const version = process.argv[2], port = process.env.B10_PORT;
assert(process.env.GITHUB_ACTIONS === 'true' && /^\d{4,5}$/.test(port) && ['antes','depois'].includes(version));
const { chromium } = createRequire(import.meta.url)(process.env.B10_LIB);
const origin = 'http://127.0.0.1:3187';
const url = login => 'postgresql://' + login + '@127.0.0.1:' + port + '/nvhub_ci_ephemeral?connection_limit=1&sslmode=disable';
const db = new PrismaClient({datasourceUrl:url('postgres:fixture-admin-only')});
const tag = message => console.log('::notice title=B10::' + version + ' ' + message);
let browser, server, phase = 'database';
const org = 'lab-a', user = 'qa', email = 'qa@example.invalid', password = randomUUID();
const median = values => [...values].sort((a,b)=>a-b)[1];
const calls = async () => Number((await db.$queryRaw`SELECT coalesce(sum(calls),0)::bigint AS n FROM pg_stat_statements
  WHERE userid = 'nvhub_homolog_runtime'::regrole AND query ~* '^(SELECT|INSERT|UPDATE|DELETE|WITH)'`)[0].n);
const routes = {clientes:'Novo cliente',tarefas:'Nova tarefa',publicacoes:'Nova publicação',dashboard:'', 'clientes/c1':''};
async function sample(path, storageState) {
  const context = await browser.newContext({storageState,viewport:{width:1440,height:900},timezoneId:'America/Sao_Paulo',locale:'pt-BR'});
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setBlockedURLs',{urls:['https://*']});
    await cdp.send('Performance.enable');
    let bytes=0,requests=0;
    cdp.on('Network.loadingFinished',e=>{bytes+=e.encodedDataLength;});
    cdp.on('Network.requestWillBeSent',e=>{if(e.request.url.startsWith(origin))requests++;});
    await page.addInitScript(()=>{
      window.b10={lcp:0,cls:0};
      new PerformanceObserver(list=>{for(const e of list.getEntries())window.b10.lcp=e.startTime;}).observe({type:'largest-contentful-paint',buffered:true});
      let start=0, last=0, value=0;
      new PerformanceObserver(list=>{for(const e of list.getEntries())if(!e.hadRecentInput){
        if(e.startTime-last>1000||e.startTime-start>5000){value=0;start=e.startTime;}
        last=e.startTime; value+=e.value; window.b10.cls=Math.max(value,window.b10.cls);
      }}).observe({type:'layout-shift',buffered:true});
    });
    const before=await calls();
    const response=await page.goto(origin+'/'+path,{waitUntil:'load'});
    assert.equal(response.status(),200);
    assert.equal(new URL(page.url()).pathname,'/'+path);
    const button=routes[path] && page.getByRole('button',{name:routes[path],exact:true}).first();
    if(button) await button.waitFor({timeout:10000});
    if(path==='clientes/c1') await page.getByText('Empresa 0001',{exact:true}).first().waitFor({timeout:10000});
    await page.waitForTimeout(850);
    assert(!await page.getByText(/Application error|Erro ao carregar os dados|Algo deu errado/).count());
    const data=await page.evaluate(()=>({load:performance.getEntriesByType('navigation')[0].loadEventEnd, ...window.b10, dom:document.getElementsByTagName('*').length}));
    assert(data.lcp>0 && data.load>0 && data.dom>100);
    const heap=(await cdp.send('Performance.getMetrics')).metrics.find(m=>m.name==='JSHeapUsedSize').value;
    const result={...data,kib:bytes/1024,requests,sql:(await calls())-before,heap:heap/1048576};
    if(button) {
      result.open=await button.evaluate(async el=>{
        const begin=performance.now();el.click();
        while(!document.querySelector('[role=dialog], dialog[open]') && performance.now()-begin<6000)await new Promise(requestAnimationFrame);
        if(!document.querySelector('[role=dialog], dialog[open]')) throw Error('modal');
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        return performance.now()-begin;
      });
    }
    return result;
  }finally{await context.close();}
}
async function exercise(storageState) {
  const ctx = await browser.newContext({ storageState, viewport:{width:1440,height:900}, timezoneId:'America/Sao_Paulo',locale:'pt-BR' });
  try {
    await ctx.route('https://**', route => route.abort());
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const ready = async path => {
      await page.goto(origin+'/'+path);
      await page.waitForTimeout(600);
    };
    const visible = text => page.getByText(text, { exact:true }).filter({visible:true}).first().waitFor();
    for(const [path,label,prefix] of [['clientes','Buscar clientes','Empresa'],['tarefas?status=open','Buscar tarefas','Tarefa'],['publicacoes','Buscar publicações','Peça']]){
      phase='pagination '+path;
      await ready(path);
      const nav = page.getByRole('navigation',{name:'Paginação'});
      await nav.getByText('Próxima',{exact:true}).click();
      await visible(prefix+' 0025');
      phase='last record '+path;
      const input=page.getByRole('searchbox',{name:label,exact:true});
      await input.fill('inexistente');
      await input.fill(prefix+' 1000');
      await visible(prefix+' 1000');
      await nav.waitFor({state:'hidden'});
      await input.fill('');
      await visible(prefix+' 0001');
      await nav.getByText('Anterior',{exact:true}).waitFor();
    }
    phase='agenda';
    await page.evaluate(() => localStorage.removeItem("nv_hub_tasks_planner_view"));
    await ready('tarefas');
    await page.getByText(/2000 atividades/).first().waitFor();
    await page.getByRole('searchbox',{name:'Buscar no planner'}).fill('Tarefa 1000');
    await page.locator('.nv-planner-reveal').getByText('Tarefa 1000',{exact:true}).first().click();
    await page.getByRole('dialog').getByText('Tarefa 1000',{exact:true}).first().waitFor();
    phase='profile tabs';
    await ready('clientes/c1');
    await page.getByRole('button',{name:/Tarefas \(1\)/}).first().click();
    await visible('Tarefa 0001');
    await page.getByRole('button',{name:'Publicações',exact:true}).last().click();
    await visible('Peça 0001');
    await page.getByRole('button',{name:'Linha do tempo',exact:true}).click();
    await visible('Sem eventos registrados.');
    tag('UI OK');
  } finally { await ctx.close(); }
}

async function seed(from,to) {
  for(let i=from;i<=to;i+=100){
    const ids=Array.from({length:Math.min(100,to-i+1)},(_,n)=>i+n);
    const number=n=>String(n).padStart(4,'0');
    const shared=n=>({organizationId:org,createdAt:new Date(Date.UTC(2026,0,1,0,0,-n))});
    const today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'});
    await db.client.createMany({data:ids.map(n=>({...shared(n),id:'c'+n,companyName:'Empresa '+number(n),contactName:'Pessoa '+number(n),email:'cliente'+n+'@example.invalid',phone:'11999999999',status:n%7?'active':'onboarding',responsibleUser:'Equipe QA',notes:'Observação fictícia '+n}))});
    await db.task.createMany({data:ids.map(n=>({...shared(n),id:'t'+n,clientId:'c'+n,title:'Tarefa '+number(n),description:'Exemplo '+n,priority:'medium',status:n%3?'pending':'in_progress',dueDate:new Date(today),assignedUserId:user}))});
    await db.publication.createMany({data:ids.map(n=>({...shared(n),id:'p'+n,clientId:'c'+n,companyName:'Empresa '+number(n),caption:'Peça '+number(n),scheduledDate:today,platform:'instagram',responsibleUser:'Equipe QA',status:'pending_approval',imageUrl:'https://example.invalid/qa.webp'}))});
  }
  for(const name of ['client','task','publication'])await db.$executeRawUnsafe('ANALYZE public.'+name);
}
async function plan() {
  for(const table of ['client','task','publication']){
    const order='"createdAt" DESC, id DESC';
    const where=table==='publication'?' AND "archivedAt" IS NULL':'';
    const statement='EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT * FROM public.'+table+' WHERE "organizationId"=\'lab-a\' AND status<>\'archived\''+where+' ORDER BY '+order+' LIMIT 24';
    const explain=async()=> {
      const plan=(await db.$queryRawUnsafe(statement))[0]['QUERY PLAN'][0];
      return [plan.Plan.Plans[0]['Node Type'],plan.Plan['Shared Hit Blocks'],plan['Execution Time']];
    };
    const runs = await Promise.all([explain(),explain(),explain()]);
    const plan = runs.sort((a,b)=>a[2]-b[2])[1];
    tag(JSON.stringify({table,plan}));
  }
}
try {
  const [marker]=await db.$queryRaw`SELECT id,current_database() AS db FROM etapa1_lab.identity`;
  assert.equal(marker.db,'nvhub_ci_ephemeral');assert.equal(marker.id,'synthetic-stage-one');
  await db.organization.create({data:{id:org,name:'Lab',slug:org,planId:'pro'}});
  await db.user.create({data:{id:user,email,name:'Equipe QA',emailVerified:true}});
  await db.account.create({data:{userId:user,accountId:user,providerId:'credential',password:await hashPassword(password)}});
  await db.member.create({data:{userId:user,organizationId:org,role:'owner'}});
  phase='server';
  const runtime=url('nvhub_homolog_runtime:fixture-runtime-only');
  server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3187'],{
    env:{...process.env,DATABASE_URL:runtime,DIRECT_URL:runtime},stdio:'ignore'});
  for(let i=0;i<50;i++){try{if((await fetch(origin+'/login')).ok)break;}catch{} await pause(300);}
  phase='browser';
  browser=await chromium.launch({executablePath:process.env.B10_BROWSER,headless:true});
  const ctx=await browser.newContext();
  phase='login';
  const login=await ctx.request.post(origin+'/api/auth/sign-in/email',{headers:{origin},data:{email,password}});
  assert.equal(login.status(),200);
  await db.session.updateMany({where:{userId:user},data:{activeOrganizationId:org}});
  const state=await ctx.storageState();
  await ctx.close();
  let last=0;
  for(const volume of [10,100,500,1000]){
    phase='seed '+volume;
    await seed(last+1,volume);last=volume;
    for(const path of Object.keys(routes)){
      phase=path+' '+volume;
      const runs=[];
      for(let i=0;i<3;i++)runs.push(await sample(path,state));
      const metrics=Object.fromEntries(Object.keys(runs[0]).map(key=>[key,Number(median(runs.map(row=>row[key])).toFixed(3))]));
      tag(JSON.stringify({path,volume,...metrics}));
    }
  }
  phase='plan';await plan();
  if(version==='depois')await exercise(state);
} catch(e) {
  tag('failure '+phase+' '+e.name+' '+(e.code||'')+' '+String(e.message).slice(0,120).replace(/[^a-z0-9 .:/_-]/gi,' '));
  process.exitCode=1;
} finally {
  await browser?.close();
  if(server)server.kill();
  await db.$disconnect();
}
