"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { sb } from "@/lib/supabase";
import { montar, chave, fmtMac, diasEntre, ROTULO_RESULTADO, SITUACAO_RST, type Dados, type Triagem, type Resultado } from "./dados";
import { Linhas, Legenda, Ranking, Partes, CORES, COR_OUTROS, type Serie, type ItemRanking } from "./graficos";

type Agrupar = "dia" | "semana" | "mes";
type Situacao = "todas" | "com_falha" | "sem_falha" | "solucionadas" | "aguardando";
type VerPor = "resumo" | "falhas" | "sintomas" | "causas" | "componentes";
type Filtros = {
  preset: "7" | "30" | "90" | "tudo" | "personalizado"; de: string; ate: string; agrupar: Agrupar;
  modelos: string[]; tecnico: string; falha: string; sintoma: string; causa: string; componente: string; situacao: Situacao; verPor: VerPor;
};

const fmt = (n: number) => n.toLocaleString("pt-BR");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const dataBR = (dia: string) => { const [a, m, d] = dia.split("-"); return `${d}/${m}/${a}`; };
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const COR_RESULTADO: Record<Resultado | "aguardando", string> = { reparada: CORES[0], sem_falha: CORES[2], nao_precisou: CORES[6], aguardando: CORES[3] };
const SEM_COMPONENTE = new Set(["PLACA SEM FALHA", "NAO POSSUI MANUTENCAO"]);
const componentesTrocados = (t: Triagem) => (t.man?.resultado === "reparada" ? t.man.componentes.filter((c) => !SEM_COMPONENTE.has(chave(c))) : []);
const mediana = (v: number[]) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const media = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const horas = (h: number | null) => (h === null ? "—" : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h` : `${Math.round(h / 24).toLocaleString("pt-BR")} dias`);
const dias = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ${n === 1 ? "dia" : "dias"}`);

function somarDias(dia: string, n: number) { const d = new Date(dia + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function inicioBalde(dia: string, g: Agrupar) {
  if (g === "dia") return dia;
  if (g === "mes") return dia.slice(0, 8) + "01";
  const d = new Date(dia + "T12:00:00Z"); const w = (d.getUTCDay() + 6) % 7; return somarDias(dia, -w);
}
function baldes(de: string, ate: string, g: Agrupar) {
  const r: { ini: string; fim: string; rot: string }[] = [];
  let ini = inicioBalde(de, g);
  while (ini <= ate) {
    let prox: string;
    if (g === "dia") prox = somarDias(ini, 1);
    else if (g === "semana") prox = somarDias(ini, 7);
    else { const [a, m] = ini.split("-").map(Number); prox = m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, "0")}-01`; }
    const fim = somarDias(prox, -1);
    const [a, m, d] = ini.split("-");
    r.push({ ini, fim: fim > ate ? ate : fim, rot: g === "mes" ? `${MESES[Number(m) - 1]}/${a.slice(2)}` : `${d}/${m}` });
    ini = prox;
  }
  return r;
}
function contar(lista: string[][]): ItemRanking[] {
  const m = new Map<string, number>();
  for (const itens of lista) for (const i of new Set(itens)) m.set(i, (m.get(i) || 0) + 1);
  return [...m].map(([nome, valor]) => ({ nome, valor })).sort((a, b) => b.valor - a.valor || a.nome.localeCompare(b.nome));
}
function itensDe(t: Triagem, d: Exclude<VerPor, "resumo">) {
  if (d === "falhas") return t.falhas.filter((f) => chave(f) !== "SEM FALHA");
  if (d === "sintomas") return t.sintomas;
  if (d === "causas") return t.causas.map((c) => c.nome);
  return componentesTrocados(t);
}

export default function Dashboard() {
  const router = useRouter();
  const [eu, setEu] = useState<{ nome: string; papel: string } | null>(null);
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [verMatriz, setVerMatriz] = useState(false);
  const [f, setF] = useState<Filtros>({ preset: "tudo", de: "", ate: "", agrupar: "semana", modelos: [], tecnico: "", falha: "", sintoma: "", causa: "", componente: "", situacao: "todas", verPor: "resumo" });
  const mudar = (p: Partial<Filtros>) => setF((x) => ({ ...x, ...p }));

  useEffect(() => {
    (async () => {
      const { data } = await sb.auth.getSession();
      if (!data.session) { router.replace("/"); return; }
      const { data: p } = await sb.from("perfis").select("nome, papel, ativo").eq("id", data.session.user.id).maybeSingle();
      if (!p || !p.ativo || !["admin", "supervisor"].includes(p.papel)) { setErro("O dashboard completo é só para supervisores e administradores."); return; }
      setEu(p);
      const r = await sb.rpc("dash_std");
      if (r.error) { setErro("Não foi possível carregar os dados: " + r.error.message); return; }
      setDados(montar(r.data as any));
    })();
  }, [router]);

  const primeiroDia = useMemo(() => dados?.triagem.reduce((m, t) => (t.dia < m ? t.dia : m), dados.hoje) || "", [dados]);
  const periodo = useMemo(() => {
    if (!dados) return { de: "", ate: "" };
    const ate = f.preset === "personalizado" && f.ate ? f.ate : dados.hoje;
    const de = f.preset === "personalizado" ? (f.de || primeiroDia) : f.preset === "tudo" ? primeiroDia : somarDias(dados.hoje, -(Number(f.preset) - 1));
    return { de, ate };
  }, [dados, f.preset, f.de, f.ate, primeiroDia]);

  // opções dos filtros (todas as datas, mais usadas primeiro)
  const opcoes = useMemo(() => {
    if (!dados) return null;
    const t = dados.triagem;
    return {
      modelos: contar(t.map((x) => [x.modelo])).map((i) => i.nome),
      tecnicos: contar(t.map((x) => [x.tecnico])).map((i) => i.nome),
      falhas: contar(t.map((x) => itensDe(x, "falhas"))).map((i) => i.nome),
      sintomas: contar(t.map((x) => itensDe(x, "sintomas"))).map((i) => i.nome),
      causas: contar(t.map((x) => itensDe(x, "causas"))).map((i) => i.nome),
      componentes: contar(t.map((x) => itensDe(x, "componentes"))).map((i) => i.nome),
    };
  }, [dados]);

  const base = useMemo(() => {
    if (!dados) return [];
    return dados.triagem.filter((t) => t.dia >= periodo.de && t.dia <= periodo.ate
      && (!f.modelos.length || f.modelos.includes(t.modelo)) && (!f.tecnico || t.tecnico === f.tecnico)
      && (!f.falha || t.falhas.includes(f.falha)) && (!f.sintoma || t.sintomas.includes(f.sintoma))
      && (!f.causa || t.causas.some((c) => c.nome === f.causa)) && (!f.componente || componentesTrocados(t).includes(f.componente))
      && (f.situacao === "todas" || (f.situacao === "com_falha" && t.temFalha) || (f.situacao === "sem_falha" && !t.temFalha)
        || (f.situacao === "solucionadas" && !!t.man) || (f.situacao === "aguardando" && t.temFalha && !t.man)));
  }, [dados, periodo, f]);

  const r = useMemo(() => {
    if (!dados) return null;
    const comFalha = base.filter((t) => t.temFalha);
    const passaram = base.filter((t) => t.man);
    const passaramFalha = comFalha.filter((t) => t.man);
    const aguardando = comFalha.filter((t) => !t.man).sort((a, b) => (b.diasEsperando || 0) - (a.diasEsperando || 0));
    const porResultado = (res: Resultado) => passaram.filter((t) => t.man!.resultado === res).length;
    const espera = aguardando.map((t) => t.diasEsperando || 0);
    const ateMan = passaram.map((t) => t.horasAteManutencao || 0);

    // acumulado
    const b = baldes(periodo.de, periodo.ate, f.agrupar);
    const idx = (dia: string) => { let lo = 0, hi = b.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (b[m].ini <= dia) lo = m; else hi = m - 1; } return lo; };
    const acumular = (dias: string[]) => { const v = new Array(b.length).fill(0); for (const d of dias) if (d >= periodo.de && d <= periodo.ate) v[idx(d)]++; for (let i = 1; i < v.length; i++) v[i] += v[i - 1]; return v; };
    let series: Serie[];
    if (f.verPor === "resumo") {
      const aguard = b.map((x) => comFalha.filter((t) => t.dia <= x.fim && (!t.man || t.man.dia > x.fim)).length);
      series = [
        { nome: "Triadas", cor: CORES[0], valores: acumular(base.map((t) => t.dia)) },
        { nome: "Com falha", cor: CORES[1], valores: acumular(comFalha.map((t) => t.dia)) },
        { nome: "Passaram pela manutenção", cor: CORES[2], valores: acumular(passaram.map((t) => t.man!.dia)) },
        { nome: "Aguardando manutenção (no fim de cada período)", cor: CORES[3], valores: aguard, tracejada: true },
      ];
    } else {
      // as 5 mais frequentes no histórico todo mantêm sempre a mesma cor
      const globais = contar(dados.triagem.map((t) => itensDe(t, f.verPor as any))).slice(0, 5).map((i) => i.nome);
      series = globais.map((nome, i) => ({ nome, cor: CORES[i], valores: acumular(base.filter((t) => itensDe(t, f.verPor as any).includes(nome)).map((t) => t.dia)) }));
      const outros = base.filter((t) => itensDe(t, f.verPor as any).some((n) => !globais.includes(n)));
      if (outros.length) series.push({ nome: "Outros", cor: COR_OUTROS, valores: acumular(outros.map((t) => t.dia)) });
      series = series.filter((s) => s.valores[s.valores.length - 1] > 0);
    }

    // falha encontrada x resultado da manutenção
    const matriz = contar(comFalha.map((t) => itensDe(t, "falhas"))).map(({ nome, valor }) => {
      const ts = comFalha.filter((t) => t.falhas.includes(nome));
      const ag = ts.filter((t) => !t.man);
      return {
        nome, total: valor,
        reparada: ts.filter((t) => t.man?.resultado === "reparada").length,
        sem_falha: ts.filter((t) => t.man?.resultado === "sem_falha").length,
        nao_precisou: ts.filter((t) => t.man?.resultado === "nao_precisou").length,
        aguardando: ag.length, espera: media(ag.map((t) => t.diasEsperando || 0)),
        componentes: contar(ts.map(componentesTrocados)).slice(0, 3),
        causas: contar(ts.map((t) => t.causas.map((c) => c.nome))).slice(0, 3),
      };
    });

    const rst = dados.rst.filter((x) => x.dia >= periodo.de && x.dia <= periodo.ate);
    return {
      comFalha, passaram, passaramFalha, aguardando, porResultado, espera, ateMan, b, series, matriz, rst,
      rankings: {
        falhas: contar(base.map((t) => itensDe(t, "falhas"))),
        sintomas: contar(base.map((t) => itensDe(t, "sintomas"))),
        causas: contar(base.map((t) => itensDe(t, "causas"))),
        componentes: contar(base.map((t) => itensDe(t, "componentes"))),
      },
      semSintoma: base.filter((t) => !t.sintomas.length).length,
      causaOrigem: { triagem: base.filter((t) => t.causas[0]?.origem === "triagem").length, manutencao: base.filter((t) => t.causas[0]?.origem === "manutencao").length },
    };
  }, [dados, base, periodo, f.agrupar, f.verPor]);

  if (erro) return <main className="carregando">{erro} <a className="btn-link" href="/">Voltar</a></main>;
  if (!dados || !r || !opcoes) return <main className="carregando">Carregando o dashboard…</main>;

  const alternarFiltro = (campo: "falha" | "sintoma" | "causa" | "componente") => (nome: string) => mudar({ [campo]: f[campo] === nome ? "" : nome } as any);
  const ativos = [
    f.modelos.length ? { r: `Modelo: ${f.modelos.join(", ")}`, l: () => mudar({ modelos: [] }) } : null,
    f.tecnico ? { r: `Técnico: ${f.tecnico}`, l: () => mudar({ tecnico: "" }) } : null,
    f.falha ? { r: `Falha: ${f.falha}`, l: () => mudar({ falha: "" }) } : null,
    f.sintoma ? { r: `Sintoma: ${f.sintoma}`, l: () => mudar({ sintoma: "" }) } : null,
    f.causa ? { r: `Causa: ${f.causa}`, l: () => mudar({ causa: "" }) } : null,
    f.componente ? { r: `Componente: ${f.componente}`, l: () => mudar({ componente: "" }) } : null,
    f.situacao !== "todas" ? { r: `Situação: ${({ com_falha: "com falha", sem_falha: "sem falha", solucionadas: "passaram pela manutenção", aguardando: "aguardando manutenção" } as any)[f.situacao]}`, l: () => mudar({ situacao: "todas" }) } : null,
  ].filter(Boolean) as { r: string; l: () => void }[];
  const limpar = () => mudar({ modelos: [], tecnico: "", falha: "", sintoma: "", causa: "", componente: "", situacao: "todas" });

  function exportar() {
    const cab = ["Data triagem", "Técnico triagem", "Modelo", "ID", "MAC", "Falha encontrada", "Sintoma (obs. técnico externo)", "Causa", "Origem da causa", "Detalhes", "Comentários",
      "Data manutenção", "Técnico manutenção", "Resultado", "Componentes", "Descrição manutenção", "Dias até manutenção", "Dias aguardando"];
    const linhas = base.map((t) => [dataBR(t.dia), t.tecnico, t.modelo, t.id, fmtMac(t.mac), t.falhas.join(", "), t.sintomas.join(", "), t.causas.map((c) => c.nome).join(", "),
      t.causas[0] ? (t.causas[0].origem === "triagem" ? "Submotivo da triagem" : "Componente da manutenção") : "", t.detalhes, t.comentarios,
      t.man ? dataBR(t.man.dia) : "", t.man?.tecnico || "", t.man ? ROTULO_RESULTADO[t.man.resultado] : t.temFalha ? "Aguardando manutenção" : "",
      t.man?.componentes.join(", ") || "", t.man?.descricao || "", t.diasAteManutencao ?? "", t.diasEsperando ?? ""]);
    const csv = [cab, ...linhas].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = `dashboard_std_${periodo.de}_a_${periodo.ate}.csv`; a.click();
  }

  const rstFalha = r.rst.filter((x) => x.temFalha);
  const rstProblema = rstFalha.filter((x) => x.situacao !== "aguardando_manutencao");
  const ultimo = r.series.length ? r.series.map((s) => ({ nome: s.nome, cor: s.cor, valor: s.valores[s.valores.length - 1], tracejada: s.tracejada })) : [];

  return (
    <div className="dash">
      <header className="topo">
        <div className="topo-marca"><img src="/logo.png" alt="Sillion" /><span>Dashboard STD</span></div>
        <div className="topo-quem">
          {eu?.papel === "admin" && <a className="btn-link claro" href="/painel">Painel</a>}
          <a className="btn-link claro" href="/app">Responder formulários</a>
          <span>{eu?.nome}</span>
          <button className="btn-link claro" onClick={async () => { await sb.auth.signOut({ scope: "local" }); router.replace("/"); }}>Sair</button>
        </div>
      </header>

      <div className="dash-corpo">
        <aside className={`dash-filtros${filtrosAbertos ? " aberto" : ""}`}>
          <button type="button" className="dash-filtros-botao" onClick={() => setFiltrosAbertos(!filtrosAbertos)}>Filtros{ativos.length ? ` (${ativos.length})` : ""}<span>{filtrosAbertos ? "▴" : "▾"}</span></button>
          <div className="dash-filtros-conteudo">
            <div className="dash-f"><span>Período</span>
              <div className="dash-pilulas">{([["7", "7 dias"], ["30", "30 dias"], ["90", "90 dias"], ["tudo", "Tudo"], ["personalizado", "Datas"]] as const).map(([v, t]) =>
                <button key={v} type="button" className={f.preset === v ? "ativo" : ""} onClick={() => mudar({ preset: v, de: f.de || periodo.de, ate: f.ate || periodo.ate })}>{t}</button>)}</div>
              {f.preset === "personalizado" && <div className="dash-datas">
                <input type="date" value={f.de || periodo.de} min={primeiroDia} max={f.ate || dados.hoje} onChange={(e) => mudar({ de: e.target.value })} />
                <input type="date" value={f.ate || periodo.ate} min={f.de || primeiroDia} max={dados.hoje} onChange={(e) => mudar({ ate: e.target.value })} /></div>}
              <small>{dataBR(periodo.de)} a {dataBR(periodo.ate)}</small>
            </div>
            <div className="dash-f"><span>Agrupar gráfico por</span>
              <div className="dash-pilulas">{([["dia", "Dia"], ["semana", "Semana"], ["mes", "Mês"]] as const).map(([v, t]) =>
                <button key={v} type="button" className={f.agrupar === v ? "ativo" : ""} onClick={() => mudar({ agrupar: v })}>{t}</button>)}</div></div>
            <div className="dash-f"><span>Situação</span>
              <select value={f.situacao} onChange={(e) => mudar({ situacao: e.target.value as Situacao })}>
                <option value="todas">Todas as placas triadas</option><option value="com_falha">Com falha</option><option value="sem_falha">Sem falha na triagem</option>
                <option value="solucionadas">Passaram pela manutenção</option><option value="aguardando">Aguardando manutenção</option></select></div>
            <div className="dash-f"><span>Modelo</span>
              <div className="dash-pilulas">{opcoes.modelos.map((m) => <button key={m} type="button" className={f.modelos.includes(m) ? "ativo" : ""}
                onClick={() => mudar({ modelos: f.modelos.includes(m) ? f.modelos.filter((x) => x !== m) : [...f.modelos, m] })}>{m}</button>)}</div></div>
            <Seletor rotulo="Técnico da triagem" valor={f.tecnico} opcoes={opcoes.tecnicos} onMudar={(v) => mudar({ tecnico: v })} />
            <Seletor rotulo="Falha encontrada" valor={f.falha} opcoes={opcoes.falhas} onMudar={(v) => mudar({ falha: v })} />
            <Seletor rotulo="Sintoma (obs. do técnico externo)" valor={f.sintoma} opcoes={opcoes.sintomas} onMudar={(v) => mudar({ sintoma: v })} />
            <Seletor rotulo="Causa" valor={f.causa} opcoes={opcoes.causas} onMudar={(v) => mudar({ causa: v })} />
            <Seletor rotulo="Componente trocado" valor={f.componente} opcoes={opcoes.componentes} onMudar={(v) => mudar({ componente: v })} />
            {!!ativos.length && <button type="button" className="btn btn-secundario" onClick={limpar}>Limpar filtros</button>}
            <p className="fraco dash-nota">Dados da planilha Central Geral, atualizados a cada 30 min{dados.atualizadoEm ? ` (última leitura ${new Date(dados.atualizadoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })})` : ""}.</p>
          </div>
        </aside>

        <main className="dash-principal">
          <div className="dash-cab">
            <div><h1>Triagem e manutenção de STD</h1>
              <p className="sub">A placa da triagem é ligada à manutenção pelo MAC. A causa vem do submotivo da triagem e, quando não houver, do componente trocado na manutenção.</p></div>
            <button className="btn btn-secundario curto" onClick={exportar} disabled={!base.length}>Exportar CSV</button>
          </div>
          {!!ativos.length && <div className="dash-ativos">{ativos.map((a) => <button key={a.r} type="button" onClick={a.l}>{a.r} <span>×</span></button>)}
            <button type="button" className="btn-link" onClick={limpar}>Limpar tudo</button></div>}

          <section className="dash-cartoes">
            <Cartao rotulo="Triadas" valor={fmt(base.length)} detalhe={`${fmt(base.length - r.comFalha.length)} sem falha`} />
            <Cartao rotulo="Com falha" valor={fmt(r.comFalha.length)} detalhe={`${pct(r.comFalha.length, base.length)} das triadas`} />
            <Cartao rotulo="Passaram pela manutenção" valor={fmt(r.passaram.length)} detalhe={`${pct(r.passaram.length, base.length)} de todas · ${pct(r.passaramFalha.length, r.comFalha.length)} das com falha`} />
            <Cartao rotulo="Aguardando manutenção" valor={fmt(r.aguardando.length)} detalhe={r.aguardando.length ? `espera média ${dias(media(r.espera) && Math.round(media(r.espera)!))} · maior ${dias(Math.max(...r.espera))}` : "nenhuma com falha esperando"} alerta={r.aguardando.length > 0} />
            <Cartao rotulo="Tempo até a manutenção" valor={horas(mediana(r.ateMan))} detalhe={r.ateMan.length ? `mediana · ${pct(r.ateMan.filter((h) => h < 24).length, r.ateMan.length)} em menos de 24 h · média ${horas(media(r.ateMan))}` : "nenhuma passou ainda"} />
            <Cartao rotulo="Falhas vistas só no RST_Mini" valor={fmt(rstProblema.length)} detalhe={`de ${fmt(rstFalha.length)} falhas no RST_Mini no período`} alerta={rstProblema.length > 0} />
          </section>

          <section className="cartao dash-bloco">
            <div className="dash-bloco-cab">
              <div><h2>Acumulado no período</h2>
                <p className="sub">{f.verPor === "resumo" ? "Total acumulado desde o início do período. A linha tracejada é o estoque de placas com falha ainda sem manutenção." : "Placas acumuladas por item (as 5 mais frequentes do histórico; o resto em Outros)."}</p></div>
              <div className="dash-pilulas">{([["resumo", "Resumo"], ["falhas", "Falhas"], ["sintomas", "Sintomas"], ["causas", "Causas"], ["componentes", "Componentes"]] as const).map(([v, t]) =>
                <button key={v} type="button" className={f.verPor === v ? "ativo" : ""} onClick={() => mudar({ verPor: v })}>{t}</button>)}</div>
            </div>
            <Legenda series={ultimo} />
            <Linhas rotulos={r.b.map((x) => x.rot)} series={r.series} vazio="Nenhuma placa com esses filtros." />
            <details className="dash-tabela-grafico"><summary>Ver os números em tabela</summary>
              <div className="tabela-caixa"><table className="tabela"><thead><tr><th>Período</th>{r.series.map((s) => <th key={s.nome}>{s.nome}</th>)}</tr></thead>
                <tbody>{r.b.map((x, i) => <tr key={x.ini}><td>{x.rot}</td>{r.series.map((s) => <td key={s.nome}>{fmt(s.valores[i])}</td>)}</tr>)}</tbody></table></div></details>
          </section>

          <section className="cartao dash-bloco">
            <h2>O que foi solucionado</h2>
            <p className="sub">Resultado da manutenção das {fmt(r.passaram.length)} placas que já passaram por ela, e as que ainda esperam.</p>
            <Partes partes={[
              { nome: ROTULO_RESULTADO.reparada, valor: r.porResultado("reparada"), cor: COR_RESULTADO.reparada },
              { nome: ROTULO_RESULTADO.sem_falha, valor: r.porResultado("sem_falha"), cor: COR_RESULTADO.sem_falha },
              { nome: ROTULO_RESULTADO.nao_precisou, valor: r.porResultado("nao_precisou"), cor: COR_RESULTADO.nao_precisou },
              { nome: "Aguardando manutenção", valor: r.aguardando.length, cor: COR_RESULTADO.aguardando },
            ]} />
          </section>

          <div className="dash-grade-2">
            <section className="cartao dash-bloco"><h2>Falhas encontradas</h2><p className="sub">Clique numa barra para filtrar tudo por ela.</p>
              <Ranking itens={r.rankings.falhas} total={r.comFalha.length} selecionado={f.falha} onEscolher={alternarFiltro("falha")} vazio="Nenhuma falha no período." /></section>
            <section className="cartao dash-bloco"><h2>Sintomas</h2><p className="sub">Observação do técnico externo. % sobre as {fmt(base.length - r.semSintoma)} placas com sintoma informado ({fmt(r.semSintoma)} sem).</p>
              <Ranking itens={r.rankings.sintomas} total={base.length - r.semSintoma} selecionado={f.sintoma} onEscolher={alternarFiltro("sintoma")} vazio="Nenhum sintoma informado." /></section>
            <section className="cartao dash-bloco"><h2>Causas</h2><p className="sub">{fmt(r.causaOrigem.triagem)} pelo submotivo da triagem e {fmt(r.causaOrigem.manutencao)} pelo componente trocado na manutenção.</p>
              <Ranking itens={r.rankings.causas} total={r.comFalha.length} selecionado={f.causa} onEscolher={alternarFiltro("causa")} vazio="Nenhuma causa identificada." /></section>
            <section className="cartao dash-bloco"><h2>Componentes trocados</h2><p className="sub">O que foi feito nas placas reparadas.</p>
              <Ranking itens={r.rankings.componentes} total={r.porResultado("reparada")} selecionado={f.componente} onEscolher={alternarFiltro("componente")} vazio="Nenhum componente trocado." /></section>
          </div>

          <section className="cartao dash-bloco">
            <h2>Falha encontrada × o que aconteceu na manutenção</h2>
            <div className="tabela-caixa"><table className="tabela dash-matriz">
              <thead><tr><th>Falha</th><th>Placas</th><th>Reparadas</th><th>Sem falha</th><th>Não precisou</th><th>Aguardando</th><th>Espera média</th><th>Principais causas</th></tr></thead>
              <tbody>{(verMatriz ? r.matriz : r.matriz.slice(0, 10)).map((m) => (
                <tr key={m.nome} className="clicavel" onClick={() => alternarFiltro("falha")(m.nome)}>
                  <td><b>{m.nome}</b></td><td>{fmt(m.total)}</td><td>{fmt(m.reparada)}</td><td>{fmt(m.sem_falha)}</td><td>{fmt(m.nao_precisou)}</td>
                  <td className={m.aguardando ? "txt-aviso" : ""}>{fmt(m.aguardando)}</td><td>{m.espera === null ? "—" : dias(Math.round(m.espera))}</td>
                  <td className="fraco">{m.causas.map((c) => `${c.nome} (${c.valor})`).join(", ") || "—"}</td>
                </tr>))}
                {!r.matriz.length && <tr><td colSpan={8} className="vazio">Nenhuma falha no período.</td></tr>}</tbody></table></div>
            {r.matriz.length > 10 && <button type="button" className="btn-link" onClick={() => setVerMatriz(!verMatriz)}>{verMatriz ? "Mostrar menos" : `Mostrar todas (${r.matriz.length})`}</button>}
          </section>

          <section className="cartao dash-bloco">
            <h2>Aguardando manutenção</h2>
            <p className="sub">Placas com falha na triagem que ainda não aparecem na manutenção (pelo MAC), da espera mais longa para a mais curta.</p>
            <ListaAguardando itens={r.aguardando} />
          </section>

          <section className="cartao dash-bloco">
            <h2>Vistas só no RST_Mini</h2>
            <p className="sub">Falhas que a triagem de RST_Mini encontrou e que a triagem ou a manutenção de placas não pegaram, ligadas pelo ID. Mostram onde o ID ou o MAC registrado pode estar errado, ou onde a falha passou.</p>
            <div className="dash-mini-cartoes">
              {(["id_nao_encontrado", "triagem_sem_falha", "apos_manutencao", "aguardando_manutencao"] as const).map((s) =>
                <div key={s}><span>{SITUACAO_RST[s]}</span><strong>{fmt(rstFalha.filter((x) => x.situacao === s).length)}</strong></div>)}
            </div>
            <div className="tabela-caixa"><table className="tabela">
              <thead><tr><th>RST_Mini</th><th>ID</th><th>Falha no RST_Mini</th><th>Situação</th><th>Triagem</th><th>Manutenção</th><th>Comentário</th></tr></thead>
              <tbody>{rstFalha.slice().sort((a, b) => b.ts.getTime() - a.ts.getTime()).map((x) => (
                <tr key={x.n}><td className="nowrap">{dataBR(x.dia)}</td><td>{x.id || "—"}</td><td>{x.falhas.join(", ")}</td>
                  <td><span className={`selo ${x.situacao === "aguardando_manutencao" ? "aviso" : "erro"}`}>{SITUACAO_RST[x.situacao]}</span></td>
                  <td className="fraco">{x.triagem ? `${dataBR(x.triagem.dia)} · ${x.triagem.falhas.join(", ")}` : "—"}</td>
                  <td className="fraco">{x.triagem?.man ? `${dataBR(x.triagem.man.dia)} · ${x.triagem.man.componentes.join(", ")}` : "—"}</td>
                  <td className="fraco">{x.comentarios || "—"}</td></tr>))}
                {!rstFalha.length && <tr><td colSpan={7} className="vazio">Nenhuma falha no RST_Mini no período.</td></tr>}</tbody></table></div>
          </section>

          <section className="cartao dash-bloco">
            <h2>Placas ({fmt(base.length)})</h2>
            <ListaPlacas itens={base} />
          </section>
          {!!dados.manSemTriagem.length && <p className="fraco dash-nota">{fmt(dados.manSemTriagem.length)} registros de manutenção (histórico todo) não acharam triagem com o mesmo MAC e não entram nas contas.</p>}
        </main>
      </div>
    </div>
  );
}

function Seletor({ rotulo, valor, opcoes, onMudar }: { rotulo: string; valor: string; opcoes: string[]; onMudar: (v: string) => void }) {
  return <label className="dash-f"><span>{rotulo}</span>
    <select value={valor} onChange={(e) => onMudar(e.target.value)}><option value="">Todos</option>{opcoes.map((o) => <option key={o} value={o}>{o}</option>)}</select></label>;
}
function Cartao({ rotulo, valor, detalhe, alerta }: { rotulo: string; valor: string; detalhe?: string; alerta?: boolean }) {
  return <div className={`dash-cartao${alerta ? " dash-cartao-alerta" : ""}`}><span>{rotulo}</span><strong>{valor}</strong>{detalhe && <small>{detalhe}</small>}</div>;
}
function ListaAguardando({ itens }: { itens: Triagem[] }) {
  const [todos, setTodos] = useState(false);
  const vistos = todos ? itens : itens.slice(0, 15);
  return <>
    <div className="tabela-caixa"><table className="tabela">
      <thead><tr><th>Espera</th><th>Triagem</th><th>ID</th><th>MAC</th><th>Modelo</th><th>Falha</th><th>Sintoma</th><th>Técnico</th></tr></thead>
      <tbody>{vistos.map((t) => (
        <tr key={t.n}><td className="nowrap"><span className={`selo ${(t.diasEsperando || 0) > 15 ? "erro" : (t.diasEsperando || 0) > 7 ? "aviso" : "ok"}`}>{dias(t.diasEsperando)}</span></td>
          <td className="nowrap">{dataBR(t.dia)}</td><td>{t.id || "—"}</td><td className="nowrap"><code>{fmtMac(t.mac) || "sem MAC"}</code></td><td>{t.modelo}</td>
          <td>{t.falhas.join(", ")}</td><td className="fraco">{t.sintomas.join(", ") || "—"}</td><td className="fraco">{t.tecnico}</td></tr>))}
        {!itens.length && <tr><td colSpan={8} className="vazio">Nenhuma placa aguardando.</td></tr>}</tbody></table></div>
    {itens.length > 15 && <button type="button" className="btn-link" onClick={() => setTodos(!todos)}>{todos ? "Mostrar menos" : `Mostrar todas (${itens.length})`}</button>}
  </>;
}
function ListaPlacas({ itens }: { itens: Triagem[] }) {
  const [limite, setLimite] = useState(25);
  const ordenadas = useMemo(() => [...itens].sort((a, b) => b.ts.getTime() - a.ts.getTime()), [itens]);
  return <>
    <div className="tabela-caixa"><table className="tabela">
      <thead><tr><th>Triagem</th><th>ID</th><th>MAC</th><th>Modelo</th><th>Falha</th><th>Sintoma</th><th>Causa</th><th>Manutenção</th></tr></thead>
      <tbody>{ordenadas.slice(0, limite).map((t) => (
        <tr key={t.n}><td className="nowrap">{dataBR(t.dia)}<div className="fraco">{t.tecnico}</div></td><td>{t.id || "—"}</td><td className="nowrap"><code>{fmtMac(t.mac) || "sem MAC"}</code></td><td>{t.modelo}</td>
          <td>{t.falhas.join(", ") || "—"}</td><td className="fraco">{t.sintomas.join(", ") || "—"}</td><td className="fraco">{t.causas.map((c) => c.nome).join(", ") || "—"}</td>
          <td>{t.man ? <><span className="selo ok">{ROTULO_RESULTADO[t.man.resultado]}</span><div className="fraco">{dataBR(t.man.dia)} · {diasEntre(t.dia, t.man.dia)} d · {t.man.componentes.filter((c) => !SEM_COMPONENTE.has(chave(c))).join(", ") || ""}</div></>
            : t.temFalha ? <span className="selo aviso">Aguardando · {dias(t.diasEsperando)}</span> : <span className="fraco">Sem falha</span>}</td></tr>))}
        {!itens.length && <tr><td colSpan={8} className="vazio">Nenhuma placa com esses filtros.</td></tr>}</tbody></table></div>
    {itens.length > limite && <button type="button" className="btn-link" onClick={() => setLimite(limite + 50)}>Mostrar mais ({fmt(itens.length - limite)} restantes)</button>}
  </>;
}
