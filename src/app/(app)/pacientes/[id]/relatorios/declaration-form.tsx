"use client";

import { useMemo, useState } from "react";
import { FileDown, Printer } from "lucide-react";

export type DeclarationItem = {
  id: string;
  /** "seg, 02/11/2026" */
  day: string;
  time: string;
  /** "Psicologia · Dr. Marcos" (só para a lista) */
  label: string;
  /** Trecho que esta sessão ocupa no texto da declaração. */
  part: string;
};

/** Junta nomes distintos com vírgulas e "e": "Psicologia, Fonoaudiologia e ABA". */
function joinNames(names: string[]) {
  const list = [...new Set(names)];
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} e ${list[list.length - 1]}`;
}

/**
 * Escolha das sessões da declaração de comparecimento. O texto do atendimento ("Consulta médica com Dra. Fulana",
 * ou "sessão de ABA" nas terapias ABA) acompanha as sessões marcadas; quem quiser pode escrever o próprio texto.
 * "Imprimir" abre a página de impressão em nova aba; "Baixar Word" troca o destino para o arquivo.
 */
export function DeclarationForm({ items, printUrl, wordUrl }: { items: DeclarationItem[]; printUrl: string; wordUrl: string }) {
  const [checked, setChecked] = useState<Set<string>>(() => new Set(items.map((i) => i.id)));
  const [manual, setManual] = useState<string | null>(null);

  const auto = useMemo(() => joinNames(items.filter((i) => checked.has(i.id)).map((i) => i.part)), [items, checked]);
  const text = manual ?? auto;
  const ready = checked.size > 0 && text.trim().length > 0;

  function toggle(id: string) {
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <form method="get" action={printUrl} target="_blank" className="space-y-4">
      <input type="hidden" name="tipo" value="declaracao" />
      <div>
        <label className="label" htmlFor="decl-atendimento">Atendimento (aparece no texto da declaração)</label>
        <input
          id="decl-atendimento" name="atendimento" value={text} maxLength={240} className="input"
          onChange={(e) => setManual(e.target.value)}
        />
        <p className="mt-1 text-xs text-muted">
          {manual === null ? (
            "Segue as sessões marcadas abaixo: serviço e profissional (terapia ABA: sessão de ABA). Pode escrever o seu texto."
          ) : (
            <>
              Texto escrito por você.{" "}
              <button type="button" onClick={() => setManual(null)} className="text-brand-700 underline">Voltar ao texto automático</button>
            </>
          )}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!ready} className="btn btn-primary">
          <Printer className="size-4" /> Imprimir / PDF
        </button>
        <button type="submit" formAction={wordUrl} formTarget="_self" disabled={!ready} className="btn btn-outline">
          <FileDown className="size-4" /> Baixar Word
        </button>
        <span className="ml-auto flex items-center gap-3 text-xs text-muted">
          {checked.size} de {items.length} marcadas
          <button type="button" onClick={() => setChecked(new Set(items.map((i) => i.id)))} className="text-brand-700 underline">
            Marcar todas
          </button>
          <button type="button" onClick={() => setChecked(new Set())} className="text-brand-700 underline">
            Desmarcar todas
          </button>
        </span>
      </div>

      <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-lg border border-line">
        {items.map((s) => (
          <li key={s.id}>
            <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-brand-50/50">
              <input
                type="checkbox" name="a" value={s.id} checked={checked.has(s.id)} onChange={() => toggle(s.id)}
                className="size-4 accent-brand-600"
              />
              <span className="w-28 shrink-0 tabular-nums">{s.day}</span>
              <span className="w-12 shrink-0 tabular-nums text-muted">{s.time}</span>
              <span className="min-w-0 truncate text-muted">{s.label}</span>
            </label>
          </li>
        ))}
      </ul>
    </form>
  );
}
