/**
 * Aparece na hora ao trocar de tela, enquanto o servidor monta a página nova: o menu fica no lugar e o usuário
 * vê que o clique foi registrado, em vez de ficar olhando a tela antiga parada.
 */
export default function Loading() {
  return (
    <div role="status" aria-live="polite" aria-label="Carregando" className="animate-pulse">
      <div className="mb-6">
        <div className="h-7 w-48 rounded bg-black/10" />
        <div className="mt-2 h-4 w-80 max-w-full rounded bg-black/5" />
      </div>
      <div className="card mb-4 h-24 bg-black/[0.03]" />
      <div className="card overflow-hidden">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="flex items-center gap-4 border-b border-line px-5 py-3.5 last:border-b-0">
            <div className="h-4 w-1/4 rounded bg-black/10" />
            <div className="h-4 w-1/3 rounded bg-black/5" />
            <div className="ml-auto h-4 w-16 rounded bg-black/5" />
          </div>
        ))}
      </div>
      <span className="sr-only">Carregando…</span>
    </div>
  );
}
