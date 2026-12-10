import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const libraries = process.env.NVHUB_PUBLICATIONS_TEST_LIBS;
const executablePath = process.env.NVHUB_PUBLICATIONS_TEST_BROWSER;
const base = process.env.NVHUB_PUBLICATIONS_TEST_ORIGIN;
const evidence = path.resolve(process.env.NVHUB_PUBLICATIONS_TEST_EVIDENCE || 'docs/evidencias/publicacoes');
if (!libraries || !executablePath || !/^http:\/\/127\.0\.0\.1:\d+$/.test(base || '')) {
  throw new Error('Informe NVHUB_PUBLICATIONS_TEST_LIBS, NVHUB_PUBLICATIONS_TEST_BROWSER e a origem local sandbox em NVHUB_PUBLICATIONS_TEST_ORIGIN.');
}
const { chromium } = createRequire(path.resolve(libraries, '..', 'package.json'))('playwright-core');
const sizes = [[1920, 1080], [2560, 1080], [1366, 768], [768, 1024], [390, 844]];
await mkdir(evidence, { recursive: true });
(async () => {
 const browser = await chromium.launch({executablePath, headless: true});
 try {
  for (const theme of ['dark','light']) {
   const context = await browser.newContext({viewport:{width:1920,height:1080}});
   context.setDefaultTimeout(40000);
   await context.addInitScript(theme=>localStorage.setItem('hub-theme',theme),theme);
   await context.route('**/*', route=>route.request().url().startsWith(base) ? route.continue() : route.abort());
   const page = await context.newPage();
   await page.goto(base+'/login',{timeout:120000});
   await page.getByRole('button',{name:/Entrar/i}).first().click();
   await page.waitForURL(url=>url.pathname!='/login');
   await page.goto(base+'/publicacoes',{timeout:120000});
   const create = page.getByRole('button',{name:/Nova publicação/i});
   await create.waitFor();
   await page.locator('article').first().waitFor();
   await page.getByText('Mídia indisponível',{exact:true}).first().waitFor();
   await page.addStyleTag({content:'nextjs-portal {display:none!important}'});
   for (const [width,height] of sizes) {
    await page.setViewportSize({width,height});
    await page.screenshot({path:path.join(evidence,'depois-'+theme+'-'+width+'-painel.png'),animations:'disabled'});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1), 'Painel '+theme+' '+width);
    await create.click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await page.screenshot({path:path.join(evidence,'depois-'+theme+'-'+width+'-editor.png'),animations:'disabled'});
    assert(await dialog.evaluate(e=>e.clientWidth <= innerWidth && e.querySelector('.nv-modal-content').scrollWidth <= e.querySelector('.nv-modal-content').clientWidth+1), 'Editor '+theme+' '+width);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
   }
   if (theme==='dark') {
    await page.setViewportSize({width:1366,height:768});
    await page.getByRole('button',{name:'Lista compacta',exact:true}).click();
    await page.reload();
    await page.getByRole('button',{name:'Lista compacta',exact:true,pressed:true}).waitFor();
    await page.getByRole('button',{name:'Grade',exact:true}).click();
    await page.getByRole('searchbox',{name:'Buscar publicações'}).fill('texto-que-nao-existe');
    await page.getByText('Nenhuma publicação encontrada',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Limpar filtros'}).click();
    await page.locator('article').first().waitFor();
   await page.getByText('Mídia indisponível',{exact:true}).first().waitFor();
   await page.addStyleTag({content:'nextjs-portal {display:none!important}'});
    await page.goto(base+'/publicacoes?nova=1&data=2026-12-15');
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.getByLabel('Cliente',{exact:true}).selectOption({index:1});
    await dialog.getByRole('button',{name:'YouTube Shorts',exact:true}).click();
    await dialog.getByRole('button',{name:'X / Twitter',exact:true}).click();
    await dialog.getByLabel('Rede social da prévia').selectOption('youtube_shorts');
    await dialog.getByLabel('Legenda',{exact:true}).fill('Criativo QA\nSegunda linha');
    await dialog.getByLabel('Tipo de publicação').selectOption('carousel');

    const texture = Buffer.alloc(1920 * 1080 * 4);
    let seed = 971;
    for (let index = 0; index < texture.length; index += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      texture[index] = index % 4 === 3 ? 200 : seed >>> 26;
    }
    const input = await sharp(texture, { raw: { width: 1920, height: 1080, channels: 4 } }).png().toBuffer();
    assert(input.length > 512000);
    const other = await sharp({create:{width:320,height:640,channels:3,background:'#a45832'}}).jpeg().toBuffer();
    await dialog.locator('input[type=file]').setInputFiles([{name:'horizontal.png',mimeType:'image/png',buffer:input},{name:'vertical.jpeg',mimeType:'image/jpeg',buffer:other}]);
    await dialog.getByText('1. horizontal.webp',{exact:true}).waitFor();
    await dialog.getByText('2. vertical.webp',{exact:true}).waitFor();
    for (const meter of await dialog.locator('meter').all()) assert(Number(await meter.getAttribute('value')) <= 512000);
    await dialog.getByRole('button',{name:'Mover mídia 2 para cima'}).click();
    await dialog.getByText('1. vertical.webp',{exact:true}).waitFor();
    await dialog.getByText('Criativo QA\nSegunda linha',{exact:false}).first().waitFor();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.addStyleTag({ content: 'nextjs-portal {display:none!important}' });
    await dialog.locator('.nv-modal-content').evaluate(element => { element.scrollTop = 0; });
    await page.waitForFunction(() => {
      const frame = document.querySelector('.pub-preview');
      const image = frame?.querySelector('img');
      return frame && image?.naturalHeight > image?.naturalWidth
        && Math.abs(frame.getBoundingClientRect().height - image.getBoundingClientRect().height) < 2
        && getComputedStyle(image).objectFit === 'contain';
    });
    await page.screenshot({path:path.join(evidence,'depois-editor-com-carrossel.png'),animations:'disabled'});
    await dialog.getByRole('button',{name:'Cadastrar publicação'}).click();
    await dialog.waitFor({state:'hidden'});
    const card = page.locator('article').filter({hasText:'Criativo QA'});
    await card.waitFor();
    await card.getByRole('button',{name:/Ampliar criativo/}).click();
    await page.getByRole('button',{name:'Próxima mídia'}).click();
    await page.getByRole('status').getByText('2 / 2').waitFor();
    await page.keyboard.press('Escape');
    await card.getByRole('button',{name:'Editar',exact:true}).click();
    await dialog.getByLabel('Legenda',{exact:true}).fill('Mudança não salva');
    await page.keyboard.press('Escape');
    await dialog.getByText('Descartar as alterações desta publicação?').waitFor();
    await dialog.getByRole('button',{name:'Descartar',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
    await card.getByRole('button',{name:'Editar',exact:true}).click();
    await dialog.getByLabel('Legenda',{exact:true}).fill('Criativo QA editado');
    await dialog.getByRole('button',{name:'Salvar alterações',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
    await card.getByText('Criativo QA editado',{exact:true}).waitFor();
    await card.getByRole('button',{name:'Gerar link',exact:true}).click();
    await card.getByRole('button',{name:'Copiar link',exact:true}).waitFor();
    await card.locator('summary').click();
    const approvalUrl = await card.getByRole('link',{name:'Abrir link',exact:true}).getAttribute('href');
    assert(new URL(approvalUrl,base).origin === base);
    const approval = await context.newPage();
    await approval.goto(new URL(approvalUrl,base).href);
    const enlarge = approval.getByRole('button', { name: 'Ampliar mídia da publicação' });
    await enlarge.waitFor();
    assert.equal(await enlarge.locator('..').evaluate(node => getComputedStyle(node).cursor), 'pointer');
    await enlarge.focus();
    await enlarge.press('Enter');
    const lightbox = approval.getByRole('dialog', { name: 'Visualização da imagem em tamanho cheio' });
    await lightbox.waitFor();
    const closeLightbox = lightbox.getByRole('button', { name: 'Fechar visualização' });
    assert.equal(await closeLightbox.evaluate(node => node === document.activeElement && getComputedStyle(node).cursor === 'pointer'), true);
    await approval.keyboard.press('Escape');
    await lightbox.waitFor({ state: 'hidden' });
    assert.equal(await enlarge.evaluate(node => node === document.activeElement), true);
    await approval.getByRole('button',{name:'Aprovar Publicação',exact:true}).click();
    await approval.getByRole('heading',{name:'Post Aprovado!',exact:true}).waitFor();
    await approval.close();
    await page.reload();
    await card.getByText('Criativo QA editado',{exact:true}).waitFor();
    await card.locator('summary').click();
    await card.getByRole('button',{name:'Arquivar',exact:true}).click();
    await dialog.getByRole('button',{name:'Arquivar',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
    await page.getByRole('button',{name:/^Arquivadas/}).click();
    await card.getByRole('button',{name:'Restaurar',exact:true}).click();
    await card.waitFor({state:'hidden'});
    console.log('Fluxos sandbox de mídia, edição, aprovação, redes, grade/lista, filtros, arquivo, restauração e Escape verificados.');
   }
   await context.close();
  }
  console.log('Matriz de 20 capturas concluída.');
 } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
