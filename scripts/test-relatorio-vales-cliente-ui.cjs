// Relatório de vales por cliente: posição no formato da planilha, vales com a
// composição do pagamento e carteira de cheques/boletos com filtros.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const relatorio = {
  cliente: { id: 'c', nome: 'Cliente teste', documento: '123.456.789-00' },
  periodo: { inicio: '2026-12-01', fim: '2026-12-11' }, hoje: '2026-12-11',
  resumo: {
    valeAnterior: 8582.46,
    valesPeriodo: [
      { id: 'v2', numeroSequencial: 702, data: '2026-12-05', valor: 563.67, saldoAberto: 563.67 },
      { id: 'v3', numeroSequencial: 703, data: '2026-12-09', valor: 312.85, saldoAberto: 312.85 },
    ],
    totalVales: 9458.98, emitidoNoPeriodo: 876.52,
    aVencerCheques: 12400, aVencerBoletos: 6500, aVencerTerceiros: 3000, totalAVencer: 18900,
    vencidosSemCompensar: 500, recusados: 750, compensadosPeriodo: 1200,
    saldoSemCobertura: 9458.98, saldoVencido: 2000, cobertoATitulos: 19400,
  },
  vales: [
    { id: 'v1', numeroSequencial: 650, data: '2026-11-02', vencimento: '2026-12-02', valor: 4000, recebidoOutros: 500,
      emCheque: 2500, emBoleto: 1000, aCompensar: 3500, recusado: 0, saldoAberto: 0, situacao: 'quitado_a_compensar', diasAtraso: 0,
      titulos: [{ id: 't1', especie: 'cheque', deTerceiro: true, numero: '850222', titular: 'Fulano terceiro', vencimento: '2027-01-10', situacao: 'a_vencer', valorNoVale: 2500 },
        { id: 't2', especie: 'boleto', deTerceiro: false, numero: 'B-77', titular: 'Cliente teste', vencimento: '2026-12-01', situacao: 'vencido', valorNoVale: 1000 }] },
    { id: 'v2', numeroSequencial: 702, data: '2026-12-05', vencimento: '2026-11-30', valor: 563.67, recebidoOutros: 0,
      emCheque: 0, emBoleto: 0, aCompensar: 0, recusado: 750, saldoAberto: 563.67, situacao: 'vencido', diasAtraso: 11, titulos: [] },
  ],
  titulos: [
    { id: 't1', tipo: 'cheque_terceiro', especie: 'cheque', deTerceiro: true, titular: 'Fulano terceiro', documentoTitular: '111', banco: 'Itaú',
      numero: '850222', valor: 2500, vencimento: '2027-01-10', dataRecebimento: '2026-11-03', dataCompensacao: null, status: 'aguardando',
      situacao: 'a_vencer', motivo: '', diasParaVencer: 30, vales: [{ vendaId: 'v1', numeroSequencial: 650, valor: 2500 }], ordens: [{ ordemId: 'o1', numeroSequencial: 3 }] },
    { id: 't2', tipo: 'duplicata_emitente', especie: 'boleto', deTerceiro: false, titular: 'Cliente teste', documentoTitular: '222', banco: '',
      numero: 'B-77', valor: 1000, vencimento: '2026-12-01', dataRecebimento: '2026-11-03', dataCompensacao: null, status: 'aguardando',
      situacao: 'vencido', motivo: '', diasParaVencer: -10, vales: [{ vendaId: 'v1', numeroSequencial: 650, valor: 1000 }], ordens: [] },
    { id: 't3', tipo: 'cheque_emitente', especie: 'cheque', deTerceiro: false, titular: 'Cliente teste', documentoTitular: '222', banco: 'BB',
      numero: '000123', valor: 750, vencimento: '2026-11-20', dataRecebimento: '2026-11-01', dataCompensacao: null, status: 'recusado',
      situacao: 'recusado', motivo: 'Sem fundos', diasParaVencer: -21, vales: [{ vendaId: 'v2', numeroSequencial: 702, valor: 750 }], ordens: [] },
  ],
};

async function main() {
  const script = buildSync({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {RelatorioValesCliente} from './src/components/RelatorioValesCliente';
    createRoot(document.getElementById('root')).render(<div style={{padding:16}}><RelatorioValesCliente clienteId="c" dataInicio="2026-12-01" dataFim="2026-12-11" onAbrirVale={id => { window.valeAberto = id; }} /></div>);
  ` }, bundle: true, platform: 'browser', loader: { '.png': 'dataurl', '.css': 'empty' }, write: false }).outputFiles[0].text;
  const pastaCss = path.join(process.cwd(), 'dist', 'assets');
  const css = fs.existsSync(pastaCss) ? fs.readdirSync(pastaCss).filter(f => f.endsWith('.css')).map(f => fs.readFileSync(path.join(pastaCss, f), 'utf8')).join('\n') : '';
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.CHROME_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } });
    let consulta = '';
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.includes('/api/relatorios/vales-cliente')) { consulta = new URL(url).search; return route.fulfill({ contentType: 'application/json', body: JSON.stringify(relatorio) }); }
      return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    });
    await page.goto('http://relatorio-vales.test');
    if (css) await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: script });
    await page.getByTestId('relatorio-vales-cliente').waitFor();
    assert.match(consulta, /clienteId=c/);
    assert.match(consulta, /startDate=2026-12-01/);

    // Posição: mesmos números da planilha do cliente.
    const vales = page.getByTestId('posicao-vales');
    assert.match(await vales.innerText(), /Vale anterior[\s\S]*8\.582,46/i);
    assert.match(await vales.innerText(), /Total vales[\s\S]*9\.458,98/i);
    const titulos = page.getByTestId('posicao-titulos');
    assert.match(await titulos.innerText(), /Cheques[\s\S]*12\.400,00/i);
    assert.match(await titulos.innerText(), /Total a vencer[\s\S]*18\.900,00/i);

    // Vales: situação real e títulos ao expandir.
    const linha = page.getByTestId('relatorio-vale-linha-650');
    assert.match(await linha.innerText(), /Pago com títulos a compensar/i);
    await page.getByRole('button', { name: 'Ver títulos do vale 650' }).click();
    await page.getByText(/Cheque de terceiro nº 850222/i).waitFor();
    assert.match(await page.getByTestId('relatorio-vale-linha-702').innerText(), /em título recusado/i);
    await page.getByRole('button', { name: 'Abrir vale 650' }).click();
    assert.equal(await page.evaluate(() => window.valeAberto), 'v1');
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'relatorio-vales.png'), fullPage: true });

    // Cheques e boletos: padrão mostra só os ainda não compensados.
    await page.getByTestId('relatorio-vales-subaba-titulos').click();
    await page.getByTestId('relatorio-titulo-850222').waitFor();
    await page.getByTestId('relatorio-titulo-B-77').waitFor();
    assert.equal(await page.getByTestId('relatorio-titulo-000123').count(), 0);
    await page.getByTestId('titulos-filtro-situacao').selectOption('recusado');
    await page.getByTestId('relatorio-titulo-000123').waitFor();
    assert.match(await page.getByTestId('relatorio-titulo-000123').innerText(), /Sem fundos/i);
    await page.getByTestId('titulos-filtro-situacao').selectOption('');
    await page.getByTestId('titulos-filtro-origem').selectOption('terceiro');
    assert.equal(await page.locator('[data-testid^="relatorio-titulo-"]').count(), 1);
    await page.getByTestId('titulos-filtro-origem').selectOption('');
    await page.getByTestId('titulos-filtro-especie').selectOption('boleto');
    assert.equal(await page.locator('[data-testid^="relatorio-titulo-"]').count(), 1);
    await page.getByTestId('titulos-filtro-especie').selectOption('');
    assert.match(await page.getByTestId('relatorio-titulo-850222').innerText(), /Vale nº 650[\s\S]*Ordem nº 3/i);
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'relatorio-titulos.png'), fullPage: true });
    console.log('ok: relatório de vales por cliente');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
