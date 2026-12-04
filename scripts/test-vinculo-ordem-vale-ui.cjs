// Vale preso a uma ordem: aviso visível em qualquer aba e comprovante da ordem dentro do vale.
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const titulo = (numero, vencimento, valor, status = 'aguardando') => ({ id: `t${numero}`, tipo: 'cheque_terceiro', nomeTitular: 'JOAO TESTE',
  documentoTitular: '1293919292929', numeroDocumento: String(numero), valor, vencimento, status });
const pagamento = { id: 'rec_1', recebimentoId: 'rec_1', clienteId: 'c1', clienteNome: 'CARLOS', data: '2026-11-04', valorRecebido: 135,
  valorAplicado: 135, valorAplicadoOrdem: 135, bonusUtilizado: 0, bonusGerado: 0, formaPagamento: 'cheque_terceiro', status: 'ativo',
  statusPagamento: 'aguardando', ordemCobrancaId: 'o22', titulos: [titulo(1136, '2026-11-27', 40, 'compensado'), titulo(44, '2026-12-27', 40), titulo(22, '2027-01-27', 55)],
  alocacoes: [], historico: [], createdAt: '2026-11-04T10:00:00Z', updatedAt: '2026-11-04T10:00:00Z' };
const ordem = { id: 'o22', numeroSequencial: 22, clienteId: 'c1', clienteNome: 'CARLOS EDUARDO LIMA', status: 'aberta', dataEmissao: '2026-11-04',
  totalOriginal: 1254.3, saldo: 1119.3, vales: [
    { id: 'ov1', vendaId: 'v190', numeroSequencial: 190, data: '2026-10-28', valorVinculado: 644.7, valorOriginalVale: 644.7, valorPago: 135, saldo: 509.7, saldoAtualVale: 509.7 },
    { id: 'ov2', vendaId: 'v191', numeroSequencial: 191, data: '2026-10-28', valorVinculado: 609.6, valorOriginalVale: 609.6, valorPago: 0, saldo: 609.6, saldoAtualVale: 609.6 },
  ], pagamentos: [pagamento], parcelas: [], eventos: [] };
const vale = { id: 'v190', clienteId: 'c1', clienteNome: 'CARLOS EDUARDO LIMA', numeroSequencial: 190, data: '2026-10-28', status: 'pendente',
  totalLiquido: 644.7, valorPago: 135, saldoRestante: 509.7, subtotal: 644.7, desconto: 0, items: [], titulos: [], alocacoes: [],
  recebimentos: [pagamento], createdAt: '2026-10-28', updatedAt: '2026-11-04' };

async function main() {
  const script = buildSync({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React from 'react'; import { createRoot } from 'react-dom/client';
      import { ValeDetalhesModal } from './src/components/ValeDetalhesModal';
      import { AuthProvider } from './src/auth/AuthContext';
      createRoot(document.getElementById('root')).render(<AuthProvider value={{ id: 'g', perfil: 'administrador' } as any}>
        <ValeDetalhesModal vale={window.__vale} onClose={() => {}} onUpdated={() => {}} /></AuthProvider>);` },
    bundle: true, platform: 'browser', loader: { '.png': 'dataurl' }, write: false,
  }).outputFiles[0].text;
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    const erros = [];
    page.on('pageerror', erro => erros.push(erro.message));
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.includes('/api/ordens-cobranca')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify([ordem]) });
      if (url.includes('/comprovante')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: 'rec_1', data: '2026-11-04',
        clienteNome: vale.clienteNome, formaPagamento: 'cheque_terceiro', valorRecebido: 135, valorAplicado: 135, titulos: [],
        vales: [{ vendaId: 'v190', numeroSequencial: 190, data: '2026-10-28', valorVale: 644.7, saldoAntes: 644.7, saldoDepois: 509.7 }],
        pagamentosVale: [{ ...pagamento, valorNoVale: 135 }] }) });
      if (url.includes('/api/')) return route.fulfill({ contentType: 'application/json', body: '{}' });
      return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    });
    await page.goto('http://vinculo.local');
    await page.evaluate(v => { window.__vale = v; }, vale);
    await page.addScriptTag({ content: script });
    // Sem a ordem informada por quem abriu, o vale descobre a ordem sozinho.
    const aviso = page.getByTestId('vinculo-ordem-vale');
    await aviso.waitFor();
    assert.match(await aviso.innerText(), /VINCULADO À ORDEM DE COBRANÇA #22/i);
    await page.getByRole('button', { name: 'Vale', exact: true }).click();
    assert.ok(await aviso.isVisible(), 'aviso continua visível em outra aba');
    await aviso.getByRole('button', { name: 'Ver comprovante' }).click();
    const recibo = page.locator('#comprovante-recebimento');
    await recibo.waitFor();
    const texto = await recibo.innerText();
    assert.match(texto, /ORDEM DE COBRANÇA Nº 22/);
    assert.match(texto, /#191/, 'recibo da ordem inclui os outros vales');
    assert.match(texto, /TOTAL VALES\s+MÉDIA 28\/10\/2026/);
    assert.match(texto, /TOTAL PAGAMENTOS\s+MÉDIA 27\/12\/2026/);
    assert.match(texto, /MÉDIA DIAS\s+60 dias/);
    await page.getByRole('button', { name: 'Ver só este vale' }).click();
    await page.locator('#comprovante-recebimento').getByText('VALE', { exact: true }).first().waitFor();
    assert.doesNotMatch(await page.locator('#comprovante-recebimento').innerText(), /ORDEM DE COBRANÇA Nº 22/);
    await page.getByRole('button', { name: 'Abrir ordem #22' }).click();
    await page.getByRole('heading', { name: 'Ordem #22' }).waitFor();
    assert.match(await page.getByTestId('aviso-vinculo-ordem').innerText(), /aqui na ordem/);
    assert.deepEqual(erros, []);
    console.log('OK: vínculo do vale com a ordem visível, comprovante da ordem no vale e médias de datas.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
