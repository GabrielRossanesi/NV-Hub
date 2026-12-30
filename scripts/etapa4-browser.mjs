// Run only in an isolated build with no .env. Both servers and every fixture are ephemeral.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { PrismaClient } from '@prisma/client';

const { chromium } = createRequire(resolve(process.env.NVHUB_BROWSER_LIBS, '../package.json'))('playwright-core');
const root = resolve(process.argv[2]);
assert(!(await readdir(root)).some(n => n.startsWith('.env') && n !== '.env.example'));
const out = resolve(process.argv[3]);
await mkdir(out, { recursive: true });
const locator = resolve(await mkdtemp(resolve(tmpdir(), 'nvhub-qa-')), 'lab');
const origin = 'http://127.0.0.1:3218';
const env = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: tmpdir(), TMP: tmpdir(), USERPROFILE: process.env.USERPROFILE,
  NEXT_PUBLIC_DATA_MODE: 'database', BETTER_AUTH_URL: origin, NEXT_PUBLIC_APP_URL: origin,
  BETTER_AUTH_SECRET: randomUUID() + randomUUID(), NEXT_TELEMETRY_DISABLED: '1', CHECKPOINT_DISABLE: '1' };
const db = spawn(process.execPath, ['scripts/test-portal-database.mjs', '--serve', '--integrity'], {
  env: { ...env, NVHUB_PORTAL_TEST_LIBS: process.env.NVHUB_PORTAL_TEST_LIBS, NVHUB_PORTAL_TEST_LOCATOR: locator }, stdio: 'inherit' });
let server, prisma, browser;
try {
  let url;
  for (let i = 0; i < 100 && !url; i++) { await wait(250); url = await readFile(locator,'utf8').catch(() => ''); }
  assert.match(url, /^postgresql:\/\/postgres:synthetic@127\.0\.0\.1:\d+\/postgres\?/);
  await unlink(locator);
  prisma = new PrismaClient({ datasourceUrl: url });
  const media = await Promise.all(['#004D49', '#272347'].map((bg, i) => sharp(Buffer.from(
    `<svg width="960" height="960" xmlns="http://www.w3.org/2000/svg"><path fill="${bg}" d="M0 0h960v960H0z"/>
    <circle cx="580" cy="525" r="315" fill="#ffab59"/><path fill="#EE7549" d="M268 480h624a315 315 0 1 1-624 0"/>
    ${Array.from({length:14},(_,j)=>`<path fill="none" stroke="#FFE1A1" stroke-width="5" d="M-10 ${530+j*22}q190 -100 445 15t545 -60"/>`).join('')}
    <path d="M0 620Q350 990 960 686V960H0Z" fill="${bg}"/>
    <g fill="#FFF1DD" font-family="Arial" font-size="32" letter-spacing="6"><text x="58" y="82">CASA MARÉ</text>
    <text x="55" y="280" font-family="Georgia" font-size="154" font-style="italic">${i ? 'no mar' : 'Verão'}</text>
    <text x="58" y="893">COLEÇÃO  •  2027</text></g></svg>`)).png().toBuffer()));
  await prisma.taskTemplate.create({data:{organizationId:'portal-org-a',name:'Boas-vindas',serviceId:'portal-social-a',
    steps:[{title:'Reunião inicial',description:'Definir a linha editorial.',assignedUserId:'portal-admin',offset:2,priority:'high'}]}});
  const token = randomUUID();
  const images = ['https://fixture.invalid/0.png','https://fixture.invalid/1.png'];
  await prisma.organization.update({where:{id:'portal-org-a'},data:{name:'Estúdio Horizonte'}});
  await prisma.client.updateMany({ where:{organizationId:'portal-org-a'},data:{companyName:'Casa Maré'} });
  await prisma.client.createMany({data:Array.from({length:28},(_,i)=>({organizationId:'portal-org-a',companyName:'Estúdio '+i}))});
  await prisma.publication.update({where:{id:'portal-post-a'}, data:{companyName:'Casa Maré',status:'pending_approval',revision:3,images, imageUrl:images[0],
    approvalToken:token, postType:'carousel',channels:['instagram','facebook','linkedin'], scheduledDate:'2027-01-12',
    caption:'O verão da Casa Maré chegou.\n\nCores de fim de tarde e tecidos leves para os dias de sol. Conheça a coleção na nossa loja a partir de 12 de janeiro.\n\n#CasaMaré #Verão'}});
  await prisma.$disconnect();
  server = spawn(process.execPath, ['-e', `
    globalThis.prisma = new (require('@prisma/client').PrismaClient)();
    const app = require('next')({dev:false, hostname:'127.0.0.1',port:3218});
    app.prepare().then(()=>require('node:http').createServer(app.getRequestHandler()).listen(3218,'127.0.0.1'));
  `], {
    cwd:root, env:{...env, NODE_ENV:"production", DATABASE_URL:url,DIRECT_URL:url},stdio:'inherit'});
  for(let i=0; i<80 && server.exitCode === null; i++){
    if(await fetch(origin+'/login',{redirect:'manual'}).catch(()=>null)) break;
    await wait(350);
  }
  assert.equal(server.exitCode,null);
  browser = await chromium.launch({executablePath:process.env.NVHUB_BROWSER, args:['--disable-background-networking']});
  const page = await browser.newPage({locale:'pt-BR',timezoneId:'America/Sao_Paulo', serviceWorkers:'block'});
  page.setDefaultTimeout(9000);
  let broken = false;
  await page.route('**/*',route=>{
    const target = new URL(route.request().url());
    if(target.origin === origin) return route.continue();
    if(target.hostname === 'fixture.invalid' && !broken) return route.fulfill({contentType:'image/png',body:media[Number(target.pathname[1])]});
    return route.abort();
  });
  const after = process.argv.includes('--after');
  async function capture(name, path) {
    await page.goto(origin+path);
    await page.waitForLoadState('networkidle');
    console.log('Tela',name);
    for (const theme of ['light','dark']) {
      await page.evaluate(t=>{localStorage.setItem('hub-theme',t);document.documentElement.classList.toggle('dark',t==='dark')},theme);
      for(const width of [320,390,768,1440]){
        await page.setViewportSize({width,height:width===320?720:width===390?844:width===768?1024:900});
        await wait(220);
        const extra = await page.evaluate(()=> document.documentElement.scrollWidth-innerWidth);
        if(after) assert(extra <= 0, name+' overflow at '+width);
        if (name==='tarefas') {
          const action=page.getByRole('button',{name:'Concluir',exact:true}).first();
          await action.scrollIntoViewIfNeeded();
          const contrast=await action.evaluate(el=>{
            const luminance = color => {
              const rgb=color.match(/\d+(?:\.\d+)?/g).slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
              return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
            };
            let p=el;
            while(p && getComputedStyle(p).backgroundColor==='rgba(0, 0, 0, 0)') p=p.parentElement;
            const a=luminance(getComputedStyle(el).color),b=luminance(getComputedStyle(p||document.body).backgroundColor);
            return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
          });
          if(after) assert(contrast>=4.5, 'Concluir '+contrast);
          console.log(theme,width,contrast.toFixed(2));
        }
        await page.screenshot({path:resolve(out,name+'-'+theme+'-'+width+'.png'),animations:'disabled'});
      }
    }
  }
  async function login(email,path){
    await page.goto(origin+path);
    await page.waitForLoadState('networkidle');
    await page.getByLabel('E-mail',{exact:true}).fill(email+'@example.invalid');
    await page.getByLabel('Senha',{exact:true}).fill('Local-Portal-Synthetic-Only-2026');
    await page.getByRole('button',{name:/^Entrar/}).click();
    await page.waitForURL(url=>url.pathname!==path);
    await page.waitForLoadState('networkidle');
  }
  await capture('aprovacao','/a#'+token);
  const approve=page.getByRole('button',{name:'Aprovar publicação'});
  assert(await approve.isDisabled());
  await page.getByRole('button',{name:'Próxima mídia'}).first().click();
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.innerText.includes('Aprovar publicação')&&!b.disabled));
  broken=true;
  await page.reload(); await page.waitForLoadState('networkidle');
  assert(await approve.isDisabled());
  await page.getByText('Solicitar ajustes',{exact:true}).click();
  await page.locator('textarea').fill('Ajuste local');
  page.once('dialog',d=>d.dismiss());
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('textarea').inputValue(),'Ajuste local');
  page.once('dialog',d=>d.accept());
  await page.keyboard.press('Escape');
  broken=false;
  await login('portal-alfa','/portal/entrar');
  await capture('portal','/portal/area/portal-access-a/social/portal-post-a');
  if(after){
    const portalApprove=page.getByRole('button',{name:'Aprovar',exact:true});
    assert(await portalApprove.isDisabled());
    await page.getByRole('button',{name:'Próxima mídia'}).first().click();
    await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.innerText==='Aprovar'&&!b.disabled));
    await portalApprove.click();
    await page.getByText('Resposta registrada no histórico.').waitFor();
  }
  await page.context().clearCookies();
  await login('portal-agencia','/login');
  await capture('clientes','/clientes');
  if(after) assert(await page.getByText('Novo cliente',{exact:true}).first().isDisabled());
  await page.evaluate(()=>localStorage.setItem('nv_hub_tasks_planner_view','list'));
  await capture('tarefas','/tarefas');
  if(after) {
    await page.getByRole('button',{name:'Nova tarefa',exact:true}).first().click();
    await page.getByLabel('Título da Tarefa').fill('Manter após falha');
    const clientOptions=page.locator('option').filter({hasText:'Casa Maré'});
    await clientOptions.first().waitFor({state:'attached'});
    assert.equal(new Set(await clientOptions.allTextContents()).size,2);
    await page.route('**/tarefas',route=>route.request().method()==='POST'?route.abort():route.continue(),{times:1});
    await page.getByRole('button',{name:'Gravar tarefa'}).click();
    await page.getByRole('alert').filter({hasText:'Não foi possível'}).first().waitFor();
    assert.equal(await page.getByLabel('Título da Tarefa').inputValue(),'Manter após falha');
    page.once('dialog',d=>d.accept());
    await page.keyboard.press('Escape');
    await page.getByLabel('Título da Tarefa').waitFor({state:'hidden'});
  }
  await capture('ficha','/clientes/portal-client-a');
  if(after) {
    const active = page.locator('[role="tab"][aria-selected="true"]');
    await active.focus();
    await page.keyboard.press('ArrowRight');
    assert.match(await active.innerText(),/Tráfego/);
    await page.keyboard.press('Home');
    assert.match(await active.innerText(),/Dados/);
  }
  await page.getByText('Preparar onboarding',{exact:true}).first().click();
  await page.getByText('Reunião inicial',{exact:true}).waitFor();
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:width===320?720:width===390?844:width===768?1024:900});
    await wait(180);
    await page.screenshot({path:resolve(out,'checklist-dark-'+width+'.png')});
  }
  await page.keyboard.press('Escape');
  await page.goto(origin+'/tarefas?tarefa=integrity-task');
  const note = page.getByLabel('Nova observação');
  await note.fill('Preservar esta observação');
  page.once('dialog',d=>d.dismiss());
  await page.keyboard.press('Escape');
  assert.equal(await note.inputValue(),'Preservar esta observação');
  page.once('dialog',d=>d.accept());
  await page.keyboard.press('Escape');
  await note.waitFor({state:'hidden'});
  console.log('OK keyboard, task note and checklist');
  await capture('404','/a/pagina/ausente');
} finally {
  await browser?.close();
  server?.kill(); await prisma?.$disconnect(); db.kill();
}
