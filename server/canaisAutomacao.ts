import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import type { Canal } from "../src/lib/regrasAutomacao.js";
import { DATA_DIR } from "./db.js";
import { FalhaWhatsApp, whatsapp } from "./whatsapp.js";

// Fica na pasta de dados, fora do banco: os backups do banco não levam o token.
const ARQUIVO_TELEGRAM = path.join(DATA_DIR, "telegram-bot.json");
export const formatoTokenTelegram = /^\d{5,15}:[A-Za-z0-9_-]{30,80}$/;
type BotSalvo = { token: string; bot?: string };
function botSalvo(): BotSalvo | null {
  try {
    const dados = JSON.parse(fs.readFileSync(ARQUIVO_TELEGRAM, "utf8"));
    return typeof dados?.token === "string" && formatoTokenTelegram.test(dados.token) ? dados : null;
  } catch {
    return null;
  }
}
export function tokenTelegram() {
  return botSalvo()?.token || process.env.TELEGRAM_BOT_TOKEN || "";
}
export function origemTokenTelegram(): "tela" | "servidor" | null {
  return botSalvo() ? "tela" : process.env.TELEGRAM_BOT_TOKEN ? "servidor" : null;
}
export function nomeBotSalvo() {
  return botSalvo()?.bot;
}
export function gravarTokenTelegram(token: string, bot: string) {
  const temporario = ARQUIVO_TELEGRAM + ".tmp";
  fs.writeFileSync(temporario, JSON.stringify({ token, bot }), { mode: 0o600 });
  fs.renameSync(temporario, ARQUIVO_TELEGRAM);
}
export function removerTokenTelegram() {
  fs.rmSync(ARQUIVO_TELEGRAM, { force: true });
}
function urlTelegram(metodo: string, token = tokenTelegram()) {
  if (!token) throw new FalhaCanal("Cadastre o token do bot do Telegram em Configurações → Automação.");
  return "https://api.telegram.org/bot" + token + "/" + metodo;
}
/** Consulta o bot (getMe). Não envia nada. */
export async function identificarBot(token = tokenTelegram()) {
  const resposta = await chamada(urlTelegram("getMe", token), { method: "GET" }, false);
  const usuario = resposta?.result?.username;
  if (typeof usuario !== "string") throw new FalhaCanal("O Telegram não reconheceu o bot.");
  return usuario;
}
export interface MensagemRecebida {
  updateId: number;
  chatId: string;
  privado: boolean;
  texto: string;
  nome: string;
}
/** Lê as mensagens enviadas ao bot desde a última leitura confirmada. */
export async function lerMensagensBot(offset: number): Promise<MensagemRecebida[]> {
  const url = urlTelegram("getUpdates") + "?timeout=0&allowed_updates=%5B%22message%22%5D&offset=" + offset;
  const resposta = await chamada(url, { method: "GET" }, false);
  const lista = Array.isArray(resposta?.result) ? resposta.result : [];
  return lista.map((u: any) => ({
    updateId: Number(u.update_id),
    chatId: String(u.message?.chat?.id ?? ""),
    privado: u.message?.chat?.type === "private",
    texto: String(u.message?.text ?? ""),
    nome: [u.message?.from?.first_name, u.message?.from?.last_name].filter(Boolean).join(" ")
      + (u.message?.from?.username ? " (@" + u.message.from.username + ")" : ""),
  }));
}

export type Anexo = { nome: string; tipo: string; dados: Buffer };
export async function relatorioPdf(titulo: string, linhas: string[]): Promise<Anexo> {
  const doc = new PDFDocument({ size: "A4", margin: 48 });
  const partes: Buffer[] = [];
  const dados = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (parte) => partes.push(parte));
    doc.on("end", () => resolve(Buffer.concat(partes)));
    doc.on("error", reject);
  });
  doc.fontSize(17).text(titulo).moveDown();
  for (const linha of linhas) doc.fontSize(11).text(linha).moveDown(0.4);
  doc.end();
  return { nome: "pendencias.pdf", tipo: "application/pdf", dados: await dados };
}

export class FalhaCanal extends Error {
  constructor(
    mensagem: string,
    public incerta = false,
    /** A conexão nem chegou a abrir (sem internet, DNS fora): com certeza nada foi entregue. */
    public semConexao = false,
  ) {
    super(mensagem);
  }
}
// Erros de quando a conexão nem abriu: comuns logo após ligar o computador, antes da rede subir.
const ERROS_SEM_CONEXAO = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "UND_ERR_CONNECT_TIMEOUT",
]);
function codigoErro(e: unknown): string {
  const causa = (e as { cause?: { code?: string; cause?: { code?: string } } })?.cause;
  return causa?.code ?? causa?.cause?.code ?? "";
}
let telegramConfirmadoEm = 0;
/**
 * Confere se o Telegram responde antes de registrar um envio (getMe não envia nada).
 * Sem internet, o envio espera o próximo ciclo em vez de virar "conferir" e segurar o cliente o dia todo.
 */
export async function telegramNoAr(): Promise<string | undefined> {
  if (Date.now() - telegramConfirmadoEm < 60_000) return undefined;
  try {
    await chamada(urlTelegram("getMe"), { method: "GET", signal: AbortSignal.timeout(15000) }, false);
    telegramConfirmadoEm = Date.now();
    return undefined;
  } catch (e) {
    return e instanceof FalhaCanal ? e.message : "O Telegram não respondeu.";
  }
}

export async function enviarArquivo(canal: Canal, destino: string, legenda: string, arquivo: Anexo) {
  const foto = arquivo.tipo.startsWith("image/");
  if (canal === "telegram") {
    const form = new FormData();
    form.set("chat_id", destino);
    form.set("caption", legenda);
    form.set(
      foto ? "photo" : "document",
      new Blob([new Uint8Array(arquivo.dados)], { type: arquivo.tipo }),
      arquivo.nome,
    );
    await chamada(
      urlTelegram(foto ? "sendPhoto" : "sendDocument"),
      { method: "POST", body: form },
      true,
    );
    return;
  }
  // O canal "waha" manteve o nome por compatibilidade com as configurações salvas.
  try {
    await whatsapp.enviar(destino, legenda, arquivo);
  } catch (e) {
    if (e instanceof FalhaWhatsApp) throw new FalhaCanal(e.message, e.incerta);
    throw new FalhaCanal("Sem confirmação do WhatsApp.", true);
  }
}

// O Telegram aceita até 4096 caracteres por mensagem.
export function dividirMensagem(texto: string, limite = 4000) {
  const partes: string[] = [];
  let atual = "";
  const separador = "\n\n";
  for (const bloco of texto.split(separador)) {
    const candidato = atual ? atual + separador + bloco : bloco;
    if (candidato.length <= limite) { atual = candidato; continue; }
    if (atual) partes.push(atual);
    atual = bloco;
    while (atual.length > limite) { partes.push(atual.slice(0, limite)); atual = atual.slice(limite); }
  }
  if (atual) partes.push(atual);
  return partes;
}

export async function enviarTextoTelegram(destino: string, texto: string) {
  for (const parte of dividirMensagem(texto))
    await chamada(
      urlTelegram("sendMessage"),
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: destino, text: parte }) },
      true,
    );
}

async function chamada(url: string, opcoes: RequestInit, envio: boolean) {
  let resposta: Response;
  try {
    resposta = await fetch(url, { signal: AbortSignal.timeout(30000), ...opcoes });
  } catch (e) {
    if (ERROS_SEM_CONEXAO.has(codigoErro(e)))
      throw new FalhaCanal("Sem internet ou o Telegram está fora do ar. O envio será tentado de novo.", false, true);
    throw new FalhaCanal("Sem confirmação de conexão com o canal.", envio);
  }
  if (resposta.status === 401) throw new FalhaCanal("Token do bot do Telegram recusado. Confira o token.");
  if (resposta.status === 403 || resposta.status === 400)
    throw new FalhaCanal("O Telegram recusou o destino. O vendedor precisa abrir o bot e tocar em Iniciar.");
  if (!resposta.ok)
    throw new FalhaCanal("O canal respondeu HTTP " + resposta.status + ".", envio && resposta.status >= 500);
  try {
    return await resposta.json();
  } catch {
    throw new FalhaCanal("Resposta do canal ilegível.", envio);
  }
}
