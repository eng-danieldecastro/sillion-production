"use client";
import { useMemo, useRef, useState } from "react";

// Cores categóricas em ordem fixa (paleta validada para daltonismo nas séries vizinhas)
export const CORES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
export const COR_OUTROS = "#9a9a9a";

const fmt = (n: number) => n.toLocaleString("pt-BR");
function passo(max: number) {
  if (max <= 5) return 1;
  const bruto = max / 4, mag = 10 ** Math.floor(Math.log10(bruto));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= bruto) || mag * 10;
}

export type Serie = { nome: string; cor: string; valores: number[]; tracejada?: boolean };

export function Linhas({ rotulos, series, altura = 280, vazio = "Sem dados no período." }: { rotulos: string[]; series: Serie[]; altura?: number; vazio?: string }) {
  const caixa = useRef<HTMLDivElement>(null);
  const [foco, setFoco] = useState<number | null>(null);
  const L = 900, M = { e: 46, d: 16, t: 12, b: 28 };
  const max = Math.max(1, ...series.flatMap((s) => s.valores));
  const p = passo(max), topo = Math.ceil(max / p) * p;
  const w = L - M.e - M.d, h = altura - M.t - M.b;
  const x = (i: number) => M.e + (rotulos.length <= 1 ? w / 2 : (i / (rotulos.length - 1)) * w);
  const y = (v: number) => M.t + h - (v / topo) * h;
  const ticks = useMemo(() => { const t: number[] = []; for (let v = 0; v <= topo + 1e-9; v += p) t.push(v); return t; }, [topo, p]);
  const cadaX = Math.max(1, Math.ceil(rotulos.length / 8));
  if (!rotulos.length) return <p className="dash-vazio">{vazio}</p>;

  function mover(e: React.MouseEvent<SVGRectElement>) {
    const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * L;
    const i = rotulos.length <= 1 ? 0 : Math.round(((px - M.e) / w) * (rotulos.length - 1));
    setFoco(Math.max(0, Math.min(rotulos.length - 1, i)));
  }
  const pctX = foco === null ? 0 : (x(foco) / L) * 100;
  return (
    <div className="dash-grafico" ref={caixa}>
      <svg viewBox={`0 0 ${L} ${altura}`} role="img" aria-label={`Gráfico: ${series.map((s) => s.nome).join(", ")}`}>
        {ticks.map((t) => <g key={t}><line x1={M.e} x2={L - M.d} y1={y(t)} y2={y(t)} className="dash-grade" />
          <text x={M.e - 8} y={y(t) + 4} textAnchor="end" className="dash-eixo">{t >= 10000 ? `${Math.round(t / 1000)} mil` : fmt(t)}</text></g>)}
        {rotulos.map((r, i) => (i % cadaX === 0 || i === rotulos.length - 1) && (i === rotulos.length - 1 || rotulos.length - 1 - i >= cadaX / 2)
          ? <text key={i} x={x(i)} y={altura - 8} textAnchor="middle" className="dash-eixo">{r}</text> : null)}
        {series.map((s) => (
          <g key={s.nome}>
            <path d={s.valores.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("")} fill="none" stroke={s.cor} strokeWidth={2}
              strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.tracejada ? "5 4" : undefined} />
            <circle cx={x(s.valores.length - 1)} cy={y(s.valores[s.valores.length - 1] || 0)} r={4} fill={s.cor} stroke="#fff" strokeWidth={2} />
          </g>
        ))}
        {foco !== null && <>
          <line x1={x(foco)} x2={x(foco)} y1={M.t} y2={M.t + h} className="dash-mira" />
          {series.map((s) => <circle key={s.nome} cx={x(foco)} cy={y(s.valores[foco] || 0)} r={4.5} fill={s.cor} stroke="#fff" strokeWidth={2} />)}
        </>}
        <rect x={M.e} y={M.t} width={w} height={h} fill="transparent" onMouseMove={mover} onMouseLeave={() => setFoco(null)} />
      </svg>
      {foco !== null && (
        <div className="dash-dica" style={{ left: `${pctX}%`, transform: `translateX(${pctX > 60 ? "-105%" : "5%"})` }}>
          <strong>{rotulos[foco]}</strong>
          {[...series].sort((a, b) => (b.valores[foco] || 0) - (a.valores[foco] || 0)).map((s) => (
            <div key={s.nome}><i style={{ background: s.cor }} />{s.nome}<b>{fmt(s.valores[foco] || 0)}</b></div>))}
        </div>
      )}
    </div>
  );
}

export function Legenda({ series }: { series: { nome: string; cor: string; valor?: number; tracejada?: boolean }[] }) {
  return <div className="dash-legenda">{series.map((s) => (
    <span key={s.nome}><i className={s.tracejada ? "tracejada" : ""} style={{ background: s.tracejada ? undefined : s.cor, borderColor: s.cor }} />{s.nome}{s.valor !== undefined && <b>{fmt(s.valor)}</b>}</span>))}</div>;
}

export type ItemRanking = { nome: string; valor: number; extra?: string };
export function Ranking({ itens, total, selecionado, onEscolher, limite = 8, vazio = "Nada no período." }: {
  itens: ItemRanking[]; total?: number; selecionado?: string; onEscolher?: (nome: string) => void; limite?: number; vazio?: string;
}) {
  const [todos, setTodos] = useState(false);
  if (!itens.length) return <p className="dash-vazio">{vazio}</p>;
  const max = Math.max(...itens.map((i) => i.valor));
  const vistos = todos ? itens : itens.slice(0, limite);
  return (
    <div className="dash-ranking">
      {vistos.map((i) => {
        const ativo = selecionado === i.nome, apagado = !!selecionado && !ativo;
        return (
          <button key={i.nome} type="button" className={`dash-barra${ativo ? " ativo" : ""}${apagado ? " apagado" : ""}`} onClick={() => onEscolher?.(i.nome)}
            title={onEscolher ? (ativo ? "Clique para tirar o filtro" : "Clique para filtrar o dashboard") : undefined}>
            <span className="dash-barra-nome">{i.nome}</span>
            <span className="dash-barra-trilho"><span style={{ width: `${Math.max(2, (i.valor / max) * 100)}%` }} /></span>
            <span className="dash-barra-valor">{fmt(i.valor)}{total ? <small>{Math.round((i.valor / total) * 100)}%</small> : null}</span>
          </button>
        );
      })}
      {itens.length > limite && <button type="button" className="btn-link" onClick={() => setTodos(!todos)}>{todos ? "Mostrar menos" : `Mostrar todos (${itens.length})`}</button>}
    </div>
  );
}

// Barra única dividida em partes (ex.: resultado da manutenção)
export function Partes({ partes }: { partes: { nome: string; valor: number; cor: string }[] }) {
  const total = partes.reduce((a, p) => a + p.valor, 0);
  if (!total) return null;
  return (
    <div className="dash-partes">
      <div className="dash-partes-barra">{partes.filter((p) => p.valor).map((p) => <span key={p.nome} style={{ flex: p.valor, background: p.cor }} title={`${p.nome}: ${fmt(p.valor)}`} />)}</div>
      <Legenda series={partes} />
    </div>
  );
}
