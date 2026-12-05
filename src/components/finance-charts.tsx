import { formatMoney } from "@/lib/money";

/**
 * Gráficos do Painel financeiro em SVG puro (renderizados no servidor).
 * Cores validadas para daltonismo: entradas azul, saídas laranja; textos sempre nas cores de texto.
 * Passar o mouse mostra o valor (title nativo, com área de toque maior que a barra).
 */
export const CHART_IN = "#2f6fb0";
export const CHART_OUT = "#cf6a2a";

const compact = (cents: number) => {
  const v = cents / 100;
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  if (abs >= 1_000) return `${(v / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  return v.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
};

/** Escala "redonda" para o eixo: 0 até um teto bonito, com 4 divisões. */
function niceScale(min: number, max: number) {
  const span = Math.max(1, max - Math.min(0, min));
  const raw = span / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const lo = min < 0 ? -Math.ceil(-min / step) * step : 0;
  const hi = Math.max(step, Math.ceil(max / step) * step);
  const ticks: number[] = [];
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(t);
  return { lo, hi, ticks };
}

export function Legend({ items }: { items: { label: string; color: string; line?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-4 text-xs text-muted">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          {i.line ? (
            <span className="inline-block h-0.5 w-4 rounded" style={{ background: i.color }} />
          ) : (
            <span className="inline-block size-2.5 rounded-sm" style={{ background: i.color }} />
          )}
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** Barras agrupadas por mês: entradas × saídas. */
export function InOutBars({ data }: { data: { label: string; inCents: number; outCents: number }[] }) {
  const W = 720;
  const H = 240;
  const pad = { l: 56, r: 8, t: 12, b: 28 };
  const { hi, ticks } = niceScale(0, Math.max(0, ...data.flatMap((d) => [d.inCents, d.outCents])));
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const slot = iw / Math.max(1, data.length);
  const bw = Math.min(28, (slot - 10) / 2);
  const y = (v: number) => pad.t + ih - (v / hi) * ih;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Entradas e saídas por mês">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeWidth={1} />
          <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--color-muted)">{compact(t)}</text>
        </g>
      ))}
      {data.map((d, i) => {
        const cx = pad.l + slot * i + slot / 2;
        const bars = [
          { v: d.inCents, x: cx - bw - 1, color: CHART_IN, name: "Entradas" },
          { v: d.outCents, x: cx + 1, color: CHART_OUT, name: "Saídas" },
        ];
        return (
          <g key={d.label}>
            <title>{`${d.label}\nEntradas: ${formatMoney(d.inCents)}\nSaídas: ${formatMoney(d.outCents)}\nResultado: ${formatMoney(d.inCents - d.outCents)}`}</title>
            <rect x={cx - slot / 2} y={pad.t} width={slot} height={ih} fill="transparent" className="hover:fill-black/[0.03]" />
            {bars.map((b) =>
              b.v > 0 ? (
                <path
                  key={b.name}
                  d={roundedTop(b.x, y(b.v), bw, y(0) - y(b.v), Math.min(4, bw / 2))}
                  fill={b.color}
                />
              ) : null,
            )}
            <text x={cx} y={H - 10} textAnchor="middle" fontSize={11} fill="var(--color-muted)">{d.label}</text>
          </g>
        );
      })}
      <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="var(--color-muted)" strokeWidth={1} />
    </svg>
  );
}

/** Linha do saldo ao fim de cada mês. */
export function BalanceLine({ data }: { data: { label: string; cents: number }[] }) {
  const W = 720;
  const H = 180;
  const pad = { l: 56, r: 12, t: 12, b: 28 };
  const values = data.map((d) => d.cents);
  const { lo, hi, ticks } = niceScale(Math.min(0, ...values), Math.max(0, ...values));
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const slot = iw / Math.max(1, data.length);
  const x = (i: number) => pad.l + slot * i + slot / 2;
  const y = (v: number) => pad.t + ih - ((v - lo) / (hi - lo || 1)) * ih;
  const path = data.map((d, i) => `${i ? "L" : "M"}${x(i)},${y(d.cents)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Saldo ao fim de cada mês">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--color-muted)" : "var(--color-line)"} strokeWidth={1} />
          <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--color-muted)">{compact(t)}</text>
        </g>
      ))}
      <path d={path} fill="none" stroke="var(--color-ink)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {data.map((d, i) => (
        <g key={d.label}>
          <title>{`${d.label}: ${formatMoney(d.cents)}`}</title>
          <rect x={x(i) - slot / 2} y={pad.t} width={slot} height={ih} fill="transparent" />
          <circle cx={x(i)} cy={y(d.cents)} r={4} fill={d.cents < 0 ? CHART_OUT : "var(--color-ink)"} stroke="var(--color-surface)" strokeWidth={2} />
          <text x={x(i)} y={H - 10} textAnchor="middle" fontSize={11} fill="var(--color-muted)">{d.label}</text>
        </g>
      ))}
      {data.length > 0 && (
        <text x={x(data.length - 1)} y={y(data[data.length - 1].cents) - 10} textAnchor="end" fontSize={11} fontWeight={600} fill="var(--color-ink)">
          {formatMoney(data[data.length - 1].cents)}
        </text>
      )}
    </svg>
  );
}

/** Barras horizontais (ex.: despesas por categoria), uma cor, valor ao lado. */
export function HBars({ data, color, empty }: { data: { label: string; cents: number }[]; color: string; empty: string }) {
  if (data.length === 0) return <p className="py-6 text-center text-sm text-muted">{empty}</p>;
  const max = Math.max(1, ...data.map((d) => d.cents));
  const total = data.reduce((s, d) => s + d.cents, 0);
  return (
    <ul className="space-y-2.5">
      {data.map((d) => (
        <li key={d.label} title={`${d.label}: ${formatMoney(d.cents)} (${Math.round((d.cents / (total || 1)) * 100)}%)`}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate">{d.label}</span>
            <span className="shrink-0 tabular-nums text-ink">
              {formatMoney(d.cents)} <span className="text-xs text-muted">{Math.round((d.cents / (total || 1)) * 100)}%</span>
            </span>
          </div>
          <div className="h-2 rounded-full bg-canvas">
            <div className="h-2 rounded-full" style={{ width: `${Math.max(1, (d.cents / max) * 100)}%`, background: color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function roundedTop(x: number, y: number, w: number, h: number, r: number) {
  if (h <= r) return `M${x},${y + h} V${y} H${x + w} V${y + h} Z`;
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}
