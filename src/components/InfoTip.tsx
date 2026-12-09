import React, { useId, useState } from "react";
import { Info } from "lucide-react";

/** Ícone de ajuda: o texto só aparece ao passar o mouse, focar ou tocar. */
export function InfoTip({ texto, className = "" }: { texto: string; className?: string }) {
  const [aberto, setAberto] = useState(false);
  const id = useId();
  return <span className={`relative inline-flex shrink-0 normal-case ${className}`}>
    <button type="button" aria-label={texto} aria-describedby={aberto ? id : undefined}
      onMouseEnter={() => setAberto(true)} onMouseLeave={() => setAberto(false)}
      onFocus={() => setAberto(true)} onBlur={() => setAberto(false)}
      onClick={(event) => { event.stopPropagation(); setAberto(atual => !atual); }}
      className="inline-flex h-4 w-4 items-center justify-center rounded-full text-current opacity-60 hover:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-600 print:hidden">
      <Info size={13} />
    </button>
    {aberto && <span id={id} role="tooltip" className="absolute left-1/2 top-full z-50 mt-1 w-56 -translate-x-1/2 rounded-lg bg-slate-900 px-2.5 py-2 text-left text-[11px] font-semibold leading-snug tracking-normal text-white shadow-xl">{texto}</span>}
  </span>;
}
