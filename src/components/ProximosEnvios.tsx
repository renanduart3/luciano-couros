import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CalendarClock, Check, RotateCcw, Users } from "lucide-react";
import { handleResponse } from "../lib/api";
import { InfoTip } from "./InfoTip";
import { Cartao, Etiqueta, botaoPrimario, botaoSecundario, campoBase, rotulo } from "./automacaoUi";
import { ResponsaveisEmLote } from "./ResponsaveisEmLote";
import { descreverDiasSemana, type AgendaAutomacao, type Destinatario, type ProximoEnvio, type SituacaoEnvio, type SituacaoResponsaveis } from "../lib/regrasAutomacao";

const chamar = <T,>(rota: string, method = "GET", dados?: unknown) =>
  fetch("/api/automacao" + rota, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dados),
  }).then((r) => handleResponse<T>(r));

const dataCurta = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");
const horaDe = (iso: string) => (iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "");
const diaDe = (iso: string) => (iso ? new Date(iso).toLocaleDateString("sv-SE") : "");
const semana = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "");
function tituloDia(dia: string, hoje: string) {
  const diff = Math.round((Date.parse(dia) - Date.parse(hoje)) / 86400000);
  const base = `${semana(dia)} ${dataCurta(dia)}`;
  return diff === 0 ? `Hoje · ${base}` : diff === 1 ? `Amanhã · ${base}` : base;
}
const etiquetas: Record<SituacaoEnvio, { cor: "verde" | "ambar" | "vermelho" | "cinza" | "azul"; texto: string; ajuda?: string }> = {
  enviado: { cor: "verde", texto: "Enviado" },
  saindo: { cor: "azul", texto: "Saindo agora", ajuda: "Já passou do horário: sai no próximo ciclo, em até 1 minuto." },
  agendado: { cor: "cinza", texto: "Agendado" },
  conferir: { cor: "ambar", texto: "Conferir", ajuda: "Saiu sem confirmação. Confira no celular e use Últimas mensagens para confirmar ou liberar nova tentativa." },
  falhou: { cor: "vermelho", texto: "Falhou", ajuda: "O canal recusou o envio. Veja o motivo em Últimas mensagens e libere uma nova tentativa." },
  "aguardando canal": { cor: "ambar", texto: "Aguardando Telegram", ajuda: "O Telegram não respondeu (internet ou bot). O sistema tenta de novo a cada minuto e envia assim que voltar." },
  "sem destino": { cor: "vermelho", texto: "Sem Telegram", ajuda: "O responsável não tem Telegram vinculado. Convide-o no passo 2." },
  desligado: { cor: "cinza", texto: "Envio desligado", ajuda: "Ligue o envio automático no topo e salve." },
};

/** Campo pequeno para mudar a periodicidade de um cliente direto na lista. */
function Periodicidade({ item, aoSalvar }: { item: ProximoEnvio; aoSalvar: (valor: number | null) => Promise<void> }) {
  // Contato em dias fixos da semana: troca na ficha do cliente (ou no padrão geral).
  if (item.diasSemana?.length) return (
    <span className="text-xs text-slate-600" title="Dias da semana do contato. Mude na ficha do cliente ou no padrão geral.">
      às {descreverDiasSemana(item.diasSemana)}
    </span>
  );
  return <PeriodicidadeEditavel item={item} aoSalvar={aoSalvar} />;
}
function PeriodicidadeEditavel({ item, aoSalvar }: { item: ProximoEnvio; aoSalvar: (valor: number | null) => Promise<void> }) {
  const [valor, setValor] = useState(String(item.periodicidade));
  const [salvando, setSalvando] = useState(false);
  useEffect(() => setValor(String(item.periodicidade)), [item.periodicidade]);
  const numero = Number(valor);
  const mudou = valor !== String(item.periodicidade) && Number.isInteger(numero) && numero >= 1 && numero <= 365;
  const salvar = async (v: number | null) => {
    setSalvando(true);
    try { await aoSalvar(v); } finally { setSalvando(false); }
  };
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-600">
      a cada
      <input aria-label={"Periodicidade de " + item.cliente} type="number" min={1} max={365} disabled={salvando}
        className={campoBase + " w-14 px-2 py-1 text-xs"} value={valor}
        onChange={(e) => setValor(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && mudou) void salvar(numero); if (e.key === "Escape") setValor(String(item.periodicidade)); }} />
      {numero === 1 ? "dia" : "dias"}
      {mudou && (
        <button type="button" className="rounded-lg bg-emerald-600 p-1 text-white hover:bg-emerald-700" aria-label="Salvar periodicidade"
          disabled={salvando} onClick={() => void salvar(numero)}><Check size={12} /></button>
      )}
      {!mudou && item.periodicidadePropria && (
        <button type="button" title="Voltar ao padrão geral" aria-label={"Voltar " + item.cliente + " ao padrão geral"}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" disabled={salvando}
          onClick={() => void salvar(null)}><RotateCcw size={12} /></button>
      )}
      {!item.periodicidadePropria && !mudou && <span className="text-[10px] text-slate-400">(padrão)</span>}
    </span>
  );
}

/**
 * O que vai sair e quando: um item por cliente e responsável, agrupado por dia.
 * Mostra se a rotina está viva e se algo que já devia ter saído ainda está pendente.
 */
export function ProximosEnvios({ icone, alterado, responsaveisInfo, aoMudarResponsaveis, pessoas, aoEnviar }: {
  icone: React.ReactNode;
  /** Usuários ativos que podem ser responsáveis. */
  pessoas: Destinatario[];
  /** Há alterações não salvas nas regras: a agenda mostra o que está salvo. */
  alterado: boolean;
  responsaveisInfo?: SituacaoResponsaveis;
  aoMudarResponsaveis: (r: SituacaoResponsaveis) => void;
  /** Saiu um envio novo hoje: a lista de Últimas mensagens precisa se atualizar. */
  aoEnviar?: () => void;
}) {
  const [agenda, setAgenda] = useState<AgendaAutomacao>();
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [dias, setDias] = useState(7);
  const [editandoResponsaveis, setEditandoResponsaveis] = useState(false);
  const carregar = useCallback(() => {
    chamar<AgendaAutomacao>("/agenda").then((a) => { setAgenda(a); setErro(""); }).catch((e) => setErro(e.message));
  }, []);
  useEffect(() => {
    carregar();
    // A rotina verifica a cada minuto; olhar a cada 20 s mostra o envio logo depois que ele sai.
    const t = setInterval(carregar, 20_000);
    return () => clearInterval(t);
  }, [carregar]);
  // Depois de salvar as regras gerais, a agenda muda.
  useEffect(() => { if (!alterado) carregar(); }, [alterado, carregar]);

  async function salvarPeriodicidade(item: ProximoEnvio, periodicidade: number | null) {
    try {
      setAgenda(await chamar<AgendaAutomacao>("/clientes/" + encodeURIComponent(item.clienteId) + "/periodicidade", "PUT", { periodicidade }));
      setAviso(periodicidade === null ? `${item.cliente} voltou ao padrão geral.` : `${item.cliente}: aviso a cada ${periodicidade} ${periodicidade === 1 ? "dia" : "dias"}.`);
    } catch (e) {
      setAviso(e instanceof Error ? e.message : "Falha ao salvar.");
    }
  }

  // Quando aparece um envio novo de hoje, avisa a tela para atualizar Últimas mensagens.
  const enviadosHoje = agenda?.itens.filter((i) => i.dia === agenda.hoje && i.situacao === "enviado").length ?? 0;
  const enviadosAntes = useRef<number>();
  const avisarEnvio = useRef(aoEnviar);
  avisarEnvio.current = aoEnviar;
  useEffect(() => {
    if (!agenda) return;
    if (enviadosAntes.current !== undefined && enviadosHoje > enviadosAntes.current) avisarEnvio.current?.();
    enviadosAntes.current = enviadosHoje;
  }, [agenda, enviadosHoje]);

  const semResponsavel = responsaveisInfo?.semResponsavel ?? [];
  const pendentesHoje = agenda?.itens.filter((i) => i.dia === agenda.hoje && ["saindo", "aguardando canal", "sem destino", "desligado"].includes(i.situacao)) ?? [];
  const passouHorario = !!agenda && agenda.hora >= agenda.horario;
  const conferir = agenda?.itens.filter((i) => i.situacao === "conferir" || i.situacao === "falhou") ?? [];
  const limite = agenda ? new Date(Date.parse(agenda.hoje) + dias * 86400000).toISOString().slice(0, 10) : "";
  // O que já saiu hoje vai para Últimas mensagens; aqui ele reaparece só no próximo dia previsto.
  const visiveis = (agenda?.itens ?? []).flatMap((i): ProximoEnvio[] =>
    i.situacao !== "enviado" ? [i]
      : i.seguinte ? [{ ...i, dia: i.seguinte, situacao: "agendado", ultimoEnvio: agenda!.hoje, seguinte: undefined }] : [])
    .filter((i) => i.dia < limite)
    .sort((a, b) => a.dia.localeCompare(b.dia) || a.cliente.localeCompare(b.cliente, "pt-BR"));
  const grupos = new Map<string, ProximoEnvio[]>();
  for (const i of visiveis) grupos.set(i.dia, [...(grupos.get(i.dia) ?? []), i]);
  if (agenda && !grupos.has(agenda.hoje)) grupos.set(agenda.hoje, []);
  const ordenados = [...grupos.entries()].sort(([a], [b]) => a.localeCompare(b));
  // O sistema ligou depois do horário de hoje: o envio de hoje saiu (ou sai) atrasado, mas sai.
  const ligouAtrasado = !!agenda && diaDe(agenda.ligadoDesde) === agenda.hoje && horaDe(agenda.ligadoDesde) > agenda.horario;

  return (
    <Cartao icone={icone} titulo="Próximos envios"
      ajuda={<InfoTip texto="O que vai sair e quando, com os saldos de hoje. Se o computador estiver desligado no horário, o envio do dia sai assim que o sistema ligar. Pagamentos feitos até lá podem tirar o cliente da lista." />}
      acoes={agenda && (
        <span className="inline-flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <Etiqueta cor={agenda.ultimaVerificacao ? "verde" : "ambar"}>
            {agenda.ultimaVerificacao ? `Rotina ativa · verificou às ${horaDe(agenda.ultimaVerificacao)}` : "Rotina iniciando…"}
          </Etiqueta>
          <span>Sistema ligado desde {diaDe(agenda.ligadoDesde) === agenda.hoje ? horaDe(agenda.ligadoDesde) : dataCurta(diaDe(agenda.ligadoDesde)) + " " + horaDe(agenda.ligadoDesde)}</span>
          <button type="button" className={botaoSecundario + " px-2.5 py-1.5"} onClick={carregar}>Atualizar</button>
        </span>
      )}>
      {erro && <p className="mb-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800">{erro}</p>}
      {!agenda ? <p className="text-sm text-slate-500">Carregando agenda…</p> : (
        <div className="space-y-3">
          {!agenda.ativo && (
            <p className="flex items-center gap-2 rounded-xl bg-slate-100 p-3 text-sm text-slate-700">
              <AlertTriangle size={16} /> O envio automático está desligado: nada abaixo será enviado até ligar e salvar.
            </p>
          )}
          {agenda.ativo && passouHorario && pendentesHoje.length > 0 && (
            <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <span>
                <b>{pendentesHoje.length} {pendentesHoje.length === 1 ? "envio de hoje ainda não saiu" : "envios de hoje ainda não saíram"}.</b>{" "}
                {agenda.canalFora ? `Motivo: ${agenda.canalFora} ` : ""}
                {ligouAtrasado ? `O sistema ligou às ${horaDe(agenda.ligadoDesde)}, depois do horário (${agenda.horario}). ` : ""}
                O sistema tenta a cada minuto enquanto estiver ligado; nada se perde.
              </span>
            </p>
          )}
          {conferir.length > 0 && (
            <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <span><b>{conferir.length} {conferir.length === 1 ? "envio de hoje precisa" : "envios de hoje precisam"} de conferência</b> e {conferir.length === 1 ? "segura o cliente" : "seguram os clientes"} até você resolver em Últimas mensagens (abaixo).</span>
            </p>
          )}
          {editandoResponsaveis && responsaveisInfo ? (
            <ResponsaveisEmLote info={responsaveisInfo} pessoas={pessoas} aoFechar={() => setEditandoResponsaveis(false)}
              aoSalvar={(r) => {
                aoMudarResponsaveis(r);
                setAviso(`Responsáveis salvos em ${r.aplicados} ${r.aplicados === 1 ? "cliente" : "clientes"}.`);
                carregar();
              }} />
          ) : responsaveisInfo && responsaveisInfo.comSaldo > 0 && (
            <div className={`flex flex-wrap items-center gap-3 rounded-xl p-3 text-sm ${semResponsavel.length ? "bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-700"}`}>
              <span>
                {semResponsavel.length
                  ? <><b>{semResponsavel.length}</b> {semResponsavel.length === 1 ? "cliente com saldo está" : "clientes com saldo estão"} sem responsável e não {semResponsavel.length === 1 ? "aparece" : "aparecem"} aqui.</>
                  : <>Todos os {responsaveisInfo.comSaldo} clientes com saldo têm responsável.</>}
              </span>
              <button type="button" className={(semResponsavel.length ? botaoPrimario : botaoSecundario) + " ml-auto"}
                onClick={() => { setAviso(""); setEditandoResponsaveis(true); }}>
                <Users size={14} /> {semResponsavel.length ? "Escolher responsáveis" : "Mudar responsáveis"}
              </button>
            </div>
          )}
          {alterado && <p className="text-xs text-amber-700">Há alterações não salvas: a agenda mostra as regras salvas.</p>}
          {aviso && <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{aviso}</p>}

          <div className="max-h-[32rem] space-y-3 overflow-auto pr-1">
            {ordenados.map(([dia, itens]) => (
              <section key={dia} aria-label={dia === agenda.hoje ? "Para enviar hoje" : tituloDia(dia, agenda.hoje)}
                className={dia === agenda.hoje ? "rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 p-3" : ""}>
                <h4 className={`${rotulo} ${dia === agenda.hoje ? "text-emerald-900" : "sticky top-0 z-[1] bg-white"} flex flex-wrap items-center gap-2 py-1`}>
                  {dia === agenda.hoje ? `Para enviar hoje · ${semana(dia)} ${dataCurta(dia)}` : tituloDia(dia, agenda.hoje)}
                  {dia === agenda.hoje && <span className="normal-case tracking-normal text-emerald-800">a partir das {agenda.horario}</span>}
                  <span className="ml-auto normal-case tracking-normal text-slate-500">{itens.length} {itens.length === 1 ? "cliente" : "clientes"}</span>
                </h4>
                {itens.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 bg-white px-3 py-2 text-sm text-slate-500">
                    {dia === agenda.hoje && enviadosHoje ? "Tudo o que era de hoje já foi enviado." : "Nada para enviar hoje."}
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                    {itens.map((i) => {
                      const e = etiquetas[i.situacao];
                      return (
                        <li key={i.clienteId + i.pessoaId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                          <span className="min-w-[10rem] flex-1">
                            <span className="block font-bold text-slate-900">{i.cliente}</span>
                            <span className="text-xs text-slate-500">
                              para {i.pessoa}
                              {i.motivos.length > 0 && <> · {i.motivos.join(" · ")}</>}
                            </span>
                          </span>
                          <span className="text-xs text-slate-500">
                            {i.ultimoEnvio ? `último ${dataCurta(i.ultimoEnvio)}` : "primeiro aviso"}
                            {i.seguinte && <> · próximo {dataCurta(i.seguinte)}</>}
                          </span>
                          <Periodicidade item={i} aoSalvar={(v) => salvarPeriodicidade(i, v)} />
                          <span className="inline-flex items-center gap-1">
                            {i.atrasadoDesde && <Etiqueta cor="ambar">previsto {dataCurta(i.atrasadoDesde)}</Etiqueta>}
                            <Etiqueta cor={e.cor}>{e.texto}</Etiqueta>
                            {e.ajuda && <InfoTip texto={e.ajuda} />}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {dia === agenda.hoje && enviadosHoje > 0 && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-800">
                    <Check size={13} /> {enviadosHoje} {enviadosHoje === 1 ? "envio de hoje já saiu e está" : "envios de hoje já saíram e estão"} em Últimas mensagens.
                  </p>
                )}
              </section>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <CalendarClock size={14} />
            Mostrando {dias} dias.
            {[7, 14, agenda.horizonte].filter((n) => n !== dias).map((n) => (
              <button key={n} type="button" className="font-bold text-emerald-700 hover:underline" onClick={() => setDias(n)}>Ver {n} dias</button>
            ))}
            <span className="ml-auto">Mude a periodicidade de um cliente aqui ou na ficha (Automação de cobrança).</span>
          </div>
        </div>
      )}
    </Cartao>
  );
}
