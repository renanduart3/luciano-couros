import assert from 'node:assert/strict';
import { mediaDatas, diasEntre, prazoMedioComprovante } from '../src/lib/linhasComprovante.ts';
import { clienteCorrespondeBusca, compararNomes } from '../src/lib/buscaCliente.ts';

// Caso do recibo da ordem 22: dois vales de 28/10/2026 e seis pagamentos.
assert.equal(mediaDatas(['2026-10-28', '2026-10-28']), '2026-10-28');
const linhas = ['2026-11-27', '2026-12-27', '2027-01-27', '2026-12-05', '2027-01-05', '2027-02-05']
  .map(data => ({ data, valor: 10, situacao: 'A COMPENSAR' }));
const prazo = prazoMedioComprovante(['2026-10-28', '2026-10-28'], linhas);
assert.equal(prazo.mediaVales, '2026-10-28');
assert.equal(prazo.mediaPagamentos, '2027-01-01');
assert.equal(prazo.dias, 65);

// Recusado e linha zerada não entram; data inválida é ignorada.
const comRecusado = prazoMedioComprovante(['2026-01-01', 'x'], [
  { data: '2026-01-11', valor: 5, situacao: 'RECEBIDO' },
  { data: '2026-12-31', valor: 0, situacao: 'RECUSADO' },
]);
assert.deepEqual(comRecusado, { mediaVales: '2026-01-01', mediaPagamentos: '2026-01-11', dias: 10 });
assert.deepEqual(prazoMedioComprovante([], []), { mediaVales: null, mediaPagamentos: null, dias: null });
assert.equal(diasEntre('2026-03-10', '2026-03-01'), -9);
assert.equal(mediaDatas(['2024-02-28', '2024-03-01']), '2024-02-29');

// Busca de cliente: acento, maiúsculas, espaços e pontuação do documento.
const cliente = { nome: 'JOÃO  Capotaria', telefone: '(31) 98800-5778', documento: '123.456.789-00' };
for (const termo of ['joao', 'JOAO CAP', 'capotaria', '12345678900', '456.789', '988005778', '  joão ']) {
  assert.ok(clienteCorrespondeBusca(cliente, termo), termo);
}
assert.ok(!clienteCorrespondeBusca(cliente, 'maria'));
const nomes = ['bruno cap ceu azul', 'CREYTON', 'Ângela', 'ADRIANO', 'Camila'].sort(compararNomes);
assert.deepEqual(nomes, ['ADRIANO', 'Ângela', 'bruno cap ceu azul', 'Camila', 'CREYTON']);
console.log('OK: médias de datas do recibo, média dias, busca e ordem dos clientes.');
