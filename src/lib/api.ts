import {
  Planilha, PlanilhaResumo, Cliente, Fornecedor, FornecedorProduto, Produto, ProdutoHabitual, OrcamentoPadraoClienteItem, Venda, Orcamento, Pagamento, Compra, OrcamentoCompra, PagamentoCompra, DashboardStats, Config, SegurancaStatus, SystemInfo, CarteiraCliente, CarteiraResumo, UsuarioSistema, AuthStatus, OrdemCobranca, PagamentoGerenciavel, ChequeGerencial, TituloRecebimento, ComprovanteRecebimento, RelatorioValesCliente
} from "../types";

const API_BASE = "/api";

interface ProdutoPayload {
  nome: string;
  codigo?: string;
  unidade: string;
  precoVendaPadrao: number;
  custoPadrao: number;
  ativo: number;
  fornecedores?: Array<{
    fornecedorId: string;
    custoFornecedor: number;
    precoVendaFornecedor: number;
  }>;
}

export interface RelatorioConsumoMaterialLinha {
  clienteId: string;
  clienteCodigo: string;
  clienteNome: string;
  produtoId: string;
  produtoCodigo: string;
  produtoNome: string;
  unidade: string;
  totalQuantidade: number;
  totalVendas: number;
  mediaPorVenda: number;
  totalValor: number;
  primeiraCompra: string;
  ultimaCompra: string;
  fornecedorNome?: string | null;
  quantidadeFornecedores: number;
}

export interface RelatorioConsumoMateriais {
  items: RelatorioConsumoMaterialLinha[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  resumo: {
    materiaisDistintos: number;
    clientesCompradores: number;
    totalVendas: number;
    totalValor: number;
    primeiraCompra?: string | null;
    ultimaCompra?: string | null;
    valorPeriodoAnterior: number;
    variacaoValorPercentual?: number | null;
    periodoAnterior?: { inicio: string; fim: string } | null;
    totaisPorUnidade: Array<{ unidade: string; totalQuantidade: number; materiaisDistintos: number; clientesCompradores: number }>;
    lideresMateriais: Array<{ unidade: string; produtoId: string; produtoCodigo: string; produtoNome: string; totalQuantidade: number }>;
    lideresClientes: Array<{ unidade: string; clienteId: string; clienteCodigo: string; clienteNome: string; totalQuantidade: number }>;
  };
}

export async function handleResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new Error(
      response.ok
        ? "O servidor está desatualizado. Reinicie ou atualize o sistema e tente novamente."
        : "O servidor devolveu uma resposta inválida."
    );
  }

  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new CustomEvent("auth-expired"));
    const erro = Object.assign(new Error(data?.error || "Erro de rede ou servidor"), {
      status: response.status,
      code: data?.code,
      details: data?.details,
      requestId: data?.requestId || response.headers.get("x-request-id"),
    });
    console.error("[API] Requisição rejeitada", {
      url: response.url,
      status: response.status,
      code: data?.code || null,
      requestId: data?.requestId || response.headers.get("x-request-id"),
      details: data?.details || null,
      message: erro.message,
    });
    throw erro;
  }
  return data as T;
}

export const api = {
  getSystemInfo: () => fetch(`${API_BASE}/system/version`).then(r => handleResponse<SystemInfo>(r)),

  // AUTENTICAÇÃO LOCAL
  getAuthStatus: () => fetch(`${API_BASE}/auth/status`).then(r => handleResponse<AuthStatus>(r)),
  getUsuariosLogin: () => fetch(`${API_BASE}/auth/usuarios`).then(r => handleResponse<Array<Pick<UsuarioSistema, "id" | "nome" | "login" | "perfil">>>(r)),
  configurarGerenteInicial: (dados: { nome: string; senha: string }) => fetch(`${API_BASE}/auth/configurar-gerente`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados)
  }).then(r => handleResponse<{ success: boolean }>(r)),
  login: (login: string, senha: string) => fetch(`${API_BASE}/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login, senha })
  }).then(r => handleResponse<{ usuario: UsuarioSistema; expiraEm: string }>(r)),
  logout: () => fetch(`${API_BASE}/auth/logout`, { method: "POST" }).then(r => handleResponse<{ success: boolean }>(r)),
  getUsuarioAtual: () => fetch(`${API_BASE}/auth/me`).then(r => handleResponse<{ usuario: UsuarioSistema }>(r)),
  alterarSenhaAtual: (senhaAtual: string, novaSenha: string) => fetch(`${API_BASE}/auth/senha`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ senhaAtual, novaSenha })
  }).then(r => handleResponse<{ success: boolean; usuario: UsuarioSistema }>(r)),
  getUsuariosSistema: () => fetch(`${API_BASE}/usuarios`).then(r => handleResponse<UsuarioSistema[]>(r)),
  createUsuarioSistema: (dados: { nome: string; login: string; senha: string }) => fetch(`${API_BASE}/usuarios`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados)
  }).then(r => handleResponse<UsuarioSistema>(r)),
  updateUsuarioSistema: (id: string, dados: { nome?: string; login?: string; ativo?: boolean; novaSenha?: string }) => fetch(`${API_BASE}/usuarios/${id}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados)
  }).then(r => handleResponse<UsuarioSistema>(r)),
  deleteUsuarioSistema: (id: string) => fetch(`${API_BASE}/usuarios/${id}`, { method: "DELETE" }).then(r => handleResponse<{ success: boolean }>(r)),

  // CONFIGS
  getConfig: () => fetch(`${API_BASE}/config`).then(r => handleResponse<Record<string, string>>(r)),
  updateConfig: (updates: Record<string, string>) => 
    fetch(`${API_BASE}/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates)
    }).then(r => handleResponse<{ success: boolean; message: string }>(r)),

  getPlanilhas: () => fetch(API_BASE + '/planilhas').then(r => handleResponse<PlanilhaResumo[]>(r)),
  getPlanilha: (id: string) => fetch(API_BASE + '/planilhas/' + id).then(r => handleResponse<Planilha>(r)),
  createPlanilha: (nome: string) => fetch(API_BASE + '/planilhas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome }) }).then(r => handleResponse<Planilha>(r)),
  savePlanilha: (planilha: Planilha) => fetch(API_BASE + '/planilhas/' + planilha.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(planilha) }).then(r => handleResponse<Planilha>(r)),
  limparPlanilha: (id: string, versao: number, senha: string) => fetch(API_BASE + '/planilhas/' + id + '/limpar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ versao, senha }) }).then(r => handleResponse<Planilha>(r)),
  getContatosWhatsApp: () => fetch(API_BASE + '/automacao/contatos-whatsapp').then(r => handleResponse<{ conectado: boolean; contatos: { id: string; nome: string; numero: string }[] }>(r)),
  enviarImagemWhatsApp: (dados: { id: string; legenda: string; nome: string; imagem: string }) => fetch(API_BASE + '/automacao/enviar-imagem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados) }).then(r => handleResponse<{ ok: true }>(r)),
  excluirPlanilha:(id: string, versao: number, senha: string) => fetch(API_BASE + '/planilhas/' + id + '/excluir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ versao, senha }) }).then(r => handleResponse<{ success: boolean }>(r)),

  // SEGURANÇA LOCAL
  getSegurancaStatus: () =>
    fetch(`${API_BASE}/seguranca/status`).then(r => handleResponse<SegurancaStatus>(r)),
  verificarPinAdministrador: (pin: string, finalidade?: string, origem?: string) =>
    fetch(`${API_BASE}/seguranca/verificar-pin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin, finalidade, origem })
    }).then(r => handleResponse<{ valido: boolean; usuario: { id: string; nome: string } }>(r)),
  configurarPinAdministrador: (dados: { nome: string; pinAtual?: string; novoPin: string }) =>
    fetch(`${API_BASE}/seguranca/admin-pin`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dados)
    }).then(r => handleResponse<{ success: boolean; nome: string; senhaGerenteConfigurada: boolean }>(r)),
  configurarSenhaOperacao: (novaSenha: string) =>
    fetch(`${API_BASE}/seguranca/senha-operacao`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ novaSenha })
    }).then(r => handleResponse<{ success: boolean; pinConfigurado: boolean }>(r)),

  // DASHBOARD
  getDashboard: () => fetch(`${API_BASE}/dashboard`).then(r => handleResponse<DashboardStats>(r)),

  // CLIENTES
  getClientes: () => fetch(`${API_BASE}/clientes`).then(r => handleResponse<Cliente[]>(r)),
  getClientePorDocumento: (documento: string) => {
    const params = new URLSearchParams({ documento });
    return fetch(`${API_BASE}/clientes/por-documento?${params.toString()}`)
      .then(r => handleResponse<{ cliente: Pick<Cliente, "id" | "nome" | "documento"> | null }>(r));
  },
  createCliente: (cliente: Omit<Cliente, "id" | "createdAt" | "updatedAt">) => 
    fetch(`${API_BASE}/clientes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cliente)
    }).then(r => handleResponse<Cliente>(r)),
  updateCliente: (id: string, cliente: Partial<Cliente>) => 
    fetch(`${API_BASE}/clientes/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cliente)
    }).then(r => handleResponse<Cliente>(r)),
  deleteCliente: (id: string) => 
    fetch(`${API_BASE}/clientes/${id}`, { method: "DELETE" }).then(r => handleResponse<{ success: boolean }>(r)),
  getClienteHistorico: (id: string) => 
    fetch(`${API_BASE}/clientes/${id}/historico`).then(r => handleResponse<{
      cliente: Cliente;
      estatisticas: {
        totalComprado: number;
        totalPago: number;
        saldoPendente: number;
        lucroBruto: number;
      };
      produtosMaisComprados: Array<{ produtoId: string; descricao: string; totalValor: number }>;
      vendas: Venda[];
      pagamentos: Pagamento[];
      pagamentosPaginacao: { page: number; pageSize: number; totalItems: number; totalPages: number };
    }>(r)),
  getClientePagamentos: (id: string, page = 1, pageSize = 10) => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    return fetch(`${API_BASE}/clientes/${id}/historico/pagamentos?${params.toString()}`).then(r => handleResponse<{
      items: Pagamento[];
      page: number;
      pageSize: number;
      totalItems: number;
      totalPages: number;
    }>(r));
  },
  getClienteProdutosHabituais: (id: string) =>
    fetch(`${API_BASE}/clientes/${id}/produtos-habituais`).then(r => handleResponse<ProdutoHabitual[]>(r)),
  getClienteOrcamentoPadrao: (id: string) =>
    fetch(`${API_BASE}/clientes/${id}/orcamento-padrao`).then(r => handleResponse<OrcamentoPadraoClienteItem[]>(r)),
  getClienteOrcamentoVigente: (id: string) =>
    fetch(`${API_BASE}/clientes/${id}/orcamento-vigente`).then(r => handleResponse<Orcamento | null>(r)),
  updateClienteOrcamentoPadrao: (id: string, dados: {
    pin: string;
    items: Array<{ produtoId: string; quantidade: number; precoUnitario: number; faltante: boolean }>;
  }) => fetch(`${API_BASE}/clientes/${id}/orcamento-padrao`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dados)
  }).then(r => handleResponse<{ success: boolean }>(r)),
  updateClienteProdutoPreco: (clienteId: string, produtoId: string, preco: number, pin: string, origem = "cadastro_cliente", documentoId?: string, fornecedorId?: string | null) =>
    fetch(`${API_BASE}/clientes/${clienteId}/produtos/${produtoId}/preco`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preco, pin, origem, documentoId, fornecedorId })
    }).then(r => handleResponse<{ precoAutorizado: number; precoAnterior: number; autorizador: string }>(r)),
  removeClienteProduto: (clienteId: string, produtoId: string, pin: string, fornecedorId?: string | null) =>
    fetch(`${API_BASE}/clientes/${clienteId}/produtos/${produtoId}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin, fornecedorId })
    }).then(r => handleResponse<{ success: boolean }>(r)),
  getCarteiraCliente: (id: string) =>
    fetch(`${API_BASE}/clientes/${id}/carteira`).then(r => handleResponse<CarteiraCliente>(r)),
  getCarteiraResumo: (id: string) =>
    fetch(`${API_BASE}/clientes/${id}/carteira/resumo`).then(r => handleResponse<CarteiraResumo>(r)),
  createRecebimentoCliente: (clienteId: string, dados: {
    projecaoId?: string; projecaoRevisao?: string; pin?: string;
    valoresParcelasCartao?: number[];
    data: string;
    valorRecebido: number;
    bonusUtilizado?: number;
    formaPagamento: string;
    parcelasCartao?: number;
    observacao?: string;
    parcelaOrdemId?: string;
    ordemCobrancaId?: string;
    titulos?: TituloRecebimento[];
    dadosCheque?: {
      vencimento: string;
      cpfTitular: string;
      cpfTerceiro?: string;
      banco: string;
      numeroCheque: string;
    };
    alocacoes: Array<{ vendaId: string; valor: number }>;
  }) => fetch(`${API_BASE}/clientes/${clienteId}/carteira/recebimentos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dados)
  }).then(r => handleResponse<{
    success: boolean;
    ordemAtualizada?: OrdemCobranca;
    id: string;
    valorRecebido: number;
    valorAplicado: number;
    bonusUtilizado: number;
    bonusGerado: number;
    titulos: TituloRecebimento[];
  }>(r)),
  salvarRecebimentosLote: (clienteId: string, chave: string, pagamentos: Array<{ data: string; formaPagamento: string; valorRecebido: number; bonusUtilizado: number; descontoRecebimento?: number; bonusDispensado?: number; acrescimosDivida?: Array<{ vendaId: string; valor: number }>; alocacoes: Array<{ vendaId: string; valor: number }> }>) => fetch(`${API_BASE}/clientes/${clienteId}/carteira/recebimentos-lote`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chave, pagamentos }) }).then(r => handleResponse<{ recebimentos: Array<{ id: string }> }>(r)),
  cancelarRecebimentoCliente: (id: string, pin: string) =>
    fetch(`${API_BASE}/recebimentos-cliente/${id}/cancelar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin })
    }).then(r => handleResponse<{ success: boolean; message: string }>(r)),
  getRecebimentoGerenciavel: (recebimentoId: string) =>
    fetch(`${API_BASE}/recebimentos-cliente/${recebimentoId}/gerenciar`).then(r => handleResponse<PagamentoGerenciavel>(r)),
  updateRecebimentoCliente: (recebimentoId: string, dados: {
    revisao?: string;
    ordemCobrancaId?: string;
    valoresParcelasCartao?: number[];
    pin: string;
    status: PagamentoGerenciavel["statusPagamento"];
    data: string;
    valorRecebido: number;
    bonusUtilizado?: number;
    formaPagamento: string;
    parcelasCartao?: number;
    observacao?: string;
    motivoStatus?: string;
    dataCompensacao?: string;
    titulos?: TituloRecebimento[];
    dadosCheque?: {
      vencimento: string;
      cpfTitular: string;
      cpfTerceiro?: string;
      banco: string;
      numeroCheque: string;
    };
    alocacoes: Array<{ vendaId: string; valor: number }>;
    distribuicaoAutomatica?: boolean;
  }) => fetch(`${API_BASE}/recebimentos-cliente/${recebimentoId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dados)
  }).then(r => handleResponse<PagamentoGerenciavel>(r)),

  getReaberturaPagamento: (tipo: "vale" | "parcela" | "recebimento", id: string) =>
    fetch(`${API_BASE}/reabertura-pagamentos/${tipo}/${id}`).then(r => handleResponse<{
      revisao: string; titulo: string; totalFinanceiro: number; totalEstornado: number;
      variacaoBonus: number; quantidadePagamentos: number; compartilhado: boolean;
      vales: Array<{ numero: number; valor: number; saldoDepois: number; bonusRevertido: number }>;
      parcelas: Array<{ numero: number; ordemNumero: number }>;
    }>(r)),
  reabrirPagamento: (tipo: "vale" | "parcela" | "recebimento", id: string, dados: { pin: string; revisao: string; motivo: string }) =>
    fetch(`${API_BASE}/reabertura-pagamentos/${tipo}/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados) })
      .then(r => handleResponse<{ success: boolean; message: string }>(r)),

  getUltimoTituloCliente: (clienteId: string, tipo: string) =>
    fetch(`${API_BASE}/clientes/${clienteId}/titulos/ultimo?tipo=${encodeURIComponent(tipo)}`)
      .then(r => handleResponse<{ nomeTitular: string; documentoTitular: string }>(r)),
  getComprovanteRecebimento: (recebimentoId: string, vendaId?: string) =>
    fetch(`${API_BASE}/recebimentos-cliente/${recebimentoId}/comprovante${vendaId ? `?vendaId=${encodeURIComponent(vendaId)}` : ""}`)
      .then(r => handleResponse<ComprovanteRecebimento>(r)),
  updateTituloRecebimentoStatus: (id: string, dados: { pin: string; status: "aguardando" | "compensado" | "recusado"; dataCompensacao?: string; motivo?: string }) =>
    fetch(`${API_BASE}/recebimento-titulos/${id}/status`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados) })
      .then(r => handleResponse<{ success: boolean }>(r)),

  getCheques: () => fetch(`${API_BASE}/cheques`).then(r => handleResponse<ChequeGerencial[]>(r)),

  previaAcaoPagamentosOrdem: (id: string, acao: "estornar" | "excluir", itens: import("../types").ItemAcaoPagamentoOrdem[]) =>
    fetch(`${API_BASE}/ordens-cobranca/${id}/pagamentos/previa`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acao, itens }) })
      .then(r => handleResponse<{ revisao: string; totalFinanceiro: number; quantidade: number; vales: number[]; ordens: number[] }>(r)),
  acaoPagamentosOrdem: (id: string, dados: { acao: "estornar" | "excluir"; itens: import("../types").ItemAcaoPagamentoOrdem[]; revisao: string; pin: string }) =>
    fetch(`${API_BASE}/ordens-cobranca/${id}/pagamentos/acoes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados) })
      .then(r => handleResponse<OrdemCobranca>(r)),
  updateProjecaoOrdem: (id: string, projecaoId: string, dados: { pin: string; revisao: string; data: string; formaPagamento: string; valorRecebido: number; bonusUtilizado?: number; parcelasCartao?: number; valoresParcelasCartao?: number[]; titulos?: TituloRecebimento[] }) =>
    fetch(`${API_BASE}/ordens-cobranca/${id}/projecoes/${projecaoId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados) })
      .then(r => handleResponse<OrdemCobranca>(r)),
  getObservacaoPagamento: (tipo: 'vale' | 'ordem', id: string) => fetch(API_BASE + (tipo === 'vale' ? '/vales/' : '/ordens-cobranca/') + id + '/observacao-pagamento').then(r => handleResponse<{ observacaoPagamento?: string }>(r)),
  saveObservacaoPagamento: (tipo: 'vale' | 'ordem', id: string, texto: string, anterior: string) => fetch(API_BASE + (tipo === 'vale' ? '/vales/' : '/ordens-cobranca/') + id + '/observacao-pagamento', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto, anterior }) }).then(r => handleResponse<Venda | OrdemCobranca>(r)),
  saveAnotacaoVale: (id: string, texto: string, anterior: string) => fetch(API_BASE + '/vales/' + id + '/anotacao', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto, anterior }) }).then(r => handleResponse<Venda>(r)),
  saveAnotacaoOrdem: (id: string, texto: string, anterior: string) => fetch(API_BASE + '/ordens-cobranca/' + id + '/anotacao', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto, anterior }) }).then(r => handleResponse<OrdemCobranca>(r)),
  // ORDENS DE COBRANÇA
  getOrdensCobranca: (clienteId?: string) => {
    const params = new URLSearchParams();
    if (clienteId) params.set("clienteId", clienteId);
    return fetch(`${API_BASE}/ordens-cobranca${params.size ? `?${params.toString()}` : ""}`)
      .then(r => handleResponse<OrdemCobranca[]>(r));
  },
  createOrdemCobranca: (dados: {
    clienteId: string;
    dataEmissao: string;
    vendaIds: string[];
    observacao?: string;
    parcelas?: Array<{ vencimento: string; valor: number }>;
  }) => fetch(`${API_BASE}/ordens-cobranca`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dados)
  }).then(r => handleResponse<OrdemCobranca>(r)),
  updateOrdemCobrancaVales: (id: string, vendaIds: string[]) =>
    fetch(`${API_BASE}/ordens-cobranca/${id}/vales`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendaIds })
    }).then(r => handleResponse<OrdemCobranca>(r)),
  renegociarSaldoOrdem: (id: string, dados: { pin: string; updatedAt: string; parcelaId: string; saldoEsperado: number; formaPagamento?: string; parcelas: Array<{ vencimento: string; valor: number }> }) =>
    fetch(`${API_BASE}/ordens-cobranca/${id}/renegociar-saldo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados) }).then(r => handleResponse<OrdemCobranca>(r)),
  updateOrdemCobrancaParcelas: (id: string, updatedAt: string, parcelas: Array<{ id?: string; vencimento: string; valor: number }>) =>
    fetch(`${API_BASE}/ordens-cobranca/${id}/parcelas`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ updatedAt, parcelas })
    }).then(r => handleResponse<OrdemCobranca>(r)),
  previaCancelamentoOrdem: (id: string) =>
    fetch(`${API_BASE}/ordens-cobranca/${id}/cancelamento/previa`).then(r => handleResponse<{
      revisao: string; totalFinanceiro: number; totalEstornado: number; quantidadePagamentos: number;
      variacaoBonus: number; vales: Array<{ numero: number; valor: number }>; ordens: Array<{ numero: number; status: string }>;
    }>(r)),
  encerrarOrdemCobranca: (id: string, dados: { pin: string; status: "renegociada" | "cancelada"; motivo?: string; revisao?: string }) =>
    fetch(`${API_BASE}/ordens-cobranca/${id}/encerrar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dados)
    }).then(r => handleResponse<OrdemCobranca>(r)),
  previaReabrirFinalizacao: (tipo: 'ordem' | 'vale', id: string) =>
    fetch(`${API_BASE}/finalizacoes/${tipo}/${id}/reabertura`).then(r => handleResponse<{
      revisao: string; numero: number; vales: number[]; residual: { numero: number; valor: number } | null; bonusRestituido: number;
    }>(r)),
  reabrirFinalizacao: (tipo: 'ordem' | 'vale', id: string, dados: { pin: string; motivo: string; revisao: string }) =>
    fetch(`${API_BASE}/finalizacoes/${tipo}/${id}/reabertura`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados) }).then(r => handleResponse<{ success: boolean }>(r)),
  finalizarOrdemCobranca: (id: string, dados: { pin: string; destinoRestante: "novo_vale"; bonusFinal: number; motivo?: string }) =>
    fetch(`${API_BASE}/ordens-cobranca/${id}/finalizar`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados)
    }).then(r => handleResponse<{ ordem: OrdemCobranca; valeResidual: { id: string; numeroSequencial: number; valor: number } | null }>(r)),
  finalizarVale: (id: string, dados: { pin: string; destinoRestante: "novo_vale"; bonusFinal: number; motivo?: string }) =>
    fetch(`${API_BASE}/vendas/${id}/finalizar`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados)
    }).then(r => handleResponse<{ vale: Venda; valeResidual: { id: string; numeroSequencial: number; valor: number } | null }>(r)),

  // FORNECEDORES
  getFornecedores: () => fetch(`${API_BASE}/fornecedores`).then(r => handleResponse<Fornecedor[]>(r)),
  createFornecedor: (fornecedor: Omit<Fornecedor, "id" | "createdAt" | "updatedAt">) => 
    fetch(`${API_BASE}/fornecedores`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fornecedor)
    }).then(r => handleResponse<Fornecedor>(r)),
  updateFornecedor: (id: string, fornecedor: Partial<Fornecedor>) => 
    fetch(`${API_BASE}/fornecedores/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fornecedor)
    }).then(r => handleResponse<Fornecedor>(r)),
  deleteFornecedor: (id: string) => 
    fetch(`${API_BASE}/fornecedores/${id}`, { method: "DELETE" }).then(r => handleResponse<{ success: boolean }>(r)),
  getFornecedorProdutos: (id: string, somenteAtivos = false) =>
    fetch(`${API_BASE}/fornecedores/${encodeURIComponent(id)}/produtos${somenteAtivos ? "?somenteAtivos=1" : ""}`).then(r => handleResponse<FornecedorProduto[]>(r)),
  vincularFornecedorProduto: (fornecedorId: string, dados: {
    produtoId: string;
    custoFornecedor: number;
    precoVendaFornecedor: number;
    observacao?: string;
  }) =>
    fetch(`${API_BASE}/fornecedores/${fornecedorId}/produtos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dados)
    }).then(r => handleResponse<{ success: boolean }>(r)),
  atualizarFornecedorProduto: (fornecedorId: string, produtoId: string, dados: {
    custoFornecedor: number;
    precoVendaFornecedor: number;
    observacao?: string;
    pin: string;
  }) =>
    fetch(`${API_BASE}/fornecedores/${fornecedorId}/produtos/${produtoId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dados)
    }).then(r => handleResponse<{ success: boolean }>(r)),
  desvincularFornecedorProduto: (fornecedorId: string, produtoId: string) =>
    fetch(`${API_BASE}/fornecedores/${fornecedorId}/produtos/${produtoId}`, { method: "DELETE" })
      .then(r => handleResponse<{ success: boolean }>(r)),

  // PRODUTOS
  getProdutos: (somenteAtivos = false) => fetch(`${API_BASE}/produtos${somenteAtivos ? "?ativos=1" : ""}`).then(r => handleResponse<Produto[]>(r)),
  createProduto: (produto: ProdutoPayload) =>
    fetch(`${API_BASE}/produtos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(produto)
    }).then(r => handleResponse<Produto>(r)),
  updateProduto: (id: string, produto: ProdutoPayload) =>
    fetch(`${API_BASE}/produtos/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(produto)
    }).then(r => handleResponse<Produto>(r)),
  deleteProduto: (id: string, pin: string) =>
    fetch(`${API_BASE}/produtos/${id}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) }).then(r => handleResponse<{ success: boolean }>(r)),
  getProdutoFornecedores: (id: string) =>
    fetch(`${API_BASE}/produtos/${id}/fornecedores`).then(r => handleResponse<FornecedorProduto[]>(r)),

  // VENDAS
  getVendas: () => fetch(`${API_BASE}/vendas`).then(r => handleResponse<Venda[]>(r)),
  getVenda: (id: string) => fetch(`${API_BASE}/vendas/${id}`).then(r => handleResponse<Venda>(r)),
  getProximoNumeroVenda: () => fetch(`${API_BASE}/vendas/proximo-numero`).then(r => handleResponse<{ proximoNumero: number }>(r)),
  createVenda: (vendaData: {
    clienteId: string;
    data: string;
    descontoGeral: number;
    totalEsperado?: number;
    items: Array<{
      produtoId: string;
      itemOrigemId?: string | null;
      fornecedorId?: string | null;
      fornecedorReferencia?: string | null;
      descricao: string;
      quantidade: number;
      unidade: string;
      precoUnitario: number;
      desconto: number;
      faltante?: boolean;
    }>;
    valorPago: number;
    bonusUtilizado?: number;
    formaPagamento: string;
    parcelasCartao?: number;
    vencimento?: string;
    parcelas?: Array<{ vencimento: string; valor: number }>;
    observacoes?: string;
    instrumentoRecebimento?: {
      emitente: string;
      numeroDocumento: string;
      vencimento: string;
      cpfTitular?: string;
      cpfTerceiro?: string;
      banco?: string;
      observacao?: string;
    };
    autorizacaoPreco?: {
      pin: string;
    };
    orcamentoId?: string;
  }) => 
    fetch(`${API_BASE}/vendas`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(vendaData)
    }).then(r => handleResponse<Venda>(r)),
  cancelarVenda: (id: string, pin: string) =>
    fetch(`${API_BASE}/vendas/${id}/cancelar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin })
    }).then(r => handleResponse<{ success: boolean; message: string }>(r)),
  updateVale: (id: string, dados: { pin: string; observacoes?: string; parcelas: Array<{ vencimento: string; valor: number }> }) =>
    fetch(`${API_BASE}/vales/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dados)
    }).then(r => handleResponse<Venda>(r)),
  updateVenda: (id: string, dados: {
    totalEsperado?: number;
    pin: string;
    data: string;
    desconto: number;
    observacoes?: string;
    items: Array<{
      id: string;
      produtoId: string;
      itemOrigemId?: string | null;
      fornecedorId?: string | null;
      fornecedorReferencia?: string | null;
      quantidade: number;
      precoUnitario: number;
      desconto: number;
    }>;
  }) => fetch(`${API_BASE}/vendas/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dados)
  }).then(r => handleResponse<Venda>(r)),
  restaurarDocumento: (tipo: 'vale' | 'ordem', id: string, pin: string, motivo: string) => fetch(`${API_BASE}/${tipo === 'vale' ? 'vales' : 'ordens-cobranca'}/${id}/restaurar`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({pin,motivo}) }).then(r => handleResponse<{success:boolean}>(r)),
  cancelarVale: (id: string, pin: string, motivo?: string) =>
    fetch(`${API_BASE}/vales/${id}/cancelar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin, motivo })
    }).then(r => handleResponse<{ success: boolean; message: string }>(r)),
  createDevolucaoVenda: (id: string, dados: {
    data: string;
    observacoes?: string;
    pin: string;
    items: Array<{ itemVendaId: string; quantidade: number }>;
  }) => fetch(`${API_BASE}/vendas/${id}/devolucoes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dados)
  }).then(r => handleResponse<{
    success: boolean;
    id: string;
    valorCredito: number;
    abatimentoVale: number;
    bonusGerado: number;
    venda: Venda;
  }>(r)),

  // ORÇAMENTOS
  getOrcamentos: () => fetch(`${API_BASE}/orcamentos`).then(r => handleResponse<Orcamento[]>(r)),
  getOrcamentoAberto: () => fetch(`${API_BASE}/orcamentos/aberto`).then(r => handleResponse<Orcamento | null>(r)),
  getProximoNumeroOrcamento: () => fetch(`${API_BASE}/orcamentos/proximo-numero`).then(r => handleResponse<{ proximoNumero: number }>(r)),
  saveOrcamento: (orcamento: {
    id?: string;
    clienteId: string;
    data: string;
    validade?: string;
    desconto: number;
    observacoes?: string;
    autorizacaoPreco?: { pin: string };
    items: Array<{
      produtoId: string;
      fornecedorId?: string | null;
      fornecedorReferencia?: string | null;
      descricao: string;
      quantidade: number;
      unidade: string;
      precoUnitario: number;
      desconto: number;
    }>;
  }) => fetch(`${API_BASE}/orcamentos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(orcamento)
  }).then(r => handleResponse<Orcamento>(r)),
  cancelarOrcamento: (id: string) =>
    fetch(`${API_BASE}/orcamentos/${id}/cancelar`, { method: "POST" }).then(r => handleResponse<{ success: boolean }>(r)),
  deleteOrcamento: (id: string) =>
    fetch(`${API_BASE}/orcamentos/${id}`, { method: "DELETE" }).then(r => handleResponse<{ success: boolean }>(r)),

  // COMPRAS
  getCompras: (fornecedorId?: string) => fetch(`${API_BASE}/compras${fornecedorId ? `?fornecedorId=${encodeURIComponent(fornecedorId)}` : ""}`).then(r => handleResponse<Compra[]>(r)),
  getOrcamentosCompra: (fornecedorId?: string) => fetch(`${API_BASE}/orcamentos-compra${fornecedorId ? `?fornecedorId=${encodeURIComponent(fornecedorId)}` : ""}`).then(r => handleResponse<OrcamentoCompra[]>(r)),
  saveOrcamentoCompra: (dados: {
    id?: string;
    fornecedorId: string;
    titulo?: string;
    data: string;
    validade?: string;
    desconto: number;
    observacao?: string;
    items: Array<{ produtoId: string; quantidade: number; unidade: string; custoEstimado: number }>;
  }) => fetch(`${API_BASE}/orcamentos-compra`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dados)
  }).then(r => handleResponse<OrcamentoCompra>(r)),
  cancelarOrcamentoCompra: (id: string) =>
    fetch(`${API_BASE}/orcamentos-compra/${id}/cancelar`, { method: "POST" }).then(r => handleResponse<{ success: boolean }>(r)),
  reabrirOrcamentoCompra: (id: string) =>
    fetch(`${API_BASE}/orcamentos-compra/${id}/reabrir`, { method: "POST" }).then(r => handleResponse<OrcamentoCompra>(r)),
  excluirOrcamentoCompra: (id: string) =>
    fetch(`${API_BASE}/orcamentos-compra/${id}`, { method: "DELETE" }).then(r => handleResponse<{ success: boolean }>(r)),
  createCompra: (compraData: {
    fornecedorId: string;
    orcamentoCompraId?: string;
    data: string;
    desconto: number;
    valorPago: number;
    formaPagamento?: string;
    vencimento?: string;
    items: Array<{
      produtoId: string;
      quantidade: number;
      unidade: string;
      custoUnitario: number;
    }>;
    observacao?: string;
  }) => 
    fetch(`${API_BASE}/compras`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(compraData)
    }).then(r => handleResponse<Compra>(r)),
  updateCompra: (id: string, compraData: {
    updatedAt: string;
    data: string;
    desconto: number;
    /** Valor pago na entrada mais as baixas posteriores; ajusta o pagamento da entrada. */
    valorPago?: number;
    formaPagamento?: string;
    vencimento?: string;
    observacao?: string;
    items: Array<{ produtoId: string; quantidade: number; unidade: string; custoUnitario: number }>;
  }) => fetch(`${API_BASE}/compras/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(compraData)
  }).then(r => handleResponse<Compra>(r)),
  cancelarCompra: (id: string) => 
    fetch(`${API_BASE}/compras/${id}/cancelar`, { method: "POST" }).then(r => handleResponse<{ success: boolean; message: string }>(r)),
  createPagamentoCompra: (compraId: string, dados: { data: string; valor: number; formaPagamento: string; observacao?: string }) =>
    fetch(`${API_BASE}/compras/${compraId}/pagamentos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dados)
    }).then(r => handleResponse<{ pagamento: PagamentoCompra; compra: Compra }>(r)),
  pagarComprasLote: (dados: { fornecedorId: string; compraIds: string[]; pagamentos: Array<{ data: string; valor: number; formaPagamento: string; observacao?: string }> }) =>
    fetch(`${API_BASE}/compras/pagamentos-lote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dados)
    }).then(r => handleResponse<Compra[]>(r)),
  excluirPagamentoCompra: (compraId: string, pagamentoId: string) =>
    fetch(`${API_BASE}/compras/${encodeURIComponent(compraId)}/pagamentos/${encodeURIComponent(pagamentoId)}`, { method: "DELETE" })
      .then(r => handleResponse<Compra>(r)),

  // PAGAMENTOS
  getPagamentos: () => fetch(`${API_BASE}/pagamentos`).then(r => handleResponse<Pagamento[]>(r)),
  createPagamento: (pagamentoData: {
    clienteId: string;
    vendaId?: string | null;
    data: string;
    valor: number;
    formaPagamento: string;
    parcelasCartao?: number;
    observacao?: string;
  }) => 
    fetch(`${API_BASE}/pagamentos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pagamentoData)
    }).then(r => handleResponse<{ success: boolean; id: string }>(r)),
  cancelarPagamento: (id: string) => 
    fetch(`${API_BASE}/pagamentos/${id}/cancelar`, { method: "POST" }).then(r => handleResponse<{ success: boolean; message: string }>(r)),

  // RELATÓRIOS
  getRelatorios: (filters: {
    startDate?: string;
    endDate?: string;
    clienteId?: string;
    produtoId?: string;
    fornecedorId?: string;
    formaPagamento?: string;
    statusVenda?: string;
    valeStatus?: string;
    vencimentoInicio?: string;
    vencimentoFim?: string;
  }) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) params.append(k, v);
    });
    return fetch(`${API_BASE}/relatorios?${params.toString()}`).then(r => handleResponse<any>(r));
  },
  getRelatorioValesCliente: (filters: { clienteId: string; startDate?: string; endDate?: string }) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => { if (v) params.append(k, v); });
    return fetch(`${API_BASE}/relatorios/vales-cliente?${params.toString()}`).then(r => handleResponse<RelatorioValesCliente>(r));
  },
  getRelatorioConsumoMateriais: (filters: {
    startDate?: string;
    endDate?: string;
    clienteId?: string;
    produtoId?: string;
    unidade?: string;
    ordenacao?: string;
    page?: number;
    pageSize?: number;
    exportar?: boolean;
  }) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([chave, valor]) => {
      if (valor !== undefined && valor !== null && valor !== "" && valor !== false) {
        params.append(chave, valor === true ? "1" : String(valor));
      }
    });
    return fetch(`${API_BASE}/relatorios/materiais-clientes?${params.toString()}`).then(r => handleResponse<RelatorioConsumoMateriais>(r));
  },

  // BACKUPS
  getBackupStatus: () => fetch(`${API_BASE}/backups/status`).then(r => handleResponse<{ alert: boolean; failures: number; lastError: string | null; lastSuccess: string | null; nextRetry: string | null; cleanupError: string | null; localFolder: string; cloud: { enabled: boolean; failures: number; lastSuccess: string | null; lastError: string | null; nextRetry: string | null } }>(r)),
  selectBackupFolder: () => fetch(`${API_BASE}/backups/selecionar-pasta`, { method: "POST" }).then(r => handleResponse<{ folder: string | null }>(r)),
  getBackupSettings: () => fetch(`${API_BASE}/backups/config`).then(r => handleResponse<{ folder: string; time: string; localFolder: string; nativePickerAvailable: boolean }>(r)),
  saveBackupSettings: (settings: { folder: string; time: string }) => fetch(`${API_BASE}/backups/config`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings)
  }).then(r => handleResponse<{ folder: string; time: string; localFolder: string }>(r)),
  getBackups: () => fetch(`${API_BASE}/backups`).then(r => handleResponse<any[]>(r)),
  createBackup: () => fetch(`${API_BASE}/backups`, { method: "POST" }).then(r => handleResponse<{ success: boolean; filename: string; cloud: { enabled: boolean; lastError: string | null } }>(r)),
  restoreBackup: (filename: string) => 
    fetch(`${API_BASE}/backups/restaurar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename })
    }).then(r => handleResponse<{ success: boolean; message: string }>(r)),
  deleteBackup: (filename: string) => 
    fetch(`${API_BASE}/backups/${filename}`, { method: "DELETE" }).then(r => handleResponse<{ success: boolean }>(r))
};
