// Clientes renomeados continuam ativos e na ordem alfabética; compras com data e custo coerentes.
// Base temporária vazia. Execute após npm run build.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'luciano-clientes-compras-'));
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const child = spawn(process.execPath, [path.resolve('dist/server.cjs')], {
    cwd: temp, env: { ...process.env, DATA_DIR: temp, PORT: String(port) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', data => { logs += data; });
  child.stderr.on('data', data => { logs += data; });
  let cookie = '';
  const base = `http://127.0.0.1:${port}/api`;
  async function request(method, url, body, expected) {
    const response = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    const data = await response.json();
    if (expected) assert.equal(response.status, expected, `${method} ${url}: ${JSON.stringify(data)}`);
    else assert.ok(response.ok, `${method} ${url}: ${response.status} ${JSON.stringify(data)}`);
    return data;
  }
  try {
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      try { await request('GET', '/health'); ready = true; } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
    }
    assert.ok(ready, logs);
    const pin = 'TesteClientes123';
    await request('POST', '/auth/configurar-gerente', { nome: 'Gerente teste', senha: pin });
    await request('POST', '/auth/login', { login: 'gerente', senha: pin });

    // Clientes
    for (const nome of ['ADRIANO', 'CREYTON', 'Camila', 'zeca']) await request('POST', '/clientes', { nome });
    const bruno = await request('POST', '/clientes', { nome: '  bruno   cap  ', isWhatsapp: 1 });
    assert.equal(bruno.nome, 'bruno cap');
    // Edição que não envia "ativo" nem "isWhatsapp" (outra tela, versão antiga) não pode inativar o cliente.
    const renomeado = await request('PUT', `/clientes/${bruno.id}`, { nome: 'BRUNO CAPOTARIA' });
    assert.equal(renomeado.ativo, 1);
    assert.equal(renomeado.isWhatsapp, 1);
    const inativo = await request('PUT', `/clientes/${bruno.id}`, { nome: 'BRUNO CAPOTARIA', ativo: 0 });
    assert.equal(inativo.ativo, 0);
    await request('PUT', `/clientes/${bruno.id}`, { nome: 'BRUNO CAPOTARIA', ativo: 1 });
    await request('PUT', '/clientes/cli_inexistente', { nome: 'X' }, 404);
    const nomes = (await request('GET', '/clientes')).map(c => c.nome);
    assert.deepEqual(nomes, ['ADRIANO', 'BRUNO CAPOTARIA', 'Camila', 'CREYTON', 'zeca']);

    // Compras
    const fornecedor = await request('POST', '/fornecedores', { nome: 'Curtume', referencia: 'CUR' });
    const produto = await request('POST', '/produtos', { nome: 'Couro', unidade: 'metro', precoVendaPadrao: 50, custoPadrao: 10 });
    // Fornecedor e material editados sem "ativo"/"isWhatsapp" mantêm os valores atuais.
    await request('PUT', `/fornecedores/${fornecedor.id}`, { nome: 'Curtume', referencia: 'CUR', isWhatsapp: 1 });
    const fornecedorRenomeado = await request('PUT', `/fornecedores/${fornecedor.id}`, { nome: 'CURTUME NOVO', referencia: 'CUR' });
    assert.equal(fornecedorRenomeado.ativo, 1);
    assert.equal(fornecedorRenomeado.isWhatsapp, 1);
    assert.equal((await request('PUT', `/fornecedores/${fornecedor.id}`, { nome: 'CURTUME NOVO', referencia: 'CUR', ativo: 0 })).ativo, 0);
    assert.equal((await request('PUT', `/fornecedores/${fornecedor.id}`, { nome: 'CURTUME NOVO', referencia: 'CUR', ativo: 1 })).ativo, 1);
    await request('PUT', '/fornecedores/for_inexistente', { nome: 'X', referencia: 'XX' }, 404);
    const produtoRenomeado = await request('PUT', `/produtos/${produto.id}`, { nome: 'Couro novo', unidade: 'metro', precoVendaPadrao: 50, custoPadrao: 10 });
    assert.equal(produtoRenomeado.ativo, 1);
    assert.equal((await request('PUT', `/produtos/${produto.id}`, { nome: 'Couro novo', unidade: 'metro', precoVendaPadrao: 50, custoPadrao: 10, ativo: 0 })).ativo, 0);
    assert.equal((await request('PUT', `/produtos/${produto.id}`, { nome: 'Couro', unidade: 'metro', precoVendaPadrao: 50, custoPadrao: 10, ativo: true })).ativo, 1);
    await request('PUT', '/produtos/prod_inexistente', { nome: 'X', unidade: 'metro', precoVendaPadrao: 1, custoPadrao: 1 }, 404);
    const item = custo => [{ produtoId: produto.id, quantidade: 2, unidade: 'metro', custoUnitario: custo }];
    const recente = await request('POST', '/compras', { fornecedorId: fornecedor.id, data: '2026-11-20', valorPago: 60, formaPagamento: 'pix', items: item(30) });
    assert.equal(recente.status, 'paga');
    // Compra lançada depois, mas com data anterior, não troca o custo pelo antigo.
    await request('POST', '/compras', { fornecedorId: fornecedor.id, data: '2026-10-01', valorPago: 40, formaPagamento: 'pix', items: item(20) });
    const catalogo = await request('GET', `/fornecedores/${fornecedor.id}/produtos?incluirInativos=1`);
    const vinculo = (Array.isArray(catalogo) ? catalogo : catalogo.items || []).find(p => p.produtoId === produto.id);
    assert.equal(Number(vinculo.custoFornecedor), 30);
    const produtos = await request('GET', '/produtos');
    assert.equal(Number(produtos.find(p => p.id === produto.id).custoPadrao), 30);

    await request('POST', '/compras', { fornecedorId: fornecedor.id, data: '2026-11-21', valorPago: 0, formaPagamento: 'vale', vencimento: '0026-12-20', items: item(30) }, 400);
    const vale = await request('POST', '/compras', { fornecedorId: fornecedor.id, data: '2026-11-21', valorPago: 0, formaPagamento: 'vale', vencimento: '2026-12-21', items: item(30) });
    await request('POST', `/compras/${vale.id}/pagamentos`, { valor: 10, formaPagamento: 'pix' }, 400);
    await request('POST', `/compras/${vale.id}/pagamentos`, { data: '2026-02-30', valor: 10, formaPagamento: 'pix' }, 400);
    await request('POST', `/compras/${vale.id}/pagamentos`, { data: '2026-12-01', valor: 10, formaPagamento: 'cheque_voador' }, 400);
    const pago = await request('POST', `/compras/${vale.id}/pagamentos`, { data: '2026-12-01', valor: 10, formaPagamento: 'PIX' }, 201);
    assert.equal(pago.pagamento.formaPagamento, 'pix');
    assert.equal(Number(pago.compra.saldoRestante), 50);
    // Edição com saldo pendente exige vencimento.
    await request('PUT', `/compras/${vale.id}`, { updatedAt: pago.compra.updatedAt, data: '2026-11-21', items: item(30) }, 400);
    await request('PUT', `/compras/${vale.id}`, { updatedAt: pago.compra.updatedAt, data: '2026-11-21', vencimento: '2026-12-28', items: item(30) });
    // Orçamentos de compra: vários abertos ao mesmo tempo, cancelar/reabrir/excluir e volta ao cancelar a compra.
    const itemOrc = [{ produtoId: produto.id, quantidade: 3, unidade: 'metro', custoEstimado: 25 }];
    const orcA = await request('POST', '/orcamentos-compra', { fornecedorId: fornecedor.id, titulo: 'Dezembro', data: '2026-12-01', desconto: 0, items: itemOrc }, 201);
    const orcB = await request('POST', '/orcamentos-compra', { fornecedorId: fornecedor.id, data: '2026-12-02', desconto: 0, items: itemOrc }, 201);
    assert.equal(orcA.titulo, 'Dezembro');
    let abertos = (await request('GET', `/orcamentos-compra?fornecedorId=${fornecedor.id}`)).filter(o => o.status === 'aberto');
    assert.equal(abertos.length, 2, 'dois orçamentos abertos');
    const editado = await request('POST', '/orcamentos-compra', { id: orcA.id, fornecedorId: fornecedor.id, titulo: 'Dezembro 2', data: '2026-12-01', desconto: 5, items: itemOrc });
    assert.equal(editado.titulo, 'Dezembro 2'); assert.equal(Number(editado.total), 70);
    await request('POST', `/orcamentos-compra/${orcB.id}/cancelar`);
    await request('POST', '/orcamentos-compra', { id: orcB.id, fornecedorId: fornecedor.id, data: '2026-12-02', desconto: 0, items: itemOrc }, 409);
    await request('DELETE', `/orcamentos-compra/${orcA.id}`, undefined, 409);
    assert.equal((await request('POST', `/orcamentos-compra/${orcB.id}/reabrir`)).status, 'aberto');
    await request('POST', `/orcamentos-compra/${orcB.id}/cancelar`);
    await request('DELETE', `/orcamentos-compra/${orcB.id}`);
    assert.ok(!(await request('GET', `/orcamentos-compra?fornecedorId=${fornecedor.id}`)).some(o => o.id === orcB.id));
    const compraOrc = await request('POST', '/compras', { fornecedorId: fornecedor.id, orcamentoCompraId: orcA.id, data: '2026-12-03', valorPago: 70, formaPagamento: 'pix', desconto: 5, items: item(25).map(i => ({ ...i, quantidade: 3 })) }, 201);
    assert.equal((await request('GET', `/orcamentos-compra?fornecedorId=${fornecedor.id}`)).find(o => o.id === orcA.id).status, 'convertido');
    await request('POST', `/compras/${compraOrc.id}/cancelar`);
    assert.equal((await request('GET', `/orcamentos-compra?fornecedorId=${fornecedor.id}`)).find(o => o.id === orcA.id).status, 'aberto', 'compra cancelada devolve o orçamento');
    console.log('OK: cliente, fornecedor e material editados continuam ativos; cliente renomeado na ordem alfabética; compras com custo pela data, vencimento e pagamento validados; vários orçamentos de compra com cancelar, reabrir e excluir.');
  } catch (error) { console.error(logs.slice(-3000)); throw error; }
  finally { child.kill(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
