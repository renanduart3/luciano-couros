import { rotasAutomacao, executarAutomacao } from "./server/automacao.js";
import { whatsapp } from "./server/whatsapp.js";
import { ultimoPrecoDevolucao, itensElegiveisDevolucao, resolverLinhaDevolucao, devolvidoEmOutraVendaSql, ajustarCreditoLinhas, protegerCompraDevolvida } from "./server/devolucoesItens.js";
import { ajustarPlanilhasAoLimite, rotasPlanilhas } from "./server/planilhas.js";
import { anexarFinanceiroVales, pagamentosConfirmadosSql } from "./server/posicaoFinanceira.js";
import { totalItemVenda, totaisVenda, validarTotalEsperado } from "./src/lib/totaisVenda.js";
import { LIMITE_TITULOS_PAGAMENTO } from "./src/lib/pagamentos.js";
import { valorItemRelatorioSql } from "./server/valorItemRelatorio.js";
import { relatorioValesCliente } from "./server/relatorioValesCliente.js";
import express, { type NextFunction, type Request, type Response } from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { criarAcoesPagamentosOrdem } from "./server/acoesPagamentosOrdem.js";
import { criarGerenciadorReabertura } from "./server/reabertura.js";
import { criarReaberturaFinalizacao } from "./server/reabrirFinalizacao.js";
import { carregarOrigemSaldo, transferidoVale, transferidoOrdem, saldoVale } from "./server/origemSaldo.js";
import { compensarPagamentosProgramados, programacaoDoTitulo, dataFinanceiraValida, registrarMovimentacaoFinanceira } from "./server/programacaoPagamentos.js";
import { textoHistoricoOrdem } from "./server/historicoOrdem.js";
import { createServer as createViteServer } from "vite";
import { initDatabase, queryAll, queryOne, execute, runInTransaction, db, BACKUP_DIR, getActiveDbFile, isMockModeEnabled, rebuildClienteProdutosHabituais } from "./server/db.js";

import backupFiles from "./scripts/backup-files.cjs";
import backupScheduler from "./scripts/backup-scheduler.cjs";
import backupReplication from "./scripts/backup-replication.cjs";
import folderPicker from "./scripts/folder-picker.cjs";

// Initialize express app
const app = express();
const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === "production" || path.basename(process.argv[1] ?? "") === "server.cjs";
const PACKAGE_FILE = path.join(process.cwd(), "package.json");
const SYSTEM_VERSION = (() => {
  try {
    return String(JSON.parse(fs.readFileSync(PACKAGE_FILE, "utf8")).version || "0.0.0");
  } catch {
    return "0.0.0";
  }
})();
const SERVER_STARTED_AT = new Date().toISOString();

app.use('/api/planilhas', express.json({ limit: '20mb' }));
app.use('/api/automacao/enviar-imagem', express.json({ limit: '12mb' }));
app.use(express.json());

app.get("/pwa-icon.png", (_req, res) => {
  res.sendFile(path.join(process.cwd(), "src", "img", "logo.png"));
});

// Initialize SQLite database and tables
initDatabase();

type UsuarioAdministrador = {
  id: string;
  nome: string;
  login: string | null;
  perfil: string;
  ativo: number;
  deveTrocarSenha: number;
  pinHash: string | null;
  pinSalt: string | null;
  operacaoHash?: string | null;
  operacaoSalt?: string | null;
};

type UsuarioAutenticado = Pick<UsuarioAdministrador, "id" | "nome" | "login" | "perfil" | "deveTrocarSenha">;
type SessaoLocal = { usuario: UsuarioAutenticado; expiraEm: number };

const COOKIE_SESSAO = "luciano_sessao";
const DURACAO_SESSAO_MS = 16 * 60 * 60 * 1000;
const SENHA_RESET_LOCAL = "Altinopolis";
const sessoesLocais = new Map<string, SessaoLocal>();
const tentativasLogin = new Map<string, { quantidade: number; bloqueadoAte: number }>();

function getUsuarioAdministrador(): UsuarioAdministrador | undefined {
  return queryOne<UsuarioAdministrador>(
    `SELECT id, nome, login, perfil, ativo, deveTrocarSenha, pinHash, pinSalt, operacaoHash, operacaoSalt
     FROM usuarios
     WHERE perfil = 'administrador' AND ativo = 1
     ORDER BY createdAt ASC
     LIMIT 1`
  );
}

function getUsuarioPorId(id: string): UsuarioAdministrador | undefined {
  return queryOne<UsuarioAdministrador>(
    `SELECT id, nome, login, perfil, ativo, deveTrocarSenha, pinHash, pinSalt
     FROM usuarios WHERE id = ? AND ativo = 1`,
    [id]
  );
}

function gerarHashPin(pin: string, salt = crypto.randomBytes(16).toString("hex")) {
  return {
    salt,
    hash: crypto.scryptSync(pin, salt, 64).toString("hex")
  };
}

function conferirHash(senha: unknown, hash: string | null | undefined, salt: string | null | undefined) {
  if (!hash || !salt || typeof senha !== "string") return false;
  const informado = Buffer.from(gerarHashPin(senha, salt).hash, "hex");
  const esperado = Buffer.from(hash, "hex");
  return informado.length === esperado.length && crypto.timingSafeEqual(informado, esperado);
}

// Duas senhas diferentes:
// - senha de operação: liberada no dia a dia (preço, cancelamento, reabertura...). Pode ser digitada
//   por quem o gerente autorizar. Configurada em Configurações → Usuários e senha de operação.
// - senha do gerente: login administrativo (relatórios, custos, configurações). Configurada em
//   Configurações → Sistema, senha do gerente e backups. Recuperação pelo script em scripts/recuperacao.
function validarPinAdministrador(pin: unknown): UsuarioAdministrador | null {
  const administrador = getUsuarioAdministrador();
  return administrador && conferirHash(pin, administrador.operacaoHash, administrador.operacaoSalt) ? administrador : null;
}

function validarSenhaGerente(senha: unknown): UsuarioAdministrador | null {
  const administrador = getUsuarioAdministrador();
  return administrador && validarSenhaUsuario(administrador, senha) ? administrador : null;
}

// A senha operacional só vale no fluxo de vendas (preço na venda/orçamento, devolução, edição e
// cancelamento de venda). Qualquer outra autorização exige a senha administrativa (do gerente).
function validarSenhaAdministrativa(senha: unknown): UsuarioAdministrador | null {
  return validarSenhaGerente(senha);
}
const ORIGENS_PRECO_VENDA = new Set(["venda", "orcamento"]);
const FINALIDADES_SENHA_OPERACIONAL = new Set(["alterar_preco", "visualizar_analise_venda"]);

function validarSenhaUsuario(usuario: UsuarioAdministrador | undefined, senha: unknown) {
  return conferirHash(senha, usuario?.pinHash, usuario?.pinSalt);
}

const ERRO_SENHAS_IGUAIS = "A senha do gerente e a senha de operação precisam ser diferentes.";

function senhaValida(senha: unknown) {
  return typeof senha === "string" && senha.length >= 4 && senha.length <= 64;
}

function cookiesDaRequisicao(req: Request) {
  return String(req.headers.cookie || "").split(";").reduce<Record<string, string>>((cookies, parte) => {
    const separador = parte.indexOf("=");
    if (separador < 0) return cookies;
    const chave = parte.slice(0, separador).trim();
    const valor = parte.slice(separador + 1).trim();
    if (chave) cookies[chave] = decodeURIComponent(valor);
    return cookies;
  }, {});
}

function tokenSessao(req: Request) {
  return cookiesDaRequisicao(req)[COOKIE_SESSAO] || "";
}

function obterSessao(req: Request): SessaoLocal | null {
  const token = tokenSessao(req);
  const sessao = token ? sessoesLocais.get(token) : undefined;
  if (!sessao) return null;
  if (sessao.expiraEm <= Date.now()) {
    sessoesLocais.delete(token);
    return null;
  }
  return sessao;
}

function definirCookieSessao(res: Response, token: string) {
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_SESSAO}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(DURACAO_SESSAO_MS / 1000)}`
  );
}

function limparCookieSessao(res: Response) {
  res.setHeader("Set-Cookie", `${COOKIE_SESSAO}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
}

function criarSessao(usuario: UsuarioAdministrador, res: Response) {
  const token = crypto.randomBytes(32).toString("hex");
  const autenticado: UsuarioAutenticado = {
    id: usuario.id,
    nome: usuario.nome,
    login: usuario.login,
    perfil: usuario.perfil,
    deveTrocarSenha: Number(usuario.deveTrocarSenha || 0),
  };
  sessoesLocais.set(token, { usuario: autenticado, expiraEm: Date.now() + DURACAO_SESSAO_MS });
  definirCookieSessao(res, token);
  return autenticado;
}

function invalidarSessoesUsuario(usuarioId?: string) {
  for (const [token, sessao] of sessoesLocais) {
    if (!usuarioId || sessao.usuario.id === usuarioId) sessoesLocais.delete(token);
  }
}

function usuarioDaRequisicao(req: Request) {
  return obterSessao(req)?.usuario || null;
}

function exigirAutenticacao(req: Request, res: Response, next: NextFunction) {
  const sessao = obterSessao(req);
  if (!sessao) return res.status(401).json({ error: "Sessão expirada. Entre novamente no sistema." });
  const atual = getUsuarioPorId(sessao.usuario.id);
  if (!atual) {
    sessoesLocais.delete(tokenSessao(req));
    limparCookieSessao(res);
    return res.status(401).json({ error: "Este usuário não está mais ativo." });
  }
  sessao.usuario = {
    id: atual.id,
    nome: atual.nome,
    login: atual.login,
    perfil: atual.perfil,
    deveTrocarSenha: Number(atual.deveTrocarSenha || 0),
  };
  next();
}

function exigirGerente(req: Request, res: Response, next: NextFunction) {
  if (usuarioDaRequisicao(req)?.perfil !== "administrador") {
    return res.status(403).json({ error: "Esta operação é exclusiva do gerente." });
  }
  next();
}

function registrarAuditoria(
  usuarioId: string | null,
  acao: string,
  entidade: string,
  entidadeId: string | null,
  detalhes: Record<string, unknown> = {}
) {
  execute(
    `INSERT INTO auditoria (id, usuarioId, acao, entidade, entidadeId, detalhes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      "aud_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16),
      usuarioId,
      acao,
      entidade,
      entidadeId,
      JSON.stringify(detalhes)
    ]
  );
}

function erroHttp(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

function erroHttpDetalhado(message: string, statusCode: number, code: string, details: Record<string, unknown>) {
  return Object.assign(new Error(message), { statusCode, code, details });
}

function salvarPrecoAutorizadoCliente(
  clienteId: string,
  produtoId: string,
  preco: number,
  fornecedorId?: string | null
) {
  const produto = queryOne<{ unidade: string }>(
    "SELECT unidade FROM produtos WHERE id = ? AND deletedAt IS NULL AND ativo = 1",
    [produtoId]
  );
  if (!produto) throw erroHttp("Produto não encontrado ou inativo.", 404);

  if (fornecedorId) {
    const associacao = queryOne(
      `SELECT fp.fornecedorId
       FROM fornecedor_produtos fp
       JOIN fornecedores f ON f.id = fp.fornecedorId
       WHERE fp.produtoId = ? AND fp.fornecedorId = ? AND fp.ativo = 1
         AND f.ativo = 1 AND f.deletedAt IS NULL`,
      [produtoId, fornecedorId]
    );
    if (!associacao) throw erroHttp("Fornecedor não está associado a este produto.", 400);
    execute(
      `INSERT INTO cliente_produto_fornecedor_precos
         (clienteId, produtoId, fornecedorId, ultimoPreco, ultimaQuantidade, ultimaUnidade, vezesComprado, ultimaCompraEm, precoAutorizado, oculto)
       VALUES (?, ?, ?, ?, NULL, ?, 0, date('now', 'localtime'), ?, 0)
       ON CONFLICT(clienteId, produtoId, fornecedorId) DO UPDATE SET
         precoAutorizado = excluded.precoAutorizado,
         oculto = 0,
         updatedAt = CURRENT_TIMESTAMP`,
      [clienteId, produtoId, fornecedorId, preco, produto.unidade, preco]
    );
    return;
  }

  execute(
    `INSERT INTO cliente_produtos_habituais
       (clienteId, produtoId, ultimoPreco, ultimaQuantidade, ultimaUnidade, vezesComprado, ultimaCompraEm, precoAutorizado, oculto)
     VALUES (?, ?, ?, NULL, ?, 0, date('now', 'localtime'), ?, 0)
     ON CONFLICT(clienteId, produtoId) DO UPDATE SET
       precoAutorizado = excluded.precoAutorizado,
       oculto = 0,
       updatedAt = CURRENT_TIMESTAMP`,
    [clienteId, produtoId, preco, produto.unidade, preco]
  );
}

function resolverPrecoClienteProdutoFornecedor(
  clienteId: string,
  produto: { id: string; precoVendaPadrao: number; custoPadrao?: number },
  fornecedorId?: string | null
) {
  if (fornecedorId) {
    const associacao = queryOne<{
      fornecedorId: string;
      fornecedorReferencia: string | null;
      precoVendaFornecedor: number | null;
      custoFornecedor: number | null;
    }>(
      `SELECT fp.fornecedorId, f.referencia AS fornecedorReferencia,
              fp.precoVendaFornecedor, fp.custoFornecedor
       FROM fornecedor_produtos fp
       JOIN fornecedores f ON f.id = fp.fornecedorId
       WHERE fp.produtoId = ? AND fp.fornecedorId = ? AND fp.ativo = 1
         AND f.ativo = 1 AND f.deletedAt IS NULL`,
      [produto.id, fornecedorId]
    );
    if (!associacao) throw erroHttp("Fornecedor não está associado a este produto.", 400);
    const preferencia = queryOne<{ precoAutorizado: number | null; ultimoPreco: number | null }>(
      `SELECT precoAutorizado, ultimoPreco
       FROM cliente_produto_fornecedor_precos
       WHERE clienteId = ? AND produtoId = ? AND fornecedorId = ? AND oculto = 0`,
      [clienteId, produto.id, fornecedorId]
    );
    return {
      fornecedorId,
      fornecedorReferencia: associacao.fornecedorReferencia,
      precoMinimoSemPin: Number(
        preferencia?.precoAutorizado
        ?? preferencia?.ultimoPreco
        ?? associacao.precoVendaFornecedor
        ?? produto.precoVendaPadrao
        ?? 0
      ),
      custoUnitario: Number(associacao.custoFornecedor ?? produto.custoPadrao ?? 0),
    };
  }

  const preferencia = queryOne<{ precoAutorizado: number | null; ultimoPreco: number | null }>(
    `SELECT precoAutorizado, ultimoPreco
     FROM cliente_produtos_habituais
     WHERE clienteId = ? AND produtoId = ? AND oculto = 0`,
    [clienteId, produto.id]
  );
  return {
    fornecedorId: null,
    fornecedorReferencia: null,
    precoMinimoSemPin: Number(
      preferencia?.precoAutorizado
      ?? preferencia?.ultimoPreco
      ?? produto.precoVendaPadrao
      ?? 0
    ),
    custoUnitario: Number(produto.custoPadrao ?? 0),
  };
}

type ParcelaValeInformada = { vencimento: string; valor: number };

function normalizarParcelasVale(parcelas: unknown, totalEsperado: number): ParcelaValeInformada[] {
  if (!Array.isArray(parcelas) || parcelas.length === 0) {
    throw erroHttp("Informe o vencimento inicial do vale.", 400);
  }
  if (parcelas.length > 1) {
    throw erroHttp("O parcelamento deve ser criado em uma ordem de cobrança. O vale aceita somente o vencimento inicial.", 400);
  }
  const normalizadas = parcelas.map((item: any) => ({
    vencimento: String(item?.vencimento || ""),
    valor: Math.round(Number(item?.valor) * 100) / 100,
  }));
  for (const parcela of normalizadas) {
    if (!dataFinanceiraValida(parcela.vencimento) || !Number.isFinite(parcela.valor) || parcela.valor <= 0) {
      throw erroHttp("Todas as parcelas precisam de uma data e um valor maior que zero.", 400);
    }
  }
  normalizadas.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const soma = Math.round(normalizadas.reduce((total, parcela) => total + parcela.valor, 0) * 100) / 100;
  if (Math.abs(soma - totalEsperado) > 0.01) {
    throw erroHttp(`A soma das parcelas deve ser ${totalEsperado.toFixed(2).replace(".", ",")}.`, 400);
  }
  return normalizadas;
}

function inserirParcelasVale(vendaId: string, parcelas: ParcelaValeInformada[]) {
  execute("UPDATE vale_parcelas SET deletedAt = CURRENT_TIMESTAMP, updatedAt = CURRENT_TIMESTAMP WHERE vendaId = ? AND deletedAt IS NULL", [vendaId]);
  parcelas.forEach((parcela, index) => {
    execute(
      `INSERT INTO vale_parcelas (id, vendaId, numero, vencimento, valor, valorPago, saldo, status)
       VALUES (?, ?, ?, ?, ?, 0, ?, 'pendente')`,
      [
        "vpar_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16),
        vendaId,
        index + 1,
        parcela.vencimento,
        parcela.valor,
        parcela.valor
      ]
    );
  });
}

function recalcularParcelasVale(vendaId: string) {
  const venda = queryOne<{ valorPago: number; status: string }>("SELECT valorPago, status FROM vendas WHERE id = ?", [vendaId]);
  if (!venda) return;
  const parcelas = queryAll<any>(
    "SELECT * FROM vale_parcelas WHERE vendaId = ? AND deletedAt IS NULL ORDER BY vencimento ASC, numero ASC",
    [vendaId]
  );
  let pagoDisponivel = Math.max(0, Number(venda.valorPago || 0));
  let transferidoDisponivel = transferidoVale(vendaId);
  for (const parcela of parcelas) {
    const valor = Number(parcela.valor);
    const pago = Math.round(Math.min(valor, pagoDisponivel) * 100) / 100;
    const transferido = Math.min(Math.max(0, valor - pago), transferidoDisponivel);
    transferidoDisponivel -= transferido;
    const saldo = Math.round(Math.max(0, valor - pago - transferido) * 100) / 100;
    pagoDisponivel = Math.max(0, pagoDisponivel - pago);
    execute(
      `UPDATE vale_parcelas
       SET valorPago = ?, saldo = ?, status = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [pago, saldo, venda.status === "cancelada" ? "cancelada" : saldo <= 0.005 ? "paga" : "pendente", parcela.id]
    );
  }
}

function reduzirParcelasValePorDevolucao(vendaId: string, valorCredito: number) {
  const parcelas = queryAll<any>(
    "SELECT * FROM vale_parcelas WHERE vendaId = ? AND deletedAt IS NULL ORDER BY vencimento DESC, numero DESC",
    [vendaId]
  );
  let restante = Math.round(Math.max(0, valorCredito) * 100) / 100;

  for (const parcela of parcelas) {
    if (restante <= 0.005) break;
    const valorAtual = Number(parcela.valor);
    const reducao = Math.round(Math.min(valorAtual, restante) * 100) / 100;
    const novoValor = Math.round(Math.max(0, valorAtual - reducao) * 100) / 100;
    restante = Math.round(Math.max(0, restante - reducao) * 100) / 100;

    if (novoValor <= 0.005) {
      execute(
        "UPDATE vale_parcelas SET deletedAt = CURRENT_TIMESTAMP, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
        [parcela.id]
      );
    } else {
      execute(
        "UPDATE vale_parcelas SET valor = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
        [novoValor, parcela.id]
      );
    }
  }

  const ativas = queryAll<any>(
    "SELECT id, vencimento FROM vale_parcelas WHERE vendaId = ? AND deletedAt IS NULL ORDER BY vencimento ASC, numero ASC",
    [vendaId]
  );
  ativas.forEach((parcela, index) => {
    execute("UPDATE vale_parcelas SET numero = ? WHERE id = ?", [index + 1, parcela.id]);
  });
  return ativas[0]?.vencimento || null;
}

// --- BACKUP & RESTORATION UTILITIES ---
let backupBusy = false;
let restoringBackup = false;
app.use("/api", (_req, res, next) => {
  if (restoringBackup) return res.status(503).json({ error: "Restauracao em andamento. Aguarde o reinicio do sistema." });
  next();
});
function getBackupSettings() {
  const configured = queryOne<{ valor: string }>("SELECT valor FROM configuracoes WHERE chave = 'backup_pasta'")?.valor || "";
  // Legacy settings pointing at the default local folder do not enable a second destination.
  const folder = configured && path.resolve(configured) !== path.resolve(BACKUP_DIR) ? configured : "";
  const time = queryOne<{ valor: string }>("SELECT valor FROM configuracoes WHERE chave = 'backup_horario'")?.valor || "18:00";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Horario de backup invalido.");
  return { folder, time, localFolder: BACKUP_DIR };
}
function validateBackupFolder(folder: string) {
  if (!path.isAbsolute(folder)) throw new Error("Informe o caminho absoluto da pasta no computador do servidor.");
  const resolvedFolder = fs.existsSync(folder) ? fs.realpathSync(folder) : path.resolve(folder);
  const localFolder = fs.existsSync(BACKUP_DIR) ? fs.realpathSync(BACKUP_DIR) : path.resolve(BACKUP_DIR);
  for (const [parent, child] of [[localFolder, resolvedFolder], [resolvedFolder, localFolder]]) {
    const relative = path.relative(parent, child);
    if (!relative || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative))) {
      throw new Error("Escolha uma pasta do Drive separada da pasta de backups locais.");
    }
  }
  const projectRelative = path.relative(fs.realpathSync(process.cwd()), resolvedFolder);
  if (!projectRelative || (projectRelative !== ".." && !projectRelative.startsWith(".." + path.sep) && !path.isAbsolute(projectRelative))) throw new Error("Escolha uma pasta de backups fora da instalacao do sistema.");
  const relative = path.relative(resolvedFolder, fs.realpathSync(path.dirname(getActiveDbFile())));
  if (!relative || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative))) {
    throw new Error("Escolha uma pasta separada dos bancos ativos.");
  }
}
function backupDirectory() {
  return BACKUP_DIR;
}
function cloudBackupDirectory() {
  const { folder } = getBackupSettings();
  if (!folder) return "";
  validateBackupFolder(folder);
  if (!fs.statSync(folder).isDirectory()) throw new Error("Pasta do Drive indisponivel.");
  return folder;
}
function backupSource(filename: string) {
  if (fs.existsSync(path.join(backupDirectory(), path.basename(filename)))) return backupFiles.safeBackupPath(backupDirectory(), filename);
  const cloud = cloudBackupDirectory();
  if (!cloud) throw new Error("Backup nao encontrado.");
  return backupFiles.safeBackupPath(cloud, filename);
}
function getBackupState(): any {
  const raw = queryOne<{ valor: string }>("SELECT valor FROM configuracoes WHERE chave = 'backup_estado'")?.valor;
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}
function saveBackupState(state: any) {
  execute("INSERT INTO configuracoes (chave, valor) VALUES ('backup_estado', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor", [JSON.stringify(state)]);
}
function initializeBackupStrategy() {
  const state = getBackupState();
  if (state.strategy === "local-and-drive-v1") return;
  // Old success/slot may describe a file saved only in Drive. Establish a local copy now.
  saveBackupState({ strategy: "local-and-drive-v1", failures: 0, nextRetry: 0,
    cloud: getBackupSettings().folder && state.lastSuccess ? { lastSuccess: state.lastSuccess } : {} });
}
function backupStatus() {
  const state = getBackupState();
  const settings = getBackupSettings();
  const cloud = settings.folder ? state.cloud || {} : {};
  return { ...settings, failures: state.failures || 0,
    alert: (state.failures || 0) >= 3 || Boolean(state.cleanupError) || Boolean(cloud.lastError),
    lastSuccess: state.lastSuccess || null, lastError: state.lastError || null,
    cleanupError: state.cleanupError || null,
    nextRetry: state.nextRetry ? new Date(state.nextRetry).toISOString() : null,
    cloud: { enabled: Boolean(settings.folder), failures: cloud.failures || 0,
      lastSuccess: cloud.lastSuccess || null, lastError: cloud.lastError || null,
      nextRetry: cloud.nextRetry ? new Date(cloud.nextRetry).toISOString() : null } };
}
function pruneLocalBackups() {
  let cleanupError = "";
  try { backupFiles.pruneBackups(backupDirectory(), 7); }
  catch (error: any) { cleanupError = error.message; console.error("Falha na limpeza local:", error); }
  const state = getBackupState();
  if ((state.cleanupError || "") !== cleanupError) saveBackupState({ ...state, cleanupError });
}
function copyBackupsToCloud(force = false) {
  if (!getBackupSettings().folder) return;
  const state = getBackupState();
  const cloud = state.cloud || {};
  const now = new Date();
  let progress = cloud;
  if (!force && cloud.nextRetry && now.getTime() < cloud.nextRetry) return;
  try {
    const folder = cloudBackupDirectory();
    const errors: string[] = [];
    try { backupFiles.pruneBackups(folder, 7, now); } catch (error: any) { errors.push(error.message); }
    let copied = false;
    for (const name of backupReplication.recentSnapshots(backupDirectory(), now, isMockModeEnabled() ? "mock" : "live").reverse()) {
      try { copied = backupReplication.copySnapshot(backupDirectory(), folder, name) || copied; }
      catch (error: any) { errors.push(`${name}: ${error.message}`); }
    }
    if (copied) progress = { ...cloud, lastSuccess: now.toISOString() };
    if (errors.length) throw new Error(errors.join('; '));
    const next = { ...progress, failures: 0, lastError: "", nextRetry: 0 };
    if (JSON.stringify(next) !== JSON.stringify(cloud)) saveBackupState({ ...getBackupState(), cloud: next });
  } catch (error) {
    saveBackupState({ ...getBackupState(), cloud: backupScheduler.failed(progress, now, error) });
    console.error("Falha na copia para a pasta do Drive:", error);
  }
}
async function createBackupFile(type: "manual" | "auto" = "manual"): Promise<string> {
  if (backupBusy || restoringBackup) throw new Error("Ja existe uma operacao de backup em andamento.");
  initializeBackupStrategy();
  backupBusy = true;
  try {
    const filename = await backupFiles.createSnapshot(db, backupDirectory(), type, isMockModeEnabled() ? "mock" : "live");
    if (type === "manual") saveBackupState(backupScheduler.succeeded(getBackupState(), new Date()));
    pruneLocalBackups();
    copyBackupsToCloud(true);
    return filename;
  } catch (error) {
    if (type === "manual") saveBackupState(backupScheduler.failed(getBackupState(), new Date(), error));
    throw error;
  } finally { backupBusy = false; }
}
let autoBackupRunning = false;
async function runAutoBackup() {
  if (backupBusy || restoringBackup || autoBackupRunning) return;
  autoBackupRunning = true;
  try {
    initializeBackupStrategy();
    const now = new Date();
    pruneLocalBackups();
    copyBackupsToCloud();
    const state = getBackupState();
    if (state.nextRetry && now.getTime() < state.nextRetry) return;
    const { time } = getBackupSettings();
    if (!backupScheduler.pending(state, now, time)) return;
    const due = backupScheduler.dueSlot(now, time);
    const folder = backupDirectory();
    fs.mkdirSync(folder, { recursive: true });
    const mode = isMockModeEnabled() ? "mock" : "live";
    // Reconcile a completed file after a crash between publication and saving state.
    const alreadyCompleted = fs.readdirSync(folder).some(name => {
      const info = backupFiles.backupInfo(name);
      if (!info || info.type !== "auto" || info.mode !== mode || info.date < due || info.date > now) return false;
      try { backupFiles.checkDatabase(backupFiles.safeBackupPath(folder, name)); return true; } catch { return false; }
    });
    if (!alreadyCompleted) await createBackupFile("auto");
    saveBackupState(backupScheduler.succeeded(getBackupState(), new Date(), backupScheduler.slotKey(due)));
  } catch (error) {
    saveBackupState(backupScheduler.failed(getBackupState(), new Date(), error));
    console.error("Falha na rotina de backup:", error);
  } finally { autoBackupRunning = false; }
}
// One catch-up snapshot covers missed days. No queue of redundant historical copies.
void runAutoBackup();
setInterval(() => void runAutoBackup(), 60 * 1000);

// --- API ROUTES ---

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    version: SYSTEM_VERSION,
    startedAt: SERVER_STARTED_AT,
    capabilities: { valeParcelas: true }
  });
});

app.get("/api/system/version", (_req, res) => {
  res.json({
    version: SYSTEM_VERSION,
    startedAt: SERVER_STARTED_AT,
    environment: IS_PRODUCTION ? "production" : "development",
    capabilities: { valeParcelas: true }
  });
});

function origemEhServidor(req: Request) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip || req.socket.remoteAddress || "");
}

const FORMAS_PAGAMENTO_CLIENTE = new Set([
  "avista_dinheiro",
  "avista_debito",
  "cartao_credito",
  "cheque_emitente",
  "cheque_terceiro",
  "duplicata_emitente",
  "duplicata_terceiro",
  "bonus",
  "pix",
]);

const TIPOS_TITULO_PAGAMENTO = new Set([
  "cheque_emitente", "cheque_terceiro", "duplicata_emitente", "duplicata_terceiro"
]);
const LIMITE_TITULOS_RECEBIMENTO = LIMITE_TITULOS_PAGAMENTO;

function ehTituloPagamento(formaPagamento: string) {
  return TIPOS_TITULO_PAGAMENTO.has(formaPagamento);
}

function ehTituloTerceiro(formaPagamento: string) {
  return formaPagamento === "cheque_terceiro" || formaPagamento === "duplicata_terceiro";
}

function normalizarTitulosPagamento(formaPagamento: string, entrada: unknown, legado: any, cliente: any, valorRecebido: number, limiteTitulos = LIMITE_TITULOS_RECEBIMENTO) {
  if (!ehTituloPagamento(formaPagamento)) return [];
  const recebidos = Array.isArray(entrada) && entrada.length > 0 ? entrada : legado ? [{
    nomeTitular: cliente?.nome,
    documentoTitular: ehTituloTerceiro(formaPagamento) ? legado.cpfTerceiro : legado.cpfTitular,
    valor: valorRecebido,
    vencimento: legado.vencimento,
    numeroDocumento: legado.numeroCheque,
  }] : [];
  if (recebidos.length === 0) throw erroHttp("Adicione pelo menos um cheque ou boleto ao pagamento.", 400);
  if (recebidos.length > limiteTitulos) throw erroHttp(`Um pagamento aceita no máximo ${limiteTitulos} cheques ou boletos.`, 400);
  const titulos = recebidos.map((item: any, indice: number) => {
    const nomeTitular = String(item?.nomeTitular || (!ehTituloTerceiro(formaPagamento) ? cliente?.nome : "") || "").trim().slice(0, 160);
    const documentoTitular = String(item?.documentoTitular || (!ehTituloTerceiro(formaPagamento) ? cliente?.documento : "") || "").trim().slice(0, 30);
    const valor = Math.round(Number(item?.valor || 0) * 100) / 100;
    const vencimento = String(item?.vencimento || "");
    const numeroDocumento = String(item?.numeroDocumento || "").trim().slice(0, 60);
    const observacao = String(item?.observacao || "").trim().slice(0, 300);
    if (!nomeTitular || !documentoTitular || (!Number.isFinite(valor) || valor <= 0) || !dataFinanceiraValida(vencimento) || !numeroDocumento) {
      const documento = formaPagamento.startsWith("duplicata") ? "boleto" : "cheque";
      throw erroHttp(`Preencha nome, CPF/CNPJ, valor, vencimento e número do ${documento} na linha ${indice + 1}.`, 400);
    }
    const statusTitulo = ["aguardando", "compensado", "recusado"].includes(String(item?.status || "")) ? String(item.status) : undefined;
    const valorOriginal = Number(item?.valorOriginal ?? valor);
    if (!Number.isFinite(valorOriginal) || valorOriginal <= 0) throw erroHttp('Valor original do título inválido.', 400);
    return { id: typeof item?.id === "string" ? item.id : undefined, tipo: formaPagamento, banco: String(item?.banco || "").slice(0,60), telefone: String(item?.telefone || "").slice(0,30), nomeTitular, documentoTitular, valor, valorOriginal, vencimento, numeroDocumento, observacao, status: statusTitulo, dataCompensacao: item?.dataCompensacao };
  });
  const totalTitulos = Math.round(titulos.reduce((total, titulo) => total + (titulo.status === "recusado" ? 0 : titulo.valor), 0) * 100) / 100;
  if (Math.abs(totalTitulos - valorRecebido) > 0.005) {
    throw erroHttp(`A soma dos cheques/boletos deve ser igual ao valor recebido: R$ ${valorRecebido.toFixed(2).replace(".", ",")}.`, 400);
  }
  return titulos;
}

function inserirTitulosRecebimento(recebimentoId: string, clienteId: string, titulos: any[], status = "aguardando", dataCompensacao?: string | null, motivoStatus?: string | null) {
  for (const titulo of titulos) {
    const statusSolicitado = status === "recusado" ? "recusado" : (titulo.status || status);
    const statusTitulo = statusSolicitado;
    const anterior = titulo.id ? queryOne<any>("SELECT * FROM recebimento_titulos WHERE id = ? AND recebimentoId = ?", [titulo.id, recebimentoId]) : undefined;
    const programado = titulo.programacaoSuspensa ? 0 : programacaoDoTitulo({ ...titulo, status: statusTitulo }, anterior);
    const compensacaoTitulo = statusTitulo === "compensado"
      ? (titulo.dataCompensacao || dataCompensacao || dataHojeLocal())
      : null;
    execute(
    `INSERT INTO recebimento_titulos
       (id, recebimentoId, clienteId, tipo, nomeTitular, documentoTitular, valor,
        vencimento, numeroDocumento, status, dataCompensacao, motivoStatus, observacao, valorOriginal, compensacaoAutomatica, banco, telefone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ["rtit_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), recebimentoId, clienteId,
      titulo.tipo, titulo.nomeTitular, titulo.documentoTitular, titulo.valor,
      titulo.vencimento, titulo.numeroDocumento, statusTitulo, compensacaoTitulo, motivoStatus || null, titulo.observacao || null, titulo.valorOriginal ?? titulo.valor, programado, titulo.banco || null, titulo.telefone || null]
    );
  }
}

function listarTitulosRecebimento(recebimentoId: string, incluirExcluidos = false) {
  return queryAll<any>(
    `SELECT id, tipo, nomeTitular, documentoTitular, valor, valorOriginal, vencimento, numeroDocumento,
            status, dataCompensacao, motivoStatus, observacao, compensacaoAutomatica, banco, telefone, createdAt, updatedAt
     FROM recebimento_titulos WHERE recebimentoId = ? ${incluirExcluidos ? "" : "AND deletedAt IS NULL"}
     ORDER BY createdAt ASC, rowid ASC`,
    [recebimentoId]
  ).map((titulo) => ({ ...titulo, valor: Number(titulo.valor) }));
}

function dataHojeLocal() {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const valor = (tipo: string) => partes.find((parte) => parte.type === tipo)?.value || "";
  return `${valor("year")}-${valor("month")}-${valor("day")}`;
}

function ehDataIsoValida(valor: unknown) {
  return dataFinanceiraValida(String(valor || ""));
}

// Títulos vencidos continuam aguardando até confirmação explícita do usuário.

// Compatibilidade temporária com o instrumento único criado diretamente na
// venda. Novos recebimentos de vales e ordens usam recebimento_titulos.
function validarDadosCheque(formaPagamento: string, entrada: any) {
  if (formaPagamento !== "cheque_emitente" && formaPagamento !== "cheque_terceiro") return null;
  const dados = {
    vencimento: String(entrada?.vencimento || ""),
    cpfTitular: String(entrada?.cpfTitular || "").trim(),
    cpfTerceiro: String(entrada?.cpfTerceiro || "").trim(),
    banco: "",
    numeroCheque: String(entrada?.numeroCheque || "").trim(),
  };
  if (!dataFinanceiraValida(dados.vencimento) || !dados.cpfTitular || !dados.numeroCheque) {
    throw erroHttp("Informe vencimento, CPF/CNPJ do titular e número do cheque.", 400);
  }
  if (formaPagamento === "cheque_terceiro" && !dados.cpfTerceiro) {
    throw erroHttp("Informe o CPF/CNPJ do terceiro responsável pelo cheque.", 400);
  }
  return dados;
}

function normalizarParcelasCartao(formaPagamento: string, valor: unknown) {
  if (formaPagamento !== "cartao_credito") return null;
  const parcelas = Number(valor ?? 1);
  if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > 12) {
    throw erroHttp("Informe o parcelamento do cartão de crédito entre 1x e 12x.", 400);
  }
  return parcelas;
}

function validarValoresCredito(forma: string, quantidade: number | null, total: number, entrada: unknown) {
  if (forma !== 'cartao_credito' || entrada === undefined) return null;
  if (!Array.isArray(entrada) || entrada.length !== quantidade || entrada.some(v => !Number.isFinite(Number(v)) || Number(v) <= 0)) throw erroHttp('Informe o valor de cada parcela do crédito (até 12).', 400);
  const valores = entrada.map(v => Math.round(Number(v) * 100) / 100);
  if (valores.reduce((s, v) => s + Math.round(v * 100), 0) !== Math.round(total * 100)) throw erroHttp('A soma das parcelas do crédito deve corresponder ao pagamento.', 400);
  return JSON.stringify(valores);
}

function recalcularOrdemCobranca(ordemId: string) {
  const ordem = queryOne<any>("SELECT * FROM ordens_cobranca WHERE id = ? AND deletedAt IS NULL", [ordemId]);
  if (!ordem) return;

  const vinculos = queryAll<any>("SELECT * FROM ordem_cobranca_vales WHERE ordemId = ? AND removidoAt IS NULL", [ordemId]);
  for (const vinculo of vinculos) {
    const recebido = queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(valor), 0) AS total
       FROM ordem_cobranca_recebimentos
       WHERE ordemId = ? AND vendaId = ? AND deletedAt IS NULL`,
      [ordemId, vinculo.vendaId]
    );
    const valorPago = Math.round(Math.min(Number(vinculo.valorVinculado), Number(recebido?.total || 0)) * 100) / 100;
    const saldo = Math.round(Math.max(0, Number(vinculo.valorVinculado) - valorPago - transferidoOrdem(ordemId, vinculo.vendaId)) * 100) / 100;
    execute(
      `UPDATE ordem_cobranca_vales
       SET valorPago = ?, saldo = ?, ativo = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [valorPago, saldo, ordem.status === "aberta" && saldo > 0.005 ? 1 : 0, vinculo.id]
    );
  }

  const parcelas = queryAll<any>("SELECT * FROM ordem_cobranca_parcelas WHERE ordemId = ? AND deletedAt IS NULL", [ordemId]);
  let transferidoParcelas = transferidoOrdem(ordemId);
  for (const parcela of parcelas) {
    const recebido = queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(valor), 0) AS total
       FROM ordem_cobranca_parcela_recebimentos
       WHERE parcelaId = ? AND deletedAt IS NULL`,
      [parcela.id]
    );
    const valorPago = Math.round(Math.min(Number(parcela.valor), Number(recebido?.total || 0)) * 100) / 100;
    const transferido = Math.min(transferidoParcelas, Math.max(0, Number(parcela.valor) - Number(parcela.valorRenegociado || 0) - valorPago));
    transferidoParcelas -= transferido;
    const saldo = Math.round(Math.max(0, Number(parcela.valor) - Number(parcela.valorRenegociado || 0) - valorPago - transferido) * 100) / 100;
    execute(
      `UPDATE ordem_cobranca_parcelas
       SET valorPago = ?, saldo = ?, status = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [valorPago, saldo, ordem.status === "cancelada" || ordem.status === "renegociada" ? ordem.status : saldo <= 0.005 ? Number(parcela.valorRenegociado || 0) > 0 ? "renegociada" : "paga" : "pendente", parcela.id]
    );
  }

  const totalPagoRow = queryOne<{ total: number }>(
    "SELECT COALESCE(SUM(valor), 0) AS total FROM ordem_cobranca_recebimentos WHERE ordemId = ? AND deletedAt IS NULL",
    [ordemId]
  );
  const totalPago = Math.round(Math.min(Number(ordem.totalOriginal), Number(totalPagoRow?.total || 0)) * 100) / 100;
  const saldoCalculado = Math.round(Math.max(0, Number(ordem.totalOriginal) - totalPago - transferidoOrdem(ordemId)) * 100) / 100;
  const saldo = ordem.finalizadoAt ? 0 : saldoCalculado;
  const aguardando = queryOne<any>(`SELECT 1 FROM recebimento_titulos t
    JOIN recebimentos_cliente r ON r.id = t.recebimentoId AND r.deletedAt IS NULL AND r.status = 'ativo'
    WHERE t.deletedAt IS NULL AND t.status = 'aguardando' AND EXISTS (
      SELECT 1 FROM ordem_cobranca_recebimentos o WHERE o.ordemId = ? AND o.recebimentoId = r.id AND o.deletedAt IS NULL) LIMIT 1`, [ordemId]);
  const status = ordem.finalizadoAt ? "quitada" : ordem.status === "cancelada" || ordem.status === "renegociada"
    ? ordem.status
    : saldo <= 0.005 && !aguardando ? "quitada" : "aberta";
  execute(
    "UPDATE ordens_cobranca SET valorPago = ?, saldo = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
    [totalPago, saldo, status, ordemId]
  );
  execute(
    "UPDATE ordem_cobranca_vales SET ativo = CASE WHEN ? = 'aberta' AND saldo > 0.005 THEN 1 ELSE 0 END, updatedAt = CURRENT_TIMESTAMP WHERE ordemId = ? AND removidoAt IS NULL",
    [status, ordemId]
  );
}

function aplicarRecebimentoEmOrdens(recebimentoId: string, alocacoes: Array<{ vendaId: string; valor: number }>, parcelaPreferidaId?: string) {
  const totaisPorOrdem = new Map<string, number>();
  for (const alocacao of alocacoes) {
    const vinculo = queryOne<any>(
      `SELECT ocv.*, oc.status
       FROM ordem_cobranca_vales ocv
       JOIN ordens_cobranca oc ON oc.id = ocv.ordemId
       WHERE ocv.vendaId = ? AND ocv.ativo = 1 AND oc.status = 'aberta' AND oc.deletedAt IS NULL`,
      [alocacao.vendaId]
    );
    if (!vinculo) continue;
    const aplicado = Math.round(Math.min(Number(alocacao.valor), Number(vinculo.saldo)) * 100) / 100;
    if (aplicado <= 0.005) continue;
    execute(
      `INSERT INTO ordem_cobranca_recebimentos (id, ordemId, recebimentoId, vendaId, valor)
       VALUES (?, ?, ?, ?, ?)`,
      ["ocr_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), vinculo.ordemId, recebimentoId, alocacao.vendaId, aplicado]
    );
    totaisPorOrdem.set(vinculo.ordemId, Math.round(((totaisPorOrdem.get(vinculo.ordemId) || 0) + aplicado) * 100) / 100);
  }

  for (const [ordemId, total] of totaisPorOrdem) {
    if (queryOne<any>('SELECT ordemCobrancaId FROM recebimentos_cliente WHERE id = ?', [recebimentoId])?.ordemCobrancaId) { recalcularOrdemCobranca(ordemId); continue; }
    let restante = total;
    const parcelas = queryAll<any>(
      `SELECT * FROM ordem_cobranca_parcelas
       WHERE ordemId = ? AND deletedAt IS NULL AND saldo > 0.005
       ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, vencimento ASC, numero ASC`,
      [ordemId, parcelaPreferidaId || ""]
    );
    for (const parcela of parcelas) {
      if (restante <= 0.005) break;
      const aplicado = Math.round(Math.min(restante, Number(parcela.saldo)) * 100) / 100;
      execute(
        `INSERT INTO ordem_cobranca_parcela_recebimentos (id, ordemId, parcelaId, recebimentoId, valor)
         VALUES (?, ?, ?, ?, ?)`,
        ["ocpr_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), ordemId, parcela.id, recebimentoId, aplicado]
      );
      restante = Math.round(Math.max(0, restante - aplicado) * 100) / 100;
    }
    recalcularOrdemCobranca(ordemId);
  }
}

function validarPagamentoOrdem(clienteId: string, ordemId: string, alocacoes: Array<{ vendaId: string; valor: number }>, valor: number, restaurado = 0) {
  const ordem = queryOne<any>("SELECT * FROM ordens_cobranca WHERE id = ? AND clienteId = ? AND deletedAt IS NULL AND status IN ('aberta', 'quitada')", [ordemId, clienteId]);
  if (!ordem) throw erroHttp('Ordem não encontrada ou encerrada. Atualize a tela.', 409);
  const saldo = Math.round((Number(ordem.saldo) + restaurado) * 100) / 100;
  const total = Math.round(alocacoes.reduce((s, a) => s + a.valor, 0) * 100) / 100;
  if (!Number.isFinite(valor) || Math.abs(total - Math.min(valor, saldo)) > 0.005) throw erroHttp('O saldo da ordem mudou. Atualize antes de registrar o pagamento.', 409);
  for (const a of alocacoes) {
    if (!queryOne<any>('SELECT id FROM ordem_cobranca_vales WHERE ordemId = ? AND vendaId = ? AND removidoAt IS NULL', [ordemId, a.vendaId])) throw erroHttp('Um dos vales não pertence à ordem selecionada.', 409);
  }
}

function validarPagamentoExclusivoParcela(
  clienteId: string,
  parcelaId: string,
  alocacoes: Array<{ vendaId: string; valor: number }>,
  valorPagamento: number,
  saldoAdicionalParcela = 0,
  permitirOrdemQuitada = false
) {
  const parcela = queryOne<any>(
    `SELECT ocp.id, ocp.numero, ocp.saldo, ocp.ordemId, oc.numeroSequencial, oc.status
     FROM ordem_cobranca_parcelas ocp
     JOIN ordens_cobranca oc ON oc.id = ocp.ordemId
     WHERE ocp.id = ? AND ocp.deletedAt IS NULL AND oc.clienteId = ? AND oc.deletedAt IS NULL`,
    [parcelaId, clienteId]
  );
  if (!parcela || (parcela.status !== "aberta" && !(permitirOrdemQuitada && parcela.status === "quitada"))) {
    throw erroHttp("A parcela selecionada não pertence a uma ordem aberta deste cliente.", 409);
  }

  const saldoDisponivel = Math.round((Number(parcela.saldo || 0) + Number(saldoAdicionalParcela || 0)) * 100) / 100;
  if (alocacoes.reduce((s, a) => s + Number(a.valor), 0) > saldoDisponivel + 0.005) {
    throw erroHttp(
      `O pagamento ultrapassa o saldo da parcela ${parcela.numero}: R$ ${saldoDisponivel.toFixed(2).replace(".", ",")}.`,
      409
    );
  }

  const totalAlocado = Math.round(alocacoes.reduce((total, item) => total + Number(item.valor || 0), 0) * 100) / 100;
  if (Math.abs(totalAlocado - Math.min(valorPagamento, saldoDisponivel)) > 0.005) {
    throw erroHttp("Aplique o pagamento até o saldo da parcela; somente o excedente pode gerar bônus.", 400);
  }

  for (const alocacao of alocacoes) {
    const vinculo = queryOne<any>(
      `SELECT ocv.id
       FROM ordem_cobranca_vales ocv
       WHERE ocv.ordemId = ? AND ocv.vendaId = ? AND ocv.removidoAt IS NULL`,
      [parcela.ordemId, alocacao.vendaId]
    );
    if (!vinculo) {
      throw erroHttp("Um dos vales informados não pertence à ordem da parcela selecionada.", 409);
    }
  }
  return parcela;
}

function estornarRecebimentoEmOrdens(recebimentoId: string) {
  const ordens = queryAll<{ ordemId: string }>(
    `SELECT ordemId FROM ordem_cobranca_recebimentos WHERE recebimentoId = ? AND deletedAt IS NULL
     UNION SELECT ordemId FROM ordem_cobranca_parcela_recebimentos WHERE recebimentoId = ? AND deletedAt IS NULL
     UNION SELECT ordemCobrancaId AS ordemId FROM recebimentos_cliente WHERE id = ? AND ordemCobrancaId IS NOT NULL`,
    [recebimentoId, recebimentoId, recebimentoId]
  );
  const agora = new Date().toISOString();
  execute("UPDATE ordem_cobranca_recebimentos SET deletedAt = ? WHERE recebimentoId = ? AND deletedAt IS NULL", [agora, recebimentoId]);
  execute("UPDATE ordem_cobranca_parcela_recebimentos SET deletedAt = ? WHERE recebimentoId = ? AND deletedAt IS NULL", [agora, recebimentoId]);
  for (const ordem of ordens) recalcularOrdemCobranca(ordem.ordemId);
}

function exigirDocumentoNaoFinalizado(tipo: 'ordem' | 'vale', id: string) {
  const tabela = tipo === 'ordem' ? 'ordens_cobranca' : 'vendas';
  if (queryOne(`SELECT id FROM ${tabela} WHERE id=? AND finalizadoAt IS NOT NULL AND deletedAt IS NULL`, [id])) {
    throw erroHttp('Reabra o documento com a senha de operação antes de alterar seus valores ou pagamentos.', 409);
  }
}

function exigirRecebimentoNaoFinalizado(id: string) {
  const finalizado = queryOne(`SELECT v.id FROM vendas v JOIN recebimento_alocacoes a ON a.vendaId=v.id
    WHERE a.recebimentoId=? AND v.finalizadoAt IS NOT NULL AND v.deletedAt IS NULL
      AND (a.deletedAt IS NULL OR EXISTS (SELECT 1 FROM recebimentos_cliente r WHERE r.id=a.recebimentoId AND r.status='recusado'))
    UNION SELECT o.id FROM ordens_cobranca o WHERE o.finalizadoAt IS NOT NULL AND o.deletedAt IS NULL AND
      (EXISTS (SELECT 1 FROM recebimentos_cliente r WHERE r.id=? AND r.ordemCobrancaId=o.id)
       OR EXISTS (SELECT 1 FROM ordem_cobranca_recebimentos r WHERE r.recebimentoId=? AND r.ordemId=o.id AND r.deletedAt IS NULL)
       OR EXISTS (SELECT 1 FROM ordem_cobranca_parcela_recebimentos r WHERE r.recebimentoId=? AND r.ordemId=o.id AND r.deletedAt IS NULL))`, [id, id, id, id]);
  if (finalizado) throw erroHttp('Reabra a ordem ou o vale finalizado com a senha de operação antes de alterar este pagamento.', 409);
}

app.get("/api/auth/status", (req, res) => {
  try {
    const gerente = getUsuarioAdministrador();
    res.json({
      configuracaoInicialPendente: !gerente?.pinHash,
      configuracaoPermitida: origemEhServidor(req),
      sessaoAtiva: Boolean(obterSessao(req)),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/auth/usuarios", (_req, res) => {
  try {
    res.json(queryAll(
      `SELECT id, nome, login, perfil FROM usuarios
       WHERE ativo = 1 AND pinHash IS NOT NULL
       ORDER BY CASE WHEN perfil = 'administrador' THEN 0 ELSE 1 END, nome`
    ));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/auth/configurar-gerente", (req, res) => {
  try {
    if (!origemEhServidor(req)) {
      return res.status(403).json({ error: "A configuração inicial deve ser feita no computador servidor." });
    }
    const gerente = getUsuarioAdministrador();
    if (!gerente || gerente.pinHash) {
      return res.status(409).json({ error: "O acesso do gerente já foi configurado." });
    }
    const nome = String(req.body?.nome || "Gerente").trim();
    const senha = req.body?.senha;
    if (!nome || !senhaValida(senha)) {
      return res.status(400).json({ error: "Informe o nome e uma senha de 4 a 64 caracteres." });
    }
    const protegida = gerarHashPin(String(senha));
    execute(
      `UPDATE usuarios SET nome = ?, login = 'gerente', pinHash = ?, pinSalt = ?,
       deveTrocarSenha = 0, ativo = 1, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
      [nome, protegida.hash, protegida.salt, gerente.id]
    );
    registrarAuditoria(gerente.id, "acesso_gerente_configurado", "usuario", gerente.id, { origem: req.ip || null });
    res.status(201).json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/auth/login", (req, res) => {
  try {
    const login = String(req.body?.login || "").trim().toLowerCase();
    const senha = req.body?.senha;
    const chaveTentativa = `${req.ip || "local"}::${login}`;
    const tentativa = tentativasLogin.get(chaveTentativa);
    if (tentativa?.bloqueadoAte && tentativa.bloqueadoAte > Date.now()) {
      return res.status(429).json({ error: "Muitas tentativas. Aguarde 5 minutos e tente novamente." });
    }
    const usuario = queryOne<UsuarioAdministrador>(
      `SELECT id, nome, login, perfil, ativo, deveTrocarSenha, pinHash, pinSalt
       FROM usuarios WHERE LOWER(login) = ? AND ativo = 1`,
      [login]
    );
    if (!validarSenhaUsuario(usuario, senha)) {
      const quantidade = Number(tentativa?.quantidade || 0) + 1;
      tentativasLogin.set(chaveTentativa, {
        quantidade: quantidade >= 5 ? 0 : quantidade,
        bloqueadoAte: quantidade >= 5 ? Date.now() + 5 * 60 * 1000 : 0,
      });
      return res.status(403).json({ error: "Usuário ou senha inválidos." });
    }
    tentativasLogin.delete(chaveTentativa);
    execute("UPDATE usuarios SET ultimoAcesso = CURRENT_TIMESTAMP WHERE id = ?", [usuario!.id]);
    const autenticado = criarSessao(usuario!, res);
    registrarAuditoria(usuario!.id, "login_realizado", "usuario", usuario!.id, { origem: req.ip || null });
    res.json({ usuario: autenticado, expiraEm: new Date(Date.now() + DURACAO_SESSAO_MS).toISOString() });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/auth/logout", (req, res) => {
  const token = tokenSessao(req);
  if (token) sessoesLocais.delete(token);
  limparCookieSessao(res);
  res.json({ success: true });
});

app.get("/api/auth/me", exigirAutenticacao, (req, res) => {
  res.json({ usuario: usuarioDaRequisicao(req) });
});

app.put("/api/auth/senha", exigirAutenticacao, (req, res) => {
  try {
    const sessao = obterSessao(req)!;
    const usuario = getUsuarioPorId(sessao.usuario.id);
    const senhaAtual = req.body?.senhaAtual;
    const novaSenha = req.body?.novaSenha;
    if (!usuario || (!usuario.deveTrocarSenha && !validarSenhaUsuario(usuario, senhaAtual))) {
      return res.status(403).json({ error: "Senha atual inválida." });
    }
    if (!senhaValida(novaSenha)) {
      return res.status(400).json({ error: "A nova senha deve possuir de 4 a 64 caracteres." });
    }
    if (usuario.perfil === "administrador" && validarPinAdministrador(novaSenha)) {
      return res.status(400).json({ error: ERRO_SENHAS_IGUAIS + " Crie uma senha nova, só sua, para entrar como gerente." });
    }
    const protegida = gerarHashPin(String(novaSenha));
    execute(
      `UPDATE usuarios SET pinHash = ?, pinSalt = ?, deveTrocarSenha = 0,
       updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
      [protegida.hash, protegida.salt, usuario.id]
    );
    sessao.usuario.deveTrocarSenha = 0;
    registrarAuditoria(usuario.id, "senha_alterada", "usuario", usuario.id);
    res.json({ success: true, usuario: sessao.usuario });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/auth/reset-gerente", (req, res) => {
  try {
    if (!origemEhServidor(req) || req.body?.senhaPadrao !== SENHA_RESET_LOCAL) {
      return res.status(403).json({ error: "Recuperação permitida somente no computador servidor." });
    }
    const gerente = getUsuarioAdministrador();
    if (!gerente) return res.status(404).json({ error: "Gerente não encontrado." });
    const protegida = gerarHashPin(SENHA_RESET_LOCAL);
    execute(
      `UPDATE usuarios SET login = 'gerente', pinHash = ?, pinSalt = ?, deveTrocarSenha = 1,
       ativo = 1, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
      [protegida.hash, protegida.salt, gerente.id]
    );
    invalidarSessoesUsuario();
    registrarAuditoria(gerente.id, "senha_gerente_redefinida_localmente", "usuario", gerente.id, { origem: req.ip || null });
    res.json({
      success: true,
      login: "gerente",
      senhaTemporaria: SENHA_RESET_LOCAL,
      mensagem: "Senha do gerente redefinida. Entre com o usuario gerente e a senha Altinopolis e cadastre uma nova senha. A senha de operacao (das vendas) nao foi alterada.",
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.use("/api", exigirAutenticacao);
// A programação automática continua independente; alterações financeiras manuais
// passam pela reabertura explícita, que reconcilia a dívida antes de liberar a edição.
app.use('/api', (req, res, next) => {
  if (!['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) return next();
  if (req.method === 'PUT' && /^\/(vales|ordens-cobranca)\/[^/]+\/(anotacao|observacao-pagamento)$/.test(req.path)) return next();
  try {
    const documento = req.path.match(/^\/(vendas|vales|ordens-cobranca)\/([^/]+)/);
    if (documento) exigirDocumentoNaoFinalizado(documento[1] === 'ordens-cobranca' ? 'ordem' : 'vale', decodeURIComponent(documento[2]));
    const recebimento = req.path.match(/^\/recebimentos-cliente\/([^/]+)/);
    if (recebimento) exigirRecebimentoNaoFinalizado(decodeURIComponent(recebimento[1]));
    const titulo = req.path.match(/^\/recebimento-titulos\/([^/]+)\/status$/);
    if (titulo) {
      const atual = queryOne<any>('SELECT recebimentoId,status FROM recebimento_titulos WHERE id=?', [decodeURIComponent(titulo[1])]);
      if (atual && (req.body?.status === 'recusado' || atual.status === 'recusado')) exigirRecebimentoNaoFinalizado(atual.recebimentoId);
    }
    if (/^\/clientes\/[^/]+\/carteira\/recebimentos$/.test(req.path)) {
      if (req.body?.ordemCobrancaId) exigirDocumentoNaoFinalizado('ordem', req.body.ordemCobrancaId);
      for (const a of Array.isArray(req.body?.alocacoes) ? req.body.alocacoes : []) exigirDocumentoNaoFinalizado('vale', String(a.vendaId || ''));
    }
    if (req.path === '/ordens-cobranca') {
      for (const id of Array.isArray(req.body?.vendaIds) ? req.body.vendaIds : []) exigirDocumentoNaoFinalizado('vale', String(id));
    }
    next();
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});


app.use("/api", (req, res, next) => {
  if (usuarioDaRequisicao(req)?.deveTrocarSenha) {
    return res.status(403).json({ error: "Troque a senha temporária antes de usar o sistema." });
  }
  next();
});
app.use("/api/automacao", exigirGerente, rotasAutomacao());
app.use(["/api/backups", "/api/usuarios"], exigirGerente);
ajustarPlanilhasAoLimite(registrarAuditoria);
app.use('/api/planilhas', exigirGerente, rotasPlanilhas(validarSenhaGerente, registrarAuditoria));
app.use("/api", (req, res, next) => {
  const operacaoGerencial = req.method === "DELETE"
    || /\/(cancelar|devolucoes)(\/|$)/.test(req.path);
  if (operacaoGerencial) return exigirGerente(req, res, next);
  next();
});

app.get("/api/usuarios", (_req, res) => {
  try {
    res.json(queryAll(
      `SELECT id, nome, login, perfil, ativo, deveTrocarSenha, ultimoAcesso, createdAt, updatedAt
       FROM usuarios ORDER BY CASE WHEN perfil = 'administrador' THEN 0 ELSE 1 END, nome`
    ));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/usuarios", (req, res) => {
  try {
    const nome = String(req.body?.nome || "").trim();
    const login = String(req.body?.login || "").trim().toLowerCase();
    const senha = req.body?.senha;
    if (!nome || !/^[a-z0-9._-]{3,30}$/.test(login) || !senhaValida(senha)) {
      return res.status(400).json({ error: "Informe nome, login válido e senha de 4 a 64 caracteres." });
    }
    if (queryOne("SELECT id FROM usuarios WHERE LOWER(login) = ?", [login])) {
      return res.status(409).json({ error: "Este login já está em uso." });
    }
    const id = "usu_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
    const protegida = gerarHashPin(String(senha));
    execute(
      `INSERT INTO usuarios (id, nome, login, perfil, pinHash, pinSalt, deveTrocarSenha, ativo)
       VALUES (?, ?, ?, 'vendedor', ?, ?, 1, 1)`,
      [id, nome, login, protegida.hash, protegida.salt]
    );
    registrarAuditoria(usuarioDaRequisicao(req)?.id || null, "vendedor_cadastrado", "usuario", id, { nome, login });
    res.status(201).json(queryOne("SELECT id, nome, login, perfil, ativo, deveTrocarSenha FROM usuarios WHERE id = ?", [id]));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.put("/api/usuarios/:id", (req, res) => {
  try {
    const atual = queryOne<UsuarioAdministrador>(
      `SELECT id, nome, login, perfil, ativo, deveTrocarSenha, pinHash, pinSalt FROM usuarios WHERE id = ?`,
      [req.params.id]
    );
    if (!atual) return res.status(404).json({ error: "Usuário não encontrado." });
    const nome = String(req.body?.nome || atual.nome).trim();
    const login = String(req.body?.login || atual.login || "").trim().toLowerCase();
    const ativo = atual.perfil === "administrador" ? 1 : req.body?.ativo === false || req.body?.ativo === 0 ? 0 : 1;
    if (!nome || !/^[a-z0-9._-]{3,30}$/.test(login)) {
      return res.status(400).json({ error: "Informe nome e login válido." });
    }
    const duplicado = queryOne("SELECT id FROM usuarios WHERE LOWER(login) = ? AND id <> ?", [login, atual.id]);
    if (duplicado) return res.status(409).json({ error: "Este login já está em uso." });
    execute(
      `UPDATE usuarios SET nome = ?, login = ?, ativo = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
      [nome, login, ativo, atual.id]
    );
    if (senhaValida(req.body?.novaSenha)) {
      if (atual.perfil === "administrador" && validarPinAdministrador(req.body.novaSenha)) {
        return res.status(400).json({ error: ERRO_SENHAS_IGUAIS });
      }
      const protegida = gerarHashPin(String(req.body.novaSenha));
      execute(
        `UPDATE usuarios SET pinHash = ?, pinSalt = ?, deveTrocarSenha = 1,
         updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
        [protegida.hash, protegida.salt, atual.id]
      );
      invalidarSessoesUsuario(atual.id);
    }
    if (!ativo) invalidarSessoesUsuario(atual.id);
    registrarAuditoria(usuarioDaRequisicao(req)?.id || null, "usuario_atualizado", "usuario", atual.id, { nome, login, ativo });
    res.json(queryOne("SELECT id, nome, login, perfil, ativo, deveTrocarSenha, ultimoAcesso FROM usuarios WHERE id = ?", [atual.id]));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.delete("/api/usuarios/:id", (req, res) => {
  try {
    const usuario = queryOne<UsuarioAdministrador>(
      `SELECT id, nome, login, perfil, ativo, deveTrocarSenha, pinHash, pinSalt FROM usuarios WHERE id = ?`,
      [req.params.id]
    );
    if (!usuario) return res.status(404).json({ error: "Usuário não encontrado." });
    if (usuario.perfil === "administrador") {
      return res.status(409).json({ error: "O gerente principal não pode ser removido." });
    }
    execute("UPDATE usuarios SET ativo = 0, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [usuario.id]);
    invalidarSessoesUsuario(usuario.id);
    registrarAuditoria(usuarioDaRequisicao(req)?.id || null, "vendedor_desativado", "usuario", usuario.id, { nome: usuario.nome });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// 1. CONFIGURAÇÕES
app.get("/api/config", (req, res) => {
  try {
    const rows = queryAll<{ chave: string; valor: string }>("SELECT * FROM configuracoes");
    const config = rows.reduce((acc, cur) => {
      acc[cur.chave] = cur.valor;
      return acc;
    }, {} as Record<string, string>);
    res.json(config);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.put("/api/config", exigirGerente, (req, res) => {
  try {
    const updates = req.body; // { chave: valor, ... }
    if ("backup_pasta" in updates || "backup_horario" in updates || "backup_estado" in updates) return res.status(400).json({ error: "Use a configuracao de backup diario para alterar pasta e horario." });
    db.transaction(() => {
      for (const [chave, valor] of Object.entries(updates)) {
        execute(
          "INSERT INTO configuracoes (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = ?",
          [chave, String(valor), String(valor)]
        );
      }
    })();
    res.json({ success: true, message: "Configurações salvas!" });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// 1.1 SEGURANÇA LOCAL
app.get("/api/seguranca/status", (_req, res) => {
  try {
    const administrador = getUsuarioAdministrador();
    res.json({
      usuarioId: administrador?.id || null,
      nome: administrador?.nome || "Administrador",
      pinConfigurado: !!administrador?.operacaoHash,
      senhaGerenteConfigurada: !!administrador?.pinHash
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/seguranca/verificar-pin", (req, res) => {
  try {
    const administrador = getUsuarioAdministrador();
    const finalidade = String(req.body?.finalidade || "");
    const operacional = (!finalidade || FINALIDADES_SENHA_OPERACIONAL.has(finalidade))
      && (finalidade !== "alterar_preco" || ORIGENS_PRECO_VENDA.has(String(req.body?.origem || "venda")));
    if (operacional && !administrador?.operacaoHash) {
      return res.status(428).json({ error: "Configure primeiro a senha de operação em Configurações → Usuários e senha de operação." });
    }

    const usuario = operacional ? validarPinAdministrador(req.body?.pin) : validarSenhaAdministrativa(req.body?.pin);
    if (!usuario) {
      return res.status(403).json({ error: operacional ? "Senha de operação inválida." : "Senha do gerente inválida." });
    }

    if (req.body?.finalidade === "visualizar_analise_venda") {
      registrarAuditoria(usuario.id, "analise_venda_desbloqueada", "venda_em_edicao", null, {
        origem: req.ip || null
      });
    }
    if (req.body?.finalidade === "alterar_preco") {
      registrarAuditoria(usuario.id, "edicao_preco_desbloqueada", "preco_em_edicao", null, {
        origem: req.ip || null
      });
    }

    res.json({ valido: true, usuario: { id: usuario.id, nome: usuario.nome } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Senha do gerente (login administrativo). Exige a senha atual do gerente.
app.put("/api/seguranca/admin-pin", exigirGerente, (req, res) => {
  try {
    const { nome, pinAtual, novoPin } = req.body || {};
    const administrador = getUsuarioAdministrador();
    if (!administrador) {
      return res.status(500).json({ error: "Usuário administrador não foi inicializado." });
    }
    const origemLocal = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip || "");
    if (!administrador.pinHash && !origemLocal) {
      return res.status(403).json({ error: "A configuração inicial da senha deve ser feita diretamente no computador servidor." });
    }
    if (!senhaValida(novoPin)) {
      return res.status(400).json({ error: "A nova senha deve possuir de 4 a 64 caracteres." });
    }
    if (administrador.pinHash && !validarSenhaUsuario(administrador, pinAtual)) {
      return res.status(403).json({ error: "Senha atual do gerente inválida." });
    }
    if (validarPinAdministrador(novoPin)) {
      return res.status(400).json({ error: ERRO_SENHAS_IGUAIS });
    }

    const pinProtegido = gerarHashPin(novoPin);
    const nomeNormalizado = typeof nome === "string" && nome.trim() ? nome.trim() : administrador.nome;
    runInTransaction(() => {
      execute(
        `UPDATE usuarios
         SET nome = ?, pinHash = ?, pinSalt = ?, deveTrocarSenha = 0, updatedAt = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [nomeNormalizado, pinProtegido.hash, pinProtegido.salt, administrador.id]
      );
      registrarAuditoria(
        administrador.id,
        administrador.pinHash ? "senha_gerente_alterada" : "senha_gerente_configurada",
        "usuario",
        administrador.id,
        { nome: nomeNormalizado }
      );
    });

    res.json({ success: true, nome: nomeNormalizado, senhaGerenteConfigurada: true });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

// Senha de operação (vendas, liberação de preço, cancelamentos...). Só o gerente logado altera,
// sem precisar da senha de operação anterior, para que ele possa trocá-la quando vazar.
app.put("/api/seguranca/senha-operacao", exigirGerente, (req, res) => {
  try {
    const novaSenha = req.body?.novaSenha;
    const administrador = getUsuarioAdministrador();
    if (!administrador) {
      return res.status(500).json({ error: "Usuário administrador não foi inicializado." });
    }
    if (!senhaValida(novaSenha)) {
      return res.status(400).json({ error: "A senha de operação deve possuir de 4 a 64 caracteres." });
    }
    if (validarSenhaUsuario(administrador, novaSenha)) {
      return res.status(400).json({ error: ERRO_SENHAS_IGUAIS + " Escolha outra senha de operação." });
    }
    const protegida = gerarHashPin(String(novaSenha));
    runInTransaction(() => {
      execute(
        `UPDATE usuarios SET operacaoHash = ?, operacaoSalt = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
        [protegida.hash, protegida.salt, administrador.id]
      );
      registrarAuditoria(
        usuarioDaRequisicao(req)?.id || administrador.id,
        administrador.operacaoHash ? "senha_operacao_alterada" : "senha_operacao_configurada",
        "usuario",
        administrador.id,
        {}
      );
    });
    res.json({ success: true, pinConfigurado: true });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

// 2. DASHBOARD
app.get("/api/dashboard", (req, res) => {
  try {
    executarProgramacaoFinanceira();
    const todayStr = dataHojeLocal();
    const firstDayOfMonth = todayStr.substring(0, 8) + "01";

    // Vendas de hoje (não canceladas)
    const vendasHoje = queryOne<{ count: number; total: number }>(
      `SELECT COUNT(*) as count, COALESCE(SUM(v.totalLiquido - ${valorDevolvidoEmBonusSql("v")}), 0) as total FROM vendas v WHERE v.data = ? AND v.deletedAt IS NULL AND COALESCE(v.contabilizaReceita, 1) = 1`,
      [todayStr]
    ) || { count: 0, total: 0 };

    // Valor recebido hoje (pagamentos não cancelados realizados hoje)
    const recebidoHoje = queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(valor), 0) as total FROM (${pagamentosConfirmadosSql}) WHERE data = ? AND deletedAt IS NULL`,
      [todayStr]
    ) || { total: 0 };

    const posicoesDashboard = anexarFinanceiroVales(queryAll<any>("SELECT * FROM vendas WHERE deletedAt IS NULL AND status <> 'cancelada'"));
    const valorPendente = {total: posicoesDashboard.reduce((s,v)=>s+v.financeiro.restantePresumido,0)};
    const valorVencido = {total: posicoesDashboard.filter(v=>v.vencimento && v.vencimento<todayStr).reduce((s,v)=>s+v.financeiro.restantePresumido,0)};

    // Vendas no mês atual (não canceladas)
    const vendasMes = queryOne<{ count: number; total: number }>(
      `SELECT COUNT(*) as count, COALESCE(SUM(v.totalLiquido - ${valorDevolvidoEmBonusSql("v")}), 0) as total FROM vendas v WHERE v.data >= ? AND v.data <= ? AND v.deletedAt IS NULL AND COALESCE(v.contabilizaReceita, 1) = 1`,
      [firstDayOfMonth, todayStr]
    ) || { count: 0, total: 0 };

    // Lucro bruto no mês atual (lucro total de itens de vendas não canceladas no mês)
    const lucroMes = queryOne<{ total: number }>(
      `SELECT COALESCE(SUM((
         iv.total
         - CASE WHEN v.subtotal > 0 THEN v.desconto * (iv.total / v.subtotal) ELSE 0 END
         - iv.custoTotal
       ) * (iv.quantidade - COALESCE((SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = iv.id), 0)) / NULLIF(iv.quantidade, 0)), 0) as total
       FROM itens_venda iv
       JOIN vendas v ON iv.vendaId = v.id
       WHERE v.data >= ? AND v.data <= ? AND v.deletedAt IS NULL AND v.status <> 'cancelada'`,
      [firstDayOfMonth, todayStr]
    ) || { total: 0 };

    // Metros vendidos no mês (itens com unidade = 'metro' em vendas ativas do mês)
    const metrosMes = queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(iv.quantidade - COALESCE((SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = iv.id), 0)), 0) as total
       FROM itens_venda iv
       JOIN vendas v ON iv.vendaId = v.id
       WHERE v.data >= ? AND v.data <= ? AND iv.unidade = 'metro' AND v.deletedAt IS NULL AND v.status <> 'cancelada'`,
      [firstDayOfMonth, todayStr]
    ) || { total: 0 };

    // Clientes com pagamentos vencidos (vendas com saldoRestante > 0 e vencimento < hoje, ativas)
    const vencidos = queryAll<any>(
      `SELECT v.id, v.numeroSequencial, v.data, v.totalLiquido, v.saldoRestante, v.vencimento, c.nome as clienteNome, c.telefone as clienteTelefone
       FROM vendas v
       JOIN clientes c ON v.clienteId = c.id
       WHERE v.status = 'pendente' AND v.vencimento < ? AND v.deletedAt IS NULL
       ORDER BY v.vencimento ASC`,
      [todayStr]
    );

    // Últimas 5 vendas
    const ultimasVendas = queryAll<any>(
      `SELECT v.*, c.nome as clienteNome
       FROM vendas v
       JOIN clientes c ON v.clienteId = c.id
       WHERE v.deletedAt IS NULL AND COALESCE(v.contabilizaReceita, 1) = 1
       ORDER BY v.numeroSequencial DESC
       LIMIT 5`
    );

    res.json({
      vendas_hoje: { count: vendasHoje.count, total: vendasHoje.total },
      recebido_hoje: recebidoHoje.total,
      valor_pendente: valorPendente.total,
      valor_vencido: valorVencido.total,
      vendas_mes: { count: vendasMes.count, total: vendasMes.total },
      ticket_medio_mes: vendasMes.count > 0 ? vendasMes.total / vendasMes.count : 0,
      lucro_mes: lucroMes.total,
      metros_mes: metrosMes.total,
      vencidos,
      ultimas_vendas: ultimasVendas
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// 3. CLIENTES
app.get("/api/clientes", (req, res) => {
  try {
    // Ordem alfabética sem diferenciar maiúsculas e acentos: ao renomear "bruno" para
    // "BRUNO", o cliente continua no mesmo lugar da lista.
    const rows = queryAll<any>("SELECT * FROM clientes WHERE deletedAt IS NULL")
      .sort((a, b) => String(a.nome || "").trim().localeCompare(String(b.nome || "").trim(), "pt-BR", { sensitivity: "base" }));
    res.json(rows);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/clientes/por-documento", (req, res) => {
  try {
    const documento = String(req.query.documento || "").replace(/\D/g, "");
    if (![11, 14].includes(documento.length)) {
      return res.status(400).json({ error: "Informe um CPF ou CNPJ completo." });
    }

    const cliente = queryOne<{ id: string; nome: string; documento: string | null }>(
      `SELECT id, nome, documento
       FROM clientes
       WHERE deletedAt IS NULL
         AND REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(documento, ''), '.', ''), '-', ''), '/', ''), ' ', ''), ',', '') = ?
       ORDER BY ativo DESC, nome ASC
       LIMIT 1`,
      [documento]
    );

    res.json({ cliente: cliente || null });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/clientes", (req, res) => {
  try {
    const { telefone, documento, endereco, observacoes, ativo, isWhatsapp } = req.body;
    const nome = String(req.body?.nome || "").replace(/\s+/g, " ").trim();
    if (!nome) {
      return res.status(400).json({ error: "Nome é obrigatório." });
    }
    const id = "cli_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
    execute(
      `INSERT INTO clientes (id, nome, telefone, documento, endereco, observacoes, ativo, isWhatsapp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, nome, telefone || null, documento || null, endereco || null, observacoes || null, ativo !== undefined ? (ativo ? 1 : 0) : 1, isWhatsapp !== undefined ? (isWhatsapp ? 1 : 0) : 0]
    );
    const client = queryOne("SELECT * FROM clientes WHERE id = ?", [id]);
    res.status(210).json(client);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.put("/api/clientes/:id", (req, res) => {
  try {
    const { id } = req.params;
    const { telefone, documento, endereco, observacoes, ativo, isWhatsapp } = req.body;
    const nome = String(req.body?.nome || "").replace(/\s+/g, " ").trim();
    if (!nome) {
      return res.status(400).json({ error: "Nome é obrigatório." });
    }
    const atual = queryOne<{ ativo: number; isWhatsapp: number }>("SELECT ativo, isWhatsapp FROM clientes WHERE id = ? AND deletedAt IS NULL", [id]);
    if (!atual) return res.status(404).json({ error: "Cliente não encontrado." });
    // Campo não enviado mantém o valor atual: editar o nome não pode inativar o cliente.
    execute(
      `UPDATE clientes 
       SET nome = ?, telefone = ?, documento = ?, endereco = ?, observacoes = ?, ativo = ?, isWhatsapp = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE id = ? AND deletedAt IS NULL`,
      [nome, telefone || null, documento || null, endereco || null, observacoes || null,
        ativo === undefined || ativo === null ? atual.ativo : (Number(ativo) ? 1 : 0),
        isWhatsapp === undefined || isWhatsapp === null ? atual.isWhatsapp : (Number(isWhatsapp) ? 1 : 0), id]
    );
    const updated = queryOne("SELECT * FROM clientes WHERE id = ?", [id]);
    res.json(updated);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.delete("/api/clientes/:id", (req, res) => {
  try {
    const { id } = req.params;
    const nowStr = new Date().toISOString();
    execute("UPDATE clientes SET deletedAt = ?, ativo = 0 WHERE id = ?", [nowStr, id]);
    res.json({ success: true, message: "Cliente excluído logicamente." });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

const PAGAMENTOS_HISTORICO_POR_PAGINA = 10;

function listarPagamentosHistoricoCliente(clienteId: string, paginaInformada: unknown, tamanhoInformado: unknown) {
  const tamanhoSolicitado = Math.floor(Number(tamanhoInformado));
  const tamanhoPagina = Number.isFinite(tamanhoSolicitado)
    ? Math.max(1, Math.min(50, tamanhoSolicitado))
    : PAGAMENTOS_HISTORICO_POR_PAGINA;
  const totalItems = Number(queryOne<{ total: number }>(
    "SELECT COUNT(*) AS total FROM pagamentos WHERE clienteId = ? AND deletedAt IS NULL",
    [clienteId]
  )?.total || 0);
  const totalPages = Math.max(1, Math.ceil(totalItems / tamanhoPagina));
  const paginaSolicitada = Math.floor(Number(paginaInformada));
  const page = Number.isFinite(paginaSolicitada)
    ? Math.min(totalPages, Math.max(1, paginaSolicitada))
    : 1;
  const items = queryAll<any>(
    `SELECT p.*, v.numeroSequencial as vendaSequencial
     FROM pagamentos p
     LEFT JOIN vendas v ON p.vendaId = v.id
     WHERE p.clienteId = ? AND p.deletedAt IS NULL
     ORDER BY p.data DESC, p.createdAt DESC
     LIMIT ? OFFSET ?`,
    [clienteId, tamanhoPagina, (page - 1) * tamanhoPagina]
  );
  return { items, page, pageSize: tamanhoPagina, totalItems, totalPages };
}

// GET CLIENTS HISTORY & STATS
app.get("/api/clientes/:id/historico", (req, res) => {
  try {
    const { id } = req.params;
    const cliente = queryOne("SELECT * FROM clientes WHERE id = ? AND deletedAt IS NULL", [id]);
    if (!cliente) {
      return res.status(404).json({ error: "Cliente não encontrado." });
    }

    // 1. Total de mercadorias líquido dos créditos integrais de devolução.
    const totalCompradoRow = queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(v.totalLiquido - ${valorDevolvidoEmBonusSql("v")}), 0) as total FROM vendas v WHERE v.clienteId = ? AND v.status <> 'cancelada' AND v.deletedAt IS NULL AND COALESCE(v.contabilizaReceita, 1) = 1`,
      [id]
    );

    // 2. Total pago (soma do valor dos pagamentos ativos)
    const totalPagoRow = queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(valor), 0) as total FROM (${pagamentosConfirmadosSql}) WHERE clienteId = ? AND deletedAt IS NULL`,
      [id]
    );

    // 3. Saldo pendente (soma do saldoRestante de vendas ativas)
    const saldoPendenteRow = queryOne<{ total: number }>(
      "SELECT COALESCE(SUM(saldoRestante), 0) as total FROM vendas WHERE clienteId = ? AND status = 'pendente' AND deletedAt IS NULL",
      [id]
    );

    // 4. Lucro bruto gerado (lucro bruto das vendas ativas)
    const lucroBrutoRow = queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(
         (
           iv.total
           - CASE WHEN v.subtotal > 0 THEN v.desconto * (iv.total / v.subtotal) ELSE 0 END
           - iv.custoTotal
         ) * ((iv.quantidade - COALESCE(dev.quantidade, 0)) / NULLIF(iv.quantidade, 0))
       ), 0) as total
       FROM itens_venda iv
       JOIN vendas v ON iv.vendaId = v.id
       LEFT JOIN (
         SELECT itemVendaId, SUM(quantidade) AS quantidade
         FROM itens_devolucao
         GROUP BY itemVendaId
       ) dev ON dev.itemVendaId = iv.id
        WHERE v.clienteId = ? AND v.status <> 'cancelada' AND v.deletedAt IS NULL`,
      [id]
    );

    // 5. Produtos mais comprados (ranking)
    const produtosMaisComprados = queryAll<any>(
      `SELECT iv.produtoId, iv.descricao,
              COALESCE(SUM(
                iv.total * ((iv.quantidade - COALESCE(dev.quantidade, 0)) / NULLIF(iv.quantidade, 0))
              ), 0) as totalValor
       FROM itens_venda iv
       JOIN vendas v ON iv.vendaId = v.id
       LEFT JOIN (
         SELECT itemVendaId, SUM(quantidade) AS quantidade
         FROM itens_devolucao
         GROUP BY itemVendaId
       ) dev ON dev.itemVendaId = iv.id
        WHERE v.clienteId = ? AND v.status <> 'cancelada' AND v.deletedAt IS NULL
       GROUP BY iv.produtoId, iv.descricao
       HAVING SUM(iv.quantidade - COALESCE(dev.quantidade, 0)) > 0.005
       ORDER BY totalValor DESC
       LIMIT 5`,
      [id]
    );

    // 6. Histórico de vendas
    const vendas = queryAll<any>(
      "SELECT * FROM vendas WHERE clienteId = ? AND deletedAt IS NULL ORDER BY numeroSequencial DESC",
      [id]
    );

    // Carrega itens, parcelas, instrumentos e devoluções para que a ficha do
    // cliente preserve todo o histórico financeiro da venda.
    for (const v of vendas) {
      carregarDetalhesVenda(v);
    }

    // 7. Histórico de pagamentos
    const pagamentosPaginados = listarPagamentosHistoricoCliente(id, 1, PAGAMENTOS_HISTORICO_POR_PAGINA);

    res.json({
      cliente,
      estatisticas: {
        totalComprado: totalCompradoRow?.total || 0,
        totalPago: totalPagoRow?.total || 0,
        saldoPendente: saldoPendenteRow?.total || 0,
        lucroBruto: lucroBrutoRow?.total || 0
      },
      produtosMaisComprados,
      vendas,
      pagamentos: pagamentosPaginados.items,
      pagamentosPaginacao: {
        page: pagamentosPaginados.page,
        pageSize: pagamentosPaginados.pageSize,
        totalItems: pagamentosPaginados.totalItems,
        totalPages: pagamentosPaginados.totalPages
      }
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/clientes/:id/historico/pagamentos", (req, res) => {
  try {
    const cliente = queryOne("SELECT id FROM clientes WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
    if (!cliente) return res.status(404).json({ error: "Cliente não encontrado." });
    res.json(listarPagamentosHistoricoCliente(req.params.id, req.query.page, req.query.pageSize));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/clientes/:id/produtos-habituais", (req, res) => {
  try {
    const cliente = queryOne("SELECT id FROM clientes WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
    if (!cliente) {
      return res.status(404).json({ error: "Cliente não encontrado." });
    }

    const produtosSemFornecedor = queryAll<any>(
      `SELECT
         cph.clienteId,
         cph.produtoId,
         NULL AS fornecedorId,
         NULL AS fornecedorReferencia,
         cph.ultimoPreco,
         cph.ultimaQuantidade,
         cph.ultimaUnidade,
         cph.vezesComprado,
         cph.ultimaCompraEm,
         cph.precoAutorizado,
         COALESCE((
           SELECT SUM(ivq.quantidade - COALESCE((
             SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = ivq.id
           ), 0))
           FROM itens_venda ivq
           JOIN vendas vq ON vq.id = ivq.vendaId
           WHERE vq.clienteId = cph.clienteId
             AND ivq.produtoId = cph.produtoId
             AND ivq.fornecedorId IS NULL
             AND vq.status <> 'cancelada'
             AND vq.deletedAt IS NULL
         ), 0) AS quantidadeTotal,
         p.nome,
         p.codigo,
         p.unidade,
         p.precoVendaPadrao,
         p.custoPadrao
       FROM cliente_produtos_habituais cph
       JOIN produtos p ON p.id = cph.produtoId
       WHERE cph.clienteId = ?
         AND cph.oculto = 0
         AND p.ativo = 1
         AND p.deletedAt IS NULL
       ORDER BY cph.ultimaCompraEm DESC, cph.vezesComprado DESC, p.nome ASC`,
      [req.params.id]
    );

    const produtosPorFornecedor = queryAll<any>(
      `SELECT
         cpf.clienteId,
         cpf.produtoId,
         cpf.fornecedorId,
         f.referencia AS fornecedorReferencia,
         cpf.ultimoPreco,
         cpf.ultimaQuantidade,
         cpf.ultimaUnidade,
         cpf.vezesComprado,
         cpf.ultimaCompraEm,
         cpf.precoAutorizado,
         COALESCE((
           SELECT SUM(ivq.quantidade - COALESCE((
             SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = ivq.id
           ), 0))
           FROM itens_venda ivq
           JOIN vendas vq ON vq.id = ivq.vendaId
           WHERE vq.clienteId = cpf.clienteId
             AND ivq.produtoId = cpf.produtoId
             AND ivq.fornecedorId = cpf.fornecedorId
             AND vq.status <> 'cancelada'
             AND vq.deletedAt IS NULL
         ), 0) AS quantidadeTotal,
         p.nome,
         p.codigo,
         p.unidade,
         COALESCE(fp.precoVendaFornecedor, p.precoVendaPadrao) AS precoVendaPadrao,
         COALESCE(fp.custoFornecedor, p.custoPadrao) AS custoPadrao
       FROM cliente_produto_fornecedor_precos cpf
       JOIN produtos p ON p.id = cpf.produtoId
       JOIN fornecedores f ON f.id = cpf.fornecedorId
       JOIN fornecedor_produtos fp ON fp.produtoId = cpf.produtoId
         AND fp.fornecedorId = cpf.fornecedorId
       WHERE cpf.clienteId = ?
         AND cpf.oculto = 0
         AND fp.ativo = 1
         AND f.ativo = 1
         AND f.deletedAt IS NULL
         AND p.ativo = 1
         AND p.deletedAt IS NULL`,
      [req.params.id]
    );
    // O que o cliente compra mais vezes primeiro; empate em ordem alfabética.
    const produtos = [...produtosSemFornecedor, ...produtosPorFornecedor].sort(compararItensDoCliente);
    res.json(produtos);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/** Itens do cliente: o que ele compra mais vezes primeiro; empate em ordem alfabética. */
function compararItensDoCliente(a: any, b: any) {
  return Number(b.vezesComprado || 0) - Number(a.vezesComprado || 0)
    || String(a.nome || "").localeCompare(String(b.nome || ""), "pt-BR", { sensitivity: "base" })
    || String(a.fornecedorReferencia || "").localeCompare(String(b.fornecedorReferencia || ""), "pt-BR");
}

app.get("/api/clientes/:id/orcamento-padrao", (req, res) => {
  try {
    const cliente = queryOne("SELECT id FROM clientes WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
    if (!cliente) {
      return res.status(404).json({ error: "Cliente não encontrado." });
    }

    const itens = queryAll<any>(
      `SELECT * FROM (
         SELECT
           cph.produtoId,
           NULL AS fornecedorId,
           NULL AS fornecedorReferencia,
           p.nome,
           p.codigo,
           p.unidade,
           0 AS quantidade,
           COALESCE(cph.precoAutorizado, cph.ultimoPreco, p.precoVendaPadrao) AS precoUnitario,
           0 AS faltante,
           CASE WHEN cph.precoAutorizado IS NULL THEN 0 ELSE 1 END AS personalizado,
           cph.vezesComprado,
           COALESCE((
             SELECT SUM(ivq.quantidade - COALESCE((
               SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = ivq.id
             ), 0))
             FROM itens_venda ivq
             JOIN vendas vq ON vq.id = ivq.vendaId
             WHERE vq.clienteId = cph.clienteId
               AND ivq.produtoId = cph.produtoId
               AND ivq.fornecedorId IS NULL
               AND vq.status <> 'cancelada'
               AND vq.deletedAt IS NULL
           ), 0) AS quantidadeTotal,
           cph.ultimaCompraEm
         FROM cliente_produtos_habituais cph
         JOIN produtos p ON p.id = cph.produtoId
         WHERE cph.clienteId = ?
           AND cph.oculto = 0
           AND p.ativo = 1
           AND p.deletedAt IS NULL
         UNION ALL
         SELECT
           cpf.produtoId,
           cpf.fornecedorId,
           f.referencia AS fornecedorReferencia,
           p.nome,
           p.codigo,
           p.unidade,
           0 AS quantidade,
           COALESCE(cpf.precoAutorizado, cpf.ultimoPreco, fp.precoVendaFornecedor, p.precoVendaPadrao) AS precoUnitario,
           0 AS faltante,
           CASE WHEN cpf.precoAutorizado IS NULL THEN 0 ELSE 1 END AS personalizado,
           cpf.vezesComprado,
           COALESCE((
             SELECT SUM(ivq.quantidade - COALESCE((
               SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = ivq.id
             ), 0))
             FROM itens_venda ivq
             JOIN vendas vq ON vq.id = ivq.vendaId
             WHERE vq.clienteId = cpf.clienteId
               AND ivq.produtoId = cpf.produtoId
               AND ivq.fornecedorId = cpf.fornecedorId
               AND vq.status <> 'cancelada'
               AND vq.deletedAt IS NULL
           ), 0) AS quantidadeTotal,
           cpf.ultimaCompraEm
         FROM cliente_produto_fornecedor_precos cpf
         JOIN produtos p ON p.id = cpf.produtoId
         JOIN fornecedor_produtos fp ON fp.produtoId = cpf.produtoId
           AND fp.fornecedorId = cpf.fornecedorId AND fp.ativo = 1
         JOIN fornecedores f ON f.id = cpf.fornecedorId
         WHERE cpf.clienteId = ?
           AND cpf.oculto = 0
           AND p.ativo = 1
           AND p.deletedAt IS NULL
           AND f.ativo = 1
           AND f.deletedAt IS NULL
       )
       ORDER BY nome ASC`,
      [req.params.id, req.params.id]
    );

    res.json(itens.sort(compararItensDoCliente));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.put("/api/clientes/:id/orcamento-padrao", (req, res) => {
  try {
    const { id } = req.params;
    const cliente = queryOne("SELECT id FROM clientes WHERE id = ? AND deletedAt IS NULL", [id]);
    if (!cliente) return res.status(404).json({ error: "Cliente não encontrado." });

    const administrador = getUsuarioAdministrador();
    if (!administrador?.pinHash) {
      return res.status(428).json({ error: "Configure a senha do gerente (Configurações → Sistema) antes de alterar a lista do cliente." });
    }
    const autorizador = validarSenhaAdministrativa(req.body?.pin);
    if (!autorizador) {
      return res.status(403).json({ error: "Senha do gerente inválida. A lista não foi alterada." });
    }
    const itens = req.body?.items;
    if (!Array.isArray(itens)) {
      return res.status(400).json({ error: "Informe os itens da lista do cliente." });
    }

    runInTransaction(() => {
      execute("DELETE FROM cliente_orcamento_itens WHERE clienteId = ?", [id]);
      for (const item of itens) {
        const produto = queryOne<any>(
          `SELECT p.id, p.precoVendaPadrao
           FROM produtos p
           JOIN cliente_produtos_habituais cph ON cph.produtoId = p.id AND cph.clienteId = ?
           WHERE p.id = ? AND p.deletedAt IS NULL`,
          [id, item.produtoId]
        );
        if (!produto) throw erroHttp("Produto inválido para a lista habitual do cliente.", 400);
        const quantidade = Number(item.quantidade);
        const precoUnitario = Number(item.precoUnitario);
        if (!Number.isFinite(quantidade) || quantidade <= 0 || !Number.isFinite(precoUnitario) || precoUnitario < 0) {
          throw erroHttp("Quantidade ou preço inválido na lista do cliente.", 400);
        }
        execute(
          `INSERT INTO cliente_orcamento_itens
             (clienteId, produtoId, quantidade, precoUnitario, faltante, updatedAt)
           VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
           ON CONFLICT(clienteId, produtoId) DO UPDATE SET
             quantidade = excluded.quantidade,
             precoUnitario = excluded.precoUnitario,
             faltante = excluded.faltante,
             updatedAt = CURRENT_TIMESTAMP`,
          [id, item.produtoId, quantidade, precoUnitario, item.faltante ? 1 : 0]
        );
      }
    });

    registrarAuditoria(autorizador.id, "orcamento_padrao_cliente_atualizado", "cliente", id, {
      quantidadeItens: itens.length
    });
    res.json({ success: true });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.put("/api/clientes/:clienteId/produtos/:produtoId/preco", (req, res) => {
  try {
    const { clienteId, produtoId } = req.params;
    const fornecedorId = req.body?.fornecedorId ? String(req.body.fornecedorId) : null;
    if (!queryOne("SELECT id FROM clientes WHERE id = ? AND deletedAt IS NULL AND ativo = 1", [clienteId])) {
      return res.status(404).json({ error: "Cliente não encontrado ou inativo." });
    }
    const preco = Number(req.body?.preco);
    if (!Number.isFinite(preco) || preco < 0) {
      return res.status(400).json({ error: "Informe um preço personalizado válido." });
    }
    const administrador = getUsuarioAdministrador();
    // Na venda/orçamento vale a senha operacional; no cadastro do cliente e nos vales, a do gerente.
    const operacional = ORIGENS_PRECO_VENDA.has(String(req.body?.origem || "cadastro_cliente"));
    if (operacional && !administrador?.operacaoHash) {
      return res.status(428).json({ error: "Configure a senha de operação (Configurações → Usuários e senha de operação) antes de alterar preços." });
    }
    const autorizador = operacional ? validarPinAdministrador(req.body?.pin) : validarSenhaAdministrativa(req.body?.pin);
    if (!autorizador) {
      return res.status(403).json({ error: `${operacional ? "Senha de operação" : "Senha do gerente"} inválida. O preço não foi alterado.` });
    }
    const produto = queryOne<{ precoVendaPadrao: number }>(
      "SELECT precoVendaPadrao FROM produtos WHERE id = ? AND deletedAt IS NULL AND ativo = 1",
      [produtoId]
    );
    if (!produto) return res.status(404).json({ error: "Produto não encontrado ou inativo." });
    const contexto = resolverPrecoClienteProdutoFornecedor(clienteId, {
      id: produtoId,
      precoVendaPadrao: produto.precoVendaPadrao
    }, fornecedorId);
    const precoAnterior = contexto.precoMinimoSemPin;

    salvarPrecoAutorizadoCliente(clienteId, produtoId, preco, fornecedorId);
    registrarAuditoria(autorizador.id, "preco_cliente_atualizado", "cliente", clienteId, {
      produtoId,
      fornecedorId,
      fornecedorReferencia: contexto.fornecedorReferencia,
      precoAnterior,
      precoAutorizado: preco,
      origem: String(req.body?.origem || "cadastro_cliente"),
      documentoId: req.body?.documentoId || null
    });
    res.json({ precoAutorizado: preco, precoAnterior, autorizador: autorizador.nome });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.delete("/api/clientes/:clienteId/produtos/:produtoId", (req, res) => {
  try {
    const { clienteId, produtoId } = req.params;
    const fornecedorId = req.body?.fornecedorId ? String(req.body.fornecedorId) : null;
    const administrador = getUsuarioAdministrador();
    if (!administrador?.pinHash) {
      return res.status(428).json({ error: "Configure a senha do gerente (Configurações → Sistema) antes de excluir preços de clientes." });
    }
    const autorizador = validarSenhaAdministrativa(req.body?.pin);
    if (!autorizador) {
      return res.status(403).json({ error: "Senha do gerente inválida. O preço não foi excluído." });
    }
    const resultado = runInTransaction(() => {
      const relacionamento = fornecedorId
        ? queryOne(
            `SELECT clienteId, produtoId
             FROM cliente_produto_fornecedor_precos
             WHERE clienteId = ? AND produtoId = ? AND fornecedorId = ?`,
            [clienteId, produtoId, fornecedorId]
          )
        : queryOne(
            `SELECT clienteId, produtoId
             FROM cliente_produtos_habituais
             WHERE clienteId = ? AND produtoId = ?`,
            [clienteId, produtoId]
          );
      if (!relacionamento) {
        throw erroHttp("Produto não encontrado nos preços deste cliente.", 404);
      }
      if (fornecedorId) {
        execute(
          `UPDATE cliente_produto_fornecedor_precos
           SET oculto = 1, updatedAt = CURRENT_TIMESTAMP
           WHERE clienteId = ? AND produtoId = ? AND fornecedorId = ?`,
          [clienteId, produtoId, fornecedorId]
        );
      } else {
        execute(
          `UPDATE cliente_produtos_habituais
           SET oculto = 1, updatedAt = CURRENT_TIMESTAMP
           WHERE clienteId = ? AND produtoId = ?`,
          [clienteId, produtoId]
        );
        execute(
          "DELETE FROM cliente_orcamento_itens WHERE clienteId = ? AND produtoId = ?",
          [clienteId, produtoId]
        );
      }
      const abertos = queryAll<{ id: string }>(
        `SELECT id FROM orcamentos
         WHERE clienteId = ? AND status = 'aberto' AND deletedAt IS NULL`,
        [clienteId]
      );
      for (const orcamento of abertos) {
        execute(
          fornecedorId
            ? "DELETE FROM itens_orcamento WHERE orcamentoId = ? AND produtoId = ? AND fornecedorId = ?"
            : "DELETE FROM itens_orcamento WHERE orcamentoId = ? AND produtoId = ? AND fornecedorId IS NULL",
          fornecedorId ? [orcamento.id, produtoId, fornecedorId] : [orcamento.id, produtoId]
        );
        const totais = queryOne<{ subtotal: number }>(
          "SELECT COALESCE(SUM(total), 0) AS subtotal FROM itens_orcamento WHERE orcamentoId = ?",
          [orcamento.id]
        );
        const atual = queryOne<{ desconto: number }>(
          "SELECT desconto FROM orcamentos WHERE id = ?",
          [orcamento.id]
        );
        const subtotal = Number(totais?.subtotal || 0);
        const desconto = Math.min(Number(atual?.desconto || 0), subtotal);
        execute(
          `UPDATE orcamentos
           SET subtotal = ?, desconto = ?, totalLiquido = ?, updatedAt = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [subtotal, desconto, subtotal - desconto, orcamento.id]
        );
      }
      return true;
    });
    registrarAuditoria(autorizador.id, "produto_cliente_removido", "cliente", clienteId, {
      produtoId,
      fornecedorId
    });
    res.json({ success: resultado });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});


// 4. FORNECEDORES
app.get("/api/fornecedores", (req, res) => {
  try {
    const rows = queryAll("SELECT * FROM fornecedores WHERE deletedAt IS NULL ORDER BY nome ASC");
    res.json(rows);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/fornecedores", (req, res) => {
  try {
    const { nome, telefone, documento, observacoes, ativo, isWhatsapp } = req.body;
    const referencia = String(req.body?.referencia || "").trim().toUpperCase();
    if (!nome) {
      return res.status(400).json({ error: "Nome é obrigatório." });
    }
    if (!referencia) {
      return res.status(400).json({ error: "A referência do fornecedor é obrigatória." });
    }
    if (referencia.length > 4) {
      return res.status(400).json({ error: "A referência do fornecedor deve possuir no máximo 4 caracteres." });
    }
    const referenciaExistente = queryOne(
      "SELECT id FROM fornecedores WHERE LOWER(referencia) = LOWER(?) AND deletedAt IS NULL",
      [referencia]
    );
    if (referenciaExistente) {
      return res.status(409).json({ error: "Já existe um fornecedor com esta referência." });
    }
    const id = "for_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
    execute(
      `INSERT INTO fornecedores (id, nome, referencia, telefone, documento, observacoes, ativo, isWhatsapp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, nome, referencia, telefone || null, documento || null, observacoes || null, ativo !== undefined ? (ativo ? 1 : 0) : 1, isWhatsapp !== undefined ? (isWhatsapp ? 1 : 0) : 0]
    );
    const supplier = queryOne("SELECT * FROM fornecedores WHERE id = ?", [id]);
    res.status(201).json(supplier);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.put("/api/fornecedores/:id", (req, res) => {
  try {
    const { id } = req.params;
    const { nome, telefone, documento, observacoes, ativo, isWhatsapp } = req.body;
    const referencia = String(req.body?.referencia || "").trim().toUpperCase();
    if (!nome) {
      return res.status(400).json({ error: "Nome é obrigatório." });
    }
    if (!referencia) {
      return res.status(400).json({ error: "A referência do fornecedor é obrigatória." });
    }
    if (referencia.length > 4) {
      return res.status(400).json({ error: "A referência do fornecedor deve possuir no máximo 4 caracteres." });
    }
    const referenciaExistente = queryOne(
      "SELECT id FROM fornecedores WHERE LOWER(referencia) = LOWER(?) AND id <> ? AND deletedAt IS NULL",
      [referencia, id]
    );
    if (referenciaExistente) {
      return res.status(409).json({ error: "Já existe outro fornecedor com esta referência." });
    }
    const atual = queryOne<{ ativo: number; isWhatsapp: number }>("SELECT ativo, isWhatsapp FROM fornecedores WHERE id = ? AND deletedAt IS NULL", [id]);
    if (!atual) return res.status(404).json({ error: "Fornecedor não encontrado." });
    // Campo não enviado mantém o valor atual: editar o nome não pode inativar o fornecedor.
    execute(
      `UPDATE fornecedores
       SET nome = ?, referencia = ?, telefone = ?, documento = ?, observacoes = ?, ativo = ?, isWhatsapp = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE id = ? AND deletedAt IS NULL`,
      [nome, referencia, telefone || null, documento || null, observacoes || null,
        ativo === undefined || ativo === null ? atual.ativo : (Number(ativo) ? 1 : 0),
        isWhatsapp === undefined || isWhatsapp === null ? atual.isWhatsapp : (Number(isWhatsapp) ? 1 : 0), id]
    );
    const updated = queryOne("SELECT * FROM fornecedores WHERE id = ?", [id]);
    res.json(updated);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.delete("/api/fornecedores/:id", (req, res) => {
  try {
    const { id } = req.params;
    const nowStr = new Date().toISOString();
    execute("UPDATE fornecedores SET deletedAt = ?, ativo = 0 WHERE id = ?", [nowStr, id]);
    res.json({ success: true, message: "Fornecedor excluído logicamente." });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/fornecedores/:id/produtos", (req, res) => {
  try {
    const fornecedor = queryOne("SELECT id FROM fornecedores WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
    if (!fornecedor) return res.status(404).json({ error: "Fornecedor não encontrado." });

    const produtos = queryAll(
      `SELECT fp.fornecedorId, fp.produtoId, f.referencia AS fornecedorReferencia, fp.custoFornecedor,
              fp.precoVendaFornecedor, fp.observacao, fp.ativo,
              p.nome as produtoNome, p.codigo as produtoCodigo, p.unidade, p.precoVendaPadrao,
              (SELECT ic.custoUnitario
               FROM itens_compra ic JOIN compras c ON c.id = ic.compraId
               WHERE c.fornecedorId = fp.fornecedorId AND ic.produtoId = fp.produtoId AND c.deletedAt IS NULL
               ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC LIMIT 1) as ultimoCustoCompra,
              COALESCE(fp.custoFornecedor, (SELECT ic.custoUnitario
               FROM itens_compra ic JOIN compras c ON c.id = ic.compraId
               WHERE c.fornecedorId = fp.fornecedorId AND ic.produtoId = fp.produtoId AND c.deletedAt IS NULL
               ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC LIMIT 1), p.custoPadrao, 0) as ultimoCusto,
              (SELECT c.data
               FROM itens_compra ic JOIN compras c ON c.id = ic.compraId
               WHERE c.fornecedorId = fp.fornecedorId AND ic.produtoId = fp.produtoId AND c.deletedAt IS NULL
               ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC LIMIT 1) as ultimaCompraEm,
              (SELECT COUNT(DISTINCT c.id)
               FROM itens_compra ic JOIN compras c ON c.id = ic.compraId
               WHERE c.fornecedorId = fp.fornecedorId AND ic.produtoId = fp.produtoId AND c.deletedAt IS NULL) as comprasRealizadas
       FROM fornecedor_produtos fp
       JOIN produtos p ON p.id = fp.produtoId
       JOIN fornecedores f ON f.id = fp.fornecedorId
       WHERE fp.fornecedorId = ? AND fp.ativo = 1 AND p.deletedAt IS NULL
         ${req.query.somenteAtivos === "1" ? "AND p.ativo = 1" : ""}
       ORDER BY p.nome ASC`,
      [req.params.id]
    );
    res.json(produtos);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/fornecedores/:id/produtos", (req, res) => {
  try {
    const fornecedor = queryOne("SELECT id FROM fornecedores WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
    const produto = queryOne("SELECT id FROM produtos WHERE id = ? AND deletedAt IS NULL", [req.body?.produtoId]);
    if (!fornecedor || !produto) return res.status(404).json({ error: "Fornecedor ou produto não encontrado." });
    const associacaoAtiva = queryOne(
      "SELECT produtoId FROM fornecedor_produtos WHERE fornecedorId = ? AND produtoId = ? AND ativo = 1",
      [req.params.id, req.body.produtoId]
    );
    if (associacaoAtiva) {
      return res.status(409).json({ error: "Produto já associado. Use a edição protegida por PIN para alterar os valores." });
    }

    const custoFornecedor = Number(req.body?.custoFornecedor ?? 0);
    const precoVendaFornecedor = Number(req.body?.precoVendaFornecedor ?? 0);
    if (!Number.isFinite(custoFornecedor) || custoFornecedor < 0 || !Number.isFinite(precoVendaFornecedor) || precoVendaFornecedor < 0) {
      return res.status(400).json({ error: "Custo e preço-base do fornecedor devem ser valores válidos." });
    }
    execute(
      `INSERT INTO fornecedor_produtos
         (fornecedorId, produtoId, custoFornecedor, precoVendaFornecedor, observacao, ativo)
       VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(fornecedorId, produtoId) DO UPDATE SET
         custoFornecedor = excluded.custoFornecedor,
         precoVendaFornecedor = excluded.precoVendaFornecedor,
         observacao = excluded.observacao,
         ativo = 1,
         updatedAt = CURRENT_TIMESTAMP`,
      [
        req.params.id,
        req.body.produtoId,
        custoFornecedor,
        precoVendaFornecedor,
        req.body.observacao || null
      ]
    );
    res.status(201).json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.put("/api/fornecedores/:id/produtos/:produtoId", (req, res) => {
  try {
    const autorizador = validarSenhaAdministrativa(req.body?.pin);
    if (!autorizador) return res.status(403).json({ error: "Senha do gerente inválida." });

    const associacao = queryOne(
      `SELECT fornecedorId, produtoId FROM fornecedor_produtos
       WHERE fornecedorId = ? AND produtoId = ? AND ativo = 1`,
      [req.params.id, req.params.produtoId]
    );
    if (!associacao) return res.status(404).json({ error: "Associação ativa não encontrada." });

    const custoFornecedor = Number(req.body?.custoFornecedor);
    const precoVendaFornecedor = Number(req.body?.precoVendaFornecedor);
    if (!Number.isFinite(custoFornecedor) || custoFornecedor < 0 || !Number.isFinite(precoVendaFornecedor) || precoVendaFornecedor < 0) {
      return res.status(400).json({ error: "Custo e preço-base do fornecedor devem ser valores válidos." });
    }

    execute(
      `UPDATE fornecedor_produtos
       SET custoFornecedor = ?, precoVendaFornecedor = ?, observacao = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE fornecedorId = ? AND produtoId = ? AND ativo = 1`,
      [
        custoFornecedor,
        precoVendaFornecedor,
        String(req.body?.observacao || "").trim() || null,
        req.params.id,
        req.params.produtoId
      ]
    );
    registrarAuditoria(autorizador.id, "fornecedor_produto_atualizado", "fornecedor_produto", `${req.params.id}:${req.params.produtoId}`, {
      custoFornecedor,
      precoVendaFornecedor
    });
    res.json({ success: true });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.delete("/api/fornecedores/:id/produtos/:produtoId", (req, res) => {
  try {
    const resultado = execute(
      `UPDATE fornecedor_produtos
       SET ativo = 0, updatedAt = CURRENT_TIMESTAMP
       WHERE fornecedorId = ? AND produtoId = ? AND ativo = 1`,
      [req.params.id, req.params.produtoId]
    );
    if (!resultado.changes) return res.status(404).json({ error: "Associação ativa não encontrada." });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});


// 5. PRODUTOS
app.get("/api/produtos", (req, res) => {
  try {
    const somenteAtivos = String(req.query.ativos || "") === "1";
    const rows = queryAll<any>(`
      SELECT
        p.*,
        (
          SELECT c.data
          FROM itens_compra ic
          JOIN compras c ON c.id = ic.compraId
          WHERE ic.produtoId = p.id AND ic.unidade = p.unidade AND c.deletedAt IS NULL
          ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC
          LIMIT 1
        ) AS ultimaCompraEm,
        (
          SELECT f.nome
          FROM itens_compra ic
          JOIN compras c ON c.id = ic.compraId
          JOIN fornecedores f ON f.id = c.fornecedorId
          WHERE ic.produtoId = p.id AND ic.unidade = p.unidade AND c.deletedAt IS NULL
          ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC
          LIMIT 1
        ) AS ultimoFornecedorNome
        ,(SELECT COUNT(*) FROM fornecedor_produtos fp WHERE fp.produtoId = p.id AND fp.ativo = 1) AS quantidadeFornecedores
      FROM produtos p
      WHERE p.deletedAt IS NULL${somenteAtivos ? " AND p.ativo = 1" : ""}
      ORDER BY p.nome ASC
    `);
    const fornecedores = queryAll<any>(`
      SELECT
        fp.produtoId,
        fp.fornecedorId,
        f.nome AS fornecedorNome,
        f.referencia AS fornecedorReferencia,
        fp.custoFornecedor,
        fp.precoVendaFornecedor,
        (
          SELECT ic.custoUnitario
          FROM itens_compra ic
          JOIN compras c ON c.id = ic.compraId
          WHERE ic.produtoId = fp.produtoId
            AND c.fornecedorId = fp.fornecedorId
            AND c.deletedAt IS NULL
          ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC
          LIMIT 1
        ) AS ultimoCustoCompra,
        COALESCE(
          fp.custoFornecedor,
          (
            SELECT ic.custoUnitario
            FROM itens_compra ic
            JOIN compras c ON c.id = ic.compraId
            WHERE ic.produtoId = fp.produtoId
              AND c.fornecedorId = fp.fornecedorId
              AND c.deletedAt IS NULL
            ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC
            LIMIT 1
          ),
          0
        ) AS ultimoCusto,
        (
          SELECT c.data
          FROM itens_compra ic
          JOIN compras c ON c.id = ic.compraId
          WHERE ic.produtoId = fp.produtoId
            AND c.fornecedorId = fp.fornecedorId
            AND c.deletedAt IS NULL
          ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC
          LIMIT 1
        ) AS ultimaCompraEm
      FROM fornecedor_produtos fp
      JOIN fornecedores f ON f.id = fp.fornecedorId
      WHERE fp.ativo = 1 AND f.ativo = 1 AND f.deletedAt IS NULL
      ORDER BY f.nome ASC
    `);
    const fornecedoresPorProduto = new Map<string, any[]>();
    for (const fornecedor of fornecedores) {
      const lista = fornecedoresPorProduto.get(fornecedor.produtoId) || [];
      lista.push(fornecedor);
      fornecedoresPorProduto.set(fornecedor.produtoId, lista);
    }
    res.json(rows.map((produto) => ({
      ...produto,
      fornecedores: fornecedoresPorProduto.get(produto.id) || []
    })));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/produtos/:id/fornecedores", (req, res) => {
  try {
    const produto = queryOne("SELECT id FROM produtos WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
    if (!produto) return res.status(404).json({ error: "Produto não encontrado." });

    const fornecedores = queryAll(
      `SELECT fp.fornecedorId, fp.produtoId, f.referencia AS fornecedorReferencia, fp.custoFornecedor,
              fp.precoVendaFornecedor, fp.observacao, fp.ativo,
              f.nome as fornecedorNome, f.telefone as fornecedorTelefone,
              (SELECT ic.custoUnitario
               FROM itens_compra ic JOIN compras c ON c.id = ic.compraId
               WHERE c.fornecedorId = fp.fornecedorId AND ic.produtoId = fp.produtoId AND c.deletedAt IS NULL
               ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC LIMIT 1) as ultimoCustoCompra,
              COALESCE(fp.custoFornecedor, (SELECT ic.custoUnitario
               FROM itens_compra ic JOIN compras c ON c.id = ic.compraId
               WHERE c.fornecedorId = fp.fornecedorId AND ic.produtoId = fp.produtoId AND c.deletedAt IS NULL
               ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC LIMIT 1), 0) as ultimoCusto,
              (SELECT c.data
               FROM itens_compra ic JOIN compras c ON c.id = ic.compraId
               WHERE c.fornecedorId = fp.fornecedorId AND ic.produtoId = fp.produtoId AND c.deletedAt IS NULL
               ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC LIMIT 1) as ultimaCompraEm,
              (SELECT COUNT(DISTINCT c.id)
               FROM itens_compra ic JOIN compras c ON c.id = ic.compraId
               WHERE c.fornecedorId = fp.fornecedorId AND ic.produtoId = fp.produtoId AND c.deletedAt IS NULL) as comprasRealizadas
       FROM fornecedor_produtos fp
       JOIN fornecedores f ON f.id = fp.fornecedorId
       WHERE fp.produtoId = ? AND fp.ativo = 1 AND f.deletedAt IS NULL
       ORDER BY ultimaCompraEm DESC, f.nome ASC`,
      [req.params.id]
    );
    res.json(fornecedores);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

interface ConfiguracaoFornecedorProduto {
  fornecedorId: string;
  custoFornecedor: number;
  precoVendaFornecedor: number;
}

function normalizarConfiguracoesFornecedores(
  body: any,
  custoPadrao: number,
  precoVendaPadrao: number
): ConfiguracaoFornecedorProduto[] | null {
  const possuiConfiguracoes = Array.isArray(body?.fornecedores);
  const entradas = possuiConfiguracoes
    ? body.fornecedores
    : Array.isArray(body?.fornecedorIds)
      ? body.fornecedorIds.map((fornecedorId: unknown) => ({
          fornecedorId,
          custoFornecedor: custoPadrao,
          precoVendaFornecedor: precoVendaPadrao
        }))
      : null;
  if (entradas === null) return null;

  const configuracoes: ConfiguracaoFornecedorProduto[] = [];
  const ids = new Set<string>();
  for (const entrada of entradas) {
    const fornecedorId = String(entrada?.fornecedorId || "").trim();
    const custoFornecedor = Number(entrada?.custoFornecedor);
    const precoVendaFornecedor = Number(entrada?.precoVendaFornecedor);
    if (!fornecedorId) throw erroHttp("Selecione o fornecedor em todas as linhas.", 400);
    if (ids.has(fornecedorId)) throw erroHttp("O mesmo fornecedor não pode aparecer mais de uma vez no produto.", 400);
    if (!Number.isFinite(custoFornecedor) || custoFornecedor < 0) {
      throw erroHttp("Informe um custo válido em todas as linhas de fornecedor.", 400);
    }
    if (!Number.isFinite(precoVendaFornecedor) || precoVendaFornecedor < 0) {
      throw erroHttp("Informe um preço-base de venda válido em todas as linhas de fornecedor.", 400);
    }
    ids.add(fornecedorId);
    configuracoes.push({
      fornecedorId,
      custoFornecedor,
      precoVendaFornecedor
    });
  }

  if (configuracoes.length > 0) {
    const fornecedoresValidos = queryAll<{ id: string }>(
      `SELECT id FROM fornecedores
       WHERE id IN (${configuracoes.map(() => "?").join(",")})
         AND deletedAt IS NULL AND ativo = 1`,
      configuracoes.map((item) => item.fornecedorId)
    );
    if (fornecedoresValidos.length !== configuracoes.length) {
      throw erroHttp("Um ou mais fornecedores selecionados são inválidos.", 400);
    }
  }
  return configuracoes;
}

function salvarConfiguracoesFornecedoresProduto(
  produtoId: string,
  configuracoes: ConfiguracaoFornecedorProduto[]
) {
  execute("UPDATE fornecedor_produtos SET ativo = 0, updatedAt = CURRENT_TIMESTAMP WHERE produtoId = ?", [produtoId]);
  for (const configuracao of configuracoes) {
    execute(
      `INSERT INTO fornecedor_produtos
         (fornecedorId, produtoId, custoFornecedor, precoVendaFornecedor, ativo)
       VALUES (?, ?, ?, ?, 1)
       ON CONFLICT(fornecedorId, produtoId) DO UPDATE SET
         custoFornecedor = excluded.custoFornecedor,
         precoVendaFornecedor = excluded.precoVendaFornecedor,
         ativo = 1,
         updatedAt = CURRENT_TIMESTAMP`,
      [
        configuracao.fornecedorId,
        produtoId,
        configuracao.custoFornecedor,
        configuracao.precoVendaFornecedor
      ]
    );
  }
}

app.post("/api/produtos", (req, res) => {
  try {
    const { nome, codigo, unidade, precoVendaPadrao, custoPadrao, ativo } = req.body;
    const referenciaProduto = String(codigo || "").trim().toUpperCase();
    if (!nome || !unidade) {
      return res.status(400).json({ error: "Nome e unidade são obrigatórios." });
    }
    if (!Number.isFinite(Number(precoVendaPadrao)) || Number(precoVendaPadrao) < 0) {
      return res.status(400).json({ error: "O preço de venda não pode ser negativo." });
    }
    if (!Number.isFinite(Number(custoPadrao)) || Number(custoPadrao) < 0) {
      return res.status(400).json({ error: "O preço de custo não pode ser negativo." });
    }
    if (referenciaProduto.length > 4) {
      return res.status(400).json({ error: "A referência do produto deve possuir no máximo 4 caracteres." });
    }
    const configuracoesFornecedores = normalizarConfiguracoesFornecedores(
      req.body,
      Number(custoPadrao),
      Number(precoVendaPadrao)
    ) || [];
    const id = "prod_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
    runInTransaction(() => {
      execute(
        `INSERT INTO produtos (id, nome, codigo, unidade, precoVendaPadrao, custoPadrao, custoManual, custoOrigem, unidadeCompra, unidadeVenda, fatorConversao, venderUnidadeCompra, ativo)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?)`,
        [
          id,
          nome,
          referenciaProduto || null,
          unidade,
          Number(precoVendaPadrao),
          Number(custoPadrao),
          Number(custoPadrao),
          unidade,
          unidade,
          1,
          0,
          ativo !== undefined ? (ativo ? 1 : 0) : 1
        ]
      );
      salvarConfiguracoesFornecedoresProduto(id, configuracoesFornecedores);
    });
    const product = queryOne("SELECT * FROM produtos WHERE id = ?", [id]);
    res.status(201).json(product);
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.put("/api/produtos/:id", (req, res) => {
  try {
    const { id } = req.params;
    const { nome, codigo, unidade, precoVendaPadrao, custoPadrao, ativo } = req.body;
    const referenciaProduto = String(codigo || "").trim().toUpperCase();
    if (!nome || !unidade) {
      return res.status(400).json({ error: "Nome e unidade são obrigatórios." });
    }
    if (!Number.isFinite(Number(precoVendaPadrao)) || Number(precoVendaPadrao) < 0) {
      return res.status(400).json({ error: "O preço de venda não pode ser negativo." });
    }
    if (!Number.isFinite(Number(custoPadrao)) || Number(custoPadrao) < 0) {
      return res.status(400).json({ error: "O preço de custo não pode ser negativo." });
    }
    if (referenciaProduto.length > 4) {
      return res.status(400).json({ error: "A referência do produto deve possuir no máximo 4 caracteres." });
    }
    const configuracoesFornecedores = normalizarConfiguracoesFornecedores(
      req.body,
      Number(custoPadrao),
      Number(precoVendaPadrao)
    );
    const atual = queryOne<{ ativo: number }>("SELECT ativo FROM produtos WHERE id = ? AND deletedAt IS NULL", [id]);
    if (!atual) return res.status(404).json({ error: "Material não encontrado." });
    runInTransaction(() => {
      execute(
        `UPDATE produtos
         SET nome = ?, codigo = ?, unidade = ?, precoVendaPadrao = ?, custoPadrao = ?, custoManual = ?, custoOrigem = 'manual',
             unidadeCompra = ?, unidadeVenda = ?, fatorConversao = 1, venderUnidadeCompra = 0, ativo = ?, updatedAt = CURRENT_TIMESTAMP
         WHERE id = ? AND deletedAt IS NULL`,
        [
          nome,
          referenciaProduto || null,
          unidade,
          Number(precoVendaPadrao),
          Number(custoPadrao),
          Number(custoPadrao),
          unidade,
          unidade,
          // Campo não enviado mantém o valor atual: editar o material não pode inativá-lo.
          ativo === undefined || ativo === null ? atual.ativo : (Number(ativo) ? 1 : 0),
          id
        ]
      );
      if (configuracoesFornecedores !== null) {
        salvarConfiguracoesFornecedoresProduto(id, configuracoesFornecedores);
      }
    });
    const updated = queryOne("SELECT * FROM produtos WHERE id = ?", [id]);
    res.json(updated);
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.delete("/api/produtos/:id", exigirGerente, (req, res) => {
  try {
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) return res.status(403).json({ error: "Senha do gerente inválida. O material não foi arquivado." });
    const { id } = req.params;
    const produto = queryOne<any>("SELECT id, nome, codigo FROM produtos WHERE id = ? AND deletedAt IS NULL", [id]);
    if (!produto) return res.status(404).json({ error: "Material não encontrado ou já arquivado." });
    const nowStr = new Date().toISOString();
    runInTransaction(() => {
      execute("UPDATE produtos SET deletedAt = ?, ativo = 0, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [nowStr, id]);
      registrarAuditoria(administrador.id, "produto_arquivado", "produto", id, produto);
    });
    res.json({ success: true, message: "Produto excluído logicamente." });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// 5.1 ORÇAMENTOS
function carregarOrcamentoCompleto(id: string) {
  const orcamento = queryOne<any>(
    `SELECT o.*, c.nome AS clienteNome, c.telefone AS clienteTelefone, c.endereco AS clienteEndereco, c.documento AS clienteDocumento
     FROM orcamentos o
     JOIN clientes c ON c.id = o.clienteId
     WHERE o.id = ? AND o.deletedAt IS NULL`,
    [id]
  );
  if (!orcamento) return null;
  orcamento.items = queryAll<any>(
    `SELECT io.*, p.codigo AS referencia,
            COALESCE(
              NULLIF(io.fornecedorReferencia, ''),
              NULLIF(f.referencia, ''),
              (SELECT CASE WHEN COUNT(*) = 1 THEN MAX(fu.referencia) END
               FROM fornecedor_produtos fpu
               JOIN fornecedores fu ON fu.id = fpu.fornecedorId
               WHERE fpu.produtoId = io.produtoId AND fpu.ativo = 1
                 AND fu.ativo = 1 AND fu.deletedAt IS NULL)
            ) AS fornecedorReferenciaResolvida
     FROM itens_orcamento io
     LEFT JOIN produtos p ON p.id = io.produtoId
     LEFT JOIN fornecedores f ON f.id = io.fornecedorId
     WHERE io.orcamentoId = ?
     ORDER BY io.rowid ASC`,
    [id]
  ).map((item) => ({
    ...item,
    fornecedorReferencia: item.fornecedorReferenciaResolvida || item.fornecedorReferencia || null,
  }));
  return orcamento;
}

app.get("/api/clientes/:id/orcamento-vigente", (req, res) => {
  try {
    const vigente = queryOne<{ id: string }>(
      `SELECT id
       FROM orcamentos
       WHERE clienteId = ? AND status = 'aberto' AND deletedAt IS NULL
       ORDER BY numeroSequencial DESC
       LIMIT 1`,
      [req.params.id]
    );
    res.json(vigente ? carregarOrcamentoCompleto(vigente.id) : null);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/orcamentos", (_req, res) => {
  try {
    const registros = queryAll<any>(
      `SELECT id
       FROM orcamentos
       WHERE deletedAt IS NULL
       ORDER BY numeroSequencial DESC`
    );
    res.json(registros.map((item) => carregarOrcamentoCompleto(item.id)));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/orcamentos/aberto", (_req, res) => {
  try {
    const aberto = queryOne<{ id: string }>(
      `SELECT id
       FROM orcamentos
       WHERE status = 'aberto' AND deletedAt IS NULL
       ORDER BY createdAt DESC
       LIMIT 1`
    );
    res.json(aberto ? carregarOrcamentoCompleto(aberto.id) : null);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/orcamentos/proximo-numero", (_req, res) => {
  try {
    const resultado = queryOne<{ maxSeq: number }>(
      "SELECT COALESCE(MAX(numeroSequencial), 0) AS maxSeq FROM orcamentos"
    );
    res.json({ proximoNumero: Number(resultado?.maxSeq || 0) + 1 });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/orcamentos", (req, res) => {
  try {
    const { id: idInformado, clienteId, data, validade, desconto, observacoes, items, autorizacaoPreco } = req.body;
    if (!clienteId || !data || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Informe cliente, data e ao menos um item para o orçamento." });
    }
    const variantesDoOrcamento = items.map((item: any) => ({
      produtoId: String(item?.produtoId || ""),
      chave: `${String(item?.produtoId || "")}::${String(item?.fornecedorId || "")}`
    }));
    if (variantesDoOrcamento.some((item: any) => !item.produtoId) || new Set(variantesDoOrcamento.map((item: any) => item.chave)).size !== variantesDoOrcamento.length) {
      return res.status(400).json({ error: "A mesma combinação de produto e fornecedor não pode aparecer duas vezes no orçamento." });
    }
    if (!queryOne("SELECT id FROM clientes WHERE id = ? AND deletedAt IS NULL", [clienteId])) {
      return res.status(404).json({ error: "Cliente não encontrado." });
    }

    const resultado = runInTransaction(() => {
      const existente = idInformado
        ? queryOne<any>("SELECT * FROM orcamentos WHERE id = ? AND deletedAt IS NULL", [idInformado])
        : queryOne<any>(
            `SELECT * FROM orcamentos
             WHERE clienteId = ? AND status = 'aberto' AND deletedAt IS NULL
             ORDER BY numeroSequencial DESC LIMIT 1`,
            [clienteId]
          );
      if (idInformado && !existente) {
        throw erroHttp("Orçamento não encontrado para edição.", 404);
      }
      if (existente && existente.clienteId !== clienteId) {
        throw erroHttp("O orçamento informado pertence a outro cliente.", 409);
      }
      if (existente && existente.status !== "aberto") {
        throw erroHttp("Somente um orçamento aberto pode ser alterado.", 409);
      }
      const orcamentoId = existente?.id || ("orc_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16));
      let administradorAutorizador: UsuarioAdministrador | null = null;

      let subtotal = 0;
      const itensResolvidos = items.map((item: any, itemIndex: number) => {
        const produto = queryOne<any>("SELECT * FROM produtos WHERE id = ?", [item.produtoId]);
        if (!produto || produto.deletedAt || Number(produto.ativo) !== 1) throw erroHttpDetalhado(
          `O produto ${String(item.descricao || item.produtoId)} não está disponível para orçamento. Remova o item e tente novamente.`,
          409,
          "ORCAMENTO_PRODUTO_INDISPONIVEL",
          {
            itemIndex,
            produtoId: String(item.produtoId || ""),
            produtoCodigo: produto?.codigo || null,
            produtoNome: produto?.nome || String(item.descricao || ""),
            motivo: !produto ? "nao_encontrado" : produto.deletedAt ? "excluido" : "inativo",
          }
        );
        const quantidade = Number(item.quantidade);
        const precoUnitario = Number(item.precoUnitario);
        const descontoItem = Number(item.desconto || 0);
        const unidade = String(item.unidade || produto.unidade);
        if (unidade !== produto.unidade) throw erroHttp(`${produto.nome} deve usar a unidade ${produto.unidade}.`, 400);
        if (!Number.isFinite(quantidade) || quantidade <= 0 || !Number.isFinite(precoUnitario) || precoUnitario < 0 || !Number.isFinite(descontoItem) || descontoItem < 0) {
          throw erroHttp(`Quantidade, preço ou desconto inválido para ${produto.nome}.`, 400);
        }
        const total = (quantidade * precoUnitario) - descontoItem;
        if (total < 0) throw erroHttp(`O desconto de ${produto.nome} é maior que o valor do item.`, 400);
        const contextoPreco = resolverPrecoClienteProdutoFornecedor(
          clienteId,
          produto,
          item.fornecedorId ? String(item.fornecedorId) : null
        );
        subtotal += total;
        return {
          id: "ito_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16),
          produtoId: produto.id,
          descricao: String(item.descricao || produto.nome),
          quantidade,
          unidade,
          precoUnitario,
          desconto: descontoItem,
          total,
          faltante: item.faltante ? 1 : 0,
          fornecedorId: contextoPreco.fornecedorId,
          fornecedorReferencia: contextoPreco.fornecedorReferencia,
          precoMinimoSemPin: contextoPreco.precoMinimoSemPin
        };
      });

      const descontoGeral = Number(desconto || 0);
      if (!Number.isFinite(descontoGeral) || descontoGeral < 0 || descontoGeral > subtotal) {
        throw erroHttp("O desconto do orçamento deve estar entre zero e o subtotal.", 400);
      }
      const totalLiquido = subtotal - descontoGeral;
      const fatorPrecoEfetivo = subtotal > 0 ? totalLiquido / subtotal : 1;
      const itensQueExigemAutorizacao = itensResolvidos
        .map((item) => ({ ...item, precoEfetivo: item.precoUnitario * fatorPrecoEfetivo }))
        .filter((item) => Math.abs(item.precoEfetivo - item.precoMinimoSemPin) > 0.005);
      if (itensQueExigemAutorizacao.length > 0) {
        const administrador = getUsuarioAdministrador();
        if (!administrador?.operacaoHash) {
          throw erroHttp("Configure a senha de operação (Configurações → Usuários e senha de operação) antes de alterar preços.", 428);
        }
        administradorAutorizador = validarPinAdministrador(autorizacaoPreco?.pin);
        if (!administradorAutorizador) {
          throw erroHttp("Autorize o novo preço no campo do item antes de salvar o orçamento.", 403);
        }
      }

      if (existente) {
        execute(
          `UPDATE orcamentos
           SET clienteId = ?, data = ?, validade = ?, subtotal = ?, desconto = ?, totalLiquido = ?,
               observacoes = ?, updatedAt = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [clienteId, data, validade || null, subtotal, descontoGeral, totalLiquido, observacoes || null, orcamentoId]
        );
        execute("DELETE FROM itens_orcamento WHERE orcamentoId = ?", [orcamentoId]);
      } else {
        const sequencia = queryOne<{ maxSeq: number }>(
          "SELECT COALESCE(MAX(numeroSequencial), 0) AS maxSeq FROM orcamentos"
        );
        execute(
          `INSERT INTO orcamentos
             (id, numeroSequencial, clienteId, data, validade, subtotal, desconto, totalLiquido, status, observacoes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'aberto', ?)`,
          [
            orcamentoId,
            Number(sequencia?.maxSeq || 0) + 1,
            clienteId,
            data,
            validade || null,
            subtotal,
            descontoGeral,
            totalLiquido,
            observacoes || null
          ]
        );
      }

      for (const item of itensResolvidos) {
        execute(
          `INSERT INTO itens_orcamento
             (id, orcamentoId, produtoId, fornecedorId, fornecedorReferencia, descricao, quantidade, unidade, precoUnitario, desconto, total, faltante)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [item.id, orcamentoId, item.produtoId, item.fornecedorId, item.fornecedorReferencia, item.descricao, item.quantidade, item.unidade, item.precoUnitario, item.desconto, item.total, item.faltante]
        );
        salvarPrecoAutorizadoCliente(clienteId, item.produtoId, item.precoUnitario * fatorPrecoEfetivo, item.fornecedorId);
      }

      // O orçamento operacional é também a lista de pedido permanente deste
      // cliente. Ao converter em venda, a próxima conferência reabre desta base.
      execute("DELETE FROM cliente_orcamento_itens WHERE clienteId = ?", [clienteId]);
      for (const item of itensResolvidos) {
        execute(
          `INSERT INTO cliente_orcamento_itens
             (clienteId, produtoId, quantidade, precoUnitario, faltante, updatedAt)
           VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
           ON CONFLICT(clienteId, produtoId) DO UPDATE SET
             quantidade = excluded.quantidade,
             precoUnitario = excluded.precoUnitario,
             faltante = excluded.faltante,
             updatedAt = CURRENT_TIMESTAMP`,
          [clienteId, item.produtoId, item.quantidade, item.precoUnitario, item.faltante]
        );
      }

      if (existente && administradorAutorizador) {
        registrarAuditoria(
          administradorAutorizador.id,
          "orcamento_alterado",
          "orcamento",
          orcamentoId,
          { clienteId, quantidadeItens: itensResolvidos.length }
        );
      }

      if (itensQueExigemAutorizacao.length > 0 && administradorAutorizador) {
        registrarAuditoria(
          administradorAutorizador.id,
          "preco_orcamento_autorizado",
          "orcamento",
          orcamentoId,
          {
            clienteId,
            itens: itensQueExigemAutorizacao.map((item) => ({
              produtoId: item.produtoId,
              precoAtualCliente: item.precoMinimoSemPin,
              precoOrcado: item.precoEfetivo
            }))
          }
        );
      }

      return orcamentoId;
    });

    res.status(201).json(carregarOrcamentoCompleto(resultado));
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.post("/api/orcamentos/:id/cancelar", (req, res) => {
  try {
    const orcamento = queryOne<any>(
      "SELECT id, status FROM orcamentos WHERE id = ? AND deletedAt IS NULL",
      [req.params.id]
    );
    if (!orcamento) return res.status(404).json({ error: "Orçamento não encontrado." });
    if (orcamento.status !== "aberto") {
      return res.status(409).json({ error: "Somente o orçamento aberto pode ser cancelado." });
    }
    execute(
      "UPDATE orcamentos SET status = 'cancelado', updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
      [req.params.id]
    );
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.delete("/api/orcamentos/:id", (req, res) => {
  try {
    const orcamento = queryOne<any>(
      "SELECT id, clienteId FROM orcamentos WHERE id = ? AND deletedAt IS NULL",
      [req.params.id]
    );
    if (!orcamento) return res.status(404).json({ error: "Orçamento não encontrado." });
    runInTransaction(() => {
      execute(
        "UPDATE orcamentos SET deletedAt = CURRENT_TIMESTAMP, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
        [req.params.id]
      );
      execute("DELETE FROM cliente_orcamento_itens WHERE clienteId = ?", [orcamento.clienteId]);
    });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});


function bonusGeradoPorVenda(ids: string[]): Map<string, number> {
  const resultado = new Map<string, number>();
  if (ids.length === 0) return resultado;
  const marcadores = ids.map(() => "?").join(",");
  const movimentos = queryAll<{ vendaId: string; total: number }>(
    `SELECT vendaId, SUM(valor) AS total FROM (
       SELECT bm.vendaId, bm.valor
       FROM cliente_bonus_movimentos bm
       WHERE bm.tipo = 'credito' AND bm.deletedAt IS NULL
         AND (bm.observacao LIKE 'Crédito excedente da devolução%' OR bm.id='credito_devolucao_' || bm.vendaId)
         AND bm.vendaId IN (${marcadores})
       UNION ALL
       SELECT a.vendaId, bm.valor
       FROM cliente_bonus_movimentos bm
       JOIN (
         SELECT recebimentoId, MIN(vendaId) AS vendaId
         FROM recebimento_alocacoes
         WHERE deletedAt IS NULL
         GROUP BY recebimentoId
         HAVING COUNT(DISTINCT vendaId) = 1
       ) a ON a.recebimentoId = bm.recebimentoId
       WHERE bm.tipo = 'credito' AND bm.deletedAt IS NULL AND bm.vendaId IS NULL
         AND a.vendaId IN (${marcadores})
     ) creditos GROUP BY vendaId`,
    [...ids, ...ids]
  );
  for (const movimento of movimentos) resultado.set(movimento.vendaId, Math.round(Number(movimento.total) * 100) / 100);
  return resultado;
}

const valorDevolvidoEmBonusSql = (alias: string) =>
  `(COALESCE(${alias}.creditoLinhaDevolucao,0) + COALESCE((SELECT SUM(d.valorCredito) FROM devolucoes_venda d WHERE d.vendaId = ${alias}.id AND d.modalidade = 'bonus_integral'), 0))`;

function carregarDetalhesVenda(venda: any) {
  venda.comprovantesFinalizacao = carregarComprovantesFinalizacao('vale', venda.id);
  venda.origemSaldo = carregarOrigemSaldo(venda);
  venda.bonusGeradoVenda = bonusGeradoPorVenda([venda.id]).get(venda.id) || 0;
  venda.items = queryAll<any>(
    `SELECT iv.*,
            p.codigo as referencia,
            COALESCE(
              NULLIF(iv.fornecedorReferencia, ''),
              NULLIF(f.referencia, ''),
              (SELECT CASE WHEN COUNT(*) = 1 THEN MAX(fu.referencia) END
               FROM fornecedor_produtos fpu
               JOIN fornecedores fu ON fu.id = fpu.fornecedorId
               WHERE fpu.produtoId = iv.produtoId AND fpu.ativo = 1
                 AND fu.ativo = 1 AND fu.deletedAt IS NULL)
            ) as fornecedorReferenciaResolvida,
            (COALESCE((SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = iv.id), 0) + ${devolvidoEmOutraVendaSql("iv")}) as quantidadeDevolvida,
            iv.quantidade - COALESCE((SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = iv.id), 0) - ${devolvidoEmOutraVendaSql("iv")} as quantidadeDisponivel
     FROM itens_venda iv
     LEFT JOIN produtos p ON p.id = iv.produtoId
     LEFT JOIN fornecedores f ON f.id = iv.fornecedorId
     WHERE iv.vendaId = ?`,
    [venda.id]
  ).map((item) => ({
    ...item,
    fornecedorReferencia: item.fornecedorReferenciaResolvida || item.fornecedorReferencia || null,
  }));
  venda.devolucoes = queryAll<any>(
    `SELECT * FROM devolucoes_venda WHERE vendaId = ? ORDER BY createdAt DESC`,
    [venda.id]
  );
  for (const devolucao of venda.devolucoes) {
    devolucao.items = queryAll(
      `SELECT idv.*, iv.descricao, iv.unidade
       FROM itens_devolucao idv
       JOIN itens_venda iv ON iv.id = idv.itemVendaId
       WHERE idv.devolucaoId = ?`,
      [devolucao.id]
    );
  }
  venda.totalMercadoriasAposDevolucoes = Math.round((Number(venda.totalLiquido) - venda.devolucoes.reduce((total: number, devolucao: any) => total + (devolucao.modalidade === "bonus_integral" ? Number(devolucao.valorCredito) : 0), 0)) * 100) / 100;
  venda.instrumentoRecebimento = queryOne(
    `SELECT tipo, emitente, numeroDocumento, cpfTitular, cpfTerceiro, banco, valor, vencimento, status, observacao
     FROM instrumentos_recebimento
     WHERE vendaId = ? AND deletedAt IS NULL
     ORDER BY createdAt DESC LIMIT 1`,
    [venda.id]
  ) || null;
  venda.parcelas = queryAll(
    `SELECT id, vendaId, numero, vencimento, valor, valorPago, saldo, status, createdAt, updatedAt
     FROM vale_parcelas
     WHERE vendaId = ? AND deletedAt IS NULL
     ORDER BY vencimento ASC, numero ASC`,
    [venda.id]
  );
  venda.historicoMovimentacoes = queryAll<any>(
    `SELECT a.id, a.acao, a.createdAt, a.detalhes, u.nome AS usuarioNome,
            oc.id AS ordemId, oc.numeroSequencial AS numeroOrdem
     FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuarioId
     LEFT JOIN ordens_cobranca oc ON a.entidade = 'ordem_cobranca' AND oc.id = a.entidadeId
     WHERE (a.entidade IN ('venda', 'vale') AND a.entidadeId = ?)
        OR (a.entidade = 'recebimento_cliente' AND a.entidadeId IN (SELECT recebimentoId FROM recebimento_alocacoes WHERE vendaId = ?))
        OR (a.entidade = 'pagamento' AND a.entidadeId IN (SELECT id FROM pagamentos WHERE vendaId = ?))
        OR (a.entidade = 'ordem_cobranca' AND a.entidadeId IN (SELECT ordemId FROM ordem_cobranca_vales WHERE vendaId = ?))
     ORDER BY a.createdAt DESC, a.rowid DESC`, [venda.id, venda.id, venda.id, venda.id]
  ).map(evento => { let detalhes = {}; try { detalhes = JSON.parse(evento.detalhes || '{}'); } catch {} return { ...evento, detalhes, descricao: textoHistoricoOrdem(evento.acao, detalhes) }; });
  venda.recebimentos = queryAll<{ id: string }>(
    `SELECT DISTINCT rc.id
     FROM recebimento_alocacoes a
     JOIN recebimentos_cliente rc ON rc.id = a.recebimentoId
     WHERE a.vendaId = ? AND rc.deletedAt IS NULL AND rc.status IN ('ativo', 'recusado')
     ORDER BY rc.data DESC, rc.createdAt DESC`,
    [venda.id]
  ).map((item) => carregarRecebimentoGerenciavel(item.id)).filter(Boolean);
  if (venda.parcelas.length === 0 && venda.vencimento) {
    const total = Number(venda.totalLiquido || 0);
    const pago = Math.min(total, Math.max(0, Number(venda.valorPago || 0)));
    const saldo = saldoVale(venda.id, total, pago);
    venda.parcelas = [{
      id: `parcela_legada_${venda.id}`,
      vendaId: venda.id,
      numero: 1,
      vencimento: venda.vencimento,
      valor: total,
      valorPago: pago,
      saldo,
      status: venda.status === "cancelada" ? "cancelada" : saldo <= 0.005 ? "paga" : "pendente",
      createdAt: venda.createdAt,
      updatedAt: venda.updatedAt,
    }];
  }
  anexarFinanceiroVales([venda]);
  return venda;
}

// Evita quatro consultas adicionais por venda nas telas de listagem e relatório.
// O detalhamento completo é carregado em lotes e distribuído em memória por ID.
function carregarDetalhesVendasEmLote(vendas: any[]) {
  if (vendas.length === 0) return vendas;
  const ids = vendas.map((venda) => venda.id);
  const bonusPorVenda = bonusGeradoPorVenda(ids);
  const marcadores = ids.map(() => "?").join(",");
  const agrupar = (linhas: any[], chave: string) => {
    const mapa = new Map<string, any[]>();
    linhas.forEach((linha) => {
      const grupo = mapa.get(linha[chave]);
      if (grupo) grupo.push(linha); else mapa.set(linha[chave], [linha]);
    });
    return mapa;
  };

  const itensPorVenda = agrupar(queryAll<any>(
    `SELECT iv.*,
            p.codigo as referencia,
            COALESCE(
              NULLIF(iv.fornecedorReferencia, ''),
              NULLIF(f.referencia, ''),
              (SELECT CASE WHEN COUNT(*) = 1 THEN MAX(fu.referencia) END
               FROM fornecedor_produtos fpu
               JOIN fornecedores fu ON fu.id = fpu.fornecedorId
               WHERE fpu.produtoId = iv.produtoId AND fpu.ativo = 1
                 AND fu.ativo = 1 AND fu.deletedAt IS NULL)
            ) as fornecedorReferenciaResolvida,
            (COALESCE((SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = iv.id), 0) + ${devolvidoEmOutraVendaSql("iv")}) as quantidadeDevolvida,
            iv.quantidade - COALESCE((SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = iv.id), 0) - ${devolvidoEmOutraVendaSql("iv")} as quantidadeDisponivel
     FROM itens_venda iv
     LEFT JOIN produtos p ON p.id = iv.produtoId
     LEFT JOIN fornecedores f ON f.id = iv.fornecedorId
     WHERE iv.vendaId IN (${marcadores})`, ids
  ).map((item) => ({
    ...item,
    fornecedorReferencia: item.fornecedorReferenciaResolvida || item.fornecedorReferencia || null,
  })), "vendaId");
  const devolucoes = queryAll<any>(
    `SELECT * FROM devolucoes_venda WHERE vendaId IN (${marcadores}) ORDER BY createdAt DESC`, ids
  );
  const devolucoesPorVenda = agrupar(devolucoes, "vendaId");
  const idsDevolucoes = devolucoes.map((devolucao) => devolucao.id);
  const itensPorDevolucao = idsDevolucoes.length > 0
    ? agrupar(queryAll<any>(
        `SELECT idv.*, iv.descricao, iv.unidade
         FROM itens_devolucao idv
         JOIN itens_venda iv ON iv.id = idv.itemVendaId
         WHERE idv.devolucaoId IN (${idsDevolucoes.map(() => "?").join(",")})`, idsDevolucoes
      ), "devolucaoId")
    : new Map<string, any[]>();
  devolucoes.forEach((devolucao) => { devolucao.items = itensPorDevolucao.get(devolucao.id) || []; });

  const instrumentos = queryAll<any>(
    `SELECT vendaId, tipo, emitente, numeroDocumento, cpfTitular, cpfTerceiro, banco, valor, vencimento, status, observacao, createdAt
     FROM instrumentos_recebimento
     WHERE vendaId IN (${marcadores}) AND deletedAt IS NULL
     ORDER BY createdAt DESC`, ids
  );
  const instrumentoPorVenda = new Map<string, any>();
  instrumentos.forEach((instrumento) => {
    if (!instrumentoPorVenda.has(instrumento.vendaId)) instrumentoPorVenda.set(instrumento.vendaId, instrumento);
  });
  const parcelasPorVenda = agrupar(queryAll<any>(
    `SELECT id, vendaId, numero, vencimento, valor, valorPago, saldo, status, createdAt, updatedAt
     FROM vale_parcelas
     WHERE vendaId IN (${marcadores}) AND deletedAt IS NULL
     ORDER BY vencimento ASC, numero ASC`, ids
  ), "vendaId");

  const comprovantesPorVenda = agrupar(queryAll<any>(
    `SELECT id, documentoId, data, documento FROM comprovantes_finalizacao
     WHERE tipo='vale' AND documentoId IN (${marcadores}) ORDER BY data DESC, rowid DESC`, ids
  ).map(c => ({ ...c, documento: JSON.parse(c.documento) })), 'documentoId');
  vendas.forEach((venda) => {
    venda.comprovantesFinalizacao = (comprovantesPorVenda.get(venda.id) || []).map(({ id, data, documento }) => ({ id, data, documento }));
    venda.origemSaldo = carregarOrigemSaldo(venda);
    venda.bonusGeradoVenda = bonusPorVenda.get(venda.id) || 0;
    venda.items = itensPorVenda.get(venda.id) || [];
    venda.devolucoes = devolucoesPorVenda.get(venda.id) || [];
    venda.totalMercadoriasAposDevolucoes = Math.round((Number(venda.totalLiquido) - venda.devolucoes.reduce((total: number, devolucao: any) => total + (devolucao.modalidade === "bonus_integral" ? Number(devolucao.valorCredito) : 0), 0)) * 100) / 100;
    venda.instrumentoRecebimento = instrumentoPorVenda.get(venda.id) || null;
    venda.parcelas = parcelasPorVenda.get(venda.id) || [];
    if (venda.parcelas.length === 0 && venda.vencimento) {
      const total = Number(venda.totalLiquido || 0);
      const pago = Math.min(total, Math.max(0, Number(venda.valorPago || 0)));
      const saldo = saldoVale(venda.id, total, pago);
      venda.parcelas = [{
        id: `parcela_legada_${venda.id}`, vendaId: venda.id, numero: 1, vencimento: venda.vencimento,
        valor: total, valorPago: pago, saldo,
        status: venda.status === "cancelada" ? "cancelada" : saldo <= 0.005 ? "paga" : "pendente",
        createdAt: venda.createdAt, updatedAt: venda.updatedAt,
      }];
    }
  });
  anexarFinanceiroVales(vendas);
  return vendas;
}

// 6. VENDAS
app.get("/api/vendas", (req, res) => {
  try {
    executarProgramacaoFinanceira();
    const rows = queryAll<any>(
      `SELECT v.*,
              c.nome as clienteNome,
              c.telefone as clienteTelefone,
              c.endereco as clienteEndereco,
              c.documento as clienteDocumento,
              COALESCE((SELECT SUM(CASE WHEN bm.tipo = 'credito' THEN bm.valor ELSE -bm.valor END) FROM cliente_bonus_movimentos bm WHERE bm.clienteId = v.clienteId AND bm.deletedAt IS NULL), 0) as saldoBonus,
              (SELECT u.nome FROM usuarios u WHERE u.id = v.vendedorId) as vendedorNome,
              COALESCE(
                (SELECT p.formaPagamento FROM pagamentos p WHERE p.vendaId = v.id AND p.deletedAt IS NULL ORDER BY p.createdAt ASC LIMIT 1),
                CASE WHEN v.saldoRestante > 0 THEN 'vale' ELSE NULL END
              ) as formaPagamento,
              (SELECT p.parcelasCartao FROM pagamentos p WHERE p.vendaId = v.id AND p.deletedAt IS NULL ORDER BY p.createdAt ASC LIMIT 1) as parcelasCartao,
              NULLIF(MAX(
                COALESCE((SELECT MAX(p.data) FROM pagamentos p WHERE p.vendaId = v.id AND p.deletedAt IS NULL), ''),
                COALESCE((SELECT MAX(rc.data)
                          FROM recebimento_alocacoes ra
                          JOIN recebimentos_cliente rc ON rc.id = ra.recebimentoId
                          WHERE ra.vendaId = v.id AND ra.deletedAt IS NULL
                            AND rc.deletedAt IS NULL AND rc.status = 'ativo'), '')
              ), '') as ultimoPagamentoData
       FROM vendas v
       JOIN clientes c ON v.clienteId = c.id
       WHERE v.deletedAt IS NULL
       ORDER BY v.numeroSequencial DESC`
    );
    
    carregarDetalhesVendasEmLote(rows);
    
    res.json(rows);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/vendas/proximo-numero", (req, res) => {
  try {
    const result = queryOne<{ maxSeq: number }>(
      "SELECT COALESCE(MAX(numeroSequencial), 0) as maxSeq FROM vendas"
    );
    const nextSeq = (result?.maxSeq || 0) + 1;
    res.json({ proximoNumero: nextSeq });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/vendas/:id", (req, res) => {
  try {
    executarProgramacaoFinanceira();
    const venda = queryOne<any>(
      `SELECT v.*,
              c.nome as clienteNome,
              c.telefone as clienteTelefone,
              c.endereco as clienteEndereco,
              c.documento as clienteDocumento,
              COALESCE((SELECT SUM(CASE WHEN bm.tipo = 'credito' THEN bm.valor ELSE -bm.valor END) FROM cliente_bonus_movimentos bm WHERE bm.clienteId = v.clienteId AND bm.deletedAt IS NULL), 0) as saldoBonus,
              (SELECT u.nome FROM usuarios u WHERE u.id = v.vendedorId) as vendedorNome,
              COALESCE(
                (SELECT p.formaPagamento FROM pagamentos p WHERE p.vendaId = v.id AND p.deletedAt IS NULL ORDER BY p.createdAt ASC LIMIT 1),
                CASE WHEN v.saldoRestante > 0 THEN 'vale' ELSE NULL END
              ) as formaPagamento,
              (SELECT p.parcelasCartao FROM pagamentos p WHERE p.vendaId = v.id AND p.deletedAt IS NULL ORDER BY p.createdAt ASC LIMIT 1) as parcelasCartao,
              NULLIF(MAX(
                COALESCE((SELECT MAX(p.data) FROM pagamentos p WHERE p.vendaId = v.id AND p.deletedAt IS NULL), ''),
                COALESCE((SELECT MAX(rc.data)
                          FROM recebimento_alocacoes ra
                          JOIN recebimentos_cliente rc ON rc.id = ra.recebimentoId
                          WHERE ra.vendaId = v.id AND ra.deletedAt IS NULL
                            AND rc.deletedAt IS NULL AND rc.status = 'ativo'), '')
              ), '') as ultimoPagamentoData
       FROM vendas v
       JOIN clientes c ON v.clienteId = c.id
       WHERE v.id = ? AND v.deletedAt IS NULL`,
      [req.params.id]
    );
    if (!venda) return res.status(404).json({ error: "Venda não encontrada." });
    res.json(carregarDetalhesVenda(venda));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/vendas", (req, res) => {
  const requestId = "venda_" + crypto.randomUUID().replace(/-/g, "").substring(0, 12);
  try {
    const {
      clienteId,
      data,
      descontoGeral, // General discount applied to the subtotal
      items,         // Array of { produtoId, descricao, quantidade, unidade, precoUnitario, descontoItem }
      valorPago,     // Amount paid immediately
      formaPagamento,// e.g. "pix", "dinheiro"
      parcelasCartao,
      vencimento,    // YYYY-MM-DD
      parcelas,
      observacoes,
      autorizacaoPreco,
      instrumentoRecebimento,
      orcamentoId
    } = req.body;

    if (!clienteId || !data || !items || !Array.isArray(items) || items.length === 0) {
      throw erroHttpDetalhado("Dados da venda incompletos ou vazios.", 400, "VENDA_DADOS_INCOMPLETOS", {
        clienteInformado: Boolean(clienteId),
        dataInformada: Boolean(data),
        quantidadeItens: Array.isArray(items) ? items.length : null,
      });
    }
    if (!dataFinanceiraValida(String(data))) throw erroHttp("Informe uma data válida para a venda (ano com quatro dígitos, a partir de 1900).", 400);
    const observacoesVenda = String(observacoes || "").trim();
    if (observacoesVenda.length > 100) {
      throw erroHttpDetalhado(
        "A observação da venda deve possuir no máximo 100 caracteres.",
        400,
        "VENDA_OBSERVACAO_INVALIDA",
        { quantidadeCaracteres: observacoesVenda.length, limite: 100 }
      );
    }
    const variantesDaVenda = items.map((item: any) => ({
      produtoId: String(item?.produtoId || ""),
      chave: `${String(item?.produtoId || "")}::${String(item?.fornecedorId || "")}::${String(item?.itemOrigemId || "")}`
    }));
    if (variantesDaVenda.some((item: any) => !item.produtoId) || new Set(variantesDaVenda.map((item: any) => item.chave)).size !== variantesDaVenda.length) {
      throw erroHttpDetalhado(
        "A mesma combinação de produto e fornecedor não pode aparecer duas vezes na venda.",
        400,
        "VENDA_ITEM_DUPLICADO",
        { variantes: variantesDaVenda.map((item: any) => item.chave) }
      );
    }

    const nextSeqRow = queryOne<{ maxSeq: number }>("SELECT COALESCE(MAX(numeroSequencial), 0) as maxSeq FROM vendas");
    const nextSeq = (nextSeqRow?.maxSeq || 0) + 1;

    const vendaId = "vend_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);

    // Atomically execute inside transaction
    const resultVenda = runInTransaction(() => {
      if (orcamentoId) {
        const orcamento = queryOne<any>(
          "SELECT clienteId, status FROM orcamentos WHERE id = ? AND deletedAt IS NULL",
          [orcamentoId]
        );
        if (!orcamento || orcamento.status !== "aberto" || orcamento.clienteId !== clienteId) {
          throw erroHttp("O orçamento informado não está aberto para este cliente.", 409);
        }
      }

      let subtotal = 0;
      let custoTotalAcumulado = 0;
      let lucroBrutoAcumulado = 0;

      // Prepare item insertions
      const origensDevolucao = new Set<string>();
      const resolvedItems = items.map((it: any, itemIndex: number) => {
        if (Number(it.quantidade)<0 || it.itemOrigemId) return resolverLinhaDevolucao(it,clienteId,vendaId,origensDevolucao,undefined,!!validarPinAdministrador(autorizacaoPreco?.pin));
        const prod = queryOne<any>("SELECT * FROM produtos WHERE id = ?", [it.produtoId]);
        if (!prod || prod.deletedAt || Number(prod.ativo) !== 1) {
          const motivo = !prod ? "nao_encontrado" : prod.deletedAt ? "excluido" : "inativo";
          throw erroHttpDetalhado(
            `O produto "${String(prod?.nome || it.descricao || it.produtoId)}" está ${motivo === "inativo" ? "inativo" : "indisponível"}. Remova o item da venda e tente novamente.`,
            409,
            "VENDA_PRODUTO_INDISPONIVEL",
            {
              itemIndex,
              produtoId: String(it.produtoId || ""),
              produtoCodigo: prod?.codigo || null,
              produtoNome: prod?.nome || String(it.descricao || ""),
              fornecedorId: it.fornecedorId ? String(it.fornecedorId) : null,
              motivo,
            }
          );
        }

        const qty = Number(it.quantidade);
        const precoUnit = Number(it.precoUnitario);
        const descItem = Number(it.desconto || 0);
        const unidadeItem = it.unidade || prod.unidade;

        if (unidadeItem !== prod.unidade) {
          throw new Error(`A venda de ${prod.nome} deve ser registrada em ${prod.unidade}.`);
        }

        if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(precoUnit) || precoUnit < 0 || !Number.isFinite(descItem) || descItem < 0) {
          throw new Error(`Quantidade, preço ou desconto inválido para o produto ${prod.nome}.`);
        }

        const contextoPreco = resolverPrecoClienteProdutoFornecedor(
          clienteId,
          prod,
          it.fornecedorId ? String(it.fornecedorId) : null
        );
        const custoUnit = contextoPreco.custoUnitario;

        // Calculate totals
        const totalItem = totalItemVenda(qty, precoUnit, descItem);
        const totalCustoItem = qty * custoUnit;
        const lucroItem = totalItem - totalCustoItem;

        subtotal += totalItem;

        return {
          id: "itv_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16),
          produtoId: it.produtoId,
          descricao: it.descricao || prod.nome,
          quantidade: qty,
          unidade: unidadeItem,
          precoUnitario: precoUnit,
          custoUnitario: custoUnit,
          desconto: descItem,
          total: totalItem,
          custoTotal: totalCustoItem,
          lucroBruto: lucroItem,
          fornecedorId: contextoPreco.fornecedorId,
          fornecedorReferencia: contextoPreco.fornecedorReferencia,
          precoMinimoSemPin: contextoPreco.precoMinimoSemPin
        };
      });

      // Calcule subtotal, desconto geral e total líquido automaticamente
      const totais = totaisVenda(resolvedItems, Number(descontoGeral || 0));
      subtotal = totais.subtotal;
      const descGeral = totais.desconto;
      const totalLiquido = totais.totalLiquido;
      validarTotalEsperado(req.body?.totalEsperado, totalLiquido);
      const bonusInicial = Math.round(Number(req.body.bonusUtilizado ?? (formaPagamento === 'bonus' ? valorPago : 0)) * 100) / 100;
      const recebidoInicial = formaPagamento === 'bonus' ? 0 : Number(valorPago || 0);
      const vPago = Math.round((recebidoInicial + bonusInicial) * 100) / 100;
      if (![bonusInicial,recebidoInicial].every(Number.isFinite) || bonusInicial<0 || recebidoInicial<0) throw erroHttp('Valor recebido e bônus devem ser válidos e não negativos.',400);
      const saldoRestante = totalLiquido - vPago;
      const usandoCreditoCarteira = formaPagamento === "bonus";
      const parcelasCartaoResolvidas = normalizarParcelasCartao(String(formaPagamento || ""), parcelasCartao);

      const formasComInstrumento = new Set([
        "cheque_emitente",
        "cheque_terceiro"
      ]);
      const exigeInstrumento = formasComInstrumento.has(String(formaPagamento || ""));

      if (exigeInstrumento && formaPagamento === "cheque_emitente" && instrumentoRecebimento) {
        // Cheque do próprio cliente: completa nome e CPF/CNPJ pelo cadastro quando vierem vazios.
        const clienteEmitente = queryOne<{ nome: string; documento: string | null }>("SELECT nome, documento FROM clientes WHERE id = ?", [clienteId]);
        if (!String(instrumentoRecebimento.cpfTitular || "").trim() && clienteEmitente?.documento) instrumentoRecebimento.cpfTitular = clienteEmitente.documento;
        if (!String(instrumentoRecebimento.emitente || "").trim() && clienteEmitente?.nome) instrumentoRecebimento.emitente = clienteEmitente.nome;
      }
      if (exigeInstrumento) {
        const emitente = String(instrumentoRecebimento?.emitente || "").trim();
        const numeroDocumento = String(instrumentoRecebimento?.numeroDocumento || "").trim();
        const vencimentoInstrumento = String(instrumentoRecebimento?.vencimento || "").trim();
        validarDadosCheque(String(formaPagamento), {
          vencimento: vencimentoInstrumento,
          cpfTitular: instrumentoRecebimento?.cpfTitular,
          cpfTerceiro: instrumentoRecebimento?.cpfTerceiro,
          banco: instrumentoRecebimento?.banco,
          numeroCheque: numeroDocumento,
        });
        if (!emitente) throw erroHttp("Não foi possível identificar o emitente do cheque.", 400);
        if (recebidoInicial <= 0) {
          throw erroHttp("Cheque ou duplicata exige um valor recebido maior que zero.", 400);
        }
      }

      if (totalLiquido < 0) {
        throw new Error("O desconto geral não pode ser maior que o subtotal.");
      }
      if (!Number.isFinite(vPago) || vPago < 0 || vPago > totalLiquido + 0.005) {
        throw erroHttp("O valor recebido deve estar entre zero e o total da venda.", 400);
      }
      if (bonusInicial>0 || usandoCreditoCarteira) {
        const saldoBonus = queryOne<{ saldo: number }>(
          `SELECT COALESCE(SUM(CASE WHEN tipo = 'credito' THEN valor ELSE -valor END), 0) as saldo
           FROM cliente_bonus_movimentos
           WHERE clienteId = ? AND deletedAt IS NULL`,
          [clienteId]
        )?.saldo || 0;
        if (vPago <= 0) {
          throw erroHttp("Este cliente não possui crédito disponível para aplicar.", 400);
        }
        if (bonusInicial > saldoBonus + 0.005) {
          throw erroHttp("O crédito informado é maior que o saldo disponível na carteira.", 409);
        }
      }

      // O desconto geral também reduz o preço real dos produtos e não pode ser
      // usado para contornar a autorização administrativa.
      const subtotalPositivo = resolvedItems.filter(i=>i.quantidade>0).reduce((s,i)=>s+i.total,0);
      const fatorPrecoEfetivo = subtotalPositivo > 0 ? (subtotalPositivo-descGeral)/subtotalPositivo : 1;
      const itensQueExigemAutorizacao = resolvedItems.filter(i=>i.quantidade>0)
        .map((item) => ({ ...item, precoEfetivo: item.precoUnitario * fatorPrecoEfetivo }))
        .filter((item) => Math.abs(item.precoEfetivo - item.precoMinimoSemPin) > 0.005);
      let administradorAutorizador: UsuarioAdministrador | null = null;

      if (itensQueExigemAutorizacao.length > 0 || origensDevolucao.size > 0) {
        const administrador = getUsuarioAdministrador();
        if (!administrador?.operacaoHash) {
          throw erroHttp("Configure a senha de operação (Configurações → Usuários e senha de operação) antes de alterar preços.", 428);
        }

        administradorAutorizador = validarPinAdministrador(autorizacaoPreco?.pin);
        if (!administradorAutorizador) {
          throw erroHttp("Informe a senha de operação para autorizar os preços ou a devolução antes de registrar a venda.", 403);
        }
      }

      const status = saldoRestante <= 0 ? "paga" : "pendente";
      const parcelasResolvidas = saldoRestante > 0
        ? normalizarParcelasVale(
            Array.isArray(parcelas) && parcelas.length > 0
              ? parcelas
              : [{ vencimento, valor: totalLiquido }],
            totalLiquido
          )
        : [];
      const vencimentoPrincipal = parcelasResolvidas[0]?.vencimento || vencimento || null;

      // Insert Venda
      execute(
        `INSERT INTO vendas (id, numeroSequencial, clienteId, vendedorId, data, subtotal, desconto, totalLiquido, valorPago, saldoRestante, status, vencimento, observacoes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [vendaId, nextSeq, clienteId, usuarioDaRequisicao(req)?.id || null, data, subtotal, descGeral, totalLiquido, vPago, saldoRestante, status, vencimentoPrincipal, observacoesVenda || null]
      );
      if (parcelasResolvidas.length > 0) {
        inserirParcelasVale(vendaId, parcelasResolvidas);
        recalcularParcelasVale(vendaId);
      }

      ajustarCreditoLinhas(vendaId,clienteId,totais.creditoLinhaDevolucao);
      // Insert Itens Venda
      for (const it of resolvedItems) {
        execute(
          `INSERT INTO itens_venda (id, vendaId, produtoId, fornecedorId, fornecedorReferencia, descricao, quantidade, unidade, precoUnitario, custoUnitario, desconto, total, custoTotal, lucroBruto)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [it.id, vendaId, it.produtoId, it.fornecedorId, it.fornecedorReferencia, it.descricao, it.quantidade, it.unidade, it.precoUnitario, it.custoUnitario, it.desconto, it.total, it.custoTotal, it.lucroBruto]
        );
        if ('itemOrigemId' in it && it.itemOrigemId) execute('UPDATE itens_venda SET itemOrigemId=?,itemPrecoOrigemId=? WHERE id=?',[it.itemOrigemId,it.itemPrecoOrigemId,it.id]);
      }

      // Se houver pagamento inicial, registrar
      if (vPago > 0 && bonusInicial === 0) {
        const pagId = "pag_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
        execute(
          `INSERT INTO pagamentos (id, clienteId, vendaId, data, valor, formaPagamento, parcelasCartao, observacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [pagId, clienteId, vendaId, data, vPago, formaPagamento || "pix", parcelasCartaoResolvidas, "Pagamento inicial da venda #" + nextSeq]
        );
      }
      if (bonusInicial > 0) {
        const recebimentoId = 'rec_'+crypto.randomUUID();
        const pagamentoId = 'pag_'+crypto.randomUUID();
        const formaInicial = formaPagamento === 'vale' || recebidoInicial === 0 ? 'bonus' : formaPagamento;
        execute(`INSERT INTO pagamentos (id,clienteId,vendaId,data,valor,formaPagamento,parcelasCartao,recebimentoId,observacao)
          VALUES (?,?,?,?,?,?,?,?,?)`,[pagamentoId,clienteId,vendaId,data,recebidoInicial,formaInicial,parcelasCartaoResolvidas,recebimentoId,'Pagamento inicial com bônus']);
        execute(`INSERT INTO recebimentos_cliente (id,clienteId,data,valorRecebido,valorAplicado,bonusUtilizado,bonusGerado,formaPagamento,parcelasCartao,pagamentoId)
          VALUES (?,?,?,?,?,?,0,?,?,?)`,[recebimentoId,clienteId,data,recebidoInicial,vPago,bonusInicial,formaInicial,parcelasCartaoResolvidas,pagamentoId]);
        execute(`INSERT INTO recebimento_alocacoes (id,recebimentoId,vendaId,valor,saldoAntes,saldoDepois) VALUES (?,?,?,?,?,?)`,
          ['alo_'+crypto.randomUUID(),recebimentoId,vendaId,vPago,totalLiquido,saldoRestante]);
        execute(`INSERT INTO cliente_bonus_movimentos (id,clienteId,recebimentoId,vendaId,data,tipo,valor,observacao)
          VALUES (?,?,?,NULL,?,'debito',?,'Bônus no pagamento inicial da venda')`,['bon_'+crypto.randomUUID(),clienteId,recebimentoId,data,bonusInicial]);
        if (exigeInstrumento) inserirTitulosRecebimento(recebimentoId,clienteId,normalizarTitulosPagamento(formaInicial,undefined,
          {...instrumentoRecebimento,numeroCheque:instrumentoRecebimento.numeroDocumento},
          queryOne<any>('SELECT nome,documento FROM clientes WHERE id=?',[clienteId]),recebidoInicial));
        registrarAuditoria(usuarioDaRequisicao(req)?.id || null,'registrar_recebimento','recebimento_cliente',recebimentoId,
          {vendaId,recebido:recebidoInicial,bonusUtilizado:bonusInicial,totalAplicado:vPago});
      }


      if (exigeInstrumento && bonusInicial === 0) {
        execute(
          `INSERT INTO instrumentos_recebimento
             (id, vendaId, clienteId, tipo, emitente, numeroDocumento, cpfTitular, cpfTerceiro, banco, valor, vencimento, status, observacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'em_carteira', ?)`,
          [
            "ins_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16),
            vendaId,
            clienteId,
            formaPagamento,
            String(instrumentoRecebimento.emitente).trim(),
            String(instrumentoRecebimento.numeroDocumento).trim(),
            String(instrumentoRecebimento.cpfTitular || "").trim(),
            String(instrumentoRecebimento.cpfTerceiro || "").trim() || null,
            String(instrumentoRecebimento.banco || "").trim(),
            vPago,
            instrumentoRecebimento.vencimento,
            instrumentoRecebimento.observacao || null
          ]
        );
      }

      if (origensDevolucao.size) registrarAuditoria(administradorAutorizador?.id || null,'devolucao_na_venda','venda',vendaId,
        { itens: resolvedItems.filter(i=>i.quantidade<0), creditoLinhaDevolucao: totais.creditoLinhaDevolucao });
      rebuildClienteProdutosHabituais(clienteId);

      // O preço do cliente é sempre incremental: cada venda passa a ser a
      // referência atual, enquanto o preço praticado permanece preservado no item.
      for (const item of resolvedItems.filter(i=>i.quantidade>0)) {
        const precoEfetivo = item.precoUnitario * fatorPrecoEfetivo;
        salvarPrecoAutorizadoCliente(clienteId, item.produtoId, precoEfetivo, item.fornecedorId);
      }

      if (itensQueExigemAutorizacao.length > 0 && administradorAutorizador) {
        registrarAuditoria(
          administradorAutorizador.id,
          "preco_cliente_atualizado",
          "venda",
          vendaId,
          {
            clienteId,
            numeroSequencial: nextSeq,
            itens: itensQueExigemAutorizacao.map((item) => ({
              produtoId: item.produtoId,
              fornecedorId: item.fornecedorId,
              precoAnteriorPermitido: item.precoMinimoSemPin,
              precoAutorizado: item.precoEfetivo
            }))
          }
        );
      }

      if (orcamentoId) {
        execute(
          `UPDATE orcamentos
           SET vendaId = ?, updatedAt = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [vendaId, orcamentoId]
        );
      }

      return { id: vendaId, numeroSequencial: nextSeq };
    });

    const fullVenda = queryOne("SELECT * FROM vendas WHERE id = ?", [resultVenda.id]);
    res.status(201).json(carregarDetalhesVenda(fullVenda));
  } catch (error: any) {
    const status = error.statusCode || 500;
    const payload = {
      error: error.message || "Não foi possível registrar a venda.",
      code: error.code || "VENDA_NAO_REGISTRADA",
      requestId,
      details: error.details || null,
    };
    console.error("[Venda] Falha ao registrar", { requestId, status, code: payload.code, details: payload.details, message: payload.error });
    res.setHeader("X-Request-Id", requestId);
    res.status(status).json(payload);
  }
});

app.get("/api/clientes/:id/itens-devolucao", (req, res) => {
  try { res.json(itensElegiveisDevolucao(req.params.id, String(req.query.excluirVenda || ''))); }
  catch (error: any) { res.status(error.statusCode || 500).json({error: error.message}); }
});

app.post("/api/vendas/:id/devolucoes", (req, res) => {
  try {
    exigirValeSemOrdemAberta(req.params.id);
    const vendaId = req.params.id;
    const { data, observacoes, pin, items } = req.body || {};
    const administrador = validarPinAdministrador(pin);
    if (!administrador) {
      return res.status(403).json({ error: "Senha de operação inválida." });
    }
    if (!dataFinanceiraValida(String(data || "")) || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Informe a data e ao menos um item para devolução." });
    }

    const resultado = runInTransaction(() => {
      const venda = queryOne<any>(
        "SELECT * FROM vendas WHERE id = ? AND deletedAt IS NULL AND status <> 'cancelada'",
        [vendaId]
      );
      if (!venda) throw erroHttp("Venda não encontrada ou cancelada.", 404);

      const idsInformados = items.map((entrada: any) => String(entrada.itemVendaId || ""));
      if (new Set(idsInformados).size !== idsInformados.length) {
        throw erroHttp("Cada item da venda pode aparecer apenas uma vez na devolução.", 400);
      }

      const resolvidos = items.map((entrada: any) => {
        const item = queryOne<any>(
          `SELECT iv.*,
                  (COALESCE((SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = iv.id), 0) + ${devolvidoEmOutraVendaSql("iv")}) as quantidadeDevolvida
           FROM itens_venda iv
           WHERE iv.id = ? AND iv.vendaId = ?`,
          [entrada.itemVendaId, vendaId]
        );
        if (!item) throw erroHttp("Um item informado não pertence a esta venda.", 400);
        const quantidade = Number(entrada.quantidade);
        const disponivel = Number(item.quantidade) - Number(item.quantidadeDevolvida || 0);
        if (!Number.isFinite(quantidade) || quantidade <= 0 || quantidade > disponivel + 0.000001) {
          throw erroHttp(`Quantidade inválida para ${item.descricao}. Disponível: ${disponivel}.`, 400);
        }
        const precoHistorico = ultimoPrecoDevolucao(venda.clienteId, item.produtoId, item.unidade);
        const valorUnitarioCredito = precoHistorico.preco;
        return {
          ...item,
          quantidade,
          valorUnitarioCredito,
          itemPrecoOrigemId: precoHistorico.itemId,
          totalCredito: Math.round(quantidade * valorUnitarioCredito * 100) / 100
        };
      });

      const valorCredito = Math.round(resolvidos.reduce((total, item) => total + item.totalCredito, 0) * 100) / 100;
      // Uma devolução do vale reduz a dívida. Um eventual valor já pago exige
      // restituição/conciliação própria, nunca um bônus desvinculado do pagamento.
      const saldoConferido = saldoVale(venda.id, Number(venda.totalLiquido), Number(venda.valorPago));
      if (venda.vencimento && Math.abs(saldoConferido - Number(venda.saldoRestante)) > 0.005) {
        throw erroHttp("O saldo gravado do vale diverge do histórico. Concilie o vale antes da devolução.", 409);
      }
      if (venda.vencimento && valorCredito > saldoConferido + 0.005) {
        throw erroHttp("A devolução supera o saldo devedor do vale. Estorne ou concilie os pagamentos antes de registrar esta devolução.", 409);
      }
      const devolucaoId = "dev_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
      execute(
        `INSERT INTO devolucoes_venda (id, vendaId, clienteId, data, valorCredito, modalidade, observacoes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [devolucaoId, vendaId, venda.clienteId, data, valorCredito, "abatimento", String(observacoes || "").trim().slice(0, 100) || null]
      );
      for (const item of resolvidos) {
        execute(
          `INSERT INTO itens_devolucao
             (id, devolucaoId, itemVendaId, produtoId, quantidade, valorUnitarioCredito, totalCredito)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            "idv_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16),
            devolucaoId,
            item.id,
            item.produtoId,
            item.quantidade,
            item.valorUnitarioCredito,
            item.totalCredito
          ]
        );
      }
      for (const item of resolvidos) execute('UPDATE itens_devolucao SET itemPrecoOrigemId=? WHERE devolucaoId=? AND itemVendaId=?',[item.itemPrecoOrigemId,devolucaoId,item.id]);
      const totalAnterior = Number(venda.totalLiquido);
      const pagoAnterior = Number(venda.valorPago);
      const saldoAnterior = Number(venda.saldoRestante);
      const novoTotal = Math.round(Math.max(0, totalAnterior - valorCredito) * 100) / 100;
      const novoPago = Math.round(Math.min(pagoAnterior, novoTotal) * 100) / 100;
      const novoSaldo = Math.round(saldoVale(venda.id, novoTotal, novoPago) * 100) / 100;
      const abatimentoVale = Math.round(Math.min(valorCredito, saldoAnterior) * 100) / 100;
      const bonusGerado = Math.round(Math.max(0, valorCredito - abatimentoVale) * 100) / 100;
      const primeiroVencimento = reduzirParcelasValePorDevolucao(vendaId, valorCredito);

      execute(
        `UPDATE devolucoes_venda
         SET abatimentoVale = ?, bonusGerado = ?, updatedAt = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [abatimentoVale, bonusGerado, devolucaoId]
      );

      execute(
        `UPDATE vendas
         SET totalLiquido = ?, valorPago = ?, saldoRestante = ?, status = ?,
             vencimento = COALESCE(?, vencimento), updatedAt = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [novoTotal, novoPago, novoSaldo, novoSaldo <= 0.005 ? "paga" : "pendente", primeiroVencimento, vendaId]
      );
      recalcularParcelasVale(vendaId);

      if (bonusGerado > 0.005) {
        execute(
          `INSERT INTO cliente_bonus_movimentos (id, clienteId, recebimentoId, vendaId, data, tipo, valor, observacao)
           VALUES (?, ?, NULL, ?, ?, 'credito', ?, ?)`,
          [
            "bon_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16),
            venda.clienteId,
            vendaId,
            data,
            bonusGerado,
            `Crédito excedente da devolução da venda #${venda.numeroSequencial}`
          ]
        );
      }
      registrarAuditoria(administrador.id, "devolucao_venda_registrada", "venda", vendaId, {
        devolucaoId,
        clienteId: venda.clienteId,
        valorCredito,
        abatimentoVale,
        bonusGerado,
        modalidade: "abatimento",
        totalAnterior,
        totalAtual: novoTotal,
        saldoAnterior,
        saldoAtual: novoSaldo,
        itens: resolvidos.map((item) => ({
          itemVendaId: item.id,
          produtoId: item.produtoId,
          quantidade: item.quantidade,
          totalCredito: item.totalCredito
        }))
      });
      rebuildClienteProdutosHabituais(venda.clienteId);
      return { id: devolucaoId, valorCredito, abatimentoVale, bonusGerado };
    });

    const atualizada = queryOne<any>(
      `SELECT v.*, c.nome AS clienteNome, c.telefone AS clienteTelefone,
              c.endereco AS clienteEndereco, c.documento AS clienteDocumento
       FROM vendas v JOIN clientes c ON c.id = v.clienteId
       WHERE v.id = ?`,
      [vendaId]
    );
    res.status(201).json({
      success: true,
      ...resultado,
      venda: carregarDetalhesVenda(atualizada)
    });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.put("/api/vendas/:id", (req, res) => {
  try {
    exigirValeSemOrdemAberta(req.params.id);
    const administrador = validarPinAdministrador(req.body?.pin);
    if (!administrador) {
      return res.status(403).json({ error: "Senha de operação inválida. A venda não foi alterada." });
    }
    if (req.body?.data !== undefined && !dataFinanceiraValida(String(req.body.data))) throw erroHttp("Informe uma data válida para a venda.", 400);
    const vendaId = req.params.id;
    const observacoesVenda = String(req.body?.observacoes || "").trim();
    if (observacoesVenda.length > 2000) {
      return res.status(400).json({ error: "A observação da venda deve possuir no máximo 2.000 caracteres." });
    }
    const itensInformados = Array.isArray(req.body?.items) ? req.body.items : [];
    if (itensInformados.length === 0) {
      return res.status(400).json({ error: "A venda deve manter ao menos um item." });
    }

    runInTransaction(() => {
      const venda = queryOne<any>(
        "SELECT * FROM vendas WHERE id = ? AND deletedAt IS NULL AND status <> 'cancelada'",
        [vendaId]
      );
      if (!venda) throw erroHttp("Venda não encontrada ou cancelada.", 404);

      if (queryOne<{ id: string }>("SELECT id FROM devolucoes_venda WHERE vendaId = ? AND modalidade = 'bonus_integral' LIMIT 1", [vendaId])) {
        throw erroHttp("Este vale possui devolução convertida em bônus integral. A edição da venda está bloqueada para preservar os valores históricos.", 409);
      }

      const itensAtuais = queryAll<any>(
        `SELECT iv.*,
                (COALESCE((SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = iv.id), 0) + ${devolvidoEmOutraVendaSql("iv")}) AS quantidadeDevolvida
         FROM itens_venda iv WHERE iv.vendaId = ?`,
        [vendaId]
      );
      const atuaisPorId = new Map(itensAtuais.map((item) => [item.id, item]));
      const idsInformados = new Set<string>();
      const chavesInformadas = new Set<string>();
      const variantesInformadas = new Set<string>();
      const origensDevolucao = new Set<string>();
      const resolvidos = itensInformados.map((entrada: any) => {
        const chave = String(entrada.id || "");
        if (!chave || chavesInformadas.has(chave)) {
          throw erroHttp("A alteração contém item inválido ou repetido.", 400);
        }
        chavesInformadas.add(chave);
        let atual = atuaisPorId.get(chave) as any;
        if (Number(entrada.quantidade)<0 || entrada.itemOrigemId) {
          if (atual && !atual.itemOrigemId) throw erroHttp('Adicione a devolução como uma nova linha vinculada à compra.',409);
          if (atual) idsInformados.add(atual.id);
          return resolverLinhaDevolucao(entrada,venda.clienteId,vendaId,origensDevolucao,atual,!!administrador);
        }
        if (atual?.itemOrigemId) throw erroHttp('Uma devolução deve manter quantidade negativa.',409);
        const itemNovo = !atual
          || (entrada.produtoId && entrada.produtoId !== atual.produtoId)
          || (entrada.fornecedorId !== undefined && (entrada.fornecedorId || null) !== (atual.fornecedorId || null));
        if (itemNovo) {
          const produto = queryOne<any>(
            "SELECT * FROM produtos WHERE id = ? AND deletedAt IS NULL AND ativo = 1",
            [entrada.produtoId]
          );
          if (!produto) throw erroHttp("Um produto adicionado não existe ou está inativo.", 400);
          const contextoPreco = resolverPrecoClienteProdutoFornecedor(
            venda.clienteId,
            produto,
            entrada.fornecedorId ? String(entrada.fornecedorId) : null
          );
          atual = {
            id: "iv_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16),
            vendaId,
            produtoId: produto.id,
            fornecedorId: contextoPreco.fornecedorId,
            fornecedorReferencia: contextoPreco.fornecedorReferencia,
            descricao: produto.nome,
            unidade: produto.unidade,
            custoUnitario: contextoPreco.custoUnitario,
            desconto: 0,
            quantidadeDevolvida: 0,
            itemNovo: true
          };
        } else {
          idsInformados.add(atual.id);
        }
        const chaveVariante = `${atual.produtoId}::${atual.fornecedorId || ""}`;
        if (variantesInformadas.has(chaveVariante)) {
          throw erroHttp(`A combinação de produto e fornecedor de ${atual.descricao} não pode aparecer duas vezes na mesma venda.`, 400);
        }
        variantesInformadas.add(chaveVariante);
        const quantidade = Number(entrada.quantidade);
        const precoUnitario = Number(entrada.precoUnitario);
        const descontoItem = Number(entrada.desconto ?? atual.desconto ?? 0);
        if (!Number.isFinite(quantidade) || quantidade <= 0 || quantidade + 0.000001 < Number(atual.quantidadeDevolvida || 0)) {
          throw erroHttp(`A quantidade de ${atual.descricao} não pode ser menor que a quantidade já devolvida.`, 400);
        }
        if (!Number.isFinite(precoUnitario) || precoUnitario < 0 || !Number.isFinite(descontoItem) || descontoItem < 0) {
          throw erroHttp(`Preço ou desconto inválido para ${atual.descricao}.`, 400);
        }
        const totalBruto = quantidade * precoUnitario;
        if (descontoItem > totalBruto) throw erroHttp(`O desconto de ${atual.descricao} excede o valor do item.`, 400);
        const total = totalItemVenda(quantidade, precoUnitario, descontoItem);
        const custoTotal = Math.round(quantidade * Number(atual.custoUnitario) * 100) / 100;
        return { ...atual, quantidade, precoUnitario, desconto: descontoItem, total, custoTotal, lucroBruto: Math.round((total - custoTotal) * 100) / 100 };
      });

      for (const atual of itensAtuais) {
        if (!idsInformados.has(atual.id) && Number(atual.quantidadeDevolvida || 0) > 0.005) {
          throw erroHttp(`O item ${atual.descricao} possui devolução e precisa permanecer no histórico da venda.`, 409);
        }
      }

      const creditoDevolucoes = queryOne<{ total: number }>(
        "SELECT COALESCE(SUM(valorCredito), 0) AS total FROM devolucoes_venda WHERE vendaId = ? AND modalidade <> 'bonus_integral'", [vendaId]
      )?.total || 0;
      const { subtotal, desconto, totalLiquido: totalItens, creditoLinhaDevolucao } = totaisVenda(
        resolvidos, Number(req.body?.desconto || 0), creditoDevolucoes
      );
      validarTotalEsperado(req.body?.totalEsperado, totalItens);
      const acrescimo = Number(queryOne<any>('SELECT COALESCE(SUM(valor),0) total FROM recebimento_acrescimos WHERE vendaId=? AND deletedAt IS NULL',[vendaId])?.total || 0);
      const novoTotal = Math.round((totalItens + acrescimo)*100)/100;
      const totalAnterior = Number(venda.totalLiquido);
      const pagoAnterior = Number(venda.valorPago);
      if (transferidoVale(venda.id) > 0 && novoTotal < pagoAnterior + transferidoVale(venda.id) - 0.005) throw erroHttp("O novo total é inferior ao valor pago e transferido. Use a devolução para gerar crédito ao cliente, ou corrija o recebimento antes de reduzir o total. A transferência histórica é preservada.", 409);
      if (novoTotal < pagoAnterior - 0.005 && queryOne(`SELECT a.id FROM recebimento_alocacoes a JOIN recebimentos_cliente r ON r.id=a.recebimentoId
        WHERE a.vendaId=? AND a.deletedAt IS NULL AND r.status='ativo' AND r.deletedAt IS NULL LIMIT 1`,[vendaId])) throw erroHttp('Corrija ou estorne os pagamentos antes de reduzir o total abaixo do valor já aplicado.',409);
      const novoPago = Math.round(Math.min(pagoAnterior, novoTotal) * 100) / 100;
      const novoSaldo = Math.round(saldoVale(venda.id, novoTotal, novoPago) * 100) / 100;
      const bonusGerado = Math.round(Math.max(0, pagoAnterior - novoTotal) * 100) / 100;
      const diferencaTotal = Math.round((novoTotal - totalAnterior) * 100) / 100;

      ajustarCreditoLinhas(vendaId,venda.clienteId,creditoLinhaDevolucao);
      for (const item of resolvidos) {
        if (item.itemNovo) {
          execute(
            `INSERT INTO itens_venda
               (id, vendaId, produtoId, fornecedorId, fornecedorReferencia, descricao, quantidade, unidade, precoUnitario, custoUnitario, desconto, total, custoTotal, lucroBruto)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [item.id, vendaId, item.produtoId, item.fornecedorId, item.fornecedorReferencia, item.descricao, item.quantidade, item.unidade, item.precoUnitario, item.custoUnitario, item.desconto, item.total, item.custoTotal, item.lucroBruto]
          );
        } else {
          execute(
            `UPDATE itens_venda SET quantidade = ?, precoUnitario = ?, desconto = ?, total = ?,
               custoTotal = ?, lucroBruto = ? WHERE id = ?`,
            [item.quantidade, item.precoUnitario, item.desconto, item.total, item.custoTotal, item.lucroBruto, item.id]
          );
        }
        execute('UPDATE itens_venda SET itemOrigemId=?,itemPrecoOrigemId=? WHERE id=?',[item.itemOrigemId || null,item.itemPrecoOrigemId || null,item.id]);
        if (item.quantidade>0) salvarPrecoAutorizadoCliente(venda.clienteId, item.produtoId, item.precoUnitario, item.fornecedorId);
      }
      for (const atual of itensAtuais) {
        if (!idsInformados.has(atual.id)) execute("DELETE FROM itens_venda WHERE id = ?", [atual.id]);
      }

      let primeiroVencimento: string | null = venda.vencimento;
      if (diferencaTotal < -0.005) {
        primeiroVencimento = reduzirParcelasValePorDevolucao(vendaId, Math.abs(diferencaTotal)) || venda.vencimento;
      } else if (diferencaTotal > 0.005) {
        const ultimaParcela = queryOne<any>(
          "SELECT * FROM vale_parcelas WHERE vendaId = ? AND deletedAt IS NULL ORDER BY vencimento DESC, numero DESC LIMIT 1",
          [vendaId]
        );
        if (ultimaParcela) {
          execute("UPDATE vale_parcelas SET valor = valor + ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [diferencaTotal, ultimaParcela.id]);
        } else {
          primeiroVencimento = venda.vencimento || req.body?.data || venda.data;
          inserirParcelasVale(vendaId, [{ vencimento: primeiroVencimento, valor: novoTotal }]);
        }
      }

      execute(
        `UPDATE vendas SET data = ?, subtotal = ?, desconto = ?, totalLiquido = ?, valorPago = ?,
           saldoRestante = ?, status = ?, vencimento = ?, observacoes = ?, updatedAt = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [
          dataFinanceiraValida(String(req.body?.data || "")) ? req.body.data : venda.data,
          subtotal,
          desconto,
          novoTotal,
          novoPago,
          novoSaldo,
          novoSaldo <= 0.005 ? "paga" : "pendente",
          primeiroVencimento,
          observacoesVenda || null,
          vendaId
        ]
      );
      recalcularParcelasVale(vendaId);
      if (bonusGerado > 0.005) {
        execute(
          `INSERT INTO cliente_bonus_movimentos (id, clienteId, recebimentoId, vendaId, data, tipo, valor, observacao)
           VALUES (?, ?, NULL, ?, date('now', 'localtime'), 'credito', ?, ?)`,
          [
            "bon_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16),
            venda.clienteId,
            vendaId,
            bonusGerado,
            `Crédito excedente da alteração da venda #${venda.numeroSequencial}`
          ]
        );
      }
      registrarAuditoria(administrador.id, "venda_alterada", "venda", vendaId, {
        clienteId: venda.clienteId,
        numeroSequencial: venda.numeroSequencial,
        totalAnterior,
        totalAtual: novoTotal,
        saldoAnterior: venda.saldoRestante,
        saldoAtual: novoSaldo,
        bonusGerado,
        itensAnteriores: itensAtuais,
        itensAtuais: resolvidos
      });
      rebuildClienteProdutosHabituais(venda.clienteId);
    });

    const atualizada = queryOne<any>(
      `SELECT v.*, c.nome AS clienteNome, c.telefone AS clienteTelefone,
              c.endereco AS clienteEndereco, c.documento AS clienteDocumento
       FROM vendas v JOIN clientes c ON c.id = v.clienteId WHERE v.id = ?`,
      [vendaId]
    );
    res.json(carregarDetalhesVenda(atualizada));
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

// Notes change no balances, payments or document status; completed documents can be annotated.
for (const tipo of ['vales', 'ordens-cobranca'] as const) {
  app.get('/api/' + tipo + '/:id/observacao-pagamento', (req, res) => {
    try {
      const tabela = tipo === 'vales' ? 'vendas' : 'ordens_cobranca';
      const documento = queryOne<any>('SELECT observacaoPagamento FROM ' + tabela + ' WHERE id = ? AND deletedAt IS NULL', [req.params.id]);
      if (!documento) return res.status(404).json({ error: 'Documento não encontrado.' });
      res.json(documento);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });
 for (const finalidade of ['anotacao', 'observacao-pagamento'] as const) {
  app.put('/api/' + tipo + '/:id/' + finalidade, (req, res) => {
    try {
      const { texto, anterior } = req.body || {};
      if (typeof texto !== 'string' || typeof anterior !== 'string' || texto.length > 2000) return res.status(400).json({ error: 'Informe uma anotação de até 2.000 caracteres.' });
      const tabela = tipo === 'vales' ? 'vendas' : 'ordens_cobranca';
      const campo = finalidade === 'observacao-pagamento' ? 'observacaoPagamento' : tipo === 'vales' ? 'observacoes' : 'observacao';
      runInTransaction(() => {
        const atual = queryOne<any>('SELECT * FROM ' + tabela + ' WHERE id = ? AND deletedAt IS NULL', [req.params.id]);
        if (!atual) throw erroHttp('Documento não encontrado.', 404);
        if (String(atual[campo] || '') !== anterior) throw erroHttp('Outra pessoa alterou a anotação. Reabra o documento antes de salvar.', 409);
        execute('UPDATE ' + tabela + ' SET ' + campo + ' = ?, updatedAt = ? WHERE id = ?', [texto.trim() || null, new Date().toISOString(), req.params.id]);
        registrarAuditoria(usuarioDaRequisicao(req)!.id, finalidade === 'observacao-pagamento' ? 'observacao_pagamento_alterada' : 'anotacao_alterada', tipo === 'vales' ? 'venda' : 'ordem_cobranca', req.params.id, { anterior, texto: texto.trim() });
      });
      if (tipo === 'ordens-cobranca') return res.json(listarOrdensCobranca('AND oc.id = ?', [req.params.id])[0]);
      const venda = queryOne<any>('SELECT v.*, c.nome AS clienteNome, c.documento AS clienteDocumento, c.telefone AS clienteTelefone, c.endereco AS clienteEndereco FROM vendas v JOIN clientes c ON c.id = v.clienteId WHERE v.id = ?', [req.params.id]);
      res.json(carregarDetalhesVenda(venda));
    } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
  });
 }
}

app.put("/api/vales/:id", (req, res) => {
  try {
    exigirValeSemOrdemAberta(req.params.id);
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) {
      return res.status(403).json({ error: "Senha do gerente inválida. O vale não foi alterado." });
    }
    const { id } = req.params;
    const venda = queryOne<any>(
      "SELECT * FROM vendas WHERE id = ? AND deletedAt IS NULL AND vencimento IS NOT NULL",
      [id]
    );
    if (!venda) return res.status(404).json({ error: "Vale não encontrado." });
    if (venda.status === "cancelada") {
      return res.status(409).json({ error: "Um vale cancelado não pode ser alterado." });
    }
    const observacoesVale = String(req.body?.observacoes || "").trim();
    if (observacoesVale.length > 2000) {
      return res.status(400).json({ error: "A observação da venda deve possuir no máximo 2.000 caracteres." });
    }

    const parcelasAnteriores = queryAll<any>(
      "SELECT numero, vencimento, valor, valorPago, saldo, status FROM vale_parcelas WHERE vendaId = ? AND deletedAt IS NULL ORDER BY numero",
      [id]
    );
    const parcelas = normalizarParcelasVale(req.body?.parcelas, Number(venda.totalLiquido));

    runInTransaction(() => {
      inserirParcelasVale(id, parcelas);
      execute(
        "UPDATE vendas SET vencimento = ?, observacoes = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
        [parcelas[0].vencimento, observacoesVale || null, id]
      );
      recalcularParcelasVale(id);
      registrarAuditoria(administrador.id, "vale_replanejado", "venda", id, {
        clienteId: venda.clienteId,
        numeroSequencial: venda.numeroSequencial,
        parcelasAnteriores,
        parcelasNovas: parcelas,
        observacoesAnteriores: venda.observacoes || null,
        observacoesNovas: observacoesVale || null
      });
    });

    const atualizado = queryOne<any>(
      `SELECT v.*, c.nome AS clienteNome, c.telefone AS clienteTelefone,
              c.endereco AS clienteEndereco, c.documento AS clienteDocumento
       FROM vendas v JOIN clientes c ON c.id = v.clienteId
       WHERE v.id = ?`,
      [id]
    );
    res.json(carregarDetalhesVenda(atualizado));
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

// Restaurar recupera a dívida; recebimentos estornados continuam no histórico.
app.post("/api/vales/:id/restaurar", exigirGerente, (req, res) => {
  try {
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) return res.status(403).json({ error: "Senha do gerente inválida." });
    const id = req.params.id;
    runInTransaction(() => {
      const venda = queryOne<any>("SELECT * FROM vendas WHERE id=? AND deletedAt IS NULL AND vencimento IS NOT NULL", [id]);
      if (!venda) throw erroHttp("Vale não encontrado.", 404);
      if (venda.status !== "cancelada") throw erroHttp("Somente vales cancelados podem ser restaurados.", 409);
      exigirValeSemOrdemAberta(id);
      const saldo = Math.max(0, Number(venda.totalLiquido) - transferidoVale(id));
      execute("UPDATE vendas SET status=?, valorPago=0, saldoRestante=?, finalizadoAt=NULL, updatedAt=CURRENT_TIMESTAMP WHERE id=?", [saldo > 0.005 ? "pendente" : "paga", saldo, id]);
      recalcularParcelasVale(id);
      registrarAuditoria(administrador.id, "vale_restaurado", "venda", id, { saldo, motivo: String(req.body?.motivo || ""), pagamentosAnteriores: "Não reativados; créditos restituídos preservados" });
      rebuildClienteProdutosHabituais(venda.clienteId);
    });
    res.json({ success: true });
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

app.post("/api/vales/:id/cancelar", (req, res) => {
  try {
    exigirValeSemOrdemAberta(req.params.id);
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) {
      return res.status(403).json({ error: "Senha do gerente inválida. O vale não foi cancelado." });
    }
    const { id } = req.params;
    runInTransaction(() => {
      const venda = queryOne<any>(
        "SELECT * FROM vendas WHERE id = ? AND deletedAt IS NULL AND vencimento IS NOT NULL",
        [id]
      );
      if (!venda) throw erroHttp("Vale não encontrado.", 404);
      if (venda.status === "cancelada") throw erroHttp("Este vale já está cancelado.", 409);
      if (queryOne<{ id: string }>("SELECT id FROM devolucoes_venda WHERE vendaId = ? LIMIT 1", [id])) {
        throw erroHttp("Este vale possui devoluções registradas. Corrija os créditos do cliente antes de cancelar o vale.", 409);
      }

      if (queryOne('SELECT id FROM recebimento_alocacoes WHERE vendaId=? AND deletedAt IS NULL LIMIT 1',[id])) {
        const plano = reabertura.preparar('vale',id);
        reabertura.executar('vale',id,plano.revisao,administrador.id,'Cancelamento do vale');
        venda.valorPago=0;
      }
      protegerCompraDevolvida(id);
      ajustarCreditoLinhas(id,venda.clienteId,0);
      execute("UPDATE vendas SET status = 'cancelada', saldoRestante = 0, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [id]);
      execute("UPDATE vale_parcelas SET status = 'cancelada', saldo = 0, updatedAt = CURRENT_TIMESTAMP WHERE vendaId = ? AND deletedAt IS NULL", [id]);
      execute("UPDATE instrumentos_recebimento SET status = 'cancelado', deletedAt = CURRENT_TIMESTAMP, updatedAt = CURRENT_TIMESTAMP WHERE vendaId = ? AND deletedAt IS NULL", [id]);
      const bonusRestituido = Math.round(Math.max(0, Number(venda.valorPago || 0)) * 100) / 100;
      if (bonusRestituido > 0.005) {
        execute(
          `INSERT INTO cliente_bonus_movimentos (id, clienteId, recebimentoId, vendaId, data, tipo, valor, observacao)
           VALUES (?, ?, NULL, ?, date('now', 'localtime'), 'credito', ?, ?)`,
          [
            "bon_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16),
            venda.clienteId,
            id,
            bonusRestituido,
            `Restituição pelo cancelamento do vale #${venda.numeroSequencial}`
          ]
        );
      }
      registrarAuditoria(administrador.id, "vale_cancelado", "venda", id, {
        clienteId: venda.clienteId,
        numeroSequencial: venda.numeroSequencial,
        totalLiquido: venda.totalLiquido,
        valorPago: venda.valorPago,
        bonusRestituido,
        motivo: String(req.body?.motivo || "").trim() || null
      });
      rebuildClienteProdutosHabituais(venda.clienteId);
    });
    res.json({ success: true, message: "Vale cancelado e removido da contabilidade ativa. O histórico foi preservado." });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.post("/api/vendas/:id/cancelar", (req, res) => {
  try {
    exigirValeSemOrdemAberta(req.params.id);
    const { id } = req.params;
    const administrador = validarPinAdministrador(req.body?.pin);
    if (!administrador) {
      return res.status(403).json({ error: "Senha de operação inválida. A venda não foi cancelada." });
    }
    const nowStr = new Date().toISOString();
    
    runInTransaction(() => {
      const venda = queryOne<any>("SELECT clienteId, numeroSequencial, totalLiquido FROM vendas WHERE id = ? AND deletedAt IS NULL", [id]);
      if (!venda) {
        throw new Error("Venda não encontrada ou já cancelada.");
      }
      const alocacaoAtiva = queryOne<{ quantidade: number }>(
        `SELECT COUNT(*) AS quantidade
         FROM recebimento_alocacoes
         WHERE vendaId = ? AND deletedAt IS NULL`,
        [id]
      );
      if (Number(alocacaoAtiva?.quantidade || 0) > 0) {
        const plano = reabertura.preparar('vale',id);
        reabertura.executar('vale',id,plano.revisao,administrador.id,'Cancelamento da venda');
      }
      const devolucaoAtiva = queryOne<{ quantidade: number }>(
        "SELECT COUNT(*) AS quantidade FROM devolucoes_venda WHERE vendaId = ?",
        [id]
      );
      if (Number(devolucaoAtiva?.quantidade || 0) > 0) {
        throw erroHttp("Esta venda possui devoluções registradas. Ela não pode ser cancelada porque já gerou crédito para o cliente.", 409);
      }

      protegerCompraDevolvida(id);
      ajustarCreditoLinhas(id,venda.clienteId,0);
      // Marcar venda como cancelada e excluída logicamente
      execute(
        "UPDATE vendas SET deletedAt = ?, status = 'cancelada', updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
        [nowStr, id]
      );
      
      // Cancelar todos os pagamentos vinculados a essa venda
      execute(
        "UPDATE pagamentos SET deletedAt = ?, updatedAt = CURRENT_TIMESTAMP WHERE vendaId = ?",
        [nowStr, id]
      );
      execute(
        "UPDATE instrumentos_recebimento SET deletedAt = ?, status = 'cancelado', updatedAt = CURRENT_TIMESTAMP WHERE vendaId = ?",
        [nowStr, id]
      );
      execute(
        "UPDATE vale_parcelas SET status = 'cancelada', saldo = 0, updatedAt = CURRENT_TIMESTAMP WHERE vendaId = ? AND deletedAt IS NULL",
        [id]
      );
      execute(
        "UPDATE cliente_bonus_movimentos SET deletedAt = ? WHERE vendaId = ? AND deletedAt IS NULL",
        [nowStr, id]
      );

      registrarAuditoria(administrador.id, "venda_cancelada", "venda", id, {
        clienteId: venda.clienteId,
        numeroSequencial: venda.numeroSequencial,
        totalLiquido: venda.totalLiquido
      });

      rebuildClienteProdutosHabituais(venda.clienteId);
    });

    res.json({ success: true, message: "Venda e pagamentos vinculados cancelados com sucesso." });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});


function recalcularUltimoCustoProduto(produtoId: string) {
  const ultimaCompra = queryOne<{ custoUnitario: number }>(
    `SELECT ic.custoUnitario
     FROM itens_compra ic
     JOIN compras c ON c.id = ic.compraId
     JOIN produtos p ON p.id = ic.produtoId
     WHERE ic.produtoId = ? AND ic.unidade = p.unidade AND c.deletedAt IS NULL
     ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC
     LIMIT 1`,
    [produtoId]
  );

  execute(
    `UPDATE produtos
     SET custoPadrao = CASE WHEN ? IS NULL THEN COALESCE(custoManual, 0) ELSE ? END,
         custoOrigem = CASE WHEN ? IS NULL THEN 'manual' ELSE 'compra' END,
         updatedAt = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [
      ultimaCompra ? Number(ultimaCompra.custoUnitario) : null,
      ultimaCompra ? Number(ultimaCompra.custoUnitario) : null,
      ultimaCompra ? Number(ultimaCompra.custoUnitario) : null,
      produtoId
    ]
  );
}

// 7. COMPRAS. Orçamento e entrada compartilham a mesma validação de catálogo,
// mas permanecem documentos distintos para preservar solicitado x conferido.
function arredondarCompra(valor: number) {
  return Math.round((valor + Number.EPSILON) * 100) / 100;
}

function resolverItensCompraFornecedor(fornecedorId: string, items: any[], campoCusto: "custoEstimado" | "custoUnitario", orcamentoId?: string) {
  if (!fornecedorId || !Array.isArray(items) || items.length === 0) {
    throw erroHttp("Informe o fornecedor e pelo menos um produto.", 400);
  }
  const ids = [...new Set(items.map((item) => String(item?.produtoId || "")).filter(Boolean))];
  if (ids.length !== items.length) throw erroHttp("Não repita produtos no mesmo documento.", 400);
  const placeholders = ids.map(() => "?").join(",");
  const fornecedor = queryOne(
    "SELECT id FROM fornecedores WHERE id = ? AND ativo = 1 AND deletedAt IS NULL",
    [fornecedorId]
  );
  if (!fornecedor) throw erroHttp("Fornecedor não encontrado ou inativo.", 404);
  const catalogo = queryAll<any>(
    `SELECT p.id, p.nome, p.unidade, p.codigo
     FROM produtos p
     WHERE p.ativo = 1 AND p.deletedAt IS NULL
       AND p.id IN (${placeholders})`,
    ids
  );
  const porId = new Map(catalogo.map((produto) => [produto.id, produto]));
  const produtosDoOrcamento = campoCusto === "custoEstimado" ? new Set(queryAll<{ produtoId: string }>(
    `SELECT produtoId FROM fornecedor_produtos WHERE fornecedorId = ? AND ativo = 1
     UNION
     SELECT produtoId FROM itens_orcamento_compra WHERE orcamentoCompraId = ?`,
    [fornecedorId, orcamentoId || null]
  ).map((item) => item.produtoId)) : null;
  return items.map((item) => {
    const produto = porId.get(String(item.produtoId));
    if (!produto) throw erroHttp("A lista contém um produto inexistente ou inativo.", 400);
    if (produtosDoOrcamento && !produtosDoOrcamento.has(produto.id)) {
      throw erroHttp(`O produto ${produto.nome} não está vinculado a este fornecedor.`, 400);
    }
    const quantidade = Number(item.quantidade);
    const custo = Number(item[campoCusto]);
    if (item.unidade && item.unidade !== produto.unidade) {
      throw erroHttp(`O produto ${produto.nome} deve ser registrado em ${produto.unidade}.`, 400);
    }
    if (!Number.isFinite(quantidade) || quantidade <= 0 || !Number.isFinite(custo) || custo < 0) {
      throw erroHttp(`Quantidade ou custo inválido para ${produto.nome}.`, 400);
    }
    return { produtoId: produto.id, produtoNome: produto.nome, unidade: produto.unidade, quantidade, custo, total: arredondarCompra(quantidade * custo) };
  });
}

function agruparFilhos<T extends { [key: string]: any }>(pais: any[], filhos: T[], chavePai: string, destino: string) {
  const mapa = new Map<string, T[]>();
  for (const filho of filhos) {
    const chave = String(filho[chavePai]);
    mapa.set(chave, [...(mapa.get(chave) || []), filho]);
  }
  for (const pai of pais) pai[destino] = mapa.get(String(pai.id)) || [];
}

function listarCompras(donde = "", params: any[] = []) {
  const compras = queryAll<any>(
    `SELECT c.*, f.nome AS fornecedorNome, f.telefone AS fornecedorTelefone
     FROM compras c JOIN fornecedores f ON f.id = c.fornecedorId
     WHERE c.deletedAt IS NULL ${donde}
     ORDER BY c.data DESC, c.numeroSequencial DESC`, params
  );
  if (compras.length === 0) return compras;
  const ids = compras.map((item) => item.id);
  const ph = ids.map(() => "?").join(",");
  const itens = queryAll<any>(
    `SELECT ic.*, p.nome AS produtoNome, p.codigo AS produtoCodigo
     FROM itens_compra ic JOIN produtos p ON p.id = ic.produtoId
     WHERE ic.compraId IN (${ph}) ORDER BY ic.id`, ids
  );
  const pagamentos = queryAll<any>(
    `SELECT * FROM pagamentos_compra WHERE compraId IN (${ph}) AND deletedAt IS NULL ORDER BY data, createdAt`, ids
  );
  agruparFilhos(compras, itens, "compraId", "items");
  agruparFilhos(compras, pagamentos, "compraId", "pagamentos");
  return compras;
}

function listarOrcamentosCompra(filtro = "", params: string[] = []) {
  const documentos = queryAll<any>(
    `SELECT o.*, f.nome AS fornecedorNome, f.telefone AS fornecedorTelefone
     FROM orcamentos_compra o JOIN fornecedores f ON f.id = o.fornecedorId
     WHERE o.deletedAt IS NULL ${filtro} ORDER BY o.data DESC, o.numeroSequencial DESC`, params
  );
  if (documentos.length === 0) return documentos;
  const ids = documentos.map((item) => item.id);
  const ph = ids.map(() => "?").join(",");
  const itens = queryAll<any>(
    `SELECT io.*, p.nome AS produtoNome, p.codigo AS produtoCodigo
     FROM itens_orcamento_compra io JOIN produtos p ON p.id = io.produtoId
     WHERE io.orcamentoCompraId IN (${ph}) ORDER BY io.id`, ids
  );
  agruparFilhos(documentos, itens, "orcamentoCompraId", "items");
  return documentos;
}

function recalcularCustoFornecedorProduto(fornecedorId: string, produtoId: string) {
  const ultimo = queryOne<{ custoUnitario: number }>(
    `SELECT ic.custoUnitario FROM itens_compra ic
     JOIN compras c ON c.id = ic.compraId
     WHERE c.fornecedorId = ? AND ic.produtoId = ? AND c.deletedAt IS NULL
     ORDER BY c.data DESC, c.createdAt DESC, ic.id DESC LIMIT 1`,
    [fornecedorId, produtoId]
  );
  execute(
    `UPDATE fornecedor_produtos SET custoFornecedor = ?, updatedAt = CURRENT_TIMESTAMP
     WHERE fornecedorId = ? AND produtoId = ?`,
    [ultimo ? Number(ultimo.custoUnitario) : null, fornecedorId, produtoId]
  );
}

app.get("/api/orcamentos-compra", (req, res) => {
  const fornecedorId = typeof req.query.fornecedorId === "string" ? req.query.fornecedorId : "";
  try { res.json(fornecedorId ? listarOrcamentosCompra("AND o.fornecedorId = ?", [fornecedorId]) : listarOrcamentosCompra()); }
  catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

app.post("/api/orcamentos-compra", (req, res) => {
  try {
    const { data, validade, observacao } = req.body;
    const fornecedorId = String(req.body.fornecedorId || "");
    if (!dataFinanceiraValida(String(data || ""))) return res.status(400).json({ error: "Informe uma data válida." });
    const idInformado = req.body.id ? String(req.body.id) : null;
    const titulo = String(req.body.titulo || "").trim().slice(0, 80) || null;
    const { id, criado } = runInTransaction(() => {
      const atual = idInformado ? queryOne<{ id: string }>(
        `SELECT id FROM orcamentos_compra WHERE id = ? AND fornecedorId = ? AND status = 'aberto' AND deletedAt IS NULL`,
        [idInformado, fornecedorId]
      ) : undefined;
      if (idInformado && !atual) {
        throw erroHttp("Este orçamento não está mais aberto. Reabra-o ou crie um novo.", 409);
      }
      const resolvidos = resolverItensCompraFornecedor(fornecedorId, req.body.items, "custoEstimado", atual?.id);
      const subtotal = arredondarCompra(resolvidos.reduce((soma, item) => soma + item.total, 0));
      const desconto = arredondarCompra(Number(req.body.desconto || 0));
      if (!Number.isFinite(desconto) || desconto < 0 || desconto > subtotal) throw erroHttp("Desconto inválido.", 400);
      const id = atual?.id || "orc_comp_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
      if (atual) {
        execute(
          `UPDATE orcamentos_compra SET titulo = ?, data = ?, validade = ?, subtotal = ?, desconto = ?, total = ?, observacao = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
          [titulo, data, validade || null, subtotal, desconto, arredondarCompra(subtotal - desconto), observacao || null, id]
        );
        execute("DELETE FROM itens_orcamento_compra WHERE orcamentoCompraId = ?", [id]);
      } else {
        const numero = Number(queryOne<any>("SELECT COALESCE(MAX(numeroSequencial), 0) + 1 AS numero FROM orcamentos_compra")?.numero || 1);
        execute(
          `INSERT INTO orcamentos_compra (id, numeroSequencial, fornecedorId, titulo, data, validade, subtotal, desconto, total, observacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, numero, fornecedorId, titulo, data, validade || null, subtotal, desconto, arredondarCompra(subtotal - desconto), observacao || null]
        );
      }
      for (const item of resolvidos) execute(
        `INSERT INTO itens_orcamento_compra (id, orcamentoCompraId, produtoId, quantidade, unidade, custoEstimado, total) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ["ioc_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), id, item.produtoId, item.quantidade, item.unidade, item.custo, item.total]
      );
      return { id, criado: !atual };
    });
    res.status(criado ? 201 : 200).json(listarOrcamentosCompra("AND o.id = ?", [id])[0]);
  } catch (error: any) {
    const mensagem = String(error.message || "");
    res.status(error.statusCode || 500).json({ error: mensagem });
  }
});

app.post("/api/orcamentos-compra/:id/cancelar", (req, res) => {
  try {
    const resultado = execute("UPDATE orcamentos_compra SET status = 'cancelado', updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND status = 'aberto' AND deletedAt IS NULL", [req.params.id]);
    if (!resultado.changes) return res.status(404).json({ error: "Orçamento aberto não encontrado." });
    res.json({ success: true });
  } catch (error: any) { res.status(500).json({ error: error.message }); }
});

// Desfaz o cancelamento: o orçamento volta a ficar aberto para edição e compra.
app.post("/api/orcamentos-compra/:id/reabrir", exigirGerente, (req, res) => {
  try {
    const resultado = execute("UPDATE orcamentos_compra SET status = 'aberto', compraId = NULL, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND status = 'cancelado' AND deletedAt IS NULL", [req.params.id]);
    if (!resultado.changes) return res.status(404).json({ error: "Só é possível reabrir um orçamento cancelado." });
    res.json(listarOrcamentosCompra("AND o.id = ?", [req.params.id])[0]);
  } catch (error: any) { res.status(500).json({ error: error.message }); }
});

// Remove da lista um orçamento cancelado (exclusão lógica; o histórico fica no banco).
app.delete("/api/orcamentos-compra/:id", (req, res) => {
  try {
    const resultado = execute("UPDATE orcamentos_compra SET deletedAt = CURRENT_TIMESTAMP, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND status = 'cancelado' AND deletedAt IS NULL", [req.params.id]);
    if (!resultado.changes) return res.status(409).json({ error: "Cancele o orçamento antes de excluí-lo." });
    res.json({ success: true });
  } catch (error: any) { res.status(500).json({ error: error.message }); }
});

app.get("/api/compras", (req, res) => {
  const fornecedorId = typeof req.query.fornecedorId === "string" ? req.query.fornecedorId : "";
  try { res.json(fornecedorId ? listarCompras("AND c.fornecedorId = ?", [fornecedorId]) : listarCompras()); }
  catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

const OBSERVACAO_PAGAMENTO_ENTRADA = "Pagamento registrado na entrada";
const FORMAS_PAGAMENTO_COMPRA = new Set(["pix", "dinheiro", "boleto", "transferencia", "cartao", "vale", "nao_informado"]);
const FORMAS_BAIXA_COMPRA = new Set(["pix", "dinheiro", "boleto", "transferencia", "cartao", "cheque", "nao_informado"]);

app.post("/api/compras", (req, res) => {
  try {
    const { fornecedorId, data, observacao } = req.body;
    if (!dataFinanceiraValida(String(data || ""))) return res.status(400).json({ error: "Informe uma data válida." });
    const resolvidos = resolverItensCompraFornecedor(String(fornecedorId || ""), req.body.items, "custoUnitario");
    const subtotal = arredondarCompra(resolvidos.reduce((soma, item) => soma + item.total, 0));
    const desconto = arredondarCompra(Number(req.body.desconto || 0));
    const total = arredondarCompra(subtotal - desconto);
    const valorPago = arredondarCompra(Number(req.body.valorPago || 0));
    const formaPagamento = String(req.body.formaPagamento || "nao_informado").trim().toLocaleLowerCase("pt-BR");
    if (!FORMAS_PAGAMENTO_COMPRA.has(formaPagamento)) throw erroHttp("Forma de pagamento da compra inválida.", 400);
    if (!Number.isFinite(desconto) || desconto < 0 || total < 0) return res.status(400).json({ error: "Desconto inválido." });
    if (!Number.isFinite(valorPago) || valorPago < 0 || valorPago > total) return res.status(400).json({ error: "O valor pago deve estar entre zero e o total da compra." });
    if (formaPagamento === "vale" && valorPago >= total - 0.005) throw erroHttp("O Vale deve possuir saldo pendente. Para uma compra totalmente paga, selecione outra forma.", 400);
    if (valorPago < total - 0.005 && !dataFinanceiraValida(String(req.body.vencimento || ""))) throw erroHttp("Informe o vencimento do saldo pendente.", 400);
    if (req.body.vencimento && !dataFinanceiraValida(String(req.body.vencimento))) throw erroHttp("Vencimento inválido.", 400);
    const compraId = "comp_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
    runInTransaction(() => {
      const orcamentoId = req.body.orcamentoCompraId ? String(req.body.orcamentoCompraId) : null;
      if (orcamentoId) {
        const orcamento = queryOne<any>("SELECT * FROM orcamentos_compra WHERE id = ? AND fornecedorId = ? AND status = 'aberto' AND deletedAt IS NULL", [orcamentoId, fornecedorId]);
        if (!orcamento) throw erroHttp("O orçamento informado não está aberto para este fornecedor.", 409);
      }
      const numero = Number(queryOne<any>("SELECT COALESCE(MAX(numeroSequencial), 0) + 1 AS numero FROM compras")?.numero || 1);
      const saldo = arredondarCompra(total - valorPago);
      execute(
        `INSERT INTO compras (id, numeroSequencial, fornecedorId, orcamentoCompraId, data, subtotal, desconto, total, valorPago, saldoRestante, status, formaPagamento, vencimento, observacao)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [compraId, numero, fornecedorId, orcamentoId, data, subtotal, desconto, total, valorPago, saldo, saldo <= 0.005 ? "paga" : "pendente", formaPagamento, req.body.vencimento || null, observacao || null]
      );
      for (const item of resolvidos) execute(
        `INSERT INTO itens_compra (id, compraId, produtoId, quantidade, unidade, custoUnitario, total) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ["itc_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), compraId, item.produtoId, item.quantidade, item.unidade, item.custo, item.total]
      );
      if (valorPago > 0) execute(
        `INSERT INTO pagamentos_compra (id, fornecedorId, compraId, data, valor, formaPagamento, observacao) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ["pagc_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), fornecedorId, compraId, data, valorPago, formaPagamento === "vale" ? "entrada" : formaPagamento, OBSERVACAO_PAGAMENTO_ENTRADA]
      );
      if (orcamentoId) execute("UPDATE orcamentos_compra SET status = 'convertido', compraId = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [compraId, orcamentoId]);
      for (const item of resolvidos) {
        execute(
          `INSERT INTO fornecedor_produtos (fornecedorId, produtoId, custoFornecedor, ativo)
           VALUES (?, ?, ?, 1)
           ON CONFLICT(fornecedorId, produtoId) DO UPDATE SET
             ativo = 1,
             updatedAt = CURRENT_TIMESTAMP`,
          [fornecedorId, item.produtoId, item.custo]
        );
        // Compra lançada com data antiga não pode sobrescrever o custo da compra mais recente.
        recalcularCustoFornecedorProduto(String(fornecedorId), item.produtoId);
        recalcularUltimoCustoProduto(item.produtoId);
      }
    });
    res.status(201).json(listarCompras("AND c.id = ?", [compraId])[0]);
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

app.put("/api/compras/:id", (req, res) => {
  try {
    const id = String(req.params.id);
    const { data, observacao } = req.body;
    if (!dataFinanceiraValida(String(data || ""))) return res.status(400).json({ error: "Informe uma data válida." });
    runInTransaction(() => {
      const compra = queryOne<any>("SELECT * FROM compras WHERE id = ? AND deletedAt IS NULL", [id]);
      if (!compra) throw erroHttp("Compra não encontrada.", 404);
      if (!req.body.updatedAt || String(req.body.updatedAt) !== String(compra.updatedAt)) {
        throw erroHttp("Esta compra foi alterada em outra tela. Recarregue o histórico antes de salvar.", 409);
      }
      const resolvidos = resolverItensCompraFornecedor(compra.fornecedorId, req.body.items, "custoUnitario");
      const subtotal = arredondarCompra(resolvidos.reduce((soma, item) => soma + item.total, 0));
      const desconto = arredondarCompra(Number(req.body.desconto || 0));
      const total = arredondarCompra(subtotal - desconto);
      if (!Number.isFinite(desconto) || desconto < 0 || total < 0) throw erroHttp("Desconto inválido.", 400);

      // Pagamento feito na entrada da compra: pode ser corrigido junto com a compra.
      // Os pagamentos registrados depois (baixas) continuam como estão.
      const entrada = queryOne<{ id: string; valor: number }>(
        `SELECT id, valor FROM pagamentos_compra WHERE compraId = ? AND deletedAt IS NULL AND observacao = ?
         ORDER BY createdAt LIMIT 1`, [id, OBSERVACAO_PAGAMENTO_ENTRADA]
      );
      const posteriores = arredondarCompra(Number(compra.valorPago) - Number(entrada?.valor || 0));
      let valorPago = Number(compra.valorPago);
      let formaPagamento = String(compra.formaPagamento || "nao_informado");
      if (req.body.formaPagamento !== undefined) {
        formaPagamento = String(req.body.formaPagamento || "nao_informado").trim().toLocaleLowerCase("pt-BR");
        if (!FORMAS_PAGAMENTO_COMPRA.has(formaPagamento)) throw erroHttp("Forma de pagamento da compra inválida.", 400);
      }
      if (req.body.valorPago !== undefined) {
        valorPago = arredondarCompra(Number(req.body.valorPago));
        if (!Number.isFinite(valorPago) || valorPago < 0) throw erroHttp("Informe um valor pago válido.", 400);
        if (valorPago + 0.005 < posteriores) {
          throw erroHttp(`Já há ${posteriores.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} pagos depois da compra. Exclua esses pagamentos antes de reduzir o valor pago.`, 400);
        }
      }
      if (total + 0.005 < valorPago) throw erroHttp("O total não pode ser menor que o valor pago.", 400);
      if (formaPagamento === "vale" && posteriores <= 0.005 && valorPago >= total - 0.005 && total > 0.005) {
        throw erroHttp("O Vale deve possuir saldo pendente. Para uma compra totalmente paga, selecione outra forma.", 400);
      }
      if (total - valorPago > 0.005 && !dataFinanceiraValida(String(req.body.vencimento || ""))) throw erroHttp("Informe o vencimento do saldo pendente.", 400);
      if (req.body.vencimento && !dataFinanceiraValida(String(req.body.vencimento))) throw erroHttp("Vencimento inválido.", 400);

      const valorEntrada = arredondarCompra(valorPago - posteriores);
      const formaEntrada = formaPagamento === "vale" ? "entrada" : formaPagamento;
      if (entrada && valorEntrada <= 0.005) {
        execute("UPDATE pagamentos_compra SET deletedAt = CURRENT_TIMESTAMP, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [entrada.id]);
      } else if (entrada) {
        execute("UPDATE pagamentos_compra SET valor = ?, formaPagamento = ?, data = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [valorEntrada, formaEntrada, data, entrada.id]);
      } else if (valorEntrada > 0.005) {
        execute(
          `INSERT INTO pagamentos_compra (id, fornecedorId, compraId, data, valor, formaPagamento, observacao) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ["pagc_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), compra.fornecedorId, id, data, valorEntrada, formaEntrada, OBSERVACAO_PAGAMENTO_ENTRADA]
        );
      }

      const antigos = queryAll<{ produtoId: string }>("SELECT DISTINCT produtoId FROM itens_compra WHERE compraId = ?", [id]);
      execute("DELETE FROM itens_compra WHERE compraId = ?", [id]);
      for (const item of resolvidos) {
        execute(
          `INSERT INTO itens_compra (id, compraId, produtoId, quantidade, unidade, custoUnitario, total) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ["itc_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), id, item.produtoId, item.quantidade, item.unidade, item.custo, item.total]
        );
        execute(
          `INSERT INTO fornecedor_produtos (fornecedorId, produtoId, custoFornecedor, ativo)
           VALUES (?, ?, ?, 1)
           ON CONFLICT(fornecedorId, produtoId) DO UPDATE SET custoFornecedor = excluded.custoFornecedor, ativo = 1, updatedAt = CURRENT_TIMESTAMP`,
          [compra.fornecedorId, item.produtoId, item.custo]
        );
      }
      const saldo = arredondarCompra(total - valorPago);
      execute(
        `UPDATE compras SET data = ?, subtotal = ?, desconto = ?, total = ?, valorPago = ?, saldoRestante = ?, status = ?, formaPagamento = ?, vencimento = ?, observacao = ?, updatedAt = ? WHERE id = ?`,
        [data, subtotal, desconto, total, valorPago, saldo, saldo <= 0.005 ? "paga" : "pendente", formaPagamento, req.body.vencimento || null, observacao || null, new Date().toISOString(), id]
      );
      const afetados = new Set([...antigos.map((item) => item.produtoId), ...resolvidos.map((item) => item.produtoId)]);
      for (const produtoId of afetados) {
        recalcularCustoFornecedorProduto(compra.fornecedorId, produtoId);
        recalcularUltimoCustoProduto(produtoId);
      }
    });
    res.json(listarCompras("AND c.id = ?", [id])[0]);
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

app.post("/api/compras/:id/pagamentos", (req, res) => {
  try {
    const valor = arredondarCompra(Number(req.body.valor));
    if (!Number.isFinite(valor) || valor <= 0) return res.status(400).json({ error: "Informe um valor de pagamento válido." });
    if (!dataFinanceiraValida(String(req.body.data || ""))) return res.status(400).json({ error: "Informe uma data de pagamento válida." });
    const formaPagamentoCompra = String(req.body.formaPagamento || "nao_informado").trim().toLocaleLowerCase("pt-BR");
    if (!FORMAS_BAIXA_COMPRA.has(formaPagamentoCompra)) return res.status(400).json({ error: "Forma de pagamento inválida." });
    const pagamentoId = "pagc_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
    runInTransaction(() => {
      const compra = queryOne<any>("SELECT * FROM compras WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
      if (!compra) throw erroHttp("Compra não encontrada.", 404);
      if (valor > Number(compra.saldoRestante) + 0.005) throw erroHttp("O pagamento ultrapassa o saldo da compra.", 400);
      const novoPago = arredondarCompra(Number(compra.valorPago) + valor);
      const saldo = arredondarCompra(Number(compra.total) - novoPago);
      execute(`INSERT INTO pagamentos_compra (id, fornecedorId, compraId, data, valor, formaPagamento, observacao) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [pagamentoId, compra.fornecedorId, compra.id, req.body.data, valor, formaPagamentoCompra, req.body.observacao || null]);
      execute("UPDATE compras SET valorPago = ?, saldoRestante = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [novoPago, saldo, saldo <= 0.005 ? "paga" : "pendente", compra.id]);
    });
    const compra = listarCompras("AND c.id = ?", [req.params.id])[0];
    res.status(201).json({ pagamento: compra.pagamentos.find((item: any) => item.id === pagamentoId), compra });
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

// Gestão de pagamentos das compras: vários pagamentos (formas diferentes) para uma ou mais compras
// do mesmo fornecedor. Cada pagamento abate as compras na ordem enviada (a tela manda a mais antiga primeiro).
app.post("/api/compras/pagamentos-lote", (req, res) => {
  try {
    const fornecedorId = String(req.body.fornecedorId || "");
    const compraIds: string[] = Array.isArray(req.body.compraIds) ? [...new Set<string>(req.body.compraIds.map((id: unknown) => String(id || "")).filter(Boolean))] : [];
    const pagamentos: any[] = Array.isArray(req.body.pagamentos) ? req.body.pagamentos : [];
    if (!fornecedorId || compraIds.length === 0) throw erroHttp("Selecione ao menos uma compra.", 400);
    if (pagamentos.length === 0) throw erroHttp("Adicione ao menos um pagamento.", 400);
    const lancamentos = pagamentos.map((pagamento) => {
      const valor = arredondarCompra(Number(pagamento?.valor));
      const forma = String(pagamento?.formaPagamento || "nao_informado").trim().toLocaleLowerCase("pt-BR");
      const dataPagamento = String(pagamento?.data || "");
      if (!Number.isFinite(valor) || valor <= 0) throw erroHttp("Informe valores de pagamento maiores que zero.", 400);
      if (!dataFinanceiraValida(dataPagamento)) throw erroHttp("Informe uma data de pagamento válida.", 400);
      if (!FORMAS_BAIXA_COMPRA.has(forma)) throw erroHttp("Forma de pagamento inválida.", 400);
      const observacao = String(pagamento?.observacao || "").trim().slice(0, 300) || null;
      return { valor, forma, data: dataPagamento, observacao };
    });
    runInTransaction(() => {
      const compras = compraIds.map((compraId) => {
        const compra = queryOne<any>("SELECT * FROM compras WHERE id = ? AND fornecedorId = ? AND deletedAt IS NULL", [compraId, fornecedorId]);
        if (!compra) throw erroHttp("Uma das compras não foi encontrada para este fornecedor.", 404);
        return { id: compra.id as string, total: Number(compra.total), pago: Number(compra.valorPago), saldo: Number(compra.saldoRestante) };
      });
      const divida = arredondarCompra(compras.reduce((soma, compra) => soma + compra.saldo, 0));
      const totalPago = arredondarCompra(lancamentos.reduce((soma, item) => soma + item.valor, 0));
      if (totalPago > divida + 0.005) throw erroHttp("Os pagamentos ultrapassam o saldo das compras selecionadas.", 400);
      for (const lancamento of lancamentos) {
        let restante = lancamento.valor;
        for (const compra of compras) {
          if (restante <= 0.005) break;
          const aplicar = arredondarCompra(Math.min(restante, compra.saldo));
          if (aplicar <= 0.005) continue;
          execute(`INSERT INTO pagamentos_compra (id, fornecedorId, compraId, data, valor, formaPagamento, observacao) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            ["pagc_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), fornecedorId, compra.id, lancamento.data, aplicar, lancamento.forma, lancamento.observacao]);
          compra.pago = arredondarCompra(compra.pago + aplicar);
          compra.saldo = arredondarCompra(compra.total - compra.pago);
          restante = arredondarCompra(restante - aplicar);
        }
      }
      for (const compra of compras) {
        execute("UPDATE compras SET valorPago = ?, saldoRestante = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
          [compra.pago, compra.saldo, compra.saldo <= 0.005 ? "paga" : "pendente", compra.id]);
      }
    });
    res.status(201).json(listarCompras(`AND c.id IN (${compraIds.map(() => "?").join(",")})`, compraIds));
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

// Corrige um pagamento lançado errado: o valor volta para o saldo da compra.
app.delete("/api/compras/:id/pagamentos/:pagamentoId", exigirGerente, (req, res) => {
  try {
    runInTransaction(() => {
      const compra = queryOne<any>("SELECT * FROM compras WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
      if (!compra) throw erroHttp("Compra não encontrada.", 404);
      const pagamento = queryOne<{ id: string; valor: number }>(
        "SELECT id, valor FROM pagamentos_compra WHERE id = ? AND compraId = ? AND deletedAt IS NULL", [req.params.pagamentoId, compra.id]
      );
      if (!pagamento) throw erroHttp("Pagamento não encontrado.", 404);
      execute("UPDATE pagamentos_compra SET deletedAt = CURRENT_TIMESTAMP, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [pagamento.id]);
      const pago = arredondarCompra(Math.max(0, Number(compra.valorPago) - Number(pagamento.valor)));
      const saldo = arredondarCompra(Number(compra.total) - pago);
      execute("UPDATE compras SET valorPago = ?, saldoRestante = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
        [pago, saldo, saldo <= 0.005 ? "paga" : "pendente", compra.id]);
    });
    res.json(listarCompras("AND c.id = ?", [req.params.id])[0]);
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

app.post("/api/compras/:id/cancelar", (req, res) => {
  try {
    const { id } = req.params;
    const nowStr = new Date().toISOString();
    runInTransaction(() => {
      const compra = queryOne<{ id: string; fornecedorId: string }>("SELECT id, fornecedorId FROM compras WHERE id = ? AND deletedAt IS NULL", [id]);
      if (!compra) {
        throw erroHttp("Compra não encontrada ou já cancelada.", 404);
      }
      const produtosAfetados = queryAll<{ produtoId: string }>(
        "SELECT DISTINCT produtoId FROM itens_compra WHERE compraId = ?",
        [id]
      );
      execute("UPDATE compras SET deletedAt = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [nowStr, id]);
      execute("UPDATE pagamentos_compra SET deletedAt = ?, updatedAt = CURRENT_TIMESTAMP WHERE compraId = ? AND deletedAt IS NULL", [nowStr, id]);
      // O orçamento que originou a compra volta a ficar aberto.
      execute("UPDATE orcamentos_compra SET status = 'aberto', compraId = NULL, updatedAt = CURRENT_TIMESTAMP WHERE compraId = ? AND status = 'convertido' AND deletedAt IS NULL", [id]);
      for (const item of produtosAfetados) {
        recalcularCustoFornecedorProduto(compra.fornecedorId, item.produtoId);
        recalcularUltimoCustoProduto(item.produtoId);
      }
    });
    res.json({ success: true, message: "Compra cancelada e custos restaurados pela última compra válida." });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});


// 8. ORDENS DE COBRANÇA
function localizarValeDevedor(vendaId: string) {
  let atual = queryOne<any>(
    'SELECT id, numeroSequencial, saldoRestante AS saldoAtual, finalizadoAt FROM vendas WHERE id = ? AND deletedAt IS NULL',
    [vendaId]
  );
  const visitados = new Set<string>();
  while (atual?.finalizadoAt && !visitados.has(atual.id)) {
    visitados.add(atual.id);
    const proximo = queryOne<any>(
      `SELECT v.id, v.numeroSequencial, v.saldoRestante AS saldoAtual, v.finalizadoAt
       FROM vale_residual_origens o JOIN vendas v ON v.id = o.valeResidualId
       WHERE o.vendaOrigemId = ? AND v.deletedAt IS NULL
       ORDER BY v.numeroSequencial DESC LIMIT 1`, [atual.id]
    );
    if (!proximo) break;
    atual = proximo;
  }
  return atual;
}

function listarOrdensCobranca(filtro = "", params: unknown[] = []) {
  return queryAll<any>(
    `SELECT oc.*, c.nome AS clienteNome, c.documento AS clienteDocumento, c.telefone AS clienteTelefone, c.endereco AS clienteEndereco,
            COALESCE((
              SELECT SUM(CASE WHEN bm.tipo = 'credito' THEN bm.valor ELSE -bm.valor END)
              FROM cliente_bonus_movimentos bm
              WHERE bm.clienteId = oc.clienteId AND bm.deletedAt IS NULL
            ), 0) AS saldoBonus
     FROM ordens_cobranca oc
     JOIN clientes c ON c.id = oc.clienteId
     WHERE oc.deletedAt IS NULL ${filtro}
     ORDER BY oc.numeroSequencial DESC`,
    params
  ).map((ordem) => {
    const valeDevedor = ordem.valeResidualId ? localizarValeDevedor(ordem.valeResidualId) : null;
    const parcelas = queryAll<any>(
      `SELECT ocp.id, ocp.ordemId, ocp.numero, ocp.vencimento, ocp.valor,
              ocp.valorPago, ocp.saldo, ocp.status, ocp.valorRenegociado, ocp.formaPagamentoPrevista,
              (
                SELECT rc.data
                FROM ordem_cobranca_parcela_recebimentos ocpr
                JOIN recebimentos_cliente rc ON rc.id = ocpr.recebimentoId
                WHERE ocpr.parcelaId = ocp.id AND ocpr.deletedAt IS NULL
                  AND rc.deletedAt IS NULL AND rc.status = 'ativo'
                ORDER BY rc.data DESC, rc.createdAt DESC
                LIMIT 1
              ) AS dataPagamento,
              (
                SELECT ocpr.recebimentoId
                FROM ordem_cobranca_parcela_recebimentos ocpr
                JOIN recebimentos_cliente rc ON rc.id = ocpr.recebimentoId
                WHERE ocpr.parcelaId = ocp.id AND ocpr.deletedAt IS NULL
                  AND rc.deletedAt IS NULL AND rc.status = 'ativo'
                ORDER BY rc.data DESC, rc.createdAt DESC
                LIMIT 1
              ) AS ultimoRecebimentoId,
              (
                SELECT ocpr.valor
                FROM ordem_cobranca_parcela_recebimentos ocpr
                JOIN recebimentos_cliente rc ON rc.id = ocpr.recebimentoId
                WHERE ocpr.parcelaId = ocp.id AND ocpr.deletedAt IS NULL
                  AND rc.deletedAt IS NULL AND rc.status = 'ativo'
                ORDER BY rc.data DESC, rc.createdAt DESC
                LIMIT 1
              ) AS ultimoPagamentoValor
       FROM ordem_cobranca_parcelas ocp
       WHERE ocp.ordemId = ? AND ocp.deletedAt IS NULL
       ORDER BY ocp.numero ASC`,
      [ordem.id]
    );
    const auditorias = queryAll<any>(`SELECT a.*, u.nome AS usuarioNome FROM auditoria a
      LEFT JOIN usuarios u ON u.id = a.usuarioId
      WHERE (a.entidade = 'ordem_cobranca' AND a.entidadeId = ?)
         OR (a.entidade = 'recebimento_cliente' AND a.entidadeId IN
           (SELECT recebimentoId FROM ordem_cobranca_recebimentos WHERE ordemId = ?))
      ORDER BY a.createdAt, a.rowid`, [ordem.id, ordem.id]);
    const registrados = new Set(auditorias.filter(a => a.acao === 'registrar_recebimento').map(a => a.entidadeId));
    const eventosAuditoria = auditorias.flatMap(a => {
      let detalhes: any;
      try { detalhes = JSON.parse(a.detalhes || '{}'); } catch { return []; }
      const texto = textoHistoricoOrdem(a.acao, detalhes);
      return texto ? [{ id: a.id, tipo: a.acao === 'estornar_recebimento' ? 'estorno' : 'alteracao', data: a.createdAt,
        texto: `${texto}${a.usuarioNome ? ` (${a.usuarioNome})` : ''}` }] : [];
    });
    const eventosPagamento = queryAll<any>(
      `SELECT ocpr.id, ocpr.recebimentoId, ocpr.valor, ocpr.deletedAt, ocp.numero AS parcelaNumero,
              rc.data, rc.formaPagamento, rc.parcelasCartao, rc.status AS recebimentoStatus, rc.updatedAt
       FROM ordem_cobranca_parcela_recebimentos ocpr
       JOIN ordem_cobranca_parcelas ocp ON ocp.id = ocpr.parcelaId
       JOIN recebimentos_cliente rc ON rc.id = ocpr.recebimentoId
       WHERE ocpr.ordemId = ? AND ocp.deletedAt IS NULL
       ORDER BY rc.data ASC, rc.createdAt ASC, ocp.numero ASC`,
      [ordem.id]
    ).flatMap((evento) => {
      if (registrados.has(evento.recebimentoId)) return [];
      const estornado = Boolean(evento.deletedAt) || evento.recebimentoStatus === "cancelado";
      const titulos = listarTitulosRecebimento(evento.recebimentoId);
      const detalheCheque = titulos.map((titulo: any) => ` ${String(titulo.tipo).startsWith("duplicata") ? "Boleto" : "Cheque"} nº ${titulo.numeroDocumento}, ${titulo.nomeTitular}, CPF/CNPJ ${titulo.documentoTitular}, vencimento ${titulo.vencimento}, valor R$ ${Number(titulo.valor).toFixed(2).replace(".", ",")}.`).join("");
      const pagamento = {
        id: evento.id,
        recebimentoId: evento.recebimentoId,
        tipo: "pagamento",
        data: evento.data,
        parcelaNumero: Number(evento.parcelaNumero),
        valor: Number(evento.valor),
        formaPagamento: evento.formaPagamento,
        parcelasCartao: evento.parcelasCartao ? Number(evento.parcelasCartao) : undefined,
        titulos,
        texto: `Pagamento de R$ ${Number(evento.valor).toFixed(2).replace(".", ",")} registrado na parcela ${evento.parcelaNumero}.${detalheCheque}`
      };
      if (!estornado) return [pagamento];
      return [pagamento, {
        id: `${evento.id}_estorno`,
        recebimentoId: evento.recebimentoId,
        tipo: "estorno",
        data: evento.deletedAt || evento.updatedAt,
        parcelaNumero: Number(evento.parcelaNumero),
        valor: Number(evento.valor),
        formaPagamento: evento.formaPagamento,
        texto: `Pagamento de R$ ${Number(evento.valor).toFixed(2).replace(".", ",")} da parcela ${evento.parcelaNumero} foi estornado.`
      }];
    });
    const eventos = [
      {
        id: `criacao_${ordem.id}`,
        tipo: "criacao",
        data: ordem.dataEmissao,
        texto: `Ordem de cobrança #${ordem.numeroSequencial} criada com ${parcelas.length} parcela(s).`
      },
      ...eventosPagamento,
      ...eventosAuditoria
    ];
    if (auditorias.some(a => a.acao === 'ordem_cobranca_criada')) eventos.splice(0, 1);
    if ((ordem.status === "cancelada" || ordem.status === "renegociada") && !auditorias.some(a => a.acao === 'ordem_cobranca_encerrada')) eventos.push({
      id: `encerramento_${ordem.id}`,
      tipo: "encerramento",
      data: ordem.updatedAt,
      texto: ordem.status === "renegociada"
        ? `Ordem encerrada para renegociação${ordem.motivoEncerramento ? `: ${ordem.motivoEncerramento}` : "."}`
        : `Ordem cancelada${ordem.motivoEncerramento ? `: ${ordem.motivoEncerramento}` : "."}`
    });
    // Sort estável preserva a sequência da auditoria (rowid), inclusive no mesmo segundo.
    eventos.sort((a, b) => String(a.data).localeCompare(String(b.data)));
    return {
      ...ordem,
      comprovantesFinalizacao: carregarComprovantesFinalizacao('ordem', ordem.id),
      saldoDevedorAtual: valeDevedor ? Number(valeDevedor.saldoAtual) : undefined,
      numeroValeDevedor: valeDevedor?.numeroSequencial,
      valorTransferido: transferidoOrdem(ordem.id),
      projecoes: queryAll<any>("SELECT * FROM ordem_pagamentos_projetados WHERE ordemId = ? AND estado = 'pendente' ORDER BY createdAt DESC, rowid DESC", [ordem.id])
        .map(p => ({ id: p.id, dados: JSON.parse(p.dados), revisao: crypto.createHash("sha256").update(p.dados).digest("hex") })),
      vales: queryAll<any>(
      `SELECT ocv.id, ocv.vendaId, ocv.valorVinculado, ocv.valorPago, ocv.saldo,
              v.numeroSequencial, v.data, v.vencimento, v.totalLiquido AS valorOriginalVale,
              v.valorPago AS valorPagoTotalVale, v.saldoRestante AS saldoAtualVale
       FROM ordem_cobranca_vales ocv
       JOIN vendas v ON v.id = ocv.vendaId
       WHERE ocv.ordemId = ? AND ocv.removidoAt IS NULL
       ORDER BY v.numeroSequencial ASC`,
      [ordem.id]
      ).map(vinculo => {
        const vale = queryOne<any>('SELECT * FROM vendas WHERE id=?', [vinculo.vendaId]);
        const origemSaldo = carregarOrigemSaldo(vale);
        const itens = queryAll<any>('SELECT descricao,quantidade,unidade FROM itens_venda WHERE vendaId=? ORDER BY rowid', [vale.id]);
        return { ...vinculo, valorTransferidoVale: transferidoVale(vinculo.vendaId), origemSaldo, descricao: origemSaldo?.descricao || itens.map(i => `${Number(i.quantidade).toLocaleString('pt-BR')} ${i.unidade} de ${i.descricao}`).join('; ') || 'Vale' };
      }),
      pagamentos: queryAll<{ id: string }>(`SELECT DISTINCT rc.id, rc.data, rc.createdAt FROM recebimentos_cliente rc
        WHERE rc.deletedAt IS NULL AND rc.status IN ('ativo', 'recusado') AND
        (rc.ordemCobrancaId = ? OR EXISTS (SELECT 1 FROM ordem_cobranca_recebimentos r WHERE r.recebimentoId = rc.id AND r.ordemId = ?))
        ORDER BY rc.data, rc.createdAt, rc.id`, [ordem.id, ordem.id]).map(r => {
          const pagamento = carregarRecebimentoGerenciavel(r.id);
          return pagamento ? { ...pagamento, valorAplicadoOrdem: Number(queryOne<any>(
            'SELECT COALESCE(SUM(valor), 0) AS total FROM ordem_cobranca_recebimentos WHERE ordemId = ? AND recebimentoId = ? AND deletedAt IS NULL',
            [ordem.id, r.id])?.total || 0) } : null;
        }).filter(Boolean),
      parcelas: parcelas.map((parcela) => ({ ...parcela, pagamentos: queryAll<{ id: string }>(
        `SELECT DISTINCT rc.id, rc.data, rc.createdAt FROM recebimentos_cliente rc
         JOIN ordem_cobranca_parcela_recebimentos pr ON pr.recebimentoId = rc.id
         WHERE pr.parcelaId = ? AND rc.deletedAt IS NULL AND rc.status IN ('ativo', 'recusado')
           AND (pr.deletedAt IS NULL OR rc.status = 'recusado')
         ORDER BY rc.data DESC, rc.createdAt DESC, rc.id DESC`, [parcela.id]
      ).map((r) => carregarRecebimentoGerenciavel(r.id)).filter(Boolean) })),
      eventos
    };
  });
}

app.get("/api/ordens-cobranca", (req, res) => {
  try {
    executarProgramacaoFinanceira();
    const clienteId = String(req.query.clienteId || "");
    res.json(listarOrdensCobranca(clienteId ? "AND oc.clienteId = ?" : "", clienteId ? [clienteId] : []));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/ordens-cobranca", (req, res) => {
  try {
    const clienteId = String(req.body?.clienteId || "");
    const dataEmissao = dataHojeLocal();
    const observacao = String(req.body?.observacao || "").trim();
    const vendaIds = [...new Set((Array.isArray(req.body?.vendaIds) ? req.body.vendaIds : []).map((id: unknown) => String(id)).filter(Boolean))];
    if (!clienteId || !ehDataIsoValida(dataEmissao) || vendaIds.length === 0) {
      throw erroHttp("Informe o cliente, a data e ao menos um vale para a ordem de cobrança.", 400);
    }

    const vendas = vendaIds.map((vendaId) => {
      const venda = queryOne<any>(
        `SELECT id, numeroSequencial, clienteId, saldoRestante
         FROM vendas
         WHERE id = ? AND clienteId = ? AND status = 'pendente' AND saldoRestante > 0.005 AND deletedAt IS NULL`,
        [vendaId, clienteId]
      );
      if (!venda) throw erroHttp("Um dos vales selecionados não está mais em aberto para este cliente.", 409);
      return venda;
    });
    const totalOriginal = Math.round(vendas.reduce((total, venda) => total + Number(venda.saldoRestante), 0) * 100) / 100;
    const parcelas = (Array.isArray(req.body?.parcelas) ? req.body.parcelas : []).map((item: any) => ({
      vencimento: String(item?.vencimento || ""),
      valor: Math.round(Number(item?.valor || 0) * 100) / 100,
    })).sort((a: any, b: any) => a.vencimento.localeCompare(b.vencimento));
    if (parcelas.length > 36 || parcelas.some((item: any) => !ehDataIsoValida(item.vencimento) || !Number.isFinite(item.valor) || item.valor <= 0)) {
      throw erroHttp("Informe entre 1 e 36 parcelas, todas com data e valor maior que zero.", 400);
    }
    const totalParcelas = Math.round(parcelas.reduce((total: number, item: any) => total + item.valor, 0) * 100) / 100;
    if (parcelas.length && Math.abs(totalParcelas - totalOriginal) > 0.01) {
      throw erroHttp(`A soma das parcelas deve ser R$ ${totalOriginal.toFixed(2).replace(".", ",")}.`, 400);
    }

    const conflitos = queryAll<any>(
      `SELECT DISTINCT oc.numeroSequencial, v.numeroSequencial AS valeNumero
       FROM ordem_cobranca_vales ocv
       JOIN ordens_cobranca oc ON oc.id = ocv.ordemId
       JOIN vendas v ON v.id = ocv.vendaId
       WHERE ocv.vendaId IN (${vendaIds.map(() => "?").join(",")})
         AND ocv.ativo = 1 AND oc.status = 'aberta' AND oc.deletedAt IS NULL`,
      vendaIds
    );
    if (conflitos.length) {
      const ordens = [...new Set(conflitos.map((item) => `#${item.numeroSequencial}`))].join(", ");
      throw erroHttp(`Há saldo selecionado já comprometido nas ordens ${ordens}. Encerre a ordem anterior como renegociada antes de criar a nova.`, 409);
    }

    const ordemId = "oc_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
    runInTransaction(() => {
      const proximo = Number(queryOne<{ numero: number }>("SELECT COALESCE(MAX(numeroSequencial), 0) + 1 AS numero FROM ordens_cobranca")?.numero || 1);
      execute(
        `INSERT INTO ordens_cobranca
         (id, numeroSequencial, clienteId, dataEmissao, totalOriginal, valorPago, saldo, status, observacao)
         VALUES (?, ?, ?, ?, ?, 0, ?, 'aberta', ?)`,
        [ordemId, proximo, clienteId, dataEmissao, totalOriginal, totalOriginal, observacao || null]
      );
      for (const venda of vendas) {
        const saldo = Math.round(Number(venda.saldoRestante) * 100) / 100;
        execute(
          `INSERT INTO ordem_cobranca_vales
           (id, ordemId, vendaId, valorVinculado, valorPago, saldo, ativo)
           VALUES (?, ?, ?, ?, 0, ?, 1)`,
          ["ocv_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), ordemId, venda.id, saldo, saldo]
        );
      }
      parcelas.forEach((parcela: any, index: number) => execute(
        `INSERT INTO ordem_cobranca_parcelas
         (id, ordemId, numero, vencimento, valor, valorPago, saldo, status)
         VALUES (?, ?, ?, ?, ?, 0, ?, 'pendente')`,
        ["ocp_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), ordemId, index + 1, parcela.vencimento, parcela.valor, parcela.valor]
      ));
      registrarAuditoria(null, "ordem_cobranca_criada", "ordem_cobranca", ordemId, { clienteId, vendaIds, totalOriginal, parcelas });
    });
    res.status(201).json(listarOrdensCobranca("AND oc.id = ?", [ordemId])[0]);
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.put("/api/ordens-cobranca/:id/vales", (req, res) => {
  try {
    const ordem = queryOne<any>("SELECT * FROM ordens_cobranca WHERE id = ? AND status = 'aberta' AND deletedAt IS NULL", [req.params.id]);
    if (!ordem) throw erroHttp("A ordem não está aberta ou não foi encontrada.", 404);

    const vendaIds: string[] = [...new Set<string>((Array.isArray(req.body?.vendaIds) ? req.body.vendaIds : [])
      .map((id: unknown) => String(id)).filter(Boolean))];
    if (vendaIds.length === 0) throw erroHttp("A ordem precisa manter ao menos um vale vinculado.", 400);

    const atuais = queryAll<any>(
      `SELECT ocv.*, v.numeroSequencial
       FROM ordem_cobranca_vales ocv
       JOIN vendas v ON v.id = ocv.vendaId
       WHERE ocv.ordemId = ? AND ocv.removidoAt IS NULL`,
      [ordem.id]
    );
    const idsAtuais = new Set(atuais.map((item) => String(item.vendaId)));
    const idsFinais = new Set(vendaIds);
    const removidos = atuais.filter((item) => !idsFinais.has(String(item.vendaId)));
    const adicionadosIds = vendaIds.filter((id) => !idsAtuais.has(id));

    for (const vinculo of removidos) {
      const recebido = Number(queryOne<{ total: number }>(
        "SELECT COALESCE(SUM(valor), 0) AS total FROM ordem_cobranca_recebimentos WHERE ordemId = ? AND vendaId = ? AND deletedAt IS NULL",
        [ordem.id, vinculo.vendaId]
      )?.total || 0);
      if (recebido > 0.005) {
        throw erroHttp(`O vale #${vinculo.numeroSequencial} já recebeu pagamento nesta ordem. Edite ou cancele esse pagamento antes de removê-lo.`, 409);
      }
    }

    const adicionados = adicionadosIds.map((vendaId) => {
      const venda = queryOne<any>(
        `SELECT id, numeroSequencial, clienteId, saldoRestante
         FROM vendas
         WHERE id = ? AND clienteId = ? AND status = 'pendente' AND saldoRestante > 0.005 AND deletedAt IS NULL`,
        [vendaId, ordem.clienteId]
      );
      if (!venda) throw erroHttp("Um dos vales selecionados não está mais em aberto para este cliente.", 409);
      const conflito = queryOne<any>(
        `SELECT oc.numeroSequencial
         FROM ordem_cobranca_vales ocv
         JOIN ordens_cobranca oc ON oc.id = ocv.ordemId
         WHERE ocv.vendaId = ? AND ocv.ativo = 1 AND oc.status = 'aberta'
           AND oc.deletedAt IS NULL AND oc.id <> ?`,
        [vendaId, ordem.id]
      );
      if (conflito) throw erroHttp(`O vale #${venda.numeroSequencial} já está comprometido na ordem #${conflito.numeroSequencial}.`, 409);
      return venda;
    });

    runInTransaction(() => {
      const agora = new Date().toISOString();
      for (const vinculo of removidos) {
        execute("UPDATE ordem_cobranca_vales SET ativo = 0, removidoAt = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [agora, vinculo.id]);
      }
      for (const venda of adicionados) {
        const saldo = Math.round(Number(venda.saldoRestante) * 100) / 100;
        const anterior = queryOne<any>("SELECT id FROM ordem_cobranca_vales WHERE ordemId = ? AND vendaId = ?", [ordem.id, venda.id]);
        if (anterior) {
          execute(
            "UPDATE ordem_cobranca_vales SET valorVinculado = ?, valorPago = 0, saldo = ?, ativo = 1, removidoAt = NULL, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
            [Math.round((saldo + transferidoOrdem(ordem.id, venda.id)) * 100) / 100, saldo, anterior.id]
          );
        } else {
          execute(
            `INSERT INTO ordem_cobranca_vales (id, ordemId, vendaId, valorVinculado, valorPago, saldo, ativo)
             VALUES (?, ?, ?, ?, 0, ?, 1)`,
            ["ocv_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), ordem.id, venda.id, saldo, saldo]
          );
        }
      }

      const totalOriginal = Math.round(Number(queryOne<{ total: number }>(
        "SELECT COALESCE(SUM(valorVinculado), 0) AS total FROM ordem_cobranca_vales WHERE ordemId = ? AND removidoAt IS NULL",
        [ordem.id]
      )?.total || 0) * 100) / 100;
      const totalPago = Number(queryOne<any>('SELECT COALESCE(SUM(valor), 0) AS total FROM ordem_cobranca_recebimentos WHERE ordemId = ? AND deletedAt IS NULL', [ordem.id])?.total || 0);
      if (totalOriginal < totalPago - 0.005) {
        throw erroHttp("Não foi possível ajustar esta ordem porque os pagamentos registrados já cobrem o novo total.", 409);
      }

      // O cronograma legado permanece como histórico; os pagamentos abatem o montante da ordem.
      execute("UPDATE ordens_cobranca SET totalOriginal = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [totalOriginal, ordem.id]);
      recalcularOrdemCobranca(ordem.id);
      registrarAuditoria(null, "ordem_cobranca_vales_alterados", "ordem_cobranca", ordem.id, {
        adicionados: adicionados.map((item) => item.id),
        removidos: removidos.map((item) => item.vendaId),
        totalOriginal,
      });
    });

    res.json(listarOrdensCobranca("AND oc.id = ?", [ordem.id])[0]);
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.post('/api/ordens-cobranca/:id/renegociar-saldo', exigirGerente, (req, res) => {
  try {
    const formaPagamento = String(req.body?.formaPagamento || '').trim();
    if (formaPagamento && !FORMAS_PAGAMENTO_CLIENTE.has(formaPagamento)) throw erroHttp('Informe uma forma de pagamento válida.', 400);
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) throw erroHttp('Senha do gerente inválida.', 403);
    runInTransaction(() => {
      const ordem = queryOne<any>("SELECT * FROM ordens_cobranca WHERE id = ? AND status = 'aberta' AND deletedAt IS NULL", [req.params.id]);
      if (!ordem || ordem.updatedAt !== req.body.updatedAt) throw erroHttp('A ordem mudou. Atualize antes de renegociar.', 409);
      const origem = queryOne<any>('SELECT * FROM ordem_cobranca_parcelas WHERE id = ? AND ordemId = ? AND deletedAt IS NULL', [req.body.parcelaId, ordem.id]);
      if (!origem || origem.saldo <= 0.005 || Math.round(origem.saldo * 100) !== Math.round(Number(req.body.saldoEsperado) * 100)) throw erroHttp('O saldo mudou ou já foi renegociado. Atualize a ordem.', 409);
      const novas = (Array.isArray(req.body.parcelas) ? req.body.parcelas : []).map((p: any) => ({ vencimento: String(p.vencimento || ''), valor: Math.round(Number(p.valor) * 100) / 100 }));
      if (!novas.length || novas.length > 12 || novas.some((p: any, i: number) => !ehDataIsoValida(p.vencimento) || !Number.isFinite(p.valor) || p.valor <= 0 || (i > 0 && p.vencimento < novas[i - 1].vencimento))) throw erroHttp('Informe até 12 parcelas com valores positivos e vencimentos em ordem.', 400);
      if (Math.round(novas.reduce((s: number, p: any) => s + p.valor, 0) * 100) !== Math.round(origem.saldo * 100)) throw erroHttp('A soma deve corresponder somente ao saldo a renegociar.', 400);
      const ultimo = Number(queryOne<any>('SELECT MAX(numero) AS numero FROM ordem_cobranca_parcelas WHERE ordemId = ?', [ordem.id])?.numero || 0);
      execute('UPDATE ordem_cobranca_parcelas SET valorRenegociado = valorRenegociado + ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?', [origem.saldo, origem.id]);
      novas.forEach((p: any, i: number) => execute('INSERT INTO ordem_cobranca_parcelas (id, ordemId, numero, vencimento, valor, saldo, formaPagamentoPrevista) VALUES (?, ?, ?, ?, ?, ?, ?)', ['ocp_' + crypto.randomUUID().replaceAll('-', '').slice(0, 16), ordem.id, ultimo + i + 1, p.vencimento, p.valor, p.valor, formaPagamento || null]));
      recalcularOrdemCobranca(ordem.id);
      execute('UPDATE ordens_cobranca SET updatedAt = ? WHERE id = ?', [new Date().toISOString(), ordem.id]);
      registrarAuditoria(administrador.id, 'saldo_ordem_renegociado', 'ordem_cobranca', ordem.id, { parcelaOrigem: origem.numero, valor: origem.saldo, formaPagamento, novas: novas.map((p: any, i: number) => ({ ...p, numero: ultimo + i + 1 })) });
    });
    res.json(listarOrdensCobranca('AND oc.id = ?', [req.params.id])[0]);
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

app.put("/api/ordens-cobranca/:id/parcelas", (req, res) => {
  try {
    if (queryOne<any>('SELECT id FROM ordem_cobranca_parcelas WHERE ordemId = ? AND valorRenegociado > 0 AND deletedAt IS NULL', [req.params.id])) throw erroHttp('Use Renegociar saldo para preservar os acordos anteriores desta ordem.', 409);
    const ordem = queryOne<any>("SELECT * FROM ordens_cobranca WHERE id = ? AND status = 'aberta' AND deletedAt IS NULL", [req.params.id]);
    if (!ordem) throw erroHttp("A ordem não está aberta ou não foi encontrada.", 404);
    if (!req.body?.updatedAt || String(req.body.updatedAt) !== String(ordem.updatedAt)) {
      throw erroHttp("Esta ordem foi alterada em outra tela. Feche os detalhes, abra novamente e repita a alteração.", 409);
    }

    const atuais = queryAll<any>(
      `SELECT ocp.*,
              COALESCE((SELECT SUM(valor) FROM ordem_cobranca_parcela_recebimentos ocpr
                        WHERE ocpr.parcelaId = ocp.id AND ocpr.deletedAt IS NULL), 0) AS recebido
       FROM ordem_cobranca_parcelas ocp
       WHERE ocp.ordemId = ? AND ocp.deletedAt IS NULL
       ORDER BY ocp.numero ASC`,
      [ordem.id]
    );
    const porId = new Map(atuais.map((parcela) => [String(parcela.id), parcela]));
    const parcelas = (Array.isArray(req.body?.parcelas) ? req.body.parcelas : []).map((item: any) => ({
      id: item?.id ? String(item.id) : undefined,
      vencimento: String(item?.vencimento || ""),
      valor: Math.round(Number(item?.valor || 0) * 100) / 100,
    }));
    if (parcelas.length < 1 || parcelas.length > 36 || parcelas.some((item: any) => !ehDataIsoValida(item.vencimento) || !Number.isFinite(item.valor) || item.valor <= 0)) {
      throw erroHttp("Informe entre 1 e 36 parcelas, todas com data e valor maior que zero.", 400);
    }
    if (parcelas.some((item: any, index: number) => index > 0 && item.vencimento < parcelas[index - 1].vencimento)) {
      throw erroHttp("Os vencimentos precisam estar em ordem crescente.", 400);
    }
    const idsInformados = parcelas.flatMap((item: any) => item.id ? [item.id] : []);
    if (new Set(idsInformados).size !== idsInformados.length || idsInformados.some((id: string) => !porId.has(id))) {
      throw erroHttp("Uma das parcelas informadas não pertence mais a esta ordem.", 409);
    }
    const totalParcelas = Math.round(parcelas.reduce((total: number, item: any) => total + item.valor, 0) * 100) / 100;
    if (Math.abs(totalParcelas - Number(ordem.totalOriginal)) > 0.01) {
      throw erroHttp(`A soma das parcelas deve ser R$ ${Number(ordem.totalOriginal).toFixed(2).replace(".", ",")}.`, 400);
    }

    for (const [index, atual] of atuais.entries()) {
      if (Number(atual.recebido || 0) <= 0.005) continue;
      const informada = parcelas[index];
      if (!informada || informada.id !== atual.id || informada.vencimento !== atual.vencimento || Math.abs(informada.valor - Number(atual.valor)) > 0.005) {
        throw erroHttp(`A parcela ${atual.numero} já possui pagamento e deve permanecer na mesma posição, data e valor.`, 409);
      }
    }

    const antes = atuais.map((parcela) => ({ id: parcela.id, numero: Number(parcela.numero), vencimento: parcela.vencimento, valor: Number(parcela.valor) }));
    runInTransaction(() => {
      atuais.forEach((parcela, index) => execute(
        "UPDATE ordem_cobranca_parcelas SET numero = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
        [-(index + 1), parcela.id]
      ));
      const mantidos = new Set(idsInformados);
      const agora = new Date().toISOString();
      for (const atual of atuais) {
        if (!mantidos.has(String(atual.id))) {
          execute(
            "UPDATE ordem_cobranca_parcelas SET deletedAt = ?, status = 'renegociada', updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
            [agora, atual.id]
          );
        }
      }
      parcelas.forEach((parcela: any, index: number) => {
        if (parcela.id) {
          execute(
            "UPDATE ordem_cobranca_parcelas SET numero = ?, vencimento = ?, valor = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND deletedAt IS NULL",
            [index + 1, parcela.vencimento, parcela.valor, parcela.id]
          );
        } else {
          execute(
            `INSERT INTO ordem_cobranca_parcelas
             (id, ordemId, numero, vencimento, valor, valorPago, saldo, status)
             VALUES (?, ?, ?, ?, ?, 0, ?, 'pendente')`,
            ["ocp_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), ordem.id, index + 1, parcela.vencimento, parcela.valor, parcela.valor]
          );
        }
      });
      recalcularOrdemCobranca(ordem.id);
      registrarAuditoria(usuarioDaRequisicao(req)?.id || null, "ordem_cobranca_parcelas_alteradas", "ordem_cobranca", ordem.id, {
        antes,
        depois: parcelas.map((parcela: any, index: number) => ({ numero: index + 1, vencimento: parcela.vencimento, valor: parcela.valor })),
      });
    });

    res.json(listarOrdensCobranca("AND oc.id = ?", [ordem.id])[0]);
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.get("/api/ordens-cobranca/:id/cancelamento/previa", exigirGerente, (req, res) => {
  try { res.json(reabertura.preparar("ordem", req.params.id)); }
  catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

app.post("/api/ordens-cobranca/:id/encerrar", exigirGerente, (req, res) => {
  try {
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) return res.status(403).json({ error: "PIN do administrador inválido." });
    if (!["cancelada", "renegociada"].includes(req.body?.status)) throw erroHttp("Informe um encerramento válido.", 400);
    const status = req.body.status;
    const motivo = String(req.body?.motivo || "").trim();
    runInTransaction(() => {
      const ordem = queryOne<any>("SELECT * FROM ordens_cobranca WHERE id = ? AND status IN ('aberta','quitada') AND deletedAt IS NULL", [req.params.id]);
      if (!ordem) throw erroHttp("A ordem já foi encerrada ou não foi encontrada.", 409);
      if (status === "cancelada") {
        reabertura.executar("ordem", ordem.id, String(req.body?.revisao || ""), administrador.id, motivo || "Cancelamento da ordem");
        execute("UPDATE ordem_pagamentos_projetados SET estado = 'excluida', updatedAt = CURRENT_TIMESTAMP WHERE ordemId = ? AND estado = 'pendente'", [ordem.id]);
      } else if (ordem.status !== "aberta" || ordem.finalizadoAt) {
        throw erroHttp("Somente uma ordem aberta pode ser encerrada para renegociação.", 409);
      }
      execute(
        "UPDATE ordens_cobranca SET status = ?, motivoEncerramento = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
        [status, motivo || null, ordem.id]
      );
      execute("UPDATE ordem_cobranca_vales SET ativo = 0, updatedAt = CURRENT_TIMESTAMP WHERE ordemId = ?", [ordem.id]);
      execute("UPDATE ordem_cobranca_parcelas SET status = ?, updatedAt = CURRENT_TIMESTAMP WHERE ordemId = ? AND deletedAt IS NULL AND status = 'pendente'", [status, ordem.id]);
      if (status === "cancelada") recalcularOrdemCobranca(ordem.id);
      registrarAuditoria(administrador.id, "ordem_cobranca_encerrada", "ordem_cobranca", ordem.id, { status, motivo });
    });
    res.json(listarOrdensCobranca("AND oc.id = ?", [req.params.id])[0]);
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.post("/api/ordens-cobranca/:id/restaurar", exigirGerente, (req,res) => {
  try {
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) throw erroHttp('Senha do gerente inválida.',403);
    runInTransaction(() => {
      const ordem = queryOne<any>("SELECT * FROM ordens_cobranca WHERE id=? AND deletedAt IS NULL",[req.params.id]);
      if (!ordem || ordem.status !== 'cancelada') throw erroHttp('Somente ordens canceladas podem ser restauradas.',409);
      const vales = queryAll<any>('SELECT v.* FROM vendas v JOIN ordem_cobranca_vales ov ON ov.vendaId=v.id WHERE ov.ordemId=? AND ov.removidoAt IS NULL',[ordem.id]);
      if (!vales.length) throw erroHttp('A ordem não possui vales.',409);
      for (const vale of vales) {
        if (vale.deletedAt || vale.status === 'cancelada' || vale.finalizadoAt) throw erroHttp(`Restaure ou reabra o vale #${vale.numeroSequencial} primeiro.`,409);
        exigirValeSemOrdemAberta(vale.id);
        // A dívida vigente prevalece sobre o saldo do agrupamento cancelado.
        execute('UPDATE ordem_cobranca_vales SET valorVinculado=?, valorPago=0, saldo=?, ativo=? WHERE ordemId=? AND vendaId=? AND removidoAt IS NULL',[Number(vale.saldoRestante)+transferidoOrdem(ordem.id,vale.id),vale.saldoRestante,Number(vale.saldoRestante) > .005 ? 1 : 0,ordem.id,vale.id]);
      }
      const total = Math.round((vales.reduce((s,v) => s + Number(v.saldoRestante),0) + transferidoOrdem(ordem.id))*100)/100;
      const parcelas = queryAll<any>('SELECT * FROM ordem_cobranca_parcelas WHERE ordemId=? AND deletedAt IS NULL ORDER BY numero',[ordem.id]);
      const totalAnterior = parcelas.reduce((s,p) => s+Number(p.valor),0);
      let restante = Math.round(total*100);
      parcelas.forEach((p,i) => {
        const centavos = i === parcelas.length-1 ? restante : Math.min(restante,Math.round(total*100*(totalAnterior ? Number(p.valor)/totalAnterior : 1/parcelas.length)));
        restante -= centavos;
        execute('UPDATE ordem_cobranca_parcelas SET valor=?, valorRenegociado=0 WHERE id=?',[centavos/100,p.id]);
      });
      execute('UPDATE ordens_cobranca SET totalOriginal=? WHERE id=?',[total,ordem.id]);
      execute("UPDATE ordens_cobranca SET status='aberta', finalizadoAt=NULL, motivoEncerramento=NULL, updatedAt=CURRENT_TIMESTAMP WHERE id=?",[ordem.id]);
      recalcularOrdemCobranca(ordem.id);
      registrarAuditoria(administrador.id,'ordem_restaurada','ordem_cobranca',ordem.id,{ motivo:String(req.body?.motivo || ''), ordemAnterior:ordem, parcelasAnteriores:parcelas, novoTotal:total });
    });
    res.json({success:true});
  } catch(error:any) { res.status(error.statusCode || 500).json({error:error.message}); }
});

function carregarComprovantesFinalizacao(tipo: 'vale' | 'ordem', id: string) {
  return queryAll<any>('SELECT * FROM comprovantes_finalizacao WHERE tipo=? AND documentoId=? ORDER BY data DESC, rowid DESC', [tipo, id])
    .map(c => ({ id: c.id, data: c.data, documento: JSON.parse(c.documento) }));
}

function salvarComprovanteFinalizacao(tipo: 'vale' | 'ordem', documento: any, data: string) {
  // Cópia independente: nunca incorpora versões anteriores nem consulta o residual ao reimprimir.
  const { comprovantesFinalizacao, historicoMovimentacoes, eventos, ...copia } = documento;
  copia.finalizadoAt = data;
  execute('INSERT INTO comprovantes_finalizacao(id,tipo,documentoId,data,documento) VALUES (?,?,?,?,?)',
    [crypto.randomUUID(), tipo, documento.id, data, JSON.stringify(copia)]);
}

function criarValeResidual(clienteId: string, valor: number, valesOrigem: Array<{ id: string; numeroSequencial: number; saldoRestante: number; saldoTransferivel?: number }>, observacaoExtra = "", ordemOrigem?: { id: string; numeroSequencial: number }) {
  const centavos = Math.max(0, Math.round(Number(valor || 0) * 100));
  if (centavos <= 0) return null;
  const total = centavos / 100;
  const id = "venda_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
  const numero = Number(queryOne<{ numero: number }>("SELECT COALESCE(MAX(numeroSequencial), 0) + 1 AS numero FROM vendas")?.numero || 1);
  const data = dataHojeLocal();
  const origens = [...new Set(valesOrigem.map(v => Number(v.numeroSequencial)))].sort((a, b) => a - b);
  const descricao = `${ordemOrigem ? `Devedor da ordem #${ordemOrigem.numeroSequencial}` : `Devedor dos vales ${origens.map(item => `#${item}`).join(", ")}`}${observacaoExtra ? `. ${observacaoExtra}` : ""}`;
  execute(
    `INSERT INTO vendas
      (id, numeroSequencial, clienteId, data, subtotal, desconto, totalLiquido, valorPago, saldoRestante,
       status, vencimento, observacoes, contabilizaReceita, valeOrigemIds)
     VALUES (?, ?, ?, ?, 0, 0, ?, 0, ?, 'pendente', ?, ?, 0, ?)`,
    [id, numero, clienteId, data, total, total, data, descricao, JSON.stringify(origens)]
  );
  execute(
    `INSERT INTO vale_parcelas (id, vendaId, numero, vencimento, valor, valorPago, saldo, status)
     VALUES (?, ?, 1, ?, ?, 0, ?, 'pendente')`,
    ["vpar_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), id, data, total, total]
  );
  let distribuir = centavos;
  for (const origem of [...valesOrigem].sort((a,b) => a.numeroSequencial-b.numeroSequencial)) {
    const parte = Math.min(distribuir, Math.max(0, Math.round(Number(origem.saldoTransferivel ?? origem.saldoRestante) * 100)));
    execute(`INSERT INTO vale_residual_origens (valeResidualId,vendaOrigemId,ordemOrigemId,numeroValeOrigem,numeroOrdemOrigem,valorTransferido)
      VALUES (?,?,?,?,?,?)`, [id, origem.id, ordemOrigem?.id || null, origem.numeroSequencial, ordemOrigem?.numeroSequencial || null, parte / 100]);
    distribuir -= parte;
  }
  if (distribuir !== 0) throw erroHttp('O saldo residual diverge dos vales de origem. Atualize a ordem antes de finalizar.', 409);
  return { id, numeroSequencial: numero, valor: total };
}

function zerarExcedenteComDebito(clienteId: string, valor: number, observacao: string, ids: string[]) {
  const solicitado = Math.max(0, Math.round(Number(valor || 0) * 100)) / 100;
  if (solicitado <= 0.005) return 0;
  const saldo = Number(queryOne<{ saldo: number }>(
    `SELECT COALESCE(SUM(CASE WHEN tipo = 'credito' THEN valor ELSE -valor END), 0) AS saldo
     FROM cliente_bonus_movimentos WHERE clienteId = ? AND deletedAt IS NULL`, [clienteId]
  )?.saldo || 0);
  if (saldo + 0.005 < solicitado) throw erroHttp("O excedente já foi utilizado na carteira. Estorne o uso antes de zerá-lo.", 409);
  const movimentoId = "bon_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
  execute(
    `INSERT INTO cliente_bonus_movimentos (id, clienteId, data, tipo, valor, observacao)
     VALUES (?, ?, ?, 'debito', ?, ?)`,
    [movimentoId, clienteId, dataHojeLocal(), solicitado, observacao]
  );
  ids.push(movimentoId);
  return solicitado;
}

function ajustarBonusFinalizacao(clienteId: string, atual: number, solicitado: unknown, observacao: string, debitos: string[], creditos: string[]) {
  if (solicitado === undefined) return;
  if (typeof solicitado !== "number" || !Number.isFinite(solicitado) || solicitado < 0 || solicitado > Number.MAX_SAFE_INTEGER / 100) throw erroHttp("Informe um bônus válido, maior ou igual a zero.", 400);
  const diferenca = (Math.round(solicitado * 100) - Math.round(atual * 100)) / 100;
  if (diferenca < 0) zerarExcedenteComDebito(clienteId, -diferenca, observacao, debitos);
  if (diferenca > 0) {
    const id = "bon_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
    execute("INSERT INTO cliente_bonus_movimentos (id, clienteId, data, tipo, valor, observacao) VALUES (?, ?, ?, 'credito', ?, ?)", [id, clienteId, dataHojeLocal(), diferenca, observacao]);
    creditos.push(id);
  }
}

app.post("/api/ordens-cobranca/:id/finalizar", (req, res) => {
  try {
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) throw erroHttp("Senha do gerente inválida.", 403);
    const destinoRestante = "novo_vale";
    let residual: ReturnType<typeof criarValeResidual> = null;
    runInTransaction(() => {
      const ordem = queryOne<any>("SELECT * FROM ordens_cobranca WHERE id = ? AND status IN ('aberta','quitada') AND finalizadoAt IS NULL AND deletedAt IS NULL", [req.params.id]);
      if (!ordem) throw erroHttp("A ordem já foi finalizada ou não foi encontrada.", 409);
      const pagamento = queryOne(`SELECT r.id FROM recebimentos_cliente r WHERE r.deletedAt IS NULL AND r.status='ativo'
        AND r.valorAplicado>0 AND (r.valorRecebido+r.bonusUtilizado)>0 AND
        (r.ordemCobrancaId=? OR EXISTS (SELECT 1 FROM ordem_cobranca_recebimentos o WHERE o.ordemId=? AND o.recebimentoId=r.id AND o.deletedAt IS NULL)
        OR EXISTS (SELECT 1 FROM ordem_cobranca_parcela_recebimentos o WHERE o.ordemId=? AND o.recebimentoId=r.id AND o.deletedAt IS NULL)) LIMIT 1`, [ordem.id, ordem.id, ordem.id]);
      if (!pagamento) throw erroHttp("Adicione um pagamento válido antes de finalizar a ordem. Cheques e boletos aguardando compensação são aceitos.", 409);
      recalcularOrdemCobranca(ordem.id);
      ordem.saldo = queryOne<any>('SELECT saldo FROM ordens_cobranca WHERE id=?', [ordem.id]).saldo;
      const documentoFinalizacao = listarOrdensCobranca('AND oc.id = ?', [ordem.id])[0];
      const bonusDebitoIds: string[] = [];
      const bonusCreditoIds: string[] = [];
      const vales = queryAll<any>(`SELECT v.id, v.numeroSequencial, v.saldoRestante, ocv.saldo AS saldoTransferivel
        FROM ordem_cobranca_vales ocv JOIN vendas v ON v.id = ocv.vendaId
        WHERE ocv.ordemId = ? AND ocv.removidoAt IS NULL`, [ordem.id]);
      const restante = Math.max(0, Math.round(Number(ordem.saldo || 0) * 100) / 100);
      if (restante > 0.005 && destinoRestante === "novo_vale") {
        residual = criarValeResidual(ordem.clienteId, restante, vales, '', ordem);
      }
      if (req.body?.bonusFinal !== undefined || req.body?.zerarExcedente) {
        const bonus = Number(queryOne<{ total: number }>(`SELECT COALESCE(SUM(rc.bonusGerado), 0) AS total
          FROM recebimentos_cliente rc WHERE rc.deletedAt IS NULL AND rc.status = 'ativo' AND
          (rc.ordemCobrancaId = ? OR EXISTS (SELECT 1 FROM ordem_cobranca_recebimentos ocr WHERE ocr.ordemId = ? AND ocr.recebimentoId = rc.id AND ocr.deletedAt IS NULL))`, [ordem.id, ordem.id])?.total || 0);
        ajustarBonusFinalizacao(ordem.clienteId, bonus, req.body?.bonusFinal ?? 0, `Bônus ajustado ao finalizar a ordem #${ordem.numeroSequencial}`, bonusDebitoIds, bonusCreditoIds);
      }
      const agora = new Date().toISOString();
      for (const vale of vales) {
        execute("UPDATE vendas SET saldoRestante = 0, status = 'paga', finalizadoAt = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [agora, vale.id]);
        execute("UPDATE vale_parcelas SET saldo = 0, status = 'paga', updatedAt = CURRENT_TIMESTAMP WHERE vendaId = ? AND deletedAt IS NULL", [vale.id]);
      }
      execute("UPDATE ordem_cobranca_vales SET saldo = 0, ativo = 0, updatedAt = CURRENT_TIMESTAMP WHERE ordemId = ? AND removidoAt IS NULL", [ordem.id]);
      execute("UPDATE ordem_cobranca_parcelas SET status = CASE WHEN status = 'pendente' THEN 'renegociada' ELSE status END, updatedAt = CURRENT_TIMESTAMP WHERE ordemId = ? AND deletedAt IS NULL", [ordem.id]);
      execute("UPDATE ordens_cobranca SET saldo = 0, status = 'quitada', finalizadoAt = ?, valeResidualId = ?, motivoEncerramento = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
        [agora, residual?.id || null, String(req.body?.motivo || "").trim() || null, ordem.id]);
      salvarComprovanteFinalizacao('ordem', documentoFinalizacao, agora);
      registrarAuditoria(administrador.id, "ordem_cobranca_finalizada", "ordem_cobranca", ordem.id, { destinoRestante, restante, valeResidual: residual, bonusDebitoIds, bonusCreditoIds, bonusFinal: req.body?.bonusFinal, excedenteZerado: Boolean(req.body?.zerarExcedente), vales: vales.map(v => v.numeroSequencial) });
    });
    res.json({ ordem: listarOrdensCobranca("AND oc.id = ?", [req.params.id])[0], valeResidual: residual });
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

app.post("/api/vendas/:id/finalizar", (req, res) => {
  try {
    exigirValeSemOrdemAberta(req.params.id);
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) throw erroHttp("Senha do gerente inválida.", 403);
    const destinoRestante = "novo_vale";
    let residual: ReturnType<typeof criarValeResidual> = null;
    runInTransaction(() => {
      const vale = queryOne<any>("SELECT * FROM vendas WHERE id = ? AND deletedAt IS NULL AND status <> 'cancelada' AND finalizadoAt IS NULL", [req.params.id]);
      if (!vale) throw erroHttp("O vale já foi finalizado ou não foi encontrado.", 409);
      const pagamento = queryOne(`SELECT r.id FROM recebimentos_cliente r JOIN recebimento_alocacoes a ON a.recebimentoId=r.id
        WHERE a.vendaId=? AND a.deletedAt IS NULL AND a.valor>0 AND r.deletedAt IS NULL AND r.status='ativo'
        UNION SELECT p.id FROM pagamentos p WHERE p.vendaId=? AND p.deletedAt IS NULL AND p.valor>0
        AND p.recebimentoId IS NULL AND NOT EXISTS (SELECT 1 FROM recebimentos_cliente r WHERE r.pagamentoId=p.id)
        UNION SELECT b.id FROM cliente_bonus_movimentos b WHERE b.vendaId=? AND b.recebimentoId IS NULL
        AND b.deletedAt IS NULL AND b.tipo='debito' AND b.valor>0 AND b.observacao LIKE 'Crédito aplicado na venda #%'`, [vale.id, vale.id, vale.id]);
      if (!pagamento) throw erroHttp("Adicione um pagamento válido antes de finalizar o vale.", 409);
      const documentoFinalizacao = carregarDetalhesVenda(queryOne<any>(`SELECT v.*, c.nome AS clienteNome,
        c.telefone AS clienteTelefone, c.endereco AS clienteEndereco, c.documento AS clienteDocumento
        FROM vendas v JOIN clientes c ON c.id=v.clienteId WHERE v.id=?`, [vale.id]));
      const bonusDebitoIds: string[] = [];
      const bonusCreditoIds: string[] = [];
      const restante = saldoVale(vale.id, Number(vale.totalLiquido), Number(vale.valorPago));
      if (restante > 0.005 && destinoRestante === "novo_vale") residual = criarValeResidual(vale.clienteId, restante, [vale]);
      if (req.body?.bonusFinal !== undefined || req.body?.zerarExcedente) {
        const bonus = Number(queryOne<{ total: number }>(`SELECT COALESCE(SUM(rc.bonusGerado), 0) AS total FROM recebimentos_cliente rc
          WHERE rc.deletedAt IS NULL AND rc.status = 'ativo' AND EXISTS
          (SELECT 1 FROM recebimento_alocacoes ra WHERE ra.recebimentoId = rc.id AND ra.vendaId = ? AND ra.deletedAt IS NULL)`, [vale.id])?.total || 0);
        ajustarBonusFinalizacao(vale.clienteId, bonus, req.body?.bonusFinal ?? 0, `Bônus ajustado ao finalizar o vale #${vale.numeroSequencial}`, bonusDebitoIds, bonusCreditoIds);
      }
      const agora = new Date().toISOString();
      execute("UPDATE vendas SET saldoRestante = 0, status = 'paga', finalizadoAt = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [agora, vale.id]);
      execute("UPDATE vale_parcelas SET saldo = 0, status = 'paga', updatedAt = CURRENT_TIMESTAMP WHERE vendaId = ? AND deletedAt IS NULL", [vale.id]);
      salvarComprovanteFinalizacao('vale', documentoFinalizacao, agora);
      registrarAuditoria(administrador.id, "vale_finalizado", "venda", vale.id, { destinoRestante, restante, valeResidual: residual, bonusDebitoIds, bonusCreditoIds, bonusFinal: req.body?.bonusFinal, excedenteZerado: Boolean(req.body?.zerarExcedente) });
    });
    res.json({ vale: carregarDetalhesVenda(queryOne<any>(`SELECT v.*, c.nome AS clienteNome, c.telefone AS clienteTelefone, c.endereco AS clienteEndereco, c.documento AS clienteDocumento FROM vendas v JOIN clientes c ON c.id = v.clienteId WHERE v.id = ?`, [req.params.id])), valeResidual: residual });
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

// 9. CARTEIRA DO CLIENTE
app.get("/api/clientes/:id/carteira/resumo", (req, res) => {
  try {
    const cliente = queryOne("SELECT id FROM clientes WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
    if (!cliente) return res.status(404).json({ error: "Cliente não encontrado." });
    const saldoDevedor = Number(queryOne<{ saldo: number }>(
      `SELECT COALESCE(SUM(saldoRestante), 0) AS saldo FROM vendas
       WHERE clienteId = ? AND status = 'pendente' AND saldoRestante > 0.005 AND deletedAt IS NULL`,
      [req.params.id]
    )?.saldo || 0);
    const saldoBonus = Number(queryOne<{ saldo: number }>(
      `SELECT COALESCE(SUM(CASE WHEN tipo = 'credito' THEN valor ELSE -valor END), 0) AS saldo
       FROM cliente_bonus_movimentos WHERE clienteId = ? AND deletedAt IS NULL`,
      [req.params.id]
    )?.saldo || 0);
    res.json({ saldoDevedor, saldoBonus });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/clientes/:id/titulos/ultimo", (req, res) => {
  try {
    const tipo = String(req.query.tipo || "");
    if (!ehTituloPagamento(tipo)) throw erroHttp("Tipo de cheque ou duplicata inválido.", 400);
    const cliente = queryOne<any>("SELECT nome, documento FROM clientes WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
    if (!cliente) throw erroHttp("Cliente não encontrado.", 404);
    const ultimo = queryOne<any>(
      `SELECT nomeTitular, documentoTitular FROM recebimento_titulos
       WHERE clienteId = ? AND tipo = ? AND deletedAt IS NULL
       ORDER BY createdAt DESC, id DESC LIMIT 1`,
      [req.params.id, tipo]
    );
    // Cheque/duplicata do emitente: o titular é o próprio cliente, com o CPF/CNPJ do cadastro.
    if (!ehTituloTerceiro(tipo)) {
      return res.json({
        nomeTitular: cliente.nome,
        documentoTitular: String(cliente.documento || "").trim() || String(ultimo?.documentoTitular || ""),
      });
    }
    res.json(ultimo || { nomeTitular: "", documentoTitular: "" });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.get("/api/clientes/:id/carteira", (req, res) => {
  try {
    const { id } = req.params;
    const cliente = queryOne<any>("SELECT * FROM clientes WHERE id = ? AND deletedAt IS NULL", [id]);
    if (!cliente) return res.status(404).json({ error: "Cliente não encontrado." });

    const dividas = queryAll<any>(
      `SELECT id, numeroSequencial, data, vencimento, totalLiquido, valorPago, saldoRestante, status
       FROM vendas
       WHERE clienteId = ? AND status = 'pendente' AND saldoRestante > 0.005 AND deletedAt IS NULL
       ORDER BY COALESCE(vencimento, data) ASC, numeroSequencial ASC`,
      [id]
    );
    const bonusRow = queryOne<{ saldo: number }>(
      `SELECT COALESCE(SUM(CASE WHEN tipo = 'credito' THEN valor ELSE -valor END), 0) AS saldo
       FROM cliente_bonus_movimentos WHERE clienteId = ? AND deletedAt IS NULL`,
      [id]
    );
    const recebimentos = queryAll<any>(
      `SELECT r.* FROM recebimentos_cliente r
       WHERE r.clienteId = ? AND r.deletedAt IS NULL
       ORDER BY r.data DESC, r.createdAt DESC LIMIT 50`,
      [id]
    ).map((recebimento) => ({
      ...recebimento,
      valoresParcelasCartao: recebimento.valoresParcelasCartao ? JSON.parse(recebimento.valoresParcelasCartao) : undefined,
      titulos: listarTitulosRecebimento(recebimento.id),
      alocacoes: queryAll<any>(
        `SELECT a.id, a.vendaId, a.valor, v.numeroSequencial
         FROM recebimento_alocacoes a
         JOIN vendas v ON v.id = a.vendaId
         WHERE a.recebimentoId = ? AND a.deletedAt IS NULL
         ORDER BY v.numeroSequencial ASC`,
        [recebimento.id]
      )
    }));
    const movimentosBonus = queryAll<any>(
      `SELECT * FROM cliente_bonus_movimentos
       WHERE clienteId = ? AND deletedAt IS NULL
       ORDER BY data DESC, createdAt DESC LIMIT 50`,
      [id]
    );

    res.json({
      cliente,
      saldoDevedor: dividas.reduce((total, venda) => total + Number(venda.saldoRestante), 0),
      saldoBonus: Number(bonusRow?.saldo || 0),
      dividas,
      recebimentos,
      movimentosBonus
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

function exigirValeSemOrdemAberta(vendaId: string) {
  const ordem = queryOne<any>(`SELECT oc.numeroSequencial FROM ordem_cobranca_vales ov
    JOIN ordens_cobranca oc ON oc.id = ov.ordemId
    WHERE ov.vendaId = ? AND ov.removidoAt IS NULL AND oc.deletedAt IS NULL AND oc.status = 'aberta' LIMIT 1`, [vendaId]);
  if (ordem) throw erroHttp(`Este vale pertence à ordem #${ordem.numeroSequencial}. Faça as alterações pela ordem até seu encerramento.`, 409);
}

function validarAgrupamentoPagamento(alocacoes: Array<{ vendaId: string }>, ordemId?: string, parcelaId?: string) {
  if (ordemId || parcelaId) return;
  if (new Set(alocacoes.map(a => a.vendaId)).size > 1) throw erroHttp('Para pagar vários vales, gere uma ordem de cobrança.', 409);
  for (const alocacao of alocacoes) exigirValeSemOrdemAberta(alocacao.vendaId);
}

function registrarRecebimentoCliente(req: any, body = req.body, ordemValidadaNoLote = false) {
    const { id: clienteId } = req.params;
    const { data, formaPagamento, observacao, alocacoes, parcelaOrdemId } = body;
    const ordemCobrancaId = String(body?.ordemCobrancaId || '').trim();
    const projecaoId = String(body?.projecaoId || '');
    const gerenteProjecao = projecaoId ? validarSenhaAdministrativa(body?.pin) : null;
    if (projecaoId && !gerenteProjecao) throw erroHttp("Informe a senha do gerente para registrar a previsão.", 403);
    if (ordemCobrancaId && parcelaOrdemId) throw erroHttp('Selecione a ordem ou a parcela, não ambas.', 400);
    const arredondar = (valor: unknown) => Math.round(Number(valor || 0) * 100) / 100;

    if (!dataFinanceiraValida(String(data || ""))) {
      throw erroHttp("Informe uma data válida para o recebimento.", 400);
    }
    const forma = String(formaPagamento || "").trim();
    if (!FORMAS_PAGAMENTO_CLIENTE.has(forma)) {
      throw erroHttp("Informe uma forma de pagamento válida.", 400);
    }
    const parcelasCartao = normalizarParcelasCartao(forma, body?.parcelasCartao);

    const cliente = queryOne<any>("SELECT id, nome, documento FROM clientes WHERE id = ? AND deletedAt IS NULL AND ativo = 1", [clienteId]);
    if (!cliente) throw erroHttp("Cliente não encontrado ou inativo.", 404);

    const agrupadas = new Map<string, number>();
    for (const item of Array.isArray(alocacoes) ? alocacoes : []) {
      const vendaId = String(item?.vendaId || "");
      const valor = arredondar(item?.valor);
      if (!vendaId || valor <= 0) continue;
      agrupadas.set(vendaId, arredondar((agrupadas.get(vendaId) || 0) + valor));
    }
    const listaAlocacoes = [...agrupadas].map(([vendaId, valor]) => ({ vendaId, valor }));
    const totalAplicado = arredondar(listaAlocacoes.reduce((total, item) => total + item.valor, 0));
    const recebido = arredondar(body?.valorRecebido);
    const valoresCredito = validarValoresCredito(forma, parcelasCartao, recebido, body?.valoresParcelasCartao);
    const bonusUtilizado = arredondar(body?.bonusUtilizado);
    // Ajustes assinados: desconto negativo preserva dívida; bônus dispensado negativo concede crédito adicional.
    const descontoRecebimento = arredondar(body?.descontoRecebimento);
    const bonusDispensado = arredondar(body?.bonusDispensado);
    if (![descontoRecebimento,bonusDispensado].every(Number.isFinite)) throw erroHttp('Ajuste de diferença inválido.',400);
    if (descontoRecebimento !== 0 && Math.abs(totalAplicado - recebido - bonusUtilizado - descontoRecebimento) > .005) throw erroHttp('Desconto deve corresponder à diferença devedora.',400);
    const titulos = normalizarTitulosPagamento(forma, body?.titulos, body?.dadosCheque, cliente, recebido);
    const parcelaOrdemIdTexto = String(parcelaOrdemId || "").trim();
    if (forma === "bonus" && recebido > 0.005) {
      throw erroHttp("Na forma Bônus, informe o valor somente como bônus utilizado.", 400);
    }
    if (![recebido,bonusUtilizado,totalAplicado].every(Number.isFinite) || recebido < 0 || bonusUtilizado < 0) {
      throw erroHttp("Os valores do recebimento e do bônus não podem ser negativos.", 400);
    }
    if (totalAplicado > arredondar(recebido + bonusUtilizado + descontoRecebimento) + 0.005) {
      throw erroHttp("O valor abatido não pode ultrapassar o pagamento somado ao bônus utilizado.", 400);
    }
    if (bonusUtilizado > totalAplicado + 0.005) {
      throw erroHttp("O bônus utilizado não pode ultrapassar o valor abatido das dívidas.", 400);
    }
    const excedente = arredondar(Math.max(0, recebido + bonusUtilizado - totalAplicado));
    if (bonusDispensado > excedente + .005) throw erroHttp('Bônus dispensado maior que o excedente.',400);
    const bonusGerado = arredondar(excedente - bonusDispensado);

    if (totalAplicado <= 0) {
      throw erroHttp("Informe o valor pago em pelo menos uma dívida.", 400);
    }

    const recebimentoId = "rec_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);
    const pagamentoId = "pag_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);

    runInTransaction(() => {
      validarAgrupamentoPagamento(listaAlocacoes, ordemCobrancaId, parcelaOrdemIdTexto);
      if (ordemCobrancaId && !ordemValidadaNoLote) validarPagamentoOrdem(clienteId, ordemCobrancaId, listaAlocacoes, recebido + bonusUtilizado + descontoRecebimento);
      if (parcelaOrdemIdTexto) {
        validarPagamentoExclusivoParcela(clienteId, parcelaOrdemIdTexto, listaAlocacoes, arredondar(recebido + bonusUtilizado));
      }
      const bonusDisponivel = Number(queryOne<{ saldo: number }>(
        `SELECT COALESCE(SUM(CASE WHEN tipo = 'credito' THEN valor ELSE -valor END), 0) AS saldo
         FROM cliente_bonus_movimentos WHERE clienteId = ? AND deletedAt IS NULL`,
        [clienteId]
      )?.saldo || 0);
      if (bonusUtilizado > bonusDisponivel + 0.005) {
        throw erroHttp(`O cliente possui somente R$ ${bonusDisponivel.toFixed(2).replace(".", ",")} de bônus disponível.`, 409);
      }
      for (const item of listaAlocacoes) {
        const venda = queryOne<any>(
          `SELECT * FROM vendas
           WHERE id = ? AND clienteId = ? AND status = 'pendente' AND deletedAt IS NULL`,
          [item.vendaId, clienteId]
        );
        if (!venda) throw erroHttp("Uma das dívidas selecionadas não está mais em aberto.", 409);
        if (item.valor > Number(venda.saldoRestante) + 0.005) {
          throw erroHttp(`O valor aplicado na venda #${venda.numeroSequencial} ultrapassa o saldo atual.`, 409);
        }
      }

      // A entrada de caixa é criada primeiro porque o cabeçalho do
      // recebimento mantém uma referência explícita a ela.
      execute(
        `INSERT INTO pagamentos (id, clienteId, vendaId, data, valor, formaPagamento, parcelasCartao, observacao, recebimentoId)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
        [pagamentoId, clienteId, data, recebido, forma, parcelasCartao, observacao || "Recebimento pela carteira do cliente", recebimentoId]
      );
      execute(
        `INSERT INTO recebimentos_cliente
         (id, clienteId, data, valorRecebido, valorAplicado, bonusUtilizado, bonusGerado, formaPagamento, parcelasCartao, observacao, pagamentoId)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [recebimentoId, clienteId, data, recebido, totalAplicado, bonusUtilizado, bonusGerado, forma, parcelasCartao, observacao || null, pagamentoId]
      );

      execute('UPDATE recebimentos_cliente SET descontoRecebimento = ?, bonusDispensado = ? WHERE id = ?', [descontoRecebimento, bonusDispensado, recebimentoId]);
      execute('UPDATE recebimentos_cliente SET ordemCobrancaId = ? WHERE id = ?', [ordemCobrancaId || null, recebimentoId]);
      if (projecaoId) {
        const projecao = queryOne<any>("SELECT * FROM ordem_pagamentos_projetados WHERE id = ? AND ordemId = ? AND estado = 'pendente'", [projecaoId, ordemCobrancaId]);
        if (!projecao || crypto.createHash("sha256").update(projecao.dados).digest("hex") !== body?.projecaoRevisao) throw erroHttp("A previsão mudou ou já foi registrada. Atualize a ordem.", 409);
        const anteriores = JSON.parse(projecao.dados).titulos || [];
        for (const t of titulos as any[]) {
          const anterior = anteriores.find((a: any) => a.id === t.id);
          t.programacaoSuspensa = Boolean(anterior && anterior.vencimento === t.vencimento && anterior.compensacaoAutomatica !== 1);
        }
        execute("UPDATE ordem_pagamentos_projetados SET estado = 'registrada', recebimentoNovoId = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [recebimentoId, projecaoId]);
        registrarAuditoria(gerenteProjecao!.id, "projecao_registrada", "ordem_cobranca", ordemCobrancaId, { projecaoId, recebimentoId });
      }
      inserirTitulosRecebimento(recebimentoId, clienteId, titulos);

      if (bonusUtilizado > 0.005) {
        execute(
          `INSERT INTO cliente_bonus_movimentos (id, clienteId, recebimentoId, vendaId, data, tipo, valor, observacao)
           VALUES (?, ?, ?, NULL, ?, 'debito', ?, ?)`,
          ["bon_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), clienteId, recebimentoId, data, bonusUtilizado, "Bônus aplicado manualmente em recebimento"]
        );
      }
      if (bonusGerado > 0.005) {
        execute(
          `INSERT INTO cliente_bonus_movimentos (id, clienteId, recebimentoId, vendaId, data, tipo, valor, observacao)
           VALUES (?, ?, ?, NULL, ?, 'credito', ?, ?)`,
          ["bon_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), clienteId, recebimentoId, data, bonusGerado, "Crédito excedente de pagamento"]
        );
      }

      for (const item of listaAlocacoes) {
        const venda = queryOne<any>("SELECT * FROM vendas WHERE id = ?", [item.vendaId])!;
        const novoPago = arredondar(Number(venda.valorPago) + item.valor);
        const novoSaldo = arredondar(saldoVale(venda.id, Number(venda.totalLiquido), novoPago));
        execute(
          `UPDATE vendas SET valorPago = ?, saldoRestante = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
          [novoPago, novoSaldo, novoSaldo <= 0.005 ? "paga" : "pendente", item.vendaId]
        );
        recalcularParcelasVale(item.vendaId);
        execute(
          `INSERT INTO recebimento_alocacoes (id, recebimentoId, vendaId, valor, saldoAntes, saldoDepois) VALUES (?, ?, ?, ?, ?, ?)`,
          ["alo_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), recebimentoId, item.vendaId, item.valor, Number(venda.saldoRestante), novoSaldo]
        );
      }
      aplicarRecebimentoEmOrdens(recebimentoId, listaAlocacoes, parcelaOrdemIdTexto || undefined);

      execute('UPDATE recebimentos_cliente SET valoresParcelasCartao = ? WHERE id = ?', [valoresCredito, recebimentoId]);
      execute('UPDATE pagamentos SET valoresParcelasCartao = ? WHERE id = ?', [valoresCredito, pagamentoId]);
      registrarAuditoria(usuarioDaRequisicao(req)?.id || null, "registrar_recebimento", "recebimento_cliente", recebimentoId, {
        clienteId, recebido, bonusUtilizado, descontoRecebimento, bonusDispensado, formaPagamento: forma, parcelasCartao, totalAplicado, dividas: listaAlocacoes,
        parcelaNumero: parcelaOrdemId ? queryOne<any>('SELECT numero FROM ordem_cobranca_parcelas WHERE id = ?', [parcelaOrdemId])?.numero : undefined
      });
    });

    return {
      success: true,
      id: recebimentoId,
      valorRecebido: recebido,
      valorAplicado: totalAplicado,
      bonusUtilizado,
      bonusGerado,
      titulos,
      ordemAtualizada: ordemCobrancaId ? listarOrdensCobranca("AND oc.id = ?", [ordemCobrancaId])[0] : undefined
    };
}
app.post("/api/clientes/:id/carteira/recebimentos", (req, res) => {
  try { res.status(201).json(registrarRecebimentoCliente(req)); }
  catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});
execute("CREATE TABLE IF NOT EXISTS recebimentos_lotes (id TEXT PRIMARY KEY, clienteId TEXT NOT NULL, assinatura TEXT NOT NULL, resultado TEXT NOT NULL)");
// O acréscimo integra o próprio vale e conserva a origem para o estorno.
function aplicarAcrescimosRecebimento(clienteId: string, pagamento: any) {
  if (pagamento.acrescimosDivida === undefined) return [];
  if (!Array.isArray(pagamento.acrescimosDivida) || pagamento.acrescimosDivida.length > 500) throw erroHttp('Acréscimos inválidos.',400);
  const ordemId = String(pagamento.ordemCobrancaId || '');
  const ids = new Set<string>();
  const ajustes = pagamento.acrescimosDivida.map((item: any) => {
    const vendaId = String(item.vendaId || '');
    const valor = Math.round(Number(item.valor)*100)/100;
    if (!Number.isFinite(valor) || valor <= 0 || ids.has(vendaId)) throw erroHttp('Acréscimo inválido ou repetido.',400);
    ids.add(vendaId);
    const vale = queryOne<any>("SELECT * FROM vendas WHERE id=? AND clienteId=? AND deletedAt IS NULL AND status='pendente' AND finalizadoAt IS NULL",[vendaId,clienteId]);
    if (!vale) throw erroHttp('O vale do acréscimo não está mais em aberto.',409);
    if (ordemId) {
      if (!queryOne(`SELECT ov.id FROM ordem_cobranca_vales ov JOIN ordens_cobranca o ON o.id=ov.ordemId
        WHERE ov.ordemId=? AND ov.vendaId=? AND ov.removidoAt IS NULL AND o.clienteId=? AND o.deletedAt IS NULL AND o.finalizadoAt IS NULL AND o.status='aberta'`,[ordemId,vendaId,clienteId])) throw erroHttp('O vale do acréscimo não pertence à ordem aberta.',409);
    } else {
      exigirValeSemOrdemAberta(vendaId);
      if (ids.size > 1 || !pagamento.alocacoes?.some((a: any)=>a.vendaId===vendaId)) throw erroHttp('O acréscimo deve pertencer ao vale recebido.',400);
    }
    const valeParcelaId = queryOne<any>('SELECT id FROM vale_parcelas WHERE vendaId=? AND deletedAt IS NULL ORDER BY vencimento DESC,numero DESC LIMIT 1',[vendaId])?.id || null;
    const ordemParcelaId = ordemId ? queryOne<any>('SELECT id FROM ordem_cobranca_parcelas WHERE ordemId=? AND deletedAt IS NULL ORDER BY numero DESC LIMIT 1',[ordemId])?.id || null : null;
    execute('UPDATE vendas SET totalLiquido=ROUND(totalLiquido+?,2),saldoRestante=ROUND(saldoRestante+?,2),updatedAt=CURRENT_TIMESTAMP WHERE id=?',[valor,valor,vendaId]);
    if (valeParcelaId) execute('UPDATE vale_parcelas SET valor=ROUND(valor+?,2) WHERE id=?',[valor,valeParcelaId]);
    recalcularParcelasVale(vendaId);
    if (ordemId) {
      execute('UPDATE ordem_cobranca_vales SET valorVinculado=ROUND(valorVinculado+?,2) WHERE ordemId=? AND vendaId=? AND removidoAt IS NULL',[valor,ordemId,vendaId]);
      execute('UPDATE ordens_cobranca SET totalOriginal=ROUND(totalOriginal+?,2) WHERE id=?',[valor,ordemId]);
      if (ordemParcelaId) execute('UPDATE ordem_cobranca_parcelas SET valor=ROUND(valor+?,2) WHERE id=?',[valor,ordemParcelaId]);
    }
    return {vendaId,valor,ordemId:ordemId || null,valeParcelaId,ordemParcelaId};
  });
  if (ordemId) recalcularOrdemCobranca(ordemId);
  return ajustes;
}
app.post("/api/clientes/:id/carteira/recebimentos-lote", (req, res) => {
  try {
    const { pagamentos, chave } = req.body;
    if (typeof chave !== 'string' || chave.length < 16 || chave.length > 100 || !Array.isArray(pagamentos) || !pagamentos.length || pagamentos.length > 50) throw erroHttp('Informe de 1 a 50 pagamentos.', 400);
    const assinatura = crypto.createHash('sha256').update(JSON.stringify(pagamentos)).digest('hex');
    const resultado = runInTransaction(() => {
      const anterior = queryOne<any>('SELECT * FROM recebimentos_lotes WHERE id=?', [chave]);
      if (anterior) {
        if (anterior.clienteId !== req.params.id || anterior.assinatura !== assinatura) throw erroHttp('Este envio já foi utilizado com outros dados.',409);
        return JSON.parse(anterior.resultado);
      }
      const acrescimos = pagamentos.map(p => aplicarAcrescimosRecebimento(req.params.id,p));
      // O rateio do excedente entre linhas deve ser validado pelo total da ordem.
      for (const ordemId of new Set<string>(pagamentos.map(p=>String(p.ordemCobrancaId || '').trim()).filter(Boolean))) {
        const linhas = pagamentos.filter(p=>String(p.ordemCobrancaId || '').trim() === ordemId);
        const alocacoes = linhas.flatMap(p=>Array.isArray(p.alocacoes) ? p.alocacoes.map(a=>({vendaId:String(a.vendaId),valor:Number(a.valor)})) : []);
        if (alocacoes.some(a=>!Number.isFinite(a.valor) || a.valor <= 0)) throw erroHttp('Alocação inválida.',400);
        const total = linhas.reduce((s,p)=>s+Number(p.valorRecebido || 0)+Number(p.bonusUtilizado || 0)+Number(p.descontoRecebimento || 0),0);
        validarPagamentoOrdem(req.params.id,ordemId,alocacoes,total);
      }
      const recebimentos = pagamentos.map((body,indice) => {
        const recebido = registrarRecebimentoCliente(req, body, true);
        for (const a of acrescimos[indice]) {
          execute('INSERT INTO recebimento_acrescimos(id,recebimentoId,vendaId,ordemId,valeParcelaId,ordemParcelaId,valor) VALUES (?,?,?,?,?,?,?)',
            [crypto.randomUUID(),recebido.id,a.vendaId,a.ordemId,a.valeParcelaId,a.ordemParcelaId,a.valor]);
          registrarAuditoria(usuarioDaRequisicao(req)?.id || null,'acrescimo_divida_recebimento','venda',a.vendaId,{recebimentoId:recebido.id,valor:a.valor,ordemId:a.ordemId});
        }
        return recebido;
      });
      execute('INSERT INTO recebimentos_lotes VALUES (?,?,?,?)', [chave, req.params.id, assinatura, JSON.stringify(recebimentos)]);
      return recebimentos;
    });
    res.status(201).json({ recebimentos: resultado });
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

function carregarRecebimentoGerenciavel(recebimentoId: string) {
  const recebimento = queryOne<any>(
    `SELECT rc.*, c.nome AS clienteNome, c.documento AS clienteDocumento
     FROM recebimentos_cliente rc
     JOIN clientes c ON c.id = rc.clienteId
     WHERE rc.id = ? AND rc.deletedAt IS NULL AND rc.status IN ('ativo', 'recusado')`,
    [recebimentoId]
  );
  if (!recebimento) return null;
  const titulos = listarTitulosRecebimento(recebimentoId);
  const tituloPrincipal = titulos[0];
  const statusPagamento = titulos.length
    ? (titulos.every((titulo: any) => titulo.status === "recusado")
      ? (recebimento.status === "ativo" && Number(recebimento.bonusUtilizado) > 0 ? "compensado" : "recusado")
      : titulos.some((titulo: any) => titulo.status === "aguardando") ? "aguardando" : "compensado")
    : (recebimento.status === "recusado" ? "recusado" : "compensado");
  const alocacoes = queryAll<any>(
    `SELECT a.id, a.vendaId, a.valor, a.deletedAt, a.createdAt,
            v.numeroSequencial, v.saldoRestante
     FROM recebimento_alocacoes a
     JOIN vendas v ON v.id = a.vendaId
     WHERE a.recebimentoId = ?
     ORDER BY CASE WHEN a.deletedAt IS NULL THEN 0 ELSE 1 END, a.createdAt DESC`,
    [recebimentoId]
  );
  const porVale = new Map<string, any>();
  for (const alocacao of alocacoes) if (!porVale.has(alocacao.vendaId)) porVale.set(alocacao.vendaId, alocacao);
  const parcelasOrdem = queryAll<any>(
    `SELECT ocp.id, ocp.numero, ocp.ordemId, oc.numeroSequencial,
            (SELECT COUNT(*) FROM ordem_cobranca_parcelas total WHERE total.ordemId = ocp.ordemId AND total.deletedAt IS NULL) AS totalParcelas,
            SUM(ocpr.valor) AS valor
     FROM ordem_cobranca_parcela_recebimentos ocpr
     JOIN ordem_cobranca_parcelas ocp ON ocp.id = ocpr.parcelaId
     JOIN ordens_cobranca oc ON oc.id = ocp.ordemId
     WHERE ocpr.recebimentoId = ? AND ocpr.deletedAt IS NULL AND ocp.deletedAt IS NULL
     GROUP BY ocp.id, ocp.numero, ocp.ordemId, oc.numeroSequencial
     ORDER BY ocpr.createdAt ASC, ocp.numero ASC`,
    [recebimentoId]
  ).map((parcela) => ({
    ...parcela,
    numero: Number(parcela.numero),
    numeroSequencial: Number(parcela.numeroSequencial),
    totalParcelas: Number(parcela.totalParcelas),
    valor: Number(parcela.valor),
  }));
  const historico = queryAll<any>(
    `SELECT a.id, a.acao, a.detalhes, a.createdAt, COALESCE(u.nome, 'Sistema') AS usuarioNome
     FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuarioId
     WHERE a.entidade = 'recebimento_cliente' AND a.entidadeId = ?
     ORDER BY a.createdAt DESC LIMIT 20`,
    [recebimentoId]
  ).map((evento) => {
    try { return { ...evento, detalhes: JSON.parse(evento.detalhes || "{}") }; }
    catch { return { ...evento, detalhes: {} }; }
  });
  return {
    ...recebimento,
    revisao: crypto.createHash("sha256").update(JSON.stringify({ recebimento, titulos, alocacoes })).digest("hex"),
    recebimentoId: recebimento.id,
    valoresParcelasCartao: recebimento.valoresParcelasCartao ? JSON.parse(recebimento.valoresParcelasCartao) : undefined,
    titulos,
    instrumentoId: tituloPrincipal?.id,
    tipo: tituloPrincipal?.tipo,
    vencimento: tituloPrincipal?.vencimento,
    cpfTitular: tituloPrincipal?.documentoTitular,
    cpfTerceiro: ehTituloTerceiro(tituloPrincipal?.tipo || "") ? tituloPrincipal?.documentoTitular : undefined,
    numeroCheque: tituloPrincipal?.numeroDocumento,
    tituloStatus: tituloPrincipal?.status,
    dataCompensacao: tituloPrincipal?.dataCompensacao,
    motivoStatus: tituloPrincipal?.motivoStatus,
    statusPagamento,
    parcelasOrdem,
    alocacoes: [...porVale.values()],
    historico,
  };
}

app.get("/api/cheques", (_req, res) => {
  try {
    executarProgramacaoFinanceira();
    const cheques = queryAll<any>(
      `SELECT rt.id, rt.recebimentoId, rt.clienteId, rt.tipo, rt.vencimento,
              rt.dataCompensacao, rt.nomeTitular, rt.documentoTitular AS cpfTitular,
              '' AS banco, rt.numeroDocumento AS numeroCheque, rt.valor AS valorRecebido,
              rt.valor AS valorAplicado, rt.status, rt.motivoStatus, rt.createdAt, rt.updatedAt,
              rc.data AS dataRecebimento, rc.observacao, rt.observacao AS tituloObservacao,
              c.nome AS clienteNome, c.documento AS clienteDocumento
       FROM recebimento_titulos rt
       JOIN recebimentos_cliente rc ON rc.id = rt.recebimentoId
       JOIN clientes c ON c.id = rt.clienteId
       WHERE rt.deletedAt IS NULL AND rc.deletedAt IS NULL
         AND rc.status IN ('ativo', 'recusado')
       ORDER BY CASE rt.status WHEN 'aguardando' THEN 0 WHEN 'recusado' THEN 1 ELSE 2 END,
                rt.vencimento ASC, rt.createdAt DESC`
    ).map((cheque) => ({ ...cheque, vales: [], ordens: [] }));

    const porRecebimento = new Map<string, any[]>();
    for (const cheque of cheques) porRecebimento.set(cheque.recebimentoId, [...(porRecebimento.get(cheque.recebimentoId) || []), cheque]);
    const vinculosValeVistos = new Set<string>();
    for (const vinculo of queryAll<any>(
       `SELECT a.recebimentoId, a.vendaId, a.valor, a.deletedAt, a.createdAt, v.numeroSequencial
       FROM recebimento_alocacoes a
       JOIN vendas v ON v.id = a.vendaId
       WHERE a.deletedAt IS NULL
         AND EXISTS (SELECT 1 FROM recebimento_titulos rt WHERE rt.recebimentoId = a.recebimentoId AND rt.deletedAt IS NULL)
       ORDER BY a.createdAt DESC`
    )) {
      const titulosRecebimento = porRecebimento.get(vinculo.recebimentoId) || [];
      const chave = `${vinculo.recebimentoId}:${vinculo.vendaId}`;
      if (!titulosRecebimento.length || vinculosValeVistos.has(chave)) continue;
      vinculosValeVistos.add(chave);
      for (const cheque of titulosRecebimento) cheque.vales.push({ vendaId: vinculo.vendaId, numeroSequencial: Number(vinculo.numeroSequencial), valor: Number(vinculo.valor), ativo: !vinculo.deletedAt });
    }

    for (const vinculo of queryAll<any>(
      `SELECT ocr.recebimentoId, ocr.ordemId, oc.numeroSequencial, SUM(ocr.valor) AS valor
       FROM ordem_cobranca_recebimentos ocr
       JOIN ordens_cobranca oc ON oc.id = ocr.ordemId
       WHERE EXISTS (SELECT 1 FROM recebimento_titulos rt WHERE rt.recebimentoId = ocr.recebimentoId AND rt.deletedAt IS NULL)
       GROUP BY ocr.recebimentoId, ocr.ordemId, oc.numeroSequencial
       ORDER BY oc.numeroSequencial ASC`
    )) {
      for (const cheque of porRecebimento.get(vinculo.recebimentoId) || []) cheque.ordens.push({ ordemId: vinculo.ordemId, numeroSequencial: Number(vinculo.numeroSequencial), valor: Number(vinculo.valor) });
    }

    res.json(cheques);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/recebimentos-cliente/:id/gerenciar", exigirGerente, (req, res) => {
  try {
    const recebimento = carregarRecebimentoGerenciavel(req.params.id);
    if (!recebimento) return res.status(404).json({ error: "Pagamento não encontrado ou já cancelado." });
    res.json(recebimento);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

function recusarTituloIndividual(tituloId: string, motivo: string, administradorId: string) {
  const arredondar = (valor: unknown) => Math.round(Number(valor || 0) * 100) / 100;
  return runInTransaction(() => {
    const titulo = queryOne<any>(
      `SELECT rt.*, rc.pagamentoId, rc.bonusUtilizado, rc.descontoRecebimento, rc.bonusDispensado, rc.data AS dataRecebimento, rc.clienteId, rc.status AS recebimentoStatus
       FROM recebimento_titulos rt
       JOIN recebimentos_cliente rc ON rc.id = rt.recebimentoId
       WHERE rt.id = ? AND rt.deletedAt IS NULL AND rc.deletedAt IS NULL`,
      [tituloId]
    );
    if (!titulo) throw erroHttp("Cheque ou boleto não encontrado.", 404);
    if (titulo.status === "recusado") throw erroHttp("Este cheque ou boleto já está recusado.", 409);
    if (titulo.recebimentoStatus !== "ativo") throw erroHttp("O recebimento deste título não está ativo.", 409);

    const agora = new Date().toISOString();
    const alocacoesAtuais = queryAll<any>(
      `SELECT * FROM recebimento_alocacoes
       WHERE recebimentoId = ? AND deletedAt IS NULL
       ORDER BY createdAt ASC, id ASC`,
      [titulo.recebimentoId]
    );
    const parcelaPreferida = queryOne<any>(
      `SELECT parcelaId FROM ordem_cobranca_parcela_recebimentos
       WHERE recebimentoId = ? AND deletedAt IS NULL
       ORDER BY createdAt ASC LIMIT 1`,
      [titulo.recebimentoId]
    )?.parcelaId;

    execute(
      `UPDATE recebimento_titulos
       SET status = 'recusado', compensacaoAutomatica = 0, dataCompensacao = NULL, motivoStatus = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [motivo, titulo.id]
    );

    const valorRecebido = arredondar(queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(valor), 0) AS total FROM recebimento_titulos
       WHERE recebimentoId = ? AND status <> 'recusado' AND deletedAt IS NULL`,
      [titulo.recebimentoId]
    )?.total || 0);
    const totalAplicadoAnterior = arredondar(alocacoesAtuais.reduce((total, item) => total + Number(item.valor), 0));
    const bonusUtilizado = Number(titulo.bonusUtilizado || 0);
    const valorAplicado = arredondar(Math.max(bonusUtilizado, Math.min(valorRecebido + bonusUtilizado + (valorRecebido > 0 ? Number(titulo.descontoRecebimento || 0) : 0), totalAplicadoAnterior)));
    const bonusGerado = valorRecebido + bonusUtilizado > .005 ? arredondar(Math.max(0, valorRecebido + bonusUtilizado - valorAplicado - Number(titulo.bonusDispensado || 0))) : 0;

    for (const alocacao of alocacoesAtuais) {
      const venda = queryOne<any>("SELECT * FROM vendas WHERE id = ? AND deletedAt IS NULL", [alocacao.vendaId]);
      if (!venda) throw erroHttp("Não foi possível restaurar um vale vinculado ao título.", 409);
      const novoPago = arredondar(Math.max(0, Number(venda.valorPago) - Number(alocacao.valor)));
      const novoSaldo = arredondar(saldoVale(venda.id, Number(venda.totalLiquido), novoPago));
      execute(
        "UPDATE vendas SET valorPago = ?, saldoRestante = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
        [novoPago, novoSaldo, novoSaldo <= 0.005 ? "paga" : "pendente", venda.id]
      );
      recalcularParcelasVale(venda.id);
    }
    estornarRecebimentoEmOrdens(titulo.recebimentoId);
    execute("UPDATE recebimento_alocacoes SET deletedAt = ? WHERE recebimentoId = ? AND deletedAt IS NULL", [agora, titulo.recebimentoId]);
    execute("UPDATE cliente_bonus_movimentos SET deletedAt = ? WHERE recebimentoId = ? AND deletedAt IS NULL", [agora, titulo.recebimentoId]);

    let restante = valorAplicado;
    const novasAlocacoes: Array<{ vendaId: string; valor: number }> = [];
    for (const alocacao of alocacoesAtuais) {
      if (restante <= 0.005) break;
      const aplicar = arredondar(Math.min(restante, Number(alocacao.valor)));
      if (aplicar <= 0.005) continue;
      const venda = queryOne<any>("SELECT * FROM vendas WHERE id = ? AND deletedAt IS NULL", [alocacao.vendaId]);
      if (!venda || aplicar > Number(venda.saldoRestante) + 0.005) throw erroHttp("Não foi possível recalcular o vale vinculado ao título.", 409);
      const saldoAntes = arredondar(venda.saldoRestante);
      const novoPago = arredondar(Number(venda.valorPago) + aplicar);
      const novoSaldo = arredondar(saldoVale(venda.id, Number(venda.totalLiquido), novoPago));
      execute(
        "UPDATE vendas SET valorPago = ?, saldoRestante = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
        [novoPago, novoSaldo, novoSaldo <= 0.005 ? "paga" : "pendente", venda.id]
      );
      recalcularParcelasVale(venda.id);
      execute(
        `INSERT INTO recebimento_alocacoes (id, recebimentoId, vendaId, valor, saldoAntes, saldoDepois)
         VALUES (?, ?, ?, ?, ?, ?)`,
        ["alo_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), titulo.recebimentoId, venda.id, aplicar, saldoAntes, novoSaldo]
      );
      novasAlocacoes.push({ vendaId: venda.id, valor: aplicar });
      restante = arredondar(restante - aplicar);
    }

    if (bonusUtilizado>0) execute(`INSERT INTO cliente_bonus_movimentos (id,clienteId,recebimentoId,data,tipo,valor,observacao)
      VALUES (?,?,?,?,'debito',?,'Bônus preservado após recusa de título')`, ['bon_'+crypto.randomUUID(),titulo.clienteId,titulo.recebimentoId,titulo.dataRecebimento,bonusUtilizado]);
    if (bonusGerado > 0.005) {
      execute(
        `INSERT INTO cliente_bonus_movimentos (id, clienteId, recebimentoId, vendaId, data, tipo, valor, observacao)
         VALUES (?, ?, ?, NULL, ?, 'credito', ?, ?)`,
        ["bon_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), titulo.clienteId, titulo.recebimentoId, titulo.dataRecebimento, bonusGerado, "Crédito excedente após recusa parcial de título"]
      );
    }
    if (novasAlocacoes.length) aplicarRecebimentoEmOrdens(titulo.recebimentoId, novasAlocacoes, parcelaPreferida);

    const recebimentoAtivo = valorRecebido + bonusUtilizado > 0.005;
    execute(
      `UPDATE recebimentos_cliente
       SET valorRecebido = ?, valorAplicado = ?, bonusGerado = ?, status = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [valorRecebido, valorAplicado, bonusGerado, recebimentoAtivo ? "ativo" : "recusado", titulo.recebimentoId]
    );
    if (titulo.pagamentoId) {
      execute(
        `UPDATE pagamentos SET valor = ?, deletedAt = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
        [valorRecebido, recebimentoAtivo ? null : agora, titulo.pagamentoId]
      );
    }
    if (Number(queryOne<any>("SELECT COALESCE(SUM(CASE WHEN tipo='credito' THEN valor ELSE -valor END),0) saldo FROM cliente_bonus_movimentos WHERE clienteId=? AND deletedAt IS NULL",[titulo.clienteId])?.saldo || 0)<-0.005) throw erroHttp('O excedente já foi utilizado. Estorne seu uso antes de recusar o título.',409);
    registrarMovimentacaoFinanceira(titulo.recebimentoId, "titulo_recusado", -Number(titulo.valor), { motivo, tituloId: titulo.id }, administradorId, titulo.id);
    registrarAuditoria(administradorId, "titulo_recusado", "recebimento_cliente", titulo.recebimentoId, {
      tituloId: titulo.id,
      numeroDocumento: titulo.numeroDocumento,
      motivo,
      valorRecusado: Number(titulo.valor),
      valorRecebidoRestante: valorRecebido,
      valorAplicado,
      bonusGerado,
    });
    return { valorRecebido, valorAplicado, bonusGerado };
  });
}

app.put("/api/recebimento-titulos/:id/status", exigirGerente, (req, res) => {
  try {
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) return res.status(403).json({ error: "PIN do administrador inválido." });
    const status = String(req.body?.status || "");
    if (!["aguardando", "compensado", "recusado"].includes(status)) throw erroHttp("Situação do título inválida.", 400);
    const titulo = queryOne<any>("SELECT * FROM recebimento_titulos WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
    if (!titulo) throw erroHttp("Cheque ou boleto não encontrado.", 404);
    if (status === "recusado") {
      const motivo = String(req.body?.motivo || "").trim().slice(0, 300);
      if (!motivo) throw erroHttp("Informe o motivo da recusa ou devolução.", 400);
      const resultado = recusarTituloIndividual(titulo.id, motivo, administrador.id);
      return res.json({ success: true, ...resultado });
    }
    const dataCompensacao = status === "compensado" ? String(req.body?.dataCompensacao || "") : null;
    if (status === "compensado" && !dataFinanceiraValida(dataCompensacao)) throw erroHttp("Informe a data da compensação.", 400);
    if (titulo.status === "recusado") {
      const recebimento = carregarRecebimentoGerenciavel(titulo.recebimentoId);
      if (!recebimento) throw erroHttp("O recebimento deste título não está disponível para reconfirmação.", 409);
      const titulos = recebimento.titulos.map((item: any) => item.id === titulo.id ? { ...item, status, dataCompensacao } : item);
      req.params.recebimentoId = titulo.recebimentoId;
      req.body = {
        pin: req.body.pin, data: recebimento.data, formaPagamento: recebimento.formaPagamento,
        status, dataCompensacao, observacao: recebimento.observacao, titulos,
        valorRecebido: Math.round(titulos.reduce((total: number, item: any) => total + (item.status === "recusado" ? 0 : Number(item.valor)), 0) * 100) / 100,
        alocacoes: [], distribuicaoAutomatica: true,
      };
      return atualizarRecebimentoCliente(req, res);
    }
    runInTransaction(() => {
      execute("UPDATE recebimento_titulos SET status = ?, dataCompensacao = ?, compensacaoAutomatica = 0, motivoStatus = NULL, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [status, dataCompensacao, titulo.id]);
      for (const o of queryAll<any>("SELECT DISTINCT ordemId FROM ordem_cobranca_recebimentos WHERE recebimentoId = ? AND deletedAt IS NULL", [titulo.recebimentoId])) recalcularOrdemCobranca(o.ordemId);
      registrarMovimentacaoFinanceira(titulo.recebimentoId, "status_manual", Number(titulo.valor), { antes: titulo.status, depois: status, dataCompensacao }, administrador.id, titulo.id);
      registrarAuditoria(administrador.id, "titulo_compensado", "recebimento_cliente", titulo.recebimentoId, { tituloId: titulo.id, numeroDocumento: titulo.numeroDocumento, status, dataCompensacao });
    });
    res.json({ success: true });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.get("/api/recebimentos-cliente/:id/comprovante", (req, res) => {
  try {
    const recebimento = queryOne<any>(
      `SELECT rc.*, c.nome AS clienteNome, c.documento AS clienteDocumento,
              c.telefone AS clienteTelefone, c.endereco AS clienteEndereco,
              COALESCE((
                SELECT u.nome
                FROM auditoria a
                LEFT JOIN usuarios u ON u.id = a.usuarioId
                WHERE a.entidade = 'recebimento_cliente' AND a.entidadeId = rc.id
                  AND a.acao = 'registrar_recebimento'
                ORDER BY a.createdAt ASC LIMIT 1
              ), 'Sistema') AS operadorNome
       FROM recebimentos_cliente rc JOIN clientes c ON c.id = rc.clienteId
       WHERE rc.id = ? AND rc.deletedAt IS NULL`,
      [req.params.id]
    );
    if (!recebimento) throw erroHttp("Recebimento não encontrado.", 404);
    const vales = queryAll<any>(
      `SELECT v.id AS vendaId, v.numeroSequencial, v.data, v.totalLiquido AS valorVale, v.saldoRestante AS saldoAtual, a.valor AS valorAplicado,
              COALESCE(a.saldoAntes, v.saldoRestante + a.valor) AS saldoAntes,
              COALESCE(a.saldoDepois, v.saldoRestante) AS saldoDepois
       FROM recebimento_alocacoes a JOIN vendas v ON v.id = a.vendaId
       WHERE a.recebimentoId = ? AND a.deletedAt IS NULL
       ORDER BY v.numeroSequencial ASC`,
      [recebimento.id]
    ).map((vale) => ({
      ...vale,
      valorAplicado: Number(vale.valorAplicado),
      saldoAntes: Number(vale.saldoAntes),
      saldoDepois: Number(vale.saldoDepois),
    }));
    const ordens = queryAll<any>(
      `SELECT oc.numeroSequencial, SUM(ocr.valor) AS valor
       FROM ordem_cobranca_recebimentos ocr
       JOIN ordens_cobranca oc ON oc.id = ocr.ordemId
       WHERE ocr.recebimentoId = ? AND ocr.deletedAt IS NULL
       GROUP BY oc.id, oc.numeroSequencial
       ORDER BY oc.numeroSequencial ASC`,
      [recebimento.id]
    ).map((ordem) => ({
      numeroSequencial: Number(ordem.numeroSequencial),
      valor: Number(ordem.valor),
    }));
    const vendaIndividual = typeof req.query.vendaId === "string" ? req.query.vendaId
      : !ordens.length && vales.length === 1 ? vales[0].vendaId : undefined;
    if (vendaIndividual && !queryOne<any>(
      'SELECT 1 FROM recebimento_alocacoes WHERE recebimentoId = ? AND vendaId = ?',
      [recebimento.id, vendaIndividual]
    )) throw erroHttp("Vale não pertence a este recebimento.", 400);
    const valeIndividual = vendaIndividual ? queryOne<any>(
      'SELECT numeroSequencial, data, totalLiquido AS valorVale, valorPago, saldoRestante AS saldoAtual, finalizadoAt FROM vendas WHERE id = ? AND clienteId = ?',
      [vendaIndividual, recebimento.clienteId]
    ) : null;
    // A finalização zera o vale original e transfere a dívida para outro vale.
    // Em ordens, o saldo do vale residual corresponde à dívida conjunta da ordem.
    const destino = valeIndividual?.finalizadoAt ? localizarValeDevedor(vendaIndividual) : null;
    const residual = destino?.id !== vendaIndividual ? destino : null;
    // Recalcula a dívida própria, descontando pagamentos e transferências anteriores.
    // Um vale reaberto não pode cobrar novamente a dívida que já saiu para o residual.
    const saldoConferido = valeIndividual && !valeIndividual.finalizadoAt
      ? saldoVale(vendaIndividual!, Number(valeIndividual.valorVale), Number(valeIndividual.valorPago))
      : Number(residual?.saldoAtual ?? valeIndividual?.saldoAtual ?? 0);
    const pagamentosVale = valeIndividual ? queryAll<any>(
      `SELECT rc.id, SUM(a.valor) AS valorNoVale
       FROM recebimentos_cliente rc JOIN recebimento_alocacoes a ON a.recebimentoId = rc.id
       WHERE a.vendaId = ? AND a.deletedAt IS NULL AND rc.deletedAt IS NULL AND rc.status = 'ativo'
       GROUP BY rc.id ORDER BY rc.createdAt ASC, rc.rowid ASC`, [vendaIndividual]
    ).map(item => ({ ...carregarRecebimentoGerenciavel(item.id), valorNoVale: Number(item.valorNoVale) })) : undefined;
    res.json({
      id: recebimento.id,
      data: recebimento.data,
      createdAt: recebimento.createdAt,
      clienteNome: recebimento.clienteNome,
      clienteDocumento: recebimento.clienteDocumento,
      clienteTelefone: recebimento.clienteTelefone,
      clienteEndereco: recebimento.clienteEndereco,
      operadorNome: recebimento.operadorNome,
      formaPagamento: recebimento.formaPagamento,
      parcelasCartao: recebimento.parcelasCartao ? Number(recebimento.parcelasCartao) : undefined,
      valoresParcelasCartao: recebimento.valoresParcelasCartao ? JSON.parse(recebimento.valoresParcelasCartao) : undefined,
      status: recebimento.status,
      valorDevidoAntes: vales.reduce((total, vale) => total + vale.saldoAntes, 0),
      valorRecebido: Number(recebimento.valorRecebido),
      valorAplicado: Number(recebimento.valorAplicado),
      bonusUtilizado: Number(recebimento.bonusUtilizado || 0),
      bonusGerado: Number(recebimento.bonusGerado || 0),
      bonusGeradoVale: valeIndividual ? bonusGeradoPorVenda([vendaIndividual]).get(vendaIndividual) || 0 : undefined,
      observacao: recebimento.observacao,
      titulos: listarTitulosRecebimento(recebimento.id),
      vales: valeIndividual ? [{ saldoAntes: saldoConferido, saldoDepois: saldoConferido, valorAplicado: 0, ...vales.find(v => v.vendaId === vendaIndividual), ...valeIndividual,
        valorTransferido: transferidoVale(vendaIndividual!), saldoAtual: saldoConferido, valeDevedor: residual?.numeroSequencial }] : vales,
      pagamentosVale,
      ordens,
    });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

function atualizarRecebimentoCliente(req: Request, res: Response) {
  try {
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) return res.status(403).json({ error: "PIN do administrador inválido." });
    const recebimentoId = req.params.recebimentoId;
    let status = String(req.body?.status || "compensado");
    const forma = String(req.body?.formaPagamento || "");
    const parcelasCartao = normalizarParcelasCartao(forma, req.body?.parcelasCartao);
    const data = String(req.body?.data || "");
    const observacao = String(req.body?.observacao || "").trim().slice(0, 300);
    const motivoStatus = String(req.body?.motivoStatus || "").trim().slice(0, 300);
    const dataCompensacaoInformada = String(req.body?.dataCompensacao || "");
    const arredondar = (valor: unknown) => Math.round(Number(valor || 0) * 100) / 100;
    const entradaRecebido = arredondar(req.body?.valorRecebido);
    if (!FORMAS_PAGAMENTO_CLIENTE.has(forma)) throw erroHttp("Informe uma forma de pagamento válida para edição.", 400);
    const usandoBonus = forma === "bonus";
    const bonusAnterior = Number(queryOne<any>('SELECT bonusUtilizado FROM recebimentos_cliente WHERE id=?',[recebimentoId])?.bonusUtilizado || 0);
    const bonusUtilizado = arredondar(req.body?.bonusUtilizado ?? (usandoBonus ? entradaRecebido : bonusAnterior));
    const valorRecebido = usandoBonus ? 0 : entradaRecebido;
    const valorInformado = arredondar(valorRecebido + bonusUtilizado);
    if (![valorRecebido,bonusUtilizado].every(Number.isFinite) || valorRecebido<0 || bonusUtilizado<0) throw erroHttp('Valores do pagamento e bônus inválidos.',400);
    const formaTitulo = ehTituloPagamento(forma);
    if (!formaTitulo) status = "compensado";
    if (!["aguardando", "compensado", "recusado"].includes(status)) throw erroHttp("Informe uma situação válida para o pagamento.", 400);
    if (!dataFinanceiraValida(data) || !Number.isFinite(valorInformado) || valorInformado < 0 || (!formaTitulo && valorInformado === 0)) throw erroHttp("Informe data e valor válidos.", 400);
    const clienteAtual = queryOne<any>(
      `SELECT rc.clienteId, c.nome, c.documento
       FROM recebimentos_cliente rc JOIN clientes c ON c.id = rc.clienteId
       WHERE rc.id = ? AND rc.deletedAt IS NULL`,
      [recebimentoId]
    );
    if (!clienteAtual) throw erroHttp("Título não encontrado ou já cancelado.", 404);
    const quantidadeTitulosAtual = Number(queryOne<{ quantidade: number }>(
      "SELECT COUNT(*) AS quantidade FROM recebimento_titulos WHERE recebimentoId = ? AND deletedAt IS NULL",
      [recebimentoId]
    )?.quantidade || 0);
    const limiteEdicaoTitulos = Math.max(LIMITE_TITULOS_RECEBIMENTO, quantidadeTitulosAtual);
    const originais = listarTitulosRecebimento(recebimentoId);
    const entradaTitulos = Array.isArray(req.body?.titulos) ? req.body.titulos.map((t: any) => {
      const original = originais.find((o: any) => o.id === t.id);
      return { ...t, valorOriginal: original ? original.valorOriginal ?? original.valor : t.valor };
    }) : req.body?.titulos;
    const titulos = normalizarTitulosPagamento(forma, entradaTitulos, req.body?.dadosCheque, clienteAtual, valorRecebido, limiteEdicaoTitulos);
    if (formaTitulo) {
      status = titulos.every((titulo) => (titulo.status || status) === "recusado") ? "recusado"
        : titulos.some((titulo) => (titulo.status || status) === "aguardando") ? "aguardando" : "compensado";
      if (status === "recusado" && bonusUtilizado>0) status="compensado";
    }
    const agrupadas = new Map<string, number>();
    for (const item of Array.isArray(req.body?.alocacoes) ? req.body.alocacoes : []) {
      const vendaId = String(item?.vendaId || "");
      const valor = arredondar(item?.valor);
      if (vendaId && valor > 0) agrupadas.set(vendaId, arredondar((agrupadas.get(vendaId) || 0) + valor));
    }
    const alocacoesSolicitadas = [...agrupadas].map(([vendaId, valor]) => ({ vendaId, valor }));
    if (alocacoesSolicitadas.length === 0 && req.body?.distribuicaoAutomatica !== true) throw erroHttp("Informe ao menos um vale para receber o pagamento.", 400);

    const tituloAtualizado = runInTransaction(() => {
      const atual = queryOne<any>(
        `SELECT rc.*, c.nome AS clienteNome, c.documento AS clienteDocumento
         FROM recebimentos_cliente rc JOIN clientes c ON c.id = rc.clienteId
         WHERE rc.id = ? AND rc.deletedAt IS NULL AND rc.status IN ('ativo', 'recusado')`,
        [recebimentoId]
      );
      if (!atual) throw erroHttp("Título não encontrado ou já cancelado.", 404);
      if (req.body.revisao && req.body.revisao !== carregarRecebimentoGerenciavel(recebimentoId)?.revisao) throw erroHttp("O pagamento mudou desde que foi aberto. Atualize a ordem antes de editar.", 409);
      const titulosAtuais = listarTitulosRecebimento(recebimentoId);

      const alocacoesAtivas = queryAll<any>(
        "SELECT * FROM recebimento_alocacoes WHERE recebimentoId = ? AND deletedAt IS NULL",
        [recebimentoId]
      );
      const parcelasOrdemAtuais = queryAll<any>(
        `SELECT ocpr.parcelaId, ocp.numero, SUM(ocpr.valor) AS valor
         FROM ordem_cobranca_parcela_recebimentos ocpr
         JOIN ordem_cobranca_parcelas ocp ON ocp.id = ocpr.parcelaId
         WHERE ocpr.recebimentoId = ? AND ocp.deletedAt IS NULL AND (ocpr.deletedAt IS NULL OR (
           NOT EXISTS (SELECT 1 FROM ordem_cobranca_parcela_recebimentos ativa WHERE ativa.recebimentoId = ocpr.recebimentoId AND ativa.deletedAt IS NULL)
           AND ocpr.deletedAt = (SELECT MAX(ultima.deletedAt) FROM ordem_cobranca_parcela_recebimentos ultima WHERE ultima.recebimentoId = ocpr.recebimentoId)
         ))
         GROUP BY ocpr.parcelaId, ocp.numero
         ORDER BY ocpr.createdAt ASC, ocp.numero ASC`,
        [recebimentoId]
      );
      const ordemFlexivelId = String(req.body?.ordemCobrancaId || atual.ordemCobrancaId || '');
      if (ordemFlexivelId && !queryOne<any>(`SELECT oc.id FROM ordens_cobranca oc WHERE oc.id = ? AND oc.clienteId = ? AND oc.deletedAt IS NULL AND oc.status IN ('aberta', 'quitada')
        AND (oc.id = ? OR EXISTS (SELECT 1 FROM ordem_cobranca_recebimentos r WHERE r.ordemId = oc.id AND r.recebimentoId = ?))`, [ordemFlexivelId, atual.clienteId, atual.ordemCobrancaId || '', recebimentoId])) throw erroHttp('A ordem deste pagamento está indisponível. Atualize a tela.', 409);
      const parcelaOrdemExclusiva = !ordemFlexivelId && parcelasOrdemAtuais.length === 1 ? parcelasOrdemAtuais[0] : null;
      const alocacaoAtivaPorVale = new Map<string, number>();
      for (const alocacao of alocacoesAtivas) {
        alocacaoAtivaPorVale.set(alocacao.vendaId, arredondar((alocacaoAtivaPorVale.get(alocacao.vendaId) || 0) + Number(alocacao.valor || 0)));
      }
      if (req.body?.distribuicaoAutomatica === true) {
        const candidatos = queryAll<any>(`SELECT DISTINCT v.id, v.saldoRestante, v.data, v.numeroSequencial FROM vendas v
          JOIN recebimento_alocacoes a ON a.vendaId = v.id
          WHERE a.recebimentoId = ? AND v.clienteId = ? AND v.deletedAt IS NULL AND v.status != 'cancelada'
          ORDER BY v.data, v.numeroSequencial, v.id`, [recebimentoId, atual.clienteId]);
        if (ordemFlexivelId) {
          candidatos.splice(0, candidatos.length, ...queryAll<any>(`SELECT v.id, v.saldoRestante FROM vendas v
            JOIN ordem_cobranca_vales ov ON ov.vendaId = v.id AND ov.removidoAt IS NULL
            WHERE ov.ordemId = ? AND v.deletedAt IS NULL AND v.status != 'cancelada' ORDER BY v.data, v.numeroSequencial`, [ordemFlexivelId]));
        }
        if (parcelaOrdemExclusiva) {
          const outrosVales = queryAll<any>(`SELECT v.id, v.saldoRestante FROM vendas v
            JOIN ordem_cobranca_vales ov ON ov.vendaId = v.id AND ov.removidoAt IS NULL
            JOIN ordem_cobranca_parcelas p ON p.ordemId = ov.ordemId
            WHERE p.id = ? AND v.deletedAt IS NULL AND v.status != 'cancelada' ORDER BY v.data, v.numeroSequencial, v.id`, [parcelaOrdemExclusiva.parcelaId]);
          for (const vale of outrosVales) if (!candidatos.some((candidato) => candidato.id === vale.id)) candidatos.push(vale);
        }
        alocacoesSolicitadas.splice(0, alocacoesSolicitadas.length, ...candidatos.map((vale) => ({
          vendaId: vale.id,
          valor: arredondar(Number(vale.saldoRestante) + (atual.status === 'ativo' ? Number(alocacaoAtivaPorVale.get(vale.id) || 0) : 0)),
        })).filter((vale) => vale.valor > 0.005));
      }
      validarAgrupamentoPagamento(alocacoesSolicitadas, ordemFlexivelId, parcelaOrdemExclusiva?.parcelaId);
      let restanteParaDistribuir = valorInformado + (status !== "recusado" ? Number(atual.descontoRecebimento || 0) : 0);
      if (parcelaOrdemExclusiva) {
        const destino = queryOne<any>('SELECT saldo FROM ordem_cobranca_parcelas WHERE id = ?', [parcelaOrdemExclusiva.parcelaId]);
        restanteParaDistribuir = Math.min(valorInformado, arredondar(Number(destino?.saldo || 0) + (atual.status === 'ativo' ? Number(parcelaOrdemExclusiva.valor || 0) : 0)));
      }
      const novasAlocacoes: Array<{ vendaId: string; valor: number }> = [];
      for (const item of alocacoesSolicitadas) {
        if (restanteParaDistribuir <= 0.005) break;
        const venda = queryOne<any>("SELECT id, numeroSequencial, saldoRestante FROM vendas WHERE id = ? AND clienteId = ? AND deletedAt IS NULL", [item.vendaId, atual.clienteId]);
        if (!venda) throw erroHttp("Um dos vales informados não foi encontrado para este cliente.", 409);
        const valorQueSeraRestaurado = atual.status === "ativo" ? Number(alocacaoAtivaPorVale.get(item.vendaId) || 0) : 0;
        const capacidadeDoVale = arredondar(Number(venda.saldoRestante || 0) + valorQueSeraRestaurado);
        const aplicar = arredondar(Math.min(item.valor, capacidadeDoVale, restanteParaDistribuir));
        if (aplicar <= 0.005) continue;
        novasAlocacoes.push({ vendaId: item.vendaId, valor: aplicar });
        restanteParaDistribuir = arredondar(restanteParaDistribuir - aplicar);
      }
      const totalAplicado = arredondar(novasAlocacoes.reduce((total, item) => total + item.valor, 0));
      if (totalAplicado <= 0 && status !== "recusado") throw erroHttp("Não há saldo disponível nos vales informados para aplicar este pagamento.", 400);
      if (bonusUtilizado > totalAplicado + 0.005) throw erroHttp("Pagamentos em bônus devem ser totalmente aplicados nos vales.", 400);
      if (parcelaOrdemExclusiva && status !== "recusado") {
        validarPagamentoExclusivoParcela(
          atual.clienteId,
          parcelaOrdemExclusiva.parcelaId,
          novasAlocacoes,
          valorInformado,
          atual.status === "ativo" ? Number(parcelaOrdemExclusiva.valor || 0) : 0,
          true
        );
      }
      if (ordemFlexivelId && status !== 'recusado') validarPagamentoOrdem(atual.clienteId, ordemFlexivelId, novasAlocacoes, valorInformado + Number(atual.descontoRecebimento || 0), atual.status === 'ativo' ? Number(atual.valorAplicado) : 0);
      execute('UPDATE recebimentos_cliente SET ordemCobrancaId = ? WHERE id = ?', [ordemFlexivelId || null, recebimentoId]);
      const mapaAtual = new Map(alocacoesAtivas.map((item) => [item.vendaId, arredondar(item.valor)]));
      const mapaNovo = new Map(novasAlocacoes.map((item) => [item.vendaId, item.valor]));
      const distribuicaoMudou = mapaAtual.size !== mapaNovo.size || [...mapaNovo].some(([id, valor]) => Math.abs(Number(mapaAtual.get(id) || 0) - valor) > 0.005);
      const financeiroEstavaAtivo = atual.status === "ativo";
      const financeiroFicaraAtivo = status !== "recusado";
      const financeiroMudou = financeiroEstavaAtivo !== financeiroFicaraAtivo
        || Math.abs(Number(atual.valorRecebido || 0) + Number(atual.bonusUtilizado || 0) - valorInformado) > 0.005
        || Math.abs(Number(atual.bonusUtilizado || 0) - bonusUtilizado) > 0.005
        || distribuicaoMudou;
      const agora = new Date().toISOString();
      const dataCompensacao = status === "compensado"
        ? (dataFinanceiraValida(dataCompensacaoInformada)
          ? dataCompensacaoInformada
          : titulosAtuais[0]?.dataCompensacao || agora.slice(0, 10))
        : null;

      if (financeiroMudou && financeiroEstavaAtivo) {
        for (const alocacao of alocacoesAtivas) {
          const venda = queryOne<any>("SELECT * FROM vendas WHERE id = ? AND deletedAt IS NULL", [alocacao.vendaId]);
          if (!venda) throw erroHttp("Não foi possível restaurar um vale vinculado ao título.", 409);
          const novoPago = arredondar(Math.max(0, Number(venda.valorPago) - Number(alocacao.valor)));
          const novoSaldo = arredondar(saldoVale(venda.id, Number(venda.totalLiquido), novoPago));
          execute("UPDATE vendas SET valorPago = ?, saldoRestante = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [novoPago, novoSaldo, novoSaldo <= 0.005 ? "paga" : "pendente", venda.id]);
          recalcularParcelasVale(venda.id);
        }
        estornarRecebimentoEmOrdens(recebimentoId);
        execute("UPDATE recebimento_alocacoes SET deletedAt = ? WHERE recebimentoId = ? AND deletedAt IS NULL", [agora, recebimentoId]);
        execute("UPDATE cliente_bonus_movimentos SET deletedAt = ? WHERE recebimentoId = ? AND deletedAt IS NULL", [agora, recebimentoId]);
      }

      let bonusGerado = Number(atual.bonusGerado || 0);
      if (financeiroMudou) {
        bonusGerado = financeiroFicaraAtivo ? arredondar(Math.max(0, valorInformado - totalAplicado - Number(atual.bonusDispensado || 0))) : 0;
        if (financeiroFicaraAtivo) {
          if (bonusUtilizado > 0) {
            const saldoBonus = Number(queryOne<any>(
              `SELECT COALESCE(SUM(CASE WHEN tipo = 'credito' THEN valor ELSE -valor END), 0) AS saldo
               FROM cliente_bonus_movimentos WHERE clienteId = ? AND deletedAt IS NULL`,
              [atual.clienteId]
            )?.saldo || 0);
            if (bonusUtilizado > saldoBonus + 0.005) throw erroHttp("O cliente não possui bônus suficiente para este pagamento.", 409);
          }
          for (const item of novasAlocacoes) {
            const venda = queryOne<any>("SELECT * FROM vendas WHERE id = ? AND clienteId = ? AND deletedAt IS NULL", [item.vendaId, atual.clienteId]);
            if (!venda) throw erroHttp("Um dos vales informados não foi encontrado para este cliente.", 409);
            if (item.valor > Number(venda.saldoRestante) + 0.005) throw erroHttp(`O valor aplicado no vale #${venda.numeroSequencial} ultrapassa o saldo disponível.`, 409);
            const saldoAntes = arredondar(Number(venda.saldoRestante));
            const novoPago = arredondar(Number(venda.valorPago) + item.valor);
            const novoSaldo = arredondar(saldoVale(venda.id, Number(venda.totalLiquido), novoPago));
            execute("UPDATE vendas SET valorPago = ?, saldoRestante = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [novoPago, novoSaldo, novoSaldo <= 0.005 ? "paga" : "pendente", venda.id]);
            recalcularParcelasVale(venda.id);
            const existente = queryOne<any>("SELECT id FROM recebimento_alocacoes WHERE recebimentoId = ? AND vendaId = ? ORDER BY createdAt DESC LIMIT 1", [recebimentoId, item.vendaId]);
            if (existente) execute("UPDATE recebimento_alocacoes SET valor = ?, saldoAntes = ?, saldoDepois = ?, deletedAt = NULL WHERE id = ?", [item.valor, saldoAntes, novoSaldo, existente.id]);
            else execute("INSERT INTO recebimento_alocacoes (id, recebimentoId, vendaId, valor, saldoAntes, saldoDepois) VALUES (?, ?, ?, ?, ?, ?)", ["alo_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), recebimentoId, item.vendaId, item.valor, saldoAntes, novoSaldo]);
          }
          if (bonusGerado > 0.005) execute(
            `INSERT INTO cliente_bonus_movimentos (id, clienteId, recebimentoId, vendaId, data, tipo, valor, observacao)
             VALUES (?, ?, ?, NULL, ?, 'credito', ?, ?)`,
            ["bon_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), atual.clienteId, recebimentoId, data, bonusGerado, "Crédito excedente de cheque"]
          );
          if (bonusUtilizado > 0.005) execute(
            `INSERT INTO cliente_bonus_movimentos (id, clienteId, recebimentoId, vendaId, data, tipo, valor, observacao)
             VALUES (?, ?, ?, NULL, ?, 'debito', ?, ?)`,
            ["bon_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16), atual.clienteId, recebimentoId, data, bonusUtilizado, "Bônus aplicado em pagamento editado"]
          );
          aplicarRecebimentoEmOrdens(recebimentoId, novasAlocacoes, parcelaOrdemExclusiva?.parcelaId);
        }
      }

      execute(
        `UPDATE recebimentos_cliente SET data = ?, valorRecebido = ?, valorAplicado = ?, bonusUtilizado = ?,
                bonusGerado = ?, formaPagamento = ?, parcelasCartao = ?, observacao = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
        [data, valorRecebido, totalAplicado, bonusUtilizado, bonusGerado, forma, parcelasCartao, observacao || null, financeiroFicaraAtivo ? "ativo" : "recusado", recebimentoId]
      );
      execute("UPDATE recebimento_titulos SET deletedAt = ?, updatedAt = CURRENT_TIMESTAMP WHERE recebimentoId = ? AND deletedAt IS NULL", [agora, recebimentoId]);
      if (titulos.length) inserirTitulosRecebimento(recebimentoId, atual.clienteId, titulos, status, dataCompensacao, motivoStatus);
      for (const o of queryAll<any>("SELECT DISTINCT ordemId FROM ordem_cobranca_recebimentos WHERE recebimentoId = ? AND deletedAt IS NULL", [recebimentoId])) recalcularOrdemCobranca(o.ordemId);
      if (atual.pagamentoId) execute(
        `UPDATE pagamentos SET data = ?, valor = ?, formaPagamento = ?, parcelasCartao = ?, observacao = ?, deletedAt = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
        [data, valorRecebido, forma, parcelasCartao, observacao || "Recebimento pela carteira do cliente", financeiroFicaraAtivo ? null : agora, atual.pagamentoId]
      );
      const saldoBonusFinal = Number(queryOne<any>(`SELECT COALESCE(SUM(CASE WHEN tipo = 'credito' THEN valor ELSE -valor END), 0) AS saldo
        FROM cliente_bonus_movimentos WHERE clienteId = ? AND deletedAt IS NULL`, [atual.clienteId])?.saldo || 0);
      if (saldoBonusFinal < -0.005) throw erroHttp("O bônus deste pagamento já foi utilizado. Estorne primeiro o uso desse bônus antes de reduzir ou recusar o pagamento.", 409);
      const valoresCredito = validarValoresCredito(forma, parcelasCartao, valorRecebido, req.body?.valoresParcelasCartao);
      execute('UPDATE recebimentos_cliente SET valoresParcelasCartao = ? WHERE id = ?', [valoresCredito, recebimentoId]);
      execute('UPDATE pagamentos SET valoresParcelasCartao = ? WHERE recebimentoId = ? AND deletedAt IS NULL', [valoresCredito, recebimentoId]);
      registrarMovimentacaoFinanceira(recebimentoId, "pagamento_alterado", valorRecebido, { antes: atual.valorRecebido, depois: valorRecebido, status }, administrador.id);
      registrarAuditoria(administrador.id, "pagamento_alterado", "recebimento_cliente", recebimentoId, {
        antes: { status: titulosAtuais[0]?.status || "compensado", bonusUtilizado: atual.bonusUtilizado, data: atual.data, valorRecebido: Number(atual.valorRecebido || 0) + Number(atual.bonusUtilizado || 0), formaPagamento: atual.formaPagamento, parcelasCartao: atual.parcelasCartao, titulos: titulosAtuais },
        depois: { status, data, valorRecebido, bonusUtilizado, valorTotal: valorInformado, formaPagamento: forma, parcelasCartao, totalAplicado, motivoStatus, titulos },
      });
      return carregarRecebimentoGerenciavel(recebimentoId);
    });
    res.json({ ...tituloAtualizado, ordemAtualizada: tituloAtualizado?.ordemCobrancaId ? listarOrdensCobranca("AND oc.id = ?", [tituloAtualizado.ordemCobrancaId])[0] : undefined });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
}

app.put("/api/recebimentos-cliente/:recebimentoId", exigirGerente, atualizarRecebimentoCliente);

// A rotina é do servidor: não depende de abrir a tela. Após reinício, processa
// as projeções vencidas que ficaram pendentes enquanto o sistema esteve desligado.
function executarProgramacaoFinanceira() {
  try {
    const quantidade = compensarPagamentosProgramados(dataHojeLocal(), recebimentoId => {
      for (const o of queryAll<any>("SELECT DISTINCT ordemId FROM ordem_cobranca_recebimentos WHERE recebimentoId = ? AND deletedAt IS NULL", [recebimentoId])) recalcularOrdemCobranca(o.ordemId);
    });
    if (quantidade) console.info("[Financeiro] Títulos compensados automaticamente:", quantidade);
  } catch (error) { console.error("[Financeiro] Falha na compensação programada; transação revertida.", error); }
}
setInterval(executarProgramacaoFinanceira, 60_000).unref();
setTimeout(executarProgramacaoFinanceira, 0).unref();

const reabertura = criarGerenciadorReabertura({
  recalcularVale: recalcularParcelasVale,
  reduzirParcelasVale: reduzirParcelasValePorDevolucao,
  estornarOrdens: estornarRecebimentoEmOrdens,
  recalcularOrdem: recalcularOrdemCobranca,
  auditar: registrarAuditoria,
});

const acoesPagamentosOrdem = criarAcoesPagamentosOrdem({
  preparar: reabertura.preparar, estornar: reabertura.executar,
  carregar: carregarRecebimentoGerenciavel, auditar: registrarAuditoria,
});
app.post("/api/ordens-cobranca/:id/pagamentos/previa", exigirGerente, (req, res) => {
  try { res.json(acoesPagamentosOrdem.preparar(req.params.id, req.body.acao, req.body.itens)); }
  catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});
app.post("/api/ordens-cobranca/:id/pagamentos/acoes", exigirGerente, (req, res) => {
  try {
    const gerente = validarSenhaAdministrativa(req.body.pin);
    if (!gerente) throw erroHttp("Senha do gerente inválida.", 403);
    acoesPagamentosOrdem.executar(req.params.id, req.body.acao, req.body.itens, req.body.revisao, gerente.id);
    res.json(listarOrdensCobranca("AND oc.id = ?", [req.params.id])[0]);
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});
app.put("/api/ordens-cobranca/:id/projecoes/:projecaoId", exigirGerente, (req, res) => {
  try {
    const gerente = validarSenhaAdministrativa(req.body.pin);
    if (!gerente) throw erroHttp("Senha do gerente inválida.", 403);
    runInTransaction(() => {
      const ordem = queryOne<any>("SELECT * FROM ordens_cobranca WHERE id = ? AND deletedAt IS NULL AND status IN ('aberta','quitada')", [req.params.id]);
      const p = queryOne<any>("SELECT * FROM ordem_pagamentos_projetados WHERE id = ? AND ordemId = ? AND estado = 'pendente'", [req.params.projecaoId, req.params.id]);
      if (!ordem || !p || crypto.createHash("sha256").update(p.dados).digest("hex") !== req.body.revisao) throw erroHttp("A previsão mudou. Atualize a ordem.", 409);
      const dados = JSON.parse(p.dados);
      const forma = String(req.body.formaPagamento || "");
      const entrada = Math.round(Number(req.body.valorRecebido) * 100) / 100;
      const bonus = Math.round(Number(req.body.bonusUtilizado ?? (forma === 'bonus' ? entrada : dados.bonusUtilizado || 0)) * 100) / 100;
      const valor = forma === 'bonus' ? 0 : entrada;
      if (!FORMAS_PAGAMENTO_CLIENTE.has(forma) || !ehDataIsoValida(req.body.data) || !Number.isFinite(valor) || !Number.isFinite(bonus) || valor < 0 || bonus < 0 || valor + bonus <= 0) throw erroHttp("Informe data, forma e valor válidos.", 400);
      const cliente = queryOne<any>("SELECT * FROM clientes WHERE id = ?", [ordem.clienteId]);
      const titulos = normalizarTitulosPagamento(forma, (req.body.titulos || []).map((t: any) => ({ ...t, status: 'aguardando' })), null, cliente, valor)
        .map(t => ({ ...t, status: 'aguardando', dataCompensacao: null, compensacaoAutomatica: programacaoDoTitulo({ ...t, status: 'aguardando' }, dados.titulos.find((a: any) => a.id === t.id)) }));
      const parcelasCartao = normalizarParcelasCartao(forma, req.body.parcelasCartao);
      const valores = validarValoresCredito(forma, parcelasCartao, valor, req.body.valoresParcelasCartao);
      const depois = { ...dados, data: req.body.data, formaPagamento: forma, valorRecebido: forma === 'bonus' ? 0 : valor,
        bonusUtilizado: bonus, titulos, parcelasCartao, valoresParcelasCartao: valores ? JSON.parse(valores) : undefined };
      execute("UPDATE ordem_pagamentos_projetados SET dados = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?", [JSON.stringify(depois), p.id]);
      registrarAuditoria(gerente.id, "projecao_alterada", "ordem_cobranca", ordem.id, { projecaoId: p.id, antes: dados, depois });
    });
    res.json(listarOrdensCobranca("AND oc.id = ?", [req.params.id])[0]);
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

app.get("/api/reabertura-pagamentos/:tipo/:id", exigirGerente, (req, res) => {
  try { res.json(reabertura.preparar(req.params.tipo as "vale" | "parcela" | "recebimento", req.params.id)); }
  catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

app.post("/api/reabertura-pagamentos/:tipo/:id", exigirGerente, (req, res) => {
  try {
    if (!["vale", "parcela", "recebimento"].includes(req.params.tipo)) throw erroHttp("Tipo de reabertura inválido.", 400);
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) return res.status(403).json({ error: "Senha do gerente inválida." });
    if (req.params.tipo === "vale") exigirValeSemOrdemAberta(req.params.id);
    res.json(reabertura.executar(req.params.tipo as "vale" | "parcela" | "recebimento", req.params.id,
      String(req.body?.revisao || ""), administrador.id, String(req.body?.motivo || "").trim().slice(0, 300)));
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

app.post("/api/recebimentos-cliente/:id/cancelar", exigirGerente, (req, res) => {
  try {
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) return res.status(403).json({ error: "Senha do gerente inválida." });
    const plano = reabertura.preparar("recebimento", req.params.id);
    res.json(reabertura.executar("recebimento", req.params.id, plano.revisao, administrador.id, String(req.body?.motivo || "").slice(0, 300)));
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

// 9. PAGAMENTOS LEGADOS
app.get("/api/pagamentos", (req, res) => {
  try {
    const rows = queryAll<any>(
      `SELECT p.*, c.nome as clienteNome, v.numeroSequencial as vendaSequencial
       FROM pagamentos p
       JOIN clientes c ON p.clienteId = c.id
       LEFT JOIN vendas v ON p.vendaId = v.id
       WHERE p.deletedAt IS NULL
       ORDER BY p.data DESC, p.createdAt DESC`
    );
    res.json(rows);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Registrar um pagamento (manual, vinculando a uma venda ou quitando saldo mais antigo)
app.post("/api/pagamentos", (req, res) => {
  try {
    const { clienteId, vendaId, data, valor, formaPagamento, observacao } = req.body;
    if (!vendaId) throw erroHttp('Selecione um único vale. Para agrupar pagamentos, gere uma ordem de cobrança.', 409);
    exigirValeSemOrdemAberta(String(vendaId));
    const parcelasCartao = normalizarParcelasCartao(String(formaPagamento || ""), req.body?.parcelasCartao);
    const vValor = Number(valor);

    if (!clienteId || !data || !vValor || vValor <= 0) {
      return res.status(400).json({ error: "Dados de pagamento inválidos. Valor deve ser maior que zero." });
    }

    const pagId = "pag_" + crypto.randomUUID().replace(/-/g, "").substring(0, 16);

    runInTransaction(() => {
      // Se tiver venda vinculada, quita/amortiza ela especificamente
      if (vendaId) {
        const venda = queryOne<any>("SELECT * FROM vendas WHERE id = ? AND deletedAt IS NULL", [vendaId]);
        if (!venda) {
          throw new Error("Venda informada não existe ou foi cancelada.");
        }

        const novoValorPago = venda.valorPago + vValor;
        const novoSaldo = saldoVale(venda.id, Number(venda.totalLiquido), novoValorPago);
        const novoStatus = novoSaldo <= 0 ? "paga" : "pendente";

        // Update venda
        execute(
          "UPDATE vendas SET valorPago = ?, saldoRestante = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
          [novoValorPago, novoSaldo, novoStatus, vendaId]
        );
        recalcularParcelasVale(vendaId);

        // Insert pagamento
        execute(
          `INSERT INTO pagamentos (id, clienteId, vendaId, data, valor, formaPagamento, parcelasCartao, observacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [pagId, clienteId, vendaId, data, vValor, formaPagamento, parcelasCartao, observacao || `Pagamento parcial/total da venda #${venda.numeroSequencial}`]
        );
      } else {
        // Sem vendaId vinculada: Pagamento avulso de saldo pendente
        // Vamos buscar TODAS as vendas pendentes do cliente, ordenar pela mais antiga, e amortizar o valor entre elas!
        // Este algoritmo é extremamente útil e economiza cliques.
        const vendasPendentes = queryAll<any>(
          "SELECT * FROM vendas WHERE clienteId = ? AND status = 'pendente' AND deletedAt IS NULL ORDER BY data ASC, numeroSequencial ASC",
          [clienteId]
        );

        let valorDisponivel = vValor;

        for (const v of vendasPendentes) {
          if (valorDisponivel <= 0) break;

          const amortizar = Math.min(valorDisponivel, v.saldoRestante);
          const nPago = v.valorPago + amortizar;
          const nSaldo = v.saldoRestante - amortizar;
          const nStatus = nSaldo <= 0 ? "paga" : "pendente";

          execute(
            "UPDATE vendas SET valorPago = ?, saldoRestante = ?, status = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
            [nPago, nSaldo, nStatus, v.id]
          );
          recalcularParcelasVale(v.id);

          valorDisponivel -= amortizar;
        }

        // Registrar o pagamento no sistema (se sobrou valor, fica como crédito registrado de forma avulsa)
        execute(
          `INSERT INTO pagamentos (id, clienteId, vendaId, data, valor, formaPagamento, parcelasCartao, observacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [pagId, clienteId, null, data, vValor, formaPagamento, parcelasCartao, observacao || "Pagamento de saldo pendente (Amortização Automática)"]
        );
      }
    });

    res.json({ success: true, id: pagId });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.post("/api/pagamentos/:id/cancelar", exigirGerente, (req, res) => {
  try {
    runInTransaction(() => {
      const pag = queryOne<any>("SELECT * FROM pagamentos WHERE id = ? AND deletedAt IS NULL", [req.params.id]);
      if (!pag) throw erroHttp("Pagamento não encontrado ou já cancelado.", 409);
      if (pag.recebimentoId || queryOne("SELECT id FROM recebimentos_cliente WHERE pagamentoId = ?", [pag.id])) {
        throw erroHttp("Este lançamento pertence à Carteira do Cliente. Faça o estorno pelo recebimento da carteira.", 409);
      }
      // Sem alocações não há como reconstruir com segurança quais dívidas foram pagas.
      if (!pag.vendaId) throw erroHttp("Este pagamento antigo não possui alocações por vale. Concilie os vínculos antes de estornar; nenhum saldo foi alterado.", 409);
      exigirValeSemOrdemAberta(pag.vendaId);
      const venda = queryOne<any>("SELECT * FROM vendas WHERE id = ? AND deletedAt IS NULL AND status <> 'cancelada'", [pag.vendaId]);
      if (!venda || venda.finalizadoAt || Number(pag.valor) > Number(venda.valorPago) + 0.005) {
        throw erroHttp("O pagamento exige conciliação com a venda ou sua finalização antes do estorno.", 409);
      }
      if (queryOne("SELECT id FROM cliente_bonus_movimentos WHERE vendaId = ? AND recebimentoId IS NULL AND deletedAt IS NULL", [venda.id])) {
        throw erroHttp("Este pagamento antigo possui bônus vinculado à venda. Concilie o crédito antes de estornar.", 409);
      }
      const instrumentos = queryAll<any>("SELECT id FROM instrumentos_recebimento WHERE vendaId = ? AND deletedAt IS NULL", [venda.id]);
      if (instrumentos.length && Math.abs(Number(venda.valorPago) - Number(pag.valor)) > 0.005) {
        throw erroHttp("O título antigo é compartilhado com outros pagamentos. Reabra o vale para estornar o conjunto.", 409);
      }
      const agora = new Date().toISOString();
      const pago = Math.round((Number(venda.valorPago) - Number(pag.valor)) * 100) / 100;
      const saldo = Math.round(saldoVale(venda.id, Number(venda.totalLiquido), pago) * 100) / 100;
      execute("UPDATE pagamentos SET deletedAt = ?, updatedAt = ? WHERE id = ?", [agora, agora, pag.id]);
      execute("UPDATE vendas SET valorPago = ?, saldoRestante = ?, status = ?, updatedAt = ? WHERE id = ?", [pago, saldo, saldo > 0.005 ? 'pendente' : 'paga', agora, venda.id]);
      execute("UPDATE instrumentos_recebimento SET deletedAt = ?, status = 'cancelado', updatedAt = ? WHERE vendaId = ? AND deletedAt IS NULL", [agora, agora, venda.id]);
      recalcularParcelasVale(venda.id);
      registrarAuditoria(obterSessao(req)!.usuario.id, "estornar_pagamento", "pagamento", pag.id, { vendaId: venda.id, valor: pag.valor });
    });
    res.json({ success: true, message: "Pagamento estornado e saldos atualizados." });
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

const reaberturaFinalizacao = criarReaberturaFinalizacao({ recalcularVale: recalcularParcelasVale, recalcularOrdem: recalcularOrdemCobranca, auditar: registrarAuditoria });
app.get('/api/finalizacoes/:tipo/:id/reabertura', exigirGerente, (req, res) => {
  try { res.json(reaberturaFinalizacao.preparar(req.params.tipo as 'ordem' | 'vale', req.params.id)); }
  catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});
app.post('/api/finalizacoes/:tipo/:id/reabertura', exigirGerente, (req, res) => {
  try {
    const administrador = validarSenhaAdministrativa(req.body?.pin);
    if (!administrador) throw erroHttp('Senha do gerente inválida.', 403);
    res.json(reaberturaFinalizacao.executar(req.params.tipo as 'ordem' | 'vale', req.params.id,
      String(req.body?.revisao || ''), administrador.id, String(req.body?.motivo || '').trim().slice(0, 300)));
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
});

// 9. RELATÓRIOS GERENCIAIS
const ORDENACOES_CONSUMO_MATERIAIS: Record<string, string> = {
  quantidade_desc: "totalQuantidade DESC, produtoNome COLLATE NOCASE ASC, clienteNome COLLATE NOCASE ASC",
  quantidade_asc: "totalQuantidade ASC, produtoNome COLLATE NOCASE ASC, clienteNome COLLATE NOCASE ASC",
  material_asc: "produtoNome COLLATE NOCASE ASC, clienteNome COLLATE NOCASE ASC",
  material_desc: "produtoNome COLLATE NOCASE DESC, clienteNome COLLATE NOCASE ASC",
  cliente_asc: "clienteNome COLLATE NOCASE ASC, produtoNome COLLATE NOCASE ASC",
  cliente_desc: "clienteNome COLLATE NOCASE DESC, produtoNome COLLATE NOCASE ASC",
  codigo_asc: "produtoCodigo COLLATE NOCASE ASC, produtoNome COLLATE NOCASE ASC",
  vendas_desc: "totalVendas DESC, totalQuantidade DESC, produtoNome COLLATE NOCASE ASC",
  data_desc: "ultimaCompra DESC, produtoNome COLLATE NOCASE ASC",
  data_asc: "ultimaCompra ASC, produtoNome COLLATE NOCASE ASC",
  valor_desc: "totalValor DESC, produtoNome COLLATE NOCASE ASC",
  valor_asc: "totalValor ASC, produtoNome COLLATE NOCASE ASC",
};

function periodoAnterior(dataInicio: string, dataFim: string) {
  if (!ehDataIsoValida(dataInicio) || !ehDataIsoValida(dataFim) || dataInicio > dataFim) return null;
  const inicio = new Date(`${dataInicio}T00:00:00Z`);
  const fim = new Date(`${dataFim}T00:00:00Z`);
  const duracaoDias = Math.round((fim.getTime() - inicio.getTime()) / 86400000) + 1;
  const fimAnterior = new Date(inicio.getTime() - 86400000);
  const inicioAnterior = new Date(fimAnterior.getTime() - (duracaoDias - 1) * 86400000);
  return { inicio: inicioAnterior.toISOString().slice(0, 10), fim: fimAnterior.toISOString().slice(0, 10) };
}

app.get("/api/relatorios/materiais-clientes", (req, res) => {
  try {
    const dataInicio = String(req.query.startDate || "");
    const dataFim = String(req.query.endDate || "");
    const clienteId = String(req.query.clienteId || "").trim();
    const produtoId = String(req.query.produtoId || "").trim();
    const unidade = String(req.query.unidade || "").trim();
    const ordenacao = String(req.query.ordenacao || "quantidade_desc");
    const orderBy = ORDENACOES_CONSUMO_MATERIAIS[ordenacao] || ORDENACOES_CONSUMO_MATERIAIS.quantidade_desc;
    const exportar = String(req.query.exportar || "") === "1";

    if ((dataInicio && !ehDataIsoValida(dataInicio)) || (dataFim && !ehDataIsoValida(dataFim)) || (dataInicio && dataFim && dataInicio > dataFim)) {
      throw erroHttp("Informe um período válido para analisar o consumo de materiais.", 400);
    }

    const filtrosFixos = [
      "v.deletedAt IS NULL",
      "v.status <> 'cancelada'",
    ];
    const parametrosFixos: any[] = [];
    if (clienteId) { filtrosFixos.push("v.clienteId = ?"); parametrosFixos.push(clienteId); }
    if (produtoId) { filtrosFixos.push("iv.produtoId = ?"); parametrosFixos.push(produtoId); }
    if (unidade) { filtrosFixos.push("LOWER(iv.unidade) = LOWER(?)"); parametrosFixos.push(unidade); }

    const filtrosPeriodo = [...filtrosFixos];
    const parametrosPeriodo = [...parametrosFixos];
    if (dataInicio) { filtrosPeriodo.push("v.data >= ?"); parametrosPeriodo.push(dataInicio); }
    if (dataFim) { filtrosPeriodo.push("v.data <= ?"); parametrosPeriodo.push(dataFim); }

    const montarCte = (filtros: string[]) => `
      WITH devolucoes AS (
        SELECT itemVendaId, SUM(quantidade) AS quantidade
        FROM itens_devolucao
        GROUP BY itemVendaId
      ), itens_liquidos AS (
        SELECT
          v.id AS vendaId,
          v.data,
          c.id AS clienteId,
          printf('%04d', c.rowid) AS clienteCodigo,
          c.nome AS clienteNome,
          p.id AS produtoId,
          COALESCE(p.codigo, '') AS produtoCodigo,
          COALESCE(NULLIF(p.nome, ''), iv.descricao) AS produtoNome,
          iv.unidade,
          (iv.quantidade - COALESCE(dev.quantidade, 0)) AS quantidadeLiquida,
          (
            ${valorItemRelatorioSql}
          ) * ((iv.quantidade - COALESCE(dev.quantidade, 0)) / NULLIF(iv.quantidade, 0)) AS valorLiquido,
          COALESCE(
            fv.nome,
            (SELECT fr.nome
             FROM fornecedores fr
             WHERE fr.referencia = iv.fornecedorReferencia
             ORDER BY CASE WHEN fr.deletedAt IS NULL THEN 0 ELSE 1 END, fr.createdAt DESC
             LIMIT 1),
            (SELECT CASE WHEN COUNT(*) = 1 THEN MAX(fu.nome) END
             FROM fornecedor_produtos fpu
             JOIN fornecedores fu ON fu.id = fpu.fornecedorId
             WHERE fpu.produtoId = iv.produtoId
               AND fpu.ativo = 1 AND fu.ativo = 1 AND fu.deletedAt IS NULL)
          ) AS fornecedorNome
        FROM itens_venda iv
        JOIN vendas v ON v.id = iv.vendaId
        JOIN clientes c ON c.id = v.clienteId
        JOIN produtos p ON p.id = iv.produtoId
        LEFT JOIN fornecedores fv ON fv.id = iv.fornecedorId
        LEFT JOIN devolucoes dev ON dev.itemVendaId = iv.id
        WHERE ${filtros.join(" AND ")}
          AND ABS(iv.quantidade - COALESCE(dev.quantidade, 0)) > 0.005
      )`;

    const ctePeriodo = montarCte(filtrosPeriodo);
    const agrupamento = `
      SELECT
        clienteId, clienteCodigo, clienteNome,
        produtoId, produtoCodigo, produtoNome, unidade,
        ROUND(SUM(quantidadeLiquida), 3) AS totalQuantidade,
        COUNT(DISTINCT vendaId) AS totalVendas,
        ROUND(SUM(valorLiquido), 2) AS totalValor,
        MIN(data) AS primeiraCompra,
        MAX(data) AS ultimaCompra,
        CASE COUNT(DISTINCT fornecedorNome)
          WHEN 0 THEN NULL
          WHEN 1 THEN MAX(fornecedorNome)
          ELSE 'Múltiplos'
        END AS fornecedorNome,
        COUNT(DISTINCT fornecedorNome) AS quantidadeFornecedores
      FROM itens_liquidos
      GROUP BY clienteId, clienteCodigo, clienteNome, produtoId, produtoCodigo, produtoNome, unidade`;

    const totalItems = Number(queryOne<{ total: number }>(
      `${ctePeriodo} SELECT COUNT(*) AS total FROM (${agrupamento}) grupos`,
      parametrosPeriodo
    )?.total || 0);
    const tamanhoSolicitado = Math.floor(Number(req.query.pageSize));
    const pageSize = Number.isFinite(tamanhoSolicitado) ? Math.max(10, Math.min(100, tamanhoSolicitado)) : 30;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const paginaSolicitada = Math.floor(Number(req.query.page));
    const page = Number.isFinite(paginaSolicitada) ? Math.min(totalPages, Math.max(1, paginaSolicitada)) : 1;
    const limiteSql = exportar ? "" : "LIMIT ? OFFSET ?";
    const parametrosItens = exportar ? parametrosPeriodo : [...parametrosPeriodo, pageSize, (page - 1) * pageSize];
    const items = queryAll<any>(
      `${ctePeriodo} ${agrupamento} ORDER BY ${orderBy} ${limiteSql}`,
      parametrosItens
    ).map((item) => ({
      ...item,
      totalQuantidade: Number(item.totalQuantidade || 0),
      totalVendas: Number(item.totalVendas || 0),
      totalValor: Number(item.totalValor || 0),
      quantidadeFornecedores: Number(item.quantidadeFornecedores || 0),
      mediaPorVenda: Number(item.totalVendas) > 0 ? Number(item.totalQuantidade) / Number(item.totalVendas) : 0,
    }));

    const resumoBase = queryOne<any>(
      `${ctePeriodo}
       SELECT COUNT(DISTINCT produtoId) AS materiaisDistintos,
              COUNT(DISTINCT clienteId) AS clientesCompradores,
              COUNT(DISTINCT vendaId) AS totalVendas,
              ROUND(COALESCE(SUM(valorLiquido), 0), 2) AS totalValor,
              MIN(data) AS primeiraCompra,
              MAX(data) AS ultimaCompra
       FROM itens_liquidos`,
      parametrosPeriodo
    ) || {};
    const totaisPorUnidade = queryAll<any>(
      `${ctePeriodo}
       SELECT unidade, ROUND(SUM(quantidadeLiquida), 3) AS totalQuantidade,
              COUNT(DISTINCT produtoId) AS materiaisDistintos,
              COUNT(DISTINCT clienteId) AS clientesCompradores
       FROM itens_liquidos
       GROUP BY unidade
       ORDER BY LOWER(unidade) ASC`,
      parametrosPeriodo
    ).map((item) => ({ ...item, totalQuantidade: Number(item.totalQuantidade || 0), materiaisDistintos: Number(item.materiaisDistintos || 0), clientesCompradores: Number(item.clientesCompradores || 0) }));
    const lideresMateriais = queryAll<any>(
      `${ctePeriodo}
       SELECT unidade, produtoId, produtoCodigo, produtoNome, totalQuantidade
       FROM (
         SELECT unidade, produtoId, produtoCodigo, produtoNome,
                ROUND(SUM(quantidadeLiquida), 3) AS totalQuantidade,
                ROW_NUMBER() OVER (PARTITION BY LOWER(unidade) ORDER BY SUM(quantidadeLiquida) DESC, produtoNome COLLATE NOCASE ASC) AS posicao
         FROM itens_liquidos
         GROUP BY unidade, produtoId, produtoCodigo, produtoNome
       ) ranking
       WHERE posicao = 1
       ORDER BY LOWER(unidade) ASC`,
      parametrosPeriodo
    ).map((item) => ({ ...item, totalQuantidade: Number(item.totalQuantidade || 0) }));
    const lideresClientes = queryAll<any>(
      `${ctePeriodo}
       SELECT unidade, clienteId, clienteCodigo, clienteNome, totalQuantidade
       FROM (
         SELECT unidade, clienteId, clienteCodigo, clienteNome,
                ROUND(SUM(quantidadeLiquida), 3) AS totalQuantidade,
                ROW_NUMBER() OVER (PARTITION BY LOWER(unidade) ORDER BY SUM(quantidadeLiquida) DESC, clienteNome COLLATE NOCASE ASC) AS posicao
         FROM itens_liquidos
         GROUP BY unidade, clienteId, clienteCodigo, clienteNome
       ) ranking
       WHERE posicao = 1
       ORDER BY LOWER(unidade) ASC`,
      parametrosPeriodo
    ).map((item) => ({ ...item, totalQuantidade: Number(item.totalQuantidade || 0) }));

    let valorPeriodoAnterior = 0;
    const anterior = periodoAnterior(dataInicio, dataFim);
    if (anterior) {
      const filtrosAnteriores = [...filtrosFixos, "v.data >= ?", "v.data <= ?"];
      const parametrosAnteriores = [...parametrosFixos, anterior.inicio, anterior.fim];
      valorPeriodoAnterior = Number(queryOne<{ total: number }>(
        `${montarCte(filtrosAnteriores)} SELECT ROUND(COALESCE(SUM(valorLiquido), 0), 2) AS total FROM itens_liquidos`,
        parametrosAnteriores
      )?.total || 0);
    }
    const totalValor = Number(resumoBase.totalValor || 0);
    const variacaoValorPercentual = valorPeriodoAnterior > 0
      ? ((totalValor - valorPeriodoAnterior) / valorPeriodoAnterior) * 100
      : null;

    res.json({
      items,
      page,
      pageSize,
      totalItems,
      totalPages,
      resumo: {
        materiaisDistintos: Number(resumoBase.materiaisDistintos || 0),
        clientesCompradores: Number(resumoBase.clientesCompradores || 0),
        totalVendas: Number(resumoBase.totalVendas || 0),
        totalValor,
        primeiraCompra: resumoBase.primeiraCompra || null,
        ultimaCompra: resumoBase.ultimaCompra || null,
        valorPeriodoAnterior,
        variacaoValorPercentual,
        periodoAnterior: anterior,
        totaisPorUnidade,
        lideresMateriais,
        lideresClientes,
      },
    });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});

app.get("/api/relatorios/vales-cliente", (req, res) => {
  try {
    executarProgramacaoFinanceira();
    const clienteId = String(req.query.clienteId || "");
    if (!clienteId) return res.status(400).json({ error: "Selecione o cliente para ver o relatório de vales." });
    const data = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : undefined;
    const relatorio = relatorioValesCliente(clienteId, data(req.query.startDate), data(req.query.endDate), dataHojeLocal());
    if (!relatorio) return res.status(404).json({ error: "Cliente não encontrado." });
    res.json(relatorio);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/relatorios", (req, res) => {
  try {
    executarProgramacaoFinanceira();
    const {
      startDate, endDate, clienteId, produtoId, fornecedorId, formaPagamento,
      statusVenda, valeStatus, vencimentoInicio, vencimentoFim
    } = req.query;

    let filters = ["v.deletedAt IS NULL", "v.status <> 'cancelada'", "COALESCE(v.contabilizaReceita, 1) = 1"];
    let params: any[] = [];

    if (startDate) {
      filters.push("v.data >= ?");
      params.push(startDate);
    }
    if (endDate) {
      filters.push("v.data <= ?");
      params.push(endDate);
    }
    if (clienteId) {
      filters.push("v.clienteId = ?");
      params.push(clienteId);
    }


    const whereClause = filters.length > 0 ? "WHERE " + filters.join(" AND ") : "";

    const posicoes = anexarFinanceiroVales(queryAll<any>("SELECT * FROM vendas WHERE deletedAt IS NULL AND status <> 'cancelada'"));
    const posicaoPorId = new Map(posicoes.map(v => [v.id,v.financeiro]));
    const posicaoRelatorio = (v: any) => {
      const financeiro = posicaoPorId.get(v.id);
      return financeiro ? {...v, financeiro, valorPago: financeiro.presumido, saldoRestante: financeiro.restantePresumido,
        status: financeiro.restantePresumido > 0.005 ? "pendente" : "paga"} : v;
    };

    // A. VENDAS POR PERÍODO / CLIENTE
    const vendas = queryAll<any>(
      `SELECT v.*, c.nome as clienteNome, printf('%04d', c.rowid) as clienteCodigo,
              ${valorDevolvidoEmBonusSql("v")} AS creditoBonusIntegral
       FROM vendas v
       JOIN clientes c ON v.clienteId = c.id
       ${whereClause}
       ORDER BY v.data DESC, v.numeroSequencial DESC`,
      params
    ).map((venda) => ({
      ...venda,
      totalFinanceiroVale: venda.totalLiquido,
      totalLiquido: Math.round((Number(venda.totalLiquido) - Number(venda.creditoBonusIntegral)) * 100) / 100
    }));

    // B. ITENS VENDIDOS (com detalhamento de metros, lucro, custo)
    const quantidadeDevolvidaSql = "COALESCE((SELECT SUM(idv.quantidade) FROM itens_devolucao idv WHERE idv.itemVendaId = iv.id), 0)";
    let itemFilters = [
      "v.deletedAt IS NULL",
      "v.status <> 'cancelada'",
      `ABS(iv.quantidade - ${quantidadeDevolvidaSql}) > 0.005`
    ];
    let itemParams: any[] = [];
    if (startDate) { itemFilters.push("v.data >= ?"); itemParams.push(startDate); }
    if (endDate) { itemFilters.push("v.data <= ?"); itemParams.push(endDate); }
    if (clienteId) { itemFilters.push("v.clienteId = ?"); itemParams.push(clienteId); }
    if (produtoId) { itemFilters.push("iv.produtoId = ?"); itemParams.push(produtoId); }

    const itemWhere = "WHERE " + itemFilters.join(" AND ");
    const itensVendidos = queryAll<any>(
      `SELECT
         iv.*,
         p.custoPadrao AS custoAtualProduto,
         p.codigo AS produtoCodigo,
         p.nome AS produtoNome,
         v.data,
         v.clienteId,
         v.numeroSequencial,
         v.subtotal AS vendaSubtotal,
         v.desconto AS descontoVenda,
         c.nome as clienteNome,
         ${quantidadeDevolvidaSql} AS quantidadeDevolvida,
         (
           ${valorItemRelatorioSql}
         ) AS valorVendaLiquido,
         COALESCE(
           fv.nome,
           (SELECT fr.nome
            FROM fornecedores fr
            WHERE fr.referencia = iv.fornecedorReferencia
            ORDER BY CASE WHEN fr.deletedAt IS NULL THEN 0 ELSE 1 END, fr.createdAt DESC
            LIMIT 1),
           (SELECT CASE WHEN COUNT(*) = 1 THEN MAX(fu.nome) END
            FROM fornecedor_produtos fpu
            JOIN fornecedores fu ON fu.id = fpu.fornecedorId
             WHERE fpu.produtoId = iv.produtoId
               AND fpu.ativo = 1 AND fu.ativo = 1 AND fu.deletedAt IS NULL)
          ) AS fornecedorNome
       FROM itens_venda iv
       JOIN vendas v ON iv.vendaId = v.id
       JOIN clientes c ON v.clienteId = c.id
       JOIN produtos p ON p.id = iv.produtoId
       LEFT JOIN fornecedores fv ON fv.id = iv.fornecedorId
       ${itemWhere}
       ORDER BY v.data DESC`,
      itemParams
    ).map((item) => {
      const quantidadeOriginal = Number(item.quantidade || 0);
      const quantidade = quantidadeOriginal < 0 ? quantidadeOriginal : Math.max(0, quantidadeOriginal - Number(item.quantidadeDevolvida || 0));
      const proporcao = quantidadeOriginal !== 0 ? quantidade / quantidadeOriginal : 0;
      const custoUnitario = Number(item.custoUnitario) > 0
        ? Number(item.custoUnitario)
        : Number(item.custoAtualProduto || 0);
      const custoTotal = custoUnitario * quantidade;
      const valorVendaLiquido = Number(item.valorVendaLiquido ?? item.total ?? 0) * proporcao;
      return {
        ...item,
        quantidade,
        total: Number(item.total || 0) * proporcao,
        valorVendaLiquido,
        custoUnitario,
        custoTotal,
        lucroBruto: valorVendaLiquido - custoTotal
      };
    });

    // O topo do relatório individual usa o histórico completo do cliente.
    // A consulta é agregada no SQLite e devolve somente uma linha, evitando
    // carregar vendas antigas no navegador apenas para calcular totalizadores.
    const clienteResumoGeral = clienteId ? queryOne<any>(
      `SELECT
         COUNT(DISTINCT v.id) AS totalVendas,
         COUNT(iv.id) AS totalItensVenda,
         COALESCE(SUM(CASE WHEN LOWER(iv.unidade) LIKE '%metro%' THEN
           iv.quantidade - COALESCE(dev.quantidade, 0) ELSE 0 END), 0) AS quantidadeMetros,
         COALESCE(SUM(CASE WHEN LOWER(iv.unidade) NOT LIKE '%metro%' THEN
           iv.quantidade - COALESCE(dev.quantidade, 0) ELSE 0 END), 0) AS quantidadeUnidades,
         COALESCE((
           SELECT SUM(vg.totalLiquido - ${valorDevolvidoEmBonusSql("vg")})
           FROM vendas vg
           WHERE vg.clienteId = ?
             AND vg.deletedAt IS NULL
             AND vg.status <> 'cancelada'
             AND COALESCE(vg.contabilizaReceita, 1) = 1
         ), 0) AS valorLiquido,
         COALESCE(SUM(
           CASE WHEN iv.custoUnitario > 0
             THEN iv.custoUnitario * (iv.quantidade - COALESCE(dev.quantidade, 0))
             ELSE COALESCE(p.custoPadrao, 0) * (iv.quantidade - COALESCE(dev.quantidade, 0))
           END
         ), 0) AS custoTotal
       FROM itens_venda iv
       JOIN vendas v ON v.id = iv.vendaId
       JOIN produtos p ON p.id = iv.produtoId
       LEFT JOIN (
         SELECT itemVendaId, SUM(quantidade) AS quantidade
         FROM itens_devolucao
         GROUP BY itemVendaId
       ) dev ON dev.itemVendaId = iv.id
       WHERE v.clienteId = ?
         AND v.deletedAt IS NULL
         AND v.status <> 'cancelada'
         AND ABS(iv.quantidade - COALESCE(dev.quantidade, 0)) > 0.005`,
      [clienteId, clienteId]
    ) : null;

    // C. PAGAMENTOS RECEBIDOS
    let pagFilters = ["p.deletedAt IS NULL"];
    let pagParams: any[] = [];
    if (startDate) { pagFilters.push("p.data >= ?"); pagParams.push(startDate); }
    if (endDate) { pagFilters.push("p.data <= ?"); pagParams.push(endDate); }
    if (clienteId) { pagFilters.push("p.clienteId = ?"); pagParams.push(clienteId); }
    if (formaPagamento) { pagFilters.push("p.formaPagamento = ?"); pagParams.push(formaPagamento); }

    const pagWhere = "WHERE " + pagFilters.join(" AND ");
    const pagamentos = queryAll<any>(
      `SELECT p.*, c.nome as clienteNome, v.numeroSequencial as vendaSequencial
       FROM (${pagamentosConfirmadosSql}) p
       JOIN clientes c ON p.clienteId = c.id
       LEFT JOIN vendas v ON p.vendaId = v.id
       ${pagWhere}
       ORDER BY p.data DESC`,
      pagParams
    );

    const rankingProdutos = queryAll<any>(
      `SELECT 
         iv.produtoId, 
         iv.descricao,
         iv.unidade,
         COALESCE(SUM(iv.quantidade - ${quantidadeDevolvidaSql}), 0) as totalQuantidade,
         COALESCE(SUM(
           (${valorItemRelatorioSql})
           * ((iv.quantidade - ${quantidadeDevolvidaSql}) / NULLIF(iv.quantidade, 0))
         ), 0) as totalValor,
         COALESCE(SUM(
           CASE WHEN iv.custoUnitario > 0
             THEN iv.custoUnitario * (iv.quantidade - ${quantidadeDevolvidaSql})
             ELSE (iv.quantidade - ${quantidadeDevolvidaSql}) * COALESCE(p.custoPadrao, 0)
           END
         ), 0) as totalCusto,
         COALESCE(SUM(
           (${valorItemRelatorioSql})
           * ((iv.quantidade - ${quantidadeDevolvidaSql}) / NULLIF(iv.quantidade, 0))
           - CASE WHEN iv.custoUnitario > 0
               THEN iv.custoUnitario * (iv.quantidade - ${quantidadeDevolvidaSql})
               ELSE (iv.quantidade - ${quantidadeDevolvidaSql}) * COALESCE(p.custoPadrao, 0)
             END
         ), 0) as totalLucro,
         COUNT(DISTINCT iv.vendaId) as totalVendas
       FROM itens_venda iv
       JOIN vendas v ON iv.vendaId = v.id
       JOIN produtos p ON p.id = iv.produtoId
       ${itemWhere}
       GROUP BY iv.produtoId, iv.descricao, iv.unidade
       ORDER BY totalLucro DESC`,
      itemParams
    );

    const rankingClientes = queryAll<any>(
      `SELECT 
         v.clienteId, 
         c.nome as clienteNome,
         c.telefone as clienteTelefone,
         COUNT(v.id) as totalVendas,
         COALESCE(SUM(v.totalLiquido - ${valorDevolvidoEmBonusSql("v")}), 0) as totalComprado,
         COALESCE(SUM(v.saldoRestante), 0) as saldoDevedor
       FROM vendas v
       JOIN clientes c ON v.clienteId = c.id
       ${whereClause}
       GROUP BY v.clienteId, c.nome, c.telefone
       ORDER BY totalComprado DESC`,
      params
    );

    const hoje = dataHojeLocal();
    const vencidas = posicoes.filter(v => v.financeiro.restantePresumido > 0.005 && v.vencimento && v.vencimento < hoje);
    const carteiraVencida = { quantidade: vencidas.length, total: 0, ate7Dias: 0, de8a30Dias: 0, mais30Dias: 0 };
    for (const v of vencidas) {
      const dias = Math.round((Date.parse(hoje+"T12:00:00Z")-Date.parse(v.vencimento+"T12:00:00Z"))/86400000);
      carteiraVencida.total += v.financeiro.restantePresumido;
      carteiraVencida[dias <= 7 ? "ate7Dias" : dias <= 30 ? "de8a30Dias" : "mais30Dias"] += v.financeiro.restantePresumido;
    }

    // D. CLIENTES: movimento dentro do período e posição financeira atual.
    const clientesResumo = queryAll<any>(
      `SELECT
         c.id as clienteId,
         printf('%04d', c.rowid) as clienteCodigo,
         c.nome as clienteNome,
         c.telefone as clienteTelefone,
         COUNT(DISTINCT v.id) as totalVendas,
         COALESCE(SUM(v.totalLiquido - ${valorDevolvidoEmBonusSql("v")}), 0) as totalComprado,
         COALESCE(MAX(v.data), '') as ultimaCompra,
         COALESCE((
           SELECT SUM(p.valor) FROM (${pagamentosConfirmadosSql}) p
           WHERE p.clienteId = c.id AND p.deletedAt IS NULL
             ${startDate ? "AND p.data >= ?" : ""}
             ${endDate ? "AND p.data <= ?" : ""}
         ), 0) as totalRecebido,
         COALESCE((
           SELECT SUM(vp.saldoRestante) FROM vendas vp
           WHERE vp.clienteId = c.id AND vp.status = 'pendente' AND vp.deletedAt IS NULL
         ), 0) as saldoDevedor,
         COALESCE((
           SELECT SUM(CASE WHEN bm.tipo = 'credito' THEN bm.valor ELSE -bm.valor END)
           FROM cliente_bonus_movimentos bm
           WHERE bm.clienteId = c.id AND bm.deletedAt IS NULL
         ), 0) as saldoBonus
       FROM clientes c
       LEFT JOIN vendas v ON v.clienteId = c.id AND v.deletedAt IS NULL AND v.status <> 'cancelada' AND COALESCE(v.contabilizaReceita, 1) = 1
         ${startDate ? "AND v.data >= ?" : ""}
         ${endDate ? "AND v.data <= ?" : ""}
       WHERE c.deletedAt IS NULL ${clienteId ? "AND c.id = ?" : ""}
       GROUP BY c.id, c.nome, c.telefone
       ORDER BY totalComprado DESC, c.nome ASC`,
      [
        ...(startDate ? [startDate] : []),
        ...(endDate ? [endDate] : []),
        ...(startDate ? [startDate] : []),
        ...(endDate ? [endDate] : []),
        ...(clienteId ? [clienteId] : [])
      ]
    );

    // E. FORNECEDORES: uma linha por item comprado; o frontend consolida
    // compras sem duplicar o valor total quando há vários materiais.
    const compraFornecedorFilters = ["c.deletedAt IS NULL"];
    const compraFornecedorParams: any[] = [];
    if (startDate) { compraFornecedorFilters.push("c.data >= ?"); compraFornecedorParams.push(startDate); }
    if (endDate) { compraFornecedorFilters.push("c.data <= ?"); compraFornecedorParams.push(endDate); }
    if (fornecedorId) { compraFornecedorFilters.push("c.fornecedorId = ?"); compraFornecedorParams.push(fornecedorId); }
    if (produtoId) { compraFornecedorFilters.push("ic.produtoId = ?"); compraFornecedorParams.push(produtoId); }
    const comprasFornecedores = queryAll<any>(
      `SELECT
         c.id as compraId, c.data, c.total as totalCompra, c.desconto,
         f.id as fornecedorId, f.nome as fornecedorNome, f.telefone as fornecedorTelefone,
         ic.produtoId, p.nome as produtoNome, ic.quantidade, ic.unidade,
         ic.custoUnitario, ic.total as totalItem
       FROM compras c
       JOIN fornecedores f ON f.id = c.fornecedorId
       JOIN itens_compra ic ON ic.compraId = c.id
       JOIN produtos p ON p.id = ic.produtoId
       WHERE ${compraFornecedorFilters.join(" AND ")}
       ORDER BY c.data DESC, c.createdAt DESC, f.nome ASC`,
      compraFornecedorParams
    );

    // F. VALES: vendas a prazo identificadas pelo vencimento, com filtros
    // próprios de emissão, vencimento e situação atual.
    const valeFilters = ["v.deletedAt IS NULL", "v.status <> 'cancelada'", "v.vencimento IS NOT NULL"];
    const valeParams: any[] = [];
    if (startDate) { valeFilters.push("v.data >= ?"); valeParams.push(startDate); }
    if (endDate) { valeFilters.push("v.data <= ?"); valeParams.push(endDate); }
    if (clienteId) { valeFilters.push("v.clienteId = ?"); valeParams.push(clienteId); }
    if (vencimentoInicio) { valeFilters.push("v.vencimento >= ?"); valeParams.push(vencimentoInicio); }
    if (vencimentoFim) { valeFilters.push("v.vencimento <= ?"); valeParams.push(vencimentoFim); }
    let vales = queryAll<any>(
      `SELECT
         v.*, c.nome as clienteNome, c.telefone as clienteTelefone,
         c.endereco as clienteEndereco, c.documento as clienteDocumento,
         COALESCE(
           (SELECT p.formaPagamento FROM (${pagamentosConfirmadosSql}) p WHERE p.vendaId = v.id AND p.deletedAt IS NULL ORDER BY p.createdAt ASC LIMIT 1),
           CASE WHEN v.saldoRestante > 0 THEN 'vale' ELSE NULL END
         ) as formaPagamento,
         CASE WHEN v.status = 'pendente' AND v.vencimento < ?
           THEN CAST(julianday(?) - julianday(v.vencimento) AS INTEGER) ELSE 0 END as diasAtraso
       FROM vendas v
       JOIN clientes c ON c.id = v.clienteId
       WHERE ${valeFilters.join(" AND ")}
       ORDER BY CASE WHEN v.status = 'pendente' THEN 0 ELSE 1 END,
                v.vencimento ASC, v.numeroSequencial DESC`,
      [hoje, hoje, ...valeParams]
    );
    carregarDetalhesVendasEmLote(vales);
    vales = vales.map(posicaoRelatorio).map(v => ({...v,diasAtraso: v.saldoRestante > 0.005 && v.vencimento < hoje
      ? Math.floor((Date.parse(hoje+"T12:00:00Z")-Date.parse(v.vencimento+"T12:00:00Z"))/86400000) : 0})).filter(v =>
      valeStatus === "abertos" ? v.saldoRestante > 0.005 : valeStatus === "quitados" ? v.saldoRestante <= 0.005
      : valeStatus === "vencidos" ? v.diasAtraso > 0 : valeStatus === "a_vencer" ? v.saldoRestante > 0.005 && v.vencimento >= hoje : true);
    for (const cliente of clientesResumo) cliente.saldoDevedor = posicoes.filter(v=>v.clienteId===cliente.clienteId).reduce((s,v)=>s+v.financeiro.restantePresumido,0);
    for (const cliente of rankingClientes) cliente.saldoDevedor = posicoes.filter(v=>v.clienteId===cliente.clienteId).reduce((s,v)=>s+v.financeiro.restantePresumido,0);

    res.json({
      vendas: vendas.map(posicaoRelatorio).filter(v => !statusVenda || v.status === statusVenda),
      itensVendidos,
      clienteResumoGeral,
      pagamentos,
      carteiraVencida,
      clientesResumo,
      comprasFornecedores,
      vales,
      rankings: {
        produtos: rankingProdutos,
        clientes: rankingClientes
      }
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});


// 10. BACKUP E RESTAURAÇÃO
app.get("/api/backups/status", (_req, res) => {
  try { res.json(backupStatus()); } catch (error: any) { res.status(500).json({ error: error.message }); }
});
app.post("/api/backups/selecionar-pasta", async (req, res) => {
  if (!origemEhServidor(req)) return res.status(403).json({ error: "Selecione a pasta usando o navegador neste computador servidor." });
  try { res.json({ folder: await folderPicker.selectFolder(process.cwd(), IS_PRODUCTION) }); }
  catch (error: any) { res.status(400).json({ error: error.message }); }
});
app.get("/api/backups/config", (req, res) => {
  try { res.json({ ...getBackupSettings(), nativePickerAvailable: origemEhServidor(req) }); }
  catch (error: any) { res.status(400).json({ error: error.message }); }
});
app.put("/api/backups/config", (req, res) => {
  if (backupBusy || restoringBackup) return res.status(409).json({ error: "Aguarde o backup atual." });
  try {
    const folder = typeof req.body.folder === "string" ? req.body.folder.trim() : "";
    const time = req.body.time;
    if (folder) validateBackupFolder(folder);
    if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Horario invalido.");
    // Require an existing folder so a disconnected disk cannot silently redirect backups.
    if (folder) {
      if (!fs.statSync(folder).isDirectory()) throw new Error("O destino deve ser uma pasta existente.");
      backupReplication.checkFolderPermissions(folder, true);
    }
    backupReplication.checkFolderPermissions(backupDirectory(), true);
    const previousSettings = getBackupSettings();
    runInTransaction(() => {
      for (const [key, value] of [["backup_pasta", folder ? path.resolve(folder) : ""], ["backup_horario", time]]) {
        execute("INSERT INTO configuracoes (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor", [key, value]);
      }
    });
    const previous = getBackupState();
    saveBackupState({ ...previous, nextRetry: 0,
      cloud: previousSettings.folder === folder ? { ...previous.cloud, nextRetry: 0 } : {} });
    res.json(getBackupSettings());
    void runAutoBackup();
  } catch (error: any) { res.status(400).json({ error: error.message }); }
});

app.get("/api/backups", (req, res) => {
  try {
    fs.mkdirSync(backupDirectory(), { recursive: true });
    const directories = [backupDirectory()];
    try { const cloud = cloudBackupDirectory(); if (cloud) directories.push(cloud); } catch { /* Local recovery remains available offline. */ }
    const files = new Map<string, string>();
    for (const directory of directories) {
      try { for (const file of fs.readdirSync(directory)) if (!files.has(file)) files.set(file, directory); }
      catch (error) { if (directory === backupDirectory()) throw error; }
    }
    const backups = [...files.keys()]
      .filter((file) => {
        const info = backupFiles.backupInfo(file);
        return info && info.type !== "update" && info.mode === (isMockModeEnabled() ? "mock" : "live");
      })
      .map((file) => {
        const directory = files.get(file)!;
        const filePath = backupFiles.safeBackupPath(directory, file);
        const stat = fs.statSync(filePath);
        return {
          filename: file,
          location: directory === backupDirectory() ? "local" : "drive",
          size: stat.size,
          createdAt: stat.mtime
        };
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    res.json(backups);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/backups", async (req, res) => {
  try {
    const filename = await createBackupFile("manual");
    res.json({ success: true, message: "Backup local criado com sucesso!", filename, cloud: backupStatus().cloud });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/backups/restaurar", async (req, res) => {
  if (backupBusy || restoringBackup) return res.status(409).json({ error: "Aguarde a operacao de backup atual." });
  let closed = false;
  let staged = "";
  try {
    const { filename } = req.body;
    const info = backupFiles.backupInfo(typeof filename === "string" ? filename : "");
    if (!info || info.mode !== (isMockModeEnabled() ? "mock" : "live")) {
      return res.status(400).json({ error: "Backup de outro ambiente ou legado. Solicite revisao tecnica para restaurar arquivos antigos." });
    }
    const source = backupSource(filename);
    backupFiles.checkDatabase(source);
    // Keep a recovery copy before replacing the active database.
    restoringBackup = true;
    await backupFiles.createSnapshot(db, backupDirectory(), "manual", isMockModeEnabled() ? "mock" : "live");
    const target = getActiveDbFile();
    staged = `${target}.restore-tmp`;
    fs.copyFileSync(source, staged);
    backupFiles.configureRecoveryDestination(staged, getBackupSettings().folder, getBackupSettings().time);
    backupFiles.checkDatabase(staged);
    db.pragma("wal_checkpoint(TRUNCATE)");
    db.close();
    closed = true;
    for (const suffix of ["-wal", "-shm"]) {
      if (fs.existsSync(target + suffix)) fs.unlinkSync(target + suffix);
    }
    fs.renameSync(staged, target);
    res.json({ success: true, message: "Backup restaurado. O servico sera reiniciado; sem servico instalado, inicie o sistema novamente." });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  } finally {
    if (staged && fs.existsSync(staged)) fs.unlinkSync(staged);
    if (closed) setTimeout(() => process.exit(1), 500);
    else restoringBackup = false;
  }
});

app.delete("/api/backups/:filename", (req, res) => {
  if (backupBusy || restoringBackup) return res.status(409).json({ error: "Aguarde a operacao de backup atual." });
  try {
    const filename = req.params.filename;
    backupSource(filename); // Validate before deleting either copy.
    const cloud = cloudBackupDirectory();
    for (const directory of [backupDirectory(), ...(cloud ? [cloud] : [])]) {
      if (fs.existsSync(path.join(directory, path.basename(filename)))) fs.unlinkSync(backupFiles.safeBackupPath(directory, filename));
    }
    res.json({ success: true, message: "Backup excluido." });
  } catch (error: any) { res.status(400).json({ error: error.message }); }
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Rota da API não encontrada. Atualize o sistema e tente novamente." });
});

// --- VITE DEV / PRODUCTION HANDLERS ---
async function startServer() {
  if (!IS_PRODUCTION) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Start listening
  app.listen(PORT, "0.0.0.0", () => {
    // Processo separado: só reconecta sozinho se já houver um celular pareado.
    whatsapp.iniciar();
    async function ciclo() {
      let proximo = 60000;
      try {
        if (await executarAutomacao()) proximo = 1000;
      } catch {
        console.error("Falha no ciclo da automação de cobrança.");
      }
      setTimeout(ciclo, proximo).unref();
    }
    void ciclo();
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
