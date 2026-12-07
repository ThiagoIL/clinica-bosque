import Link from "next/link";
import clsx from "clsx";

/** Abas de Contas a pagar: as contas em geral e a Folha de pagamento (salários e terceiros). */
export function PayablesTabs({ current }: { current: "contas" | "folha" }) {
  const tabs = [
    { id: "contas", label: "Contas", href: "/financeiro/pagar" },
    { id: "folha", label: "Folha de pagamento", href: "/financeiro/folha" },
  ] as const;
  return (
    <nav role="tablist" className="mb-5 flex gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--color-line)]">
      {tabs.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          role="tab"
          aria-selected={current === t.id}
          className={clsx(
            "whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors",
            current === t.id ? "border-brand-600 text-brand-700" : "border-transparent text-muted hover:text-ink",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
