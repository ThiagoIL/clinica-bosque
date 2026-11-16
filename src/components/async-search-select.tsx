"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2, X } from "lucide-react";
import clsx from "clsx";

export type AsyncOption = { value: string; label: string; meta?: Record<string, string | null> };

/**
 * Campo de escolha com pesquisa feita no servidor: para listas muito grandes (pacientes), onde não dá para
 * mandar tudo para o navegador. Digita-se parte do nome e só os poucos que combinam são buscados em `endpoint`
 * (que responde com `[{ value, label, meta }]`). Envia o valor escolhido num campo escondido com o `name` informado.
 * `initial` é a opção já escolhida ao abrir a tela. Pode ser controlado (`value` + `onChange`) ou não.
 */
export function AsyncSearchSelect({
  name, endpoint, initial, value, onChange, placeholder = "Digite 2 letras do nome para buscar…", emptyLabel,
  allowEmpty = true, disabled, invalid, id, minChars = 2, extraParams,
}: {
  name: string;
  endpoint: string;
  initial?: AsyncOption | null;
  value?: string;
  onChange?: (value: string, option: AsyncOption | null) => void;
  placeholder?: string;
  emptyLabel?: string;
  allowEmpty?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
  minChars?: number;
  /** Parâmetros fixos enviados junto com a busca (ex.: { inactive: "1" }). */
  extraParams?: Record<string, string>;
}) {
  const [picked, setPicked] = useState<AsyncOption | null>(initial ?? null);
  const current = value !== undefined ? value : (picked?.value ?? "");
  const selected = picked && picked.value === current ? picked : null;

  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [results, setResults] = useState<AsyncOption[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const extraKey = JSON.stringify(extraParams ?? {}); // objeto novo a cada render não deve refazer a busca

  // busca no servidor 250 ms depois de parar de digitar; uma busca nova cancela a anterior
  useEffect(() => {
    const text = (query ?? "").trim();
    if (!open || text.length < minChars) {
      setResults([]);
      setMore(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: text, ...(JSON.parse(extraKey) as Record<string, string>) });
        const res = await fetch(`${endpoint}?${params}`, { signal: controller.signal });
        if (!res.ok) throw new Error(String(res.status));
        setResults((await res.json()) as AsyncOption[]);
        setMore(res.headers.get("X-More") === "1");
        setFailed(false);
        setActive(0);
        setLoading(false);
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
        setResults([]);
        setFailed(true);
        setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, open, endpoint, minChars, extraKey]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, results]);

  function choose(option: AsyncOption | null) {
    setPicked(option);
    onChange?.(option?.value ?? "", option);
    setQuery(null);
    setOpen(false);
  }

  function close() {
    if (query === "" && allowEmpty && current) choose(null); // apagou o texto: limpa a escolha
    setQuery(null);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && open && results[active]) {
      e.preventDefault(); // escolhe a opção em vez de enviar o formulário
      choose(results[active]);
    } else if (e.key === "Escape" && open) {
      e.stopPropagation();
      setQuery(null);
      setOpen(false);
    }
  }

  const typed = (query ?? "").trim();
  const hint =
    typed.length < minChars
      ? `Digite pelo menos ${minChars} letras do nome (ou parte do CPF/telefone).`
      : loading
        ? "Buscando…"
        : failed
          ? "Não foi possível buscar agora. Tente de novo."
          : results.length === 0
            ? "Nada encontrado."
            : null;

  return (
    <div className="relative">
      <input type="hidden" name={name} value={current} />
      <input
        id={id ?? name}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-invalid={invalid ? true : undefined}
        autoComplete="off"
        disabled={disabled}
        value={query ?? selected?.label ?? ""}
        placeholder={selected ? undefined : (emptyLabel ?? placeholder)}
        onFocus={(e) => {
          setOpen(true);
          e.currentTarget.select();
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onBlur={close}
        onKeyDown={onKeyDown}
        className={clsx("input pr-14", invalid && "border-red-400")}
      />
      <div className="pointer-events-none absolute inset-y-0 right-2 flex items-center gap-1 text-muted">
        {loading && <Loader2 className="size-3.5 animate-spin" />}
        {allowEmpty && current && !disabled && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Limpar"
            onMouseDown={(e) => {
              e.preventDefault();
              choose(null);
            }}
            className="pointer-events-auto rounded p-0.5 hover:bg-black/5 hover:text-ink"
          >
            <X className="size-3.5" />
          </button>
        )}
        <ChevronDown className="size-4" />
      </div>

      {open && !disabled && (
        <ul
          ref={listRef}
          role="listbox"
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-lg border border-line bg-surface py-1 text-sm shadow-lg"
        >
          {hint && <li className="px-3 py-2 text-xs text-muted">{hint}</li>}
          {results.map((o, i) => (
            <li
              key={o.value}
              role="option"
              aria-selected={o.value === current}
              data-index={i}
              onMouseDown={(e) => {
                e.preventDefault(); // não tira o foco do campo antes de escolher
                choose(o);
              }}
              onMouseEnter={() => setActive(i)}
              className={clsx(
                "cursor-pointer px-3 py-1.5",
                i === active && "bg-brand-50",
                o.value === current && "font-medium text-brand-800",
              )}
            >
              {o.label}
            </li>
          ))}
          {more && !loading && <li className="px-3 py-1.5 text-xs text-muted">Há mais resultados. Digite mais letras para refinar.</li>}
        </ul>
      )}
    </div>
  );
}
