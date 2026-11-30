"use client";
// Conferência App x Forms (piloto a partir de 30/11/2026).
// Compara cada resposta enviada pelo app com a linha que o mesmo operador lançou no Google Forms
// (planilhas antigas, enviadas ao Supabase pelo script da planilha a cada 30 min).
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { sb } from "@/lib/supabase";

type Campo = { chave: string; rotulo: string; tipo: string; causas?: Record<string, string[]>; causa_chave?: string };
type Form = { slug: string; titulo: string; aba_planilha: string; campos: Campo[]; colunas_planilha: { origem: string; titulo: string }[] };
type Resp = { id: string; formulario: string; preenchido_em: string; email_registrado: string | null; dados: Record<string, string | string[]>; perfis?: { nome: string; papel: string } | null };
type LinhaForms = { id: number; aba: string; carimbo: string; linha: string[] };
// Campos que identificam o equipamento em cada formulário (para achar a mesma peça no Forms).
// O MAC não entra: no app ele pode ficar em branco, então não serve para achar nem para comparar.
const IDENT: Record<string, string[]> = {
  placas_danificadas: ["id_rastr"], manutencao_placas: [], rst_mini: ["id_rst"],
  streamax_geral: ["serial"], insumos: ["id"],
};
// O que se compara (critério do Dan, 30/11): só a falha encontrada e a observação do técnico.
// Quando aparece "OUTROS", compara também o que foi escrito nos comentários.
// Formulários fora desta lista comparam os campos de escolha, sem identificadores, MAC e textos.
const COMPARAR: Record<string, { campos: string[]; outros: string[] }> = {
  placas_danificadas: { campos: ["falha", "obs"], outros: ["detalhes", "comentarios"] },
};
const NUNCA = new Set(["@carimbo", "@email", "causa", "mac"]);
const ROTULO_OUTROS = "Comentário (Outros)";
// Nomes antigos do Forms que valem o mesmo que o nome novo do app
const APELIDOS: Record<string, string> = { "RASTREADOR COM DEFEITO": "RST-MINI COM DEFEITO", "TRANSITOR": "TRANSISTOR" };

const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const normTexto = (s: string) => { let t = semAcento(String(s ?? "")).toUpperCase().replace(/\s+/g, " ").trim(); for (const [a, b] of Object.entries(APELIDOS)) t = t.split(a).join(b); return t; };
const normId = (s: string) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const conjunto = (s: string) => normTexto(s).split(/\s*,\s*/).filter((x) => x && x !== "OUTROS:" && x !== "OUTROS").sort().join(" | ");
const temOutros = (s: string) => /(^|,)\s*OUTROS\b/.test(normTexto(s));
// Textos escritos à mão: iguais quando, sem acento e pontuação, um contém o outro ou repetem metade das palavras
const palavras = (s: string) => new Set(semAcento(String(s ?? "")).toUpperCase().replace(/[^A-Z0-9]+/g, " ").split(" ").filter((w) => w.length >= 3));
function textoParecido(a: string, b: string) {
  const na = [...palavras(a)].join(" "), nb = [...palavras(b)].join(" ");
  if (!na && !nb) return true;
  if (!na || !nb) return false;
  if (na.includes(nb) || nb.includes(na)) return true;
  const A = palavras(a), B = palavras(b);
  const comuns = [...A].filter((w) => B.has(w)).length;
  return comuns / Math.min(A.size, B.size) >= 0.5;
}

// Data (dd/MM/yyyy HH:mm:ss) -> Date no fuso de Brasília
function dataForms(t: string) {
  const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return new Date(`${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}T${m[4].padStart(2, "0")}:${m[5]}:${m[6] || "00"}-03:00`);
}
const diaBR = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const horaBR = (d: Date) => d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const valorApp = (v: unknown) => Array.isArray(v) ? v.join(", ") : String(v ?? "");

type Diferenca = { campo: string; app: string; forms: string };
type Par = {
  r: Resp; f: Form; forms: LinhaForms | null; como: "id" | "horario" | null;
  difs: Diferenca[]; iguais: string[]; comparados: string[]; ident: string;
};

export default function Conferencia() {
  const [desde, setDesde] = useState("2026-11-30");
  const [formSel, setFormSel] = useState("");
  const [opSel, setOpSel] = useState("");
  const [d, setD] = useState<{ forms: Form[]; resps: Resp[]; linhas: LinhaForms[]; ultima: string | null } | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const [f, r, l, u] = await Promise.all([
      sb.from("formularios").select("slug, titulo, aba_planilha, campos, colunas_planilha").order("ordem"),
      sb.from("respostas").select("id, formulario, preenchido_em, email_registrado, dados, perfis(nome, papel)")
        .gte("preenchido_em", `${desde}T00:00:00-03:00`).order("preenchido_em").limit(5000),
      sb.from("forms_linhas").select("id, aba, carimbo, linha").is("removida_em", null).limit(20000),
      sb.from("forms_linhas").select("visto_ultimo_em").order("visto_ultimo_em", { ascending: false }).limit(1),
    ]);
    setD({ forms: (f.data || []) as any, resps: (r.data || []) as any, linhas: (l.data || []) as any, ultima: u.data?.[0]?.visto_ultimo_em || null });
  }, [desde]);
  useEffect(() => { carregar(); }, [carregar]);

  const resultado = useMemo(() => {
    if (!d) return null;
    const porSlug = new Map(d.forms.map((f) => [f.slug, f]));
    // linhas do Forms por aba, sem repetidas (mesmo carimbo + e-mail) e a partir da data escolhida
    const vistos = new Set<string>();
    const forms = d.linhas.map((l) => ({ ...l, data: dataForms(l.carimbo) }))
      .filter((l) => l.data && diaBR(l.data) >= desde)
      .filter((l) => { const k = `${l.aba}|${l.carimbo}|${l.linha[1] || ""}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
    const usados = new Set<number>();
    const pares: Par[] = [];
    // respostas de administrador são testes; só entram as dos operadores
    const resps = d.resps.filter((r) => porSlug.has(r.formulario) && r.perfis?.papel !== "admin");

    const idsDe = (r: Resp, f: Form) => (IDENT[f.slug] || []).map((k) => ({ k, i: f.colunas_planilha.findIndex((c) => c.origem === k), v: normId(valorApp(r.dados[k])) })).filter((x) => x.i >= 0 && x.v);
    // 1º todas as respostas que têm ID igual no Forms; depois, entre as que sobraram, os pares mais próximos no horário (até 20 min)
    const pareadas = new Map<string, { l: typeof forms[number]; como: "id" | "horario" }>();
    const candidatosDe = (r: Resp) => {
      const f = porSlug.get(r.formulario)!;
      const iEmail = f.colunas_planilha.findIndex((c) => c.origem === "@email");
      const quando = new Date(r.preenchido_em);
      const email = (r.email_registrado || "").toLowerCase();
      return forms.filter((l) => l.aba === f.aba_planilha && diaBR(l.data!) === diaBR(quando)
        && (iEmail < 0 || !email || String(l.linha[iEmail] || "").trim().toLowerCase() === email))
        .map((l) => ({ l, dist: Math.abs(l.data!.getTime() - quando.getTime()) }));
    };
    const ligar = (lista: { r: Resp; l: typeof forms[number]; dist: number }[], como: "id" | "horario") => {
      for (const x of lista.sort((a, b) => a.dist - b.dist)) {
        if (pareadas.has(x.r.id) || usados.has(x.l.id)) continue;
        usados.add(x.l.id); pareadas.set(x.r.id, { l: x.l, como });
      }
    };
    ligar(resps.flatMap((r) => { const ids = idsDe(r, porSlug.get(r.formulario)!); return candidatosDe(r).filter((c) => ids.some((x) => normId(c.l.linha[x.i]) === x.v)).map((c) => ({ r, ...c })); }), "id");
    ligar(resps.flatMap((r) => candidatosDe(r).filter((c) => c.dist <= 20 * 60e3).map((c) => ({ r, ...c }))), "horario");

    for (const r of resps) {
      const f = porSlug.get(r.formulario)!;
      const cols = f.colunas_planilha;
      const ids = idsDe(r, f);
      const achado = pareadas.get(r.id)?.l;
      const como: Par["como"] = pareadas.get(r.id)?.como ?? null;

      const difs: Diferenca[] = [], iguais: string[] = [], comparados: string[] = [];
      if (achado) {
        const val = (k: string) => { const i = cols.findIndex((c) => c.origem === k); return { a: valorApp(r.dados[k]), b: i >= 0 ? String(achado!.linha[i] ?? "") : "" }; };
        const nome = (k: string) => f.campos.find((x) => x.chave === k)?.rotulo || cols.find((c) => c.origem === k)?.titulo || k;
        const regra = COMPARAR[f.slug];
        const campos = regra ? regra.campos : cols.map((c) => c.origem).filter((k) => {
          const campo = f.campos.find((x) => x.chave === k);
          return !NUNCA.has(k) && !(IDENT[f.slug] || []).includes(k) && campo && campo.tipo !== "paragrafo" && campo.tipo !== "texto";
        });
        for (const k of campos) {
          const { a, b } = val(k);
          const campo = f.campos.find((x) => x.chave === k);
          const igual = campo?.tipo === "caixas" ? conjunto(a) === conjunto(b) : normTexto(a) === normTexto(b);
          comparados.push(nome(k));
          if (igual) iguais.push(nome(k)); else difs.push({ campo: nome(k), app: a, forms: b });
        }
        if (regra && campos.some((k) => { const { a, b } = val(k); return temOutros(a) || temOutros(b); })) {
          const a = regra.outros.map((k) => val(k).a).filter((x) => x.trim()).join(" / ");
          const b = regra.outros.map((k) => val(k).b).filter((x) => x.trim()).join(" / ");
          comparados.push(ROTULO_OUTROS);
          if (textoParecido(a, b)) iguais.push(ROTULO_OUTROS); else difs.push({ campo: ROTULO_OUTROS, app: a, forms: b });
        }
      }
      const ident = ids.map((x) => valorApp(r.dados[x.k])).join(" / ");
      pares.push({ r, f, forms: achado || null, como, difs, iguais, comparados, ident });
    }

    // Forms sem resposta no app: só dos operadores que usaram o app naquele dia e formulário
    const usouApp = new Set(resps.map((r) => `${r.formulario}|${(r.email_registrado || "").toLowerCase()}|${diaBR(new Date(r.preenchido_em))}`));
    const soForms = forms.filter((l) => !usados.has(l.id)).map((l) => {
      const f = d.forms.find((x) => x.aba_planilha === l.aba);
      if (!f) return null;
      const iEmail = f.colunas_planilha.findIndex((c) => c.origem === "@email");
      const email = iEmail >= 0 ? String(l.linha[iEmail] || "").trim().toLowerCase() : "";
      if (!email || !usouApp.has(`${f.slug}|${email}|${diaBR(l.data!)}`)) return null;
      const ident = (IDENT[f.slug] || []).map((k) => l.linha[f.colunas_planilha.findIndex((c) => c.origem === k)] || "").filter(Boolean).join(" / ");
      return { l, f, email, ident };
    }).filter(Boolean) as { l: typeof forms[number]; f: Form; email: string; ident: string }[];

    return { pares, soForms };
  }, [d, desde]);

  if (!d || !resultado) return <p className="sub">Carregando…</p>;

  const operadores = [...new Set(resultado.pares.map((p) => p.r.perfis?.nome || p.r.email_registrado || ""))].sort();
  const pares = resultado.pares.filter((p) => (!formSel || p.f.slug === formSel) && (!opSel || (p.r.perfis?.nome || p.r.email_registrado) === opSel));
  const soForms = resultado.soForms.filter((x) => !formSel || x.f.slug === formSel);
  const achados = pares.filter((p) => p.forms);
  const iguais = achados.filter((p) => !p.difs.length);
  const pct = (a: number, b: number) => b ? `${Math.round((a / b) * 100)}%` : "—";

  // concordância por campo
  const porCampo: Record<string, { ok: number; total: number }> = {};
  for (const p of achados) {
    for (const c of p.iguais) { porCampo[c] = porCampo[c] || { ok: 0, total: 0 }; porCampo[c].ok++; porCampo[c].total++; }
    for (const c of p.difs) { porCampo[c.campo] = porCampo[c.campo] || { ok: 0, total: 0 }; porCampo[c.campo].total++; }
  }

  function situacao(p: Par) {
    if (!p.forms) return <span className="selo erro">Não achada no Forms</span>;
    if (p.difs.length) return <span className="selo aviso">Com diferença</span>;
    return <span className="selo ok">Igual</span>;
  }

  function exportar() {
    const cab = ["Data/hora app", "Operador", "Formulário", "Identificador", "Situação", "Achada por", "Data/hora Forms", "Diferenças"];
    const linhas = pares.map((p) => [
      horaBR(new Date(p.r.preenchido_em)), p.r.perfis?.nome || p.r.email_registrado || "", p.f.titulo, p.ident,
      !p.forms ? "Não achada no Forms" : p.difs.length ? "Com diferença" : "Igual",
      p.como === "id" ? "Identificador" : p.como === "horario" ? "Horário" : "", p.forms?.carimbo || "",
      p.difs.map((x) => `${x.campo}: app "${x.app}" / Forms "${x.forms}"`).join(" | "),
    ]);
    for (const x of soForms) linhas.push([ "", x.email, x.f.titulo, x.ident, "Só no Forms", "", x.l.carimbo, "" ]);
    const csv = [cab, ...linhas].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = `conferencia_app_forms_desde_${desde}.csv`; a.click();
  }

  return (
    <section>
      <div className="secao-cab">
        <div>
          <h1>Conferência App x Forms</h1>
          <p className="sub">Cada resposta enviada pelo app é procurada no Google Forms do mesmo operador, no mesmo dia, pelo ID do equipamento (o MAC não é usado). Sem ID igual, vale o lançamento mais próximo em até 20 minutos. Compara só a falha encontrada e a observação do técnico; quando aparece "Outros", compara também o comentário escrito (conta como igual quando repete pelo menos metade das palavras). As linhas do Forms chegam a cada 30 minutos{d.ultima ? `; última leitura em ${horaBR(new Date(d.ultima))}` : ""}.</p>
        </div>
        <div className="filtros">
          <button className="btn btn-secundario curto" onClick={carregar}>Atualizar</button>
          <button className="btn btn-secundario curto" onClick={exportar} disabled={!pares.length && !soForms.length}>Exportar CSV</button>
        </div>
      </div>
      <div className="filtros">
        <label>Desde<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
        <label>Formulário<select value={formSel} onChange={(e) => setFormSel(e.target.value)}><option value="">Todos</option>{d.forms.map((f) => <option key={f.slug} value={f.slug}>{f.titulo}</option>)}</select></label>
        <label>Operador<select value={opSel} onChange={(e) => setOpSel(e.target.value)}><option value="">Todos</option>{operadores.map((o) => <option key={o} value={o}>{o}</option>)}</select></label>
      </div>

      <div className="indicadores">
        <div className="cartao ind"><span>Respostas no app</span><strong>{pares.length}</strong></div>
        <div className="cartao ind"><span>Achadas no Forms</span><strong>{achados.length}<small className="ind-pct">{pct(achados.length, pares.length)}</small></strong></div>
        <div className="cartao ind"><span>Falha e observação iguais</span><strong className={iguais.length < achados.length ? "txt-aviso" : ""}>{iguais.length}<small className="ind-pct">{pct(iguais.length, achados.length)}</small></strong></div>
        <div className="cartao ind"><span>Só no Forms (sem app)</span><strong className={soForms.length ? "txt-aviso" : ""}>{soForms.length}</strong></div>
      </div>

      {!!Object.keys(porCampo).length && (<>
        <h2>Concordância por campo</h2>
        <div className="tabela-caixa"><table className="tabela"><thead><tr><th>Campo</th><th>Iguais</th><th>Diferentes</th><th>Concordância</th></tr></thead>
          <tbody>{Object.entries(porCampo).sort((a, b) => a[1].ok / a[1].total - b[1].ok / b[1].total).map(([c, v]) => (
            <tr key={c}><td>{c}</td><td>{v.ok}</td><td>{v.total - v.ok}</td><td>{pct(v.ok, v.total)}</td></tr>))}</tbody></table></div>
      </>)}

      <h2>Respostas do app</h2>
      <div className="tabela-caixa">
        <table className="tabela">
          <thead><tr><th>App</th><th>Operador</th><th>Formulário</th><th>Identificador</th><th>Situação</th><th>Forms</th><th>Diferenças</th></tr></thead>
          <tbody>
            {[...pares].reverse().map((p) => (
              <Fragment key={p.r.id}>
                <tr className="clicavel" onClick={() => setAberto(aberto === p.r.id ? null : p.r.id)}>
                  <td className="nowrap">{horaBR(new Date(p.r.preenchido_em))}</td>
                  <td>{p.r.perfis?.nome || p.r.email_registrado}</td>
                  <td>{p.f.titulo}</td>
                  <td className="nowrap">{p.ident || "—"}</td>
                  <td>{situacao(p)}{p.como === "horario" && <div className="fraco">achada pelo horário</div>}</td>
                  <td className="nowrap">{p.forms?.carimbo.slice(0, 16) || "—"}</td>
                  <td>{p.difs.map((x) => x.campo).join(", ") || (p.forms ? "—" : "")}</td>
                </tr>
                {aberto === p.r.id && (
                  <tr className="detalhe"><td colSpan={7}>
                    <table className="tabela comparativo"><thead><tr><th>Coluna</th><th>App</th><th>Forms</th></tr></thead>
                      <tbody>
                        <tr><td>Data/hora</td><td>{horaBR(new Date(p.r.preenchido_em))}</td><td>{p.forms?.carimbo || ""}</td></tr>
                        {p.comparados.map((nome) => {
                          const dif = p.difs.find((x) => x.campo === nome);
                          if (dif) return <tr key={nome} className="dif"><td>{nome}</td><td>{dif.app}</td><td>{dif.forms}</td></tr>;
                          const k = p.f.campos.find((c) => c.rotulo === nome)?.chave;
                          const i = k ? p.f.colunas_planilha.findIndex((c) => c.origem === k) : -1;
                          const a = k ? valorApp(p.r.dados[k]) : "igual";
                          const b = i >= 0 && p.forms ? String(p.forms.linha[i] ?? "") : "igual";
                          return <tr key={nome}><td>{nome}</td><td>{a}</td><td>{b}</td></tr>;
                        })}
                      </tbody></table>
                  </td></tr>
                )}
              </Fragment>
            ))}
            {!pares.length && <tr><td colSpan={7} className="vazio">Nenhuma resposta pelo app no período.</td></tr>}
          </tbody>
        </table>
      </div>

      <h2>Só no Forms</h2>
      <p className="sub">Lançamentos no Forms de quem usou o app no mesmo dia e formulário, sem resposta correspondente no app.</p>
      <div className="tabela-caixa"><table className="tabela"><thead><tr><th>Forms</th><th>E-mail</th><th>Formulário</th><th>Identificador</th></tr></thead>
        <tbody>{soForms.map((x) => <tr key={x.l.id}><td className="nowrap">{x.l.carimbo}</td><td>{x.email}</td><td>{x.f.titulo}</td><td>{x.ident || "—"}</td></tr>)}
          {!soForms.length && <tr><td colSpan={4} className="vazio">Nada só no Forms.</td></tr>}</tbody></table></div>

    </section>
  );
}
