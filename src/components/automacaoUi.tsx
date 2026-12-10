import React from "react";
import { ChevronDown } from "lucide-react";

// Peças visuais da tela de automação, no mesmo padrão dos cartões de Configurações.
export const campoBase =
  "rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-950 outline-none transition focus:border-emerald-500 focus:bg-white disabled:cursor-not-allowed disabled:text-slate-400 placeholder:text-slate-400";
export const campo = "w-full " + campoBase;
export const botaoSecundario =
  "inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 shadow-sm transition hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";
export const botaoPrimario =
  "inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white shadow-md transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50";
export const rotulo = "text-[11px] font-bold uppercase tracking-wide text-slate-500";

export function Selecao({ className = "", children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`relative inline-flex ${className}`}>
      <select {...props} className={campo + " cursor-pointer appearance-none pr-9 font-medium"}>
        {children}
      </select>
      <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
    </span>
  );
}

export function Cartao({
  icone, titulo, ajuda, acoes, children, className = "",
}: { icone: React.ReactNode; titulo: React.ReactNode; ajuda?: React.ReactNode; acoes?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-slate-100 bg-white p-5 shadow-sm ${className}`}>
      <header className="mb-4 flex flex-wrap items-center gap-3 border-b border-slate-100 pb-4">
        <span className="rounded-xl bg-emerald-50 p-2 text-emerald-700">{icone}</span>
        <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-950">{titulo}{ajuda}</h3>
        {acoes && <div className="ml-auto flex flex-wrap items-center gap-2">{acoes}</div>}
      </header>
      {children}
    </section>
  );
}

/** Interruptor liga/desliga com rótulo acessível. */
export function Interruptor({ ligado, aoMudar, rotulo: texto }: { ligado: boolean; aoMudar: (v: boolean) => void; rotulo: string }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-3">
      <input type="checkbox" className="peer sr-only" checked={ligado} onChange={(e) => aoMudar(e.target.checked)} />
      <span className="relative h-6 w-11 rounded-full bg-slate-300 transition peer-checked:bg-emerald-600 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-sky-600 after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-5" />
      <span className="text-sm font-bold text-slate-800">{texto}</span>
    </label>
  );
}

export function Etiqueta({ cor, children }: { cor: "verde" | "ambar" | "vermelho" | "cinza" | "azul"; children: React.ReactNode }) {
  const cores = {
    verde: "bg-emerald-100 text-emerald-800",
    ambar: "bg-amber-100 text-amber-800",
    vermelho: "bg-red-100 text-red-800",
    cinza: "bg-slate-100 text-slate-600",
    azul: "bg-sky-100 text-sky-800",
  };
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${cores[cor]}`}>{children}</span>;
}
