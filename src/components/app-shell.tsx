"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import {
  CalendarDays, ChevronRight, ClipboardCheck, ClipboardList, FilePlus2, Handshake, LayoutDashboard, Menu, Package,
  ShieldCheck, Stethoscope, Users, Wallet, X,
  type LucideIcon,
} from "lucide-react";
import { ReadOnlyProvider } from "@/components/ui/form-kit";
import { MobileTables } from "@/components/mobile-tables";
import { moduleForPath, type Access, type Level, type ModuleKey } from "@/lib/modules";

type NavItem = { href: string; label: string; access?: Access };
type NavGroup = { id: string; title: string; icon: LucideIcon; items: NavItem[] };

/** Menu agrupado por categoria: cada categoria abre e fecha, como no ERP. */
const NAV: NavGroup[] = [
  {
    id: "atendimento",
    title: "Atendimento",
    icon: Stethoscope,
    items: [
      { href: "/agenda", label: "Agenda", access: "AGENDA" },
      { href: "/atendimento", label: "Atendimento", access: "AGENDA" },
      { href: "/lancamentos", label: "Lançamentos", access: "LANCAMENTOS" },
      { href: "/pacientes", label: "Pacientes", access: "PACIENTES" },
      { href: "/profissionais", label: "Profissionais", access: "PROFISSIONAIS" },
    ],
  },
  {
    id: "financeiro",
    title: "Financeiro",
    icon: Wallet,
    items: [
      { href: "/financeiro/painel", label: "Painel financeiro", access: "FINANCEIRO" },
      { href: "/financeiro/receber", label: "Contas a receber", access: "FINANCEIRO" },
      { href: "/financeiro/pagar", label: "Contas a pagar", access: "FINANCEIRO" },
      { href: "/financeiro/fluxo", label: "Fluxo de caixa", access: "FINANCEIRO" },
      { href: "/financeiro/contas", label: "Contas e categorias", access: "FINANCEIRO" },
    ],
  },
  {
    id: "estoque",
    title: "Estoque",
    icon: Package,
    items: [
      { href: "/estoque", label: "Itens e saldo", access: "ESTOQUE" },
      { href: "/estoque/movimentacoes", label: "Movimentações", access: "ESTOQUE" },
    ],
  },
  {
    id: "cadastros",
    title: "Cadastros",
    icon: ClipboardList,
    items: [
      { href: "/servicos", label: "Serviços", access: "CADASTROS" },
      { href: "/especialidades", label: "Especialidades", access: "CADASTROS" },
      { href: "/planos", label: "Planos de saúde", access: "CADASTROS" },
      { href: "/precos", label: "Tabela de preços", access: "CADASTROS" },
      { href: "/mensagens", label: "Mensagens do WhatsApp", access: "CADASTROS" },
    ],
  },
  {
    id: "contratos",
    title: "Contratos",
    icon: Handshake,
    items: [{ href: "/contratos", label: "Contratos", access: "CONTRATOS" }],
  },
  {
    id: "administracao",
    title: "Administração",
    icon: ShieldCheck,
    items: [
      { href: "/usuarios", label: "Usuários", access: "ADMIN" },
      { href: "/perfis", label: "Perfis de acesso", access: "ADMIN" },
    ],
  },
];

type Shortcut = NavItem & { icon: LucideIcon; /** prefixo que deixa o atalho ativo (padrão: o próprio href) */ match?: string };

/** Atalhos da barra inferior do celular: os quatro primeiros que o usuário pode acessar; o resto fica em "Menu". */
const SHORTCUTS: Shortcut[] = [
  { href: "/", label: "Início", icon: LayoutDashboard },
  { href: "/agenda", label: "Agenda", icon: CalendarDays, access: "AGENDA" },
  { href: "/atendimento", label: "Atendimento", icon: ClipboardCheck, access: "AGENDA" },
  { href: "/pacientes", label: "Pacientes", icon: Users, access: "PACIENTES" },
  { href: "/lancamentos", label: "Lançamentos", icon: FilePlus2, access: "LANCAMENTOS" },
  { href: "/financeiro/receber", label: "Financeiro", icon: Wallet, access: "FINANCEIRO", match: "/financeiro" },
];

/** Níveis de acesso do usuário logado, usados para montar o menu e o modo "somente consulta". */
export type ShellAccess = { isAdmin: boolean; levels: Record<ModuleKey, Level> };

export function AppShell({ children, footer, access }: { children: ReactNode; footer: ReactNode; access: ShellAccess }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  const canSee = (item: NavItem) =>
    !item.access || (item.access === "ADMIN" ? access.isAdmin : access.levels[item.access] !== "NONE");
  const groups = NAV.map((g) => ({ ...g, items: g.items.filter(canSee) })).filter((g) => g.items.length > 0);

  // Perfil só de consulta no módulo da tela atual: formulários ficam desabilitados.
  const current = moduleForPath(pathname);
  const readOnly = !!current && current !== "ADMIN" && access.levels[current] === "VIEW";

  // a Folha de pagamento é uma aba de Contas a pagar
  const isActive = (href: string) =>
    (href === "/financeiro/pagar" && pathname.startsWith("/financeiro/folha")) ||
    (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));
  const shortcuts = SHORTCUTS.filter(canSee).slice(0, 4);

  // Categorias abertas: a da tela atual abre sozinha; as demais o usuário abre e fecha.
  const activeGroup = groups.find((g) => g.items.some((i) => isActive(i.href)))?.id;
  const [openGroups, setOpenGroups] = useState<string[]>(activeGroup ? [activeGroup] : []);
  useEffect(() => {
    if (activeGroup) setOpenGroups((cur) => (cur.includes(activeGroup) ? cur : [...cur, activeGroup]));
  }, [activeGroup]);
  const toggle = (id: string) =>
    setOpenGroups((cur) => (cur.includes(id) ? cur.filter((g) => g !== id) : [...cur, id]));

  const nav = (
    <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
      <Link
        href="/"
        onClick={() => setOpen(false)}
        className={clsx(
          "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
          isActive("/") ? "bg-white font-medium text-brand-800 shadow-xs ring-1 ring-black/5" : "text-ink/80 hover:bg-black/5 hover:text-ink",
        )}
      >
        <LayoutDashboard className={clsx("size-4 shrink-0", isActive("/") && "text-accent-600")} />
        Início
      </Link>

      {groups.map((group) => {
        const expanded = openGroups.includes(group.id);
        const hasActive = group.id === activeGroup;
        const Icon = group.icon;
        return (
          <div key={group.id}>
            <button
              type="button"
              onClick={() => toggle(group.id)}
              aria-expanded={expanded}
              className={clsx(
                "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-black/5",
                hasActive ? "font-medium text-ink" : "text-ink/80",
              )}
            >
              <Icon className={clsx("size-4 shrink-0", hasActive && "text-accent-600")} />
              <span className="flex-1">{group.title}</span>
              <ChevronRight className={clsx("size-4 shrink-0 text-muted transition-transform", expanded && "rotate-90")} />
            </button>
            {expanded && (
              <ul className="mb-1 ml-5 mt-0.5 space-y-0.5 border-l border-black/10 pl-3">
                {group.items.map(({ href, label }) => (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={() => setOpen(false)}
                      className={clsx(
                        "block rounded-lg px-3 py-1.5 text-sm transition-colors",
                        isActive(href)
                          ? "bg-white font-medium text-brand-800 shadow-xs ring-1 ring-black/5"
                          : "text-ink/70 hover:bg-black/5 hover:text-ink",
                      )}
                    >
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );

  const sidebar = (
    <div className="flex h-full flex-col bg-sidebar text-ink">
      <div className="flex items-center gap-3 border-b border-black/10 px-4 py-3">
        {/* a logo tem o mesmo cinza do fundo da barra lateral e se funde com ela */}
        <img src="/logo.jpg" alt="Clínica Bosque" width={64} height={64} className="size-16 shrink-0" />
        <div className="leading-tight">
          <p className="font-semibold">Clínica Bosque</p>
          <p className="text-xs text-muted">Gestão da clínica</p>
        </div>
      </div>
      {nav}
      <div className="border-t border-black/10 p-4">{footer}</div>
    </div>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[16.5rem_1fr]">
      <aside className="sticky top-0 hidden h-screen lg:block">{sidebar}</aside>

      {/* celular: só a identificação; o menu abre pelo botão "Menu" da barra de baixo */}
      <div className="sticky top-0 z-30 flex items-center justify-center border-b border-line bg-surface px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] lg:hidden">
        <span className="flex items-center gap-2 font-semibold">
          <img src="/logo.jpg" alt="" width={32} height={32} className="size-8 rounded-full" />
          Clínica Bosque
        </span>
      </div>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 pt-[env(safe-area-inset-top)] shadow-xl">
            <button
              onClick={() => setOpen(false)}
              className="absolute right-3 top-4 z-10 rounded p-1 text-muted hover:text-ink"
              aria-label="Fechar menu"
            >
              <X className="size-5" />
            </button>
            {sidebar}
          </div>
        </div>
      )}

      <main className="min-w-0 px-4 pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 lg:py-8">
        <div className="mx-auto max-w-7xl">
          {readOnly && (
            <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
              Seu perfil tem acesso somente de <strong>consulta</strong> a este módulo: você pode ver as informações, mas não alterá-las.
            </p>
          )}
          <ReadOnlyProvider readOnly={readOnly}>{children}</ReadOnlyProvider>
        </div>
      </main>
      <MobileTables />

      {/* celular: atalhos fixos na parte de baixo, ao alcance do polegar */}
      <nav
        aria-label="Atalhos"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_6px_rgba(0,0,0,0.05)] lg:hidden"
      >
        <ul className="flex">
          {shortcuts.map(({ href, label, icon: Icon, match }) => {
            const active = !open && isActive(match ?? href);
            return (
              <li key={href} className="min-w-0 flex-1">
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={clsx(
                    "flex flex-col items-center gap-0.5 px-1 py-2 text-[0.68rem] font-medium leading-tight",
                    active ? "text-brand-700" : "text-muted",
                  )}
                >
                  <Icon className={clsx("size-5", active && "text-accent-600")} />
                  <span className="max-w-full truncate">{label}</span>
                </Link>
              </li>
            );
          })}
          <li className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="Abrir menu"
              className={clsx(
                "flex w-full flex-col items-center gap-0.5 px-1 py-2 text-[0.68rem] font-medium leading-tight",
                open ? "text-brand-700" : "text-muted",
              )}
            >
              <Menu className="size-5" />
              Menu
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
