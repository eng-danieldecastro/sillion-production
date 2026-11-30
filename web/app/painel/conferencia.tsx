"use client";
// Conferência App x Forms (piloto a partir de 30/11/2026).
// Compara cada resposta enviada pelo app com a linha que o mesmo operador lançou no Google Forms
// (planilhas antigas, enviadas ao Supabase pelo script da planilha a cada 30 min).
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { sb } from "@/lib/supabase";

type Campo = { chave: string; rotulo: string; tipo: string; causas?: Record<string, string[]>; causa_chave?: string };
type Form = { slug: string; titulo: string; aba_planilha: string; campos: Campo[]; colunas_planilha: { origem: string; titulo: string }[] };
type Resp = { id: string; formulario: string; preenchido_em: string; email_registrado: string | null; dados: Record<string, string | string[]>; perfis?: { nome: string } | null };
type LinhaForms = { id: number; aba: string; carimbo: string; linha: string[] };
type Palavra = { formulario: string; falha: string; submotivo: string; palavras: string[] };

// Campos que identificam o equipamento em cada formulário (para achar a mesma peça no Forms)
const IDENT: Record<string, string[]> = {
  placas_danificadas: ["mac", "id_rastr"], manutencao_placas: ["mac"], rst_mini: ["id_rst"],
  streamax_geral: ["serial"], insumos: ["id"],
};
const IGNORAR = new Set(["@carimbo", "@email", "causa"]);
const TEXTOS_COMENTARIO = ["obs", "detalhes", "comentarios", "descricao"];
const SEM_CAUSA = "causa não identificada";
// Nomes antigos do Forms que valem o mesmo que o nome novo do app
const APELIDOS: Record<string, string> = { "RASTREADOR COM DEFEITO": "RST-MINI COM DEFEITO", "TRANSITOR": "TRANSISTOR" };

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const normTexto = (s: string) => { let t = semAcento(String(s ?? "")).toUpperCase().replace(/\s+/g, " ").trim(); for (const [a, b] of Object.entries(APELIDOS)) t = t.split(a).join(b); return t; };
const normId = (s: string) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const normBusca = (s: string) => " " + semAcento(String(s ?? "")).toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim() + " ";
const conjunto = (s: string) => normTexto(s).split(/\s*,\s*/).filter((x) => x && x !== "OUTROS:" && x !== "OUTROS").sort().join(" | ");
const PALAVRAS_FRACAS = new Set(["COMPONENTE", "CONFIGURACAO", "INDETERMINADA"]);

export function palavrasPadrao(sub: string): string[] {
  const n = semAcento(sub).toUpperCase();
  const codigos = n.split(/[\s/()]+/).filter((t) => /\d/.test(t) && /[A-Z]/.test(t));
  if (codigos.length) return codigos;
  const frase = n.replace(/[^A-Z0-9]+/g, " ").trim();
  const longas = frase.split(" ").filter((w) => w.length >= 6 && !PALAVRAS_FRACAS.has(w));
  return [...new Set([frase, ...longas])];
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
type Causa = { falha: string; sub: string; palavras: string[]; citada: boolean | null };
type Par = {
  r: Resp; f: Form; forms: LinhaForms | null; como: "id" | "horario" | null;
  difs: Diferenca[]; textos: Diferenca[]; iguais: string[]; causas: Causa[]; ident: string;
};

export default function Conferencia() {
  const [desde, setDesde] = useState("2026-11-30");
  const [formSel, setFormSel] = useState("");
  const [opSel, setOpSel] = useState("");
  const [d, setD] = useState<{ forms: Form[]; resps: Resp[]; linhas: LinhaForms[]; palavras: Palavra[]; ultima: string | null } | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [verPalavras, setVerPalavras] = useState(false);

  const carregar = useCallback(async () => {
    const [f, r, l, p, u] = await Promise.all([
      sb.from("formularios").select("slug, titulo, aba_planilha, campos, colunas_planilha").order("ordem"),
      sb.from("respostas").select("id, formulario, preenchido_em, email_registrado, dados, perfis(nome)")
        .gte("preenchido_em", `${desde}T00:00:00-03:00`).order("preenchido_em").limit(5000),
      sb.from("forms_linhas").select("id, aba, carimbo, linha").is("removida_em", null).limit(20000),
      sb.from("palavras_causa").select("formulario, falha, submotivo, palavras"),
      sb.from("forms_linhas").select("visto_ultimo_em").order("visto_ultimo_em", { ascending: false }).limit(1),
    ]);
    setD({ forms: (f.data || []) as any, resps: (r.data || []) as any, linhas: (l.data || []) as any, palavras: (p.data || []) as any, ultima: u.data?.[0]?.visto_ultimo_em || null });
  }, [desde]);
  useEffect(() => { carregar(); }, [carregar]);

  const resultado = useMemo(() => {
    if (!d) return null;
    const porSlug = new Map(d.forms.map((f) => [f.slug, f]));
    const custom = new Map(d.palavras.map((p) => [`${p.formulario}|${p.falha}|${p.submotivo}`, p.palavras]));
    // linhas do Forms por aba, sem repetidas (mesmo carimbo + e-mail) e a partir da data escolhida
    const vistos = new Set<string>();
    const forms = d.linhas.map((l) => ({ ...l, data: dataForms(l.carimbo) }))
      .filter((l) => l.data && diaBR(l.data) >= desde)
      .filter((l) => { const k = `${l.aba}|${l.carimbo}|${l.linha[1] || ""}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
    const usados = new Set<number>();
    const pares: Par[] = [];
    const resps = d.resps.filter((r) => porSlug.has(r.formulario));

    for (const r of resps) {
      const f = porSlug.get(r.formulario)!;
      const cols = f.colunas_planilha;
      const iEmail = cols.findIndex((c) => c.origem === "@email");
      const quando = new Date(r.preenchido_em);
      const email = (r.email_registrado || "").toLowerCase();
      const candidatos = forms.filter((l) => l.aba === f.aba_planilha && !usados.has(l.id) && diaBR(l.data!) === diaBR(quando)
        && (iEmail < 0 || !email || String(l.linha[iEmail] || "").trim().toLowerCase() === email));
      const ids = (IDENT[f.slug] || []).map((k) => ({ k, i: cols.findIndex((c) => c.origem === k), v: normId(valorApp(r.dados[k])) })).filter((x) => x.i >= 0 && x.v);
      const dist = (l: typeof forms[number]) => Math.abs(l.data!.getTime() - quando.getTime());
      let achado = candidatos.filter((l) => ids.some((x) => normId(l.linha[x.i]) === x.v)).sort((a, b) => dist(a) - dist(b))[0];
      let como: Par["como"] = achado ? "id" : null;
      if (!achado) {
        achado = candidatos.filter((l) => dist(l) <= 20 * 60e3).sort((a, b) => dist(a) - dist(b))[0];
        if (achado) como = "horario";
      }
      if (achado) usados.add(achado.id);

      const difs: Diferenca[] = [], textos: Diferenca[] = [], iguais: string[] = [];
      if (achado) {
        cols.forEach((c, i) => {
          if (IGNORAR.has(c.origem)) return;
          const campo = f.campos.find((x) => x.chave === c.origem);
          const a = valorApp(r.dados[c.origem]), b = String(achado!.linha[i] ?? "");
          const ehId = (IDENT[f.slug] || []).includes(c.origem);
          const livre = campo?.tipo === "paragrafo";
          const igual = ehId ? normId(a) === normId(b) : campo?.tipo === "caixas" ? conjunto(a) === conjunto(b)
            : livre ? normBusca(a) === normBusca(b) : normTexto(a) === normTexto(b);
          const nome = campo?.rotulo || c.titulo;
          if (igual) iguais.push(nome); else (livre ? textos : difs).push({ campo: nome, app: a, forms: b });
        });
      }
      // causa: procura as palavras-chave de cada submotivo nos comentários do Forms
      const causas: Causa[] = [];
      const campoCausa = f.campos.find((c) => c.causa_chave);
      if (campoCausa?.causa_chave) {
        const lista = r.dados[campoCausa.causa_chave];
        const texto = achado ? normBusca(cols.map((c, i) => TEXTOS_COMENTARIO.includes(c.origem) || c.origem === campoCausa.chave ? achado!.linha[i] || "" : "").join(" ")) : "";
        for (const item of Array.isArray(lista) ? lista : lista ? [lista] : []) {
          const p = String(item).indexOf(": ");
          const falha = p > 0 ? item.slice(0, p) : item, sub = p > 0 ? item.slice(p + 2) : "";
          if (!sub || sub === SEM_CAUSA) { causas.push({ falha, sub: SEM_CAUSA, palavras: [], citada: null }); continue; }
          const palavras = custom.get(`${f.slug}|${falha}|${sub}`) || palavrasPadrao(sub);
          const citada = achado ? palavras.some((w) => w.trim() && texto.includes(normBusca(w))) : false;
          causas.push({ falha, sub, palavras, citada });
        }
      }
      const ident = ids.map((x) => valorApp(r.dados[x.k])).join(" / ");
      pares.push({ r, f, forms: achado || null, como, difs, textos, iguais, causas, ident });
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
  const causasAval = pares.flatMap((p) => p.forms ? p.causas.filter((c) => c.citada !== null) : []);
  const causasCit = causasAval.filter((c) => c.citada);
  const pct = (a: number, b: number) => b ? `${Math.round((a / b) * 100)}%` : "—";

  // concordância por campo
  const porCampo: Record<string, { ok: number; total: number }> = {};
  for (const p of achados) {
    for (const c of p.iguais) { porCampo[c] = porCampo[c] || { ok: 0, total: 0 }; porCampo[c].ok++; porCampo[c].total++; }
    for (const c of [...p.difs, ...p.textos]) { porCampo[c.campo] = porCampo[c.campo] || { ok: 0, total: 0 }; porCampo[c.campo].total++; }
  }

  function situacao(p: Par) {
    if (!p.forms) return <span className="selo erro">Não achada no Forms</span>;
    if (p.difs.length) return <span className="selo aviso">Com diferença</span>;
    return <span className="selo ok">Igual</span>;
  }

  function exportar() {
    const cab = ["Data/hora app", "Operador", "Formulário", "Identificador", "Situação", "Achada por", "Data/hora Forms", "Diferenças", "Causas (app)", "Causa citada no Forms"];
    const linhas = pares.map((p) => [
      horaBR(new Date(p.r.preenchido_em)), p.r.perfis?.nome || p.r.email_registrado || "", p.f.titulo, p.ident,
      !p.forms ? "Não achada no Forms" : p.difs.length ? "Com diferença" : "Igual",
      p.como === "id" ? "Identificador" : p.como === "horario" ? "Horário" : "", p.forms?.carimbo || "",
      [...p.difs, ...p.textos].map((x) => `${x.campo}: app "${x.app}" / Forms "${x.forms}"`).join(" | "),
      p.causas.map((c) => `${c.falha}: ${c.sub}`).join(" | "),
      p.forms ? p.causas.filter((c) => c.citada !== null).map((c) => `${c.sub}: ${c.citada ? "sim" : "não"}`).join(" | ") : "",
    ]);
    for (const x of soForms) linhas.push([ "", x.email, x.f.titulo, x.ident, "Só no Forms", "", x.l.carimbo, "", "", "" ]);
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
          <p className="sub">Cada resposta enviada pelo app é procurada no Google Forms do mesmo operador, no mesmo dia, pelo identificador do equipamento (MAC, ID ou serial). Quando não há identificador igual, vale o lançamento mais próximo em até 20 minutos. As linhas do Forms chegam a cada 30 minutos{d.ultima ? `; última leitura em ${horaBR(new Date(d.ultima))}` : ""}.</p>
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
        <div className="cartao ind"><span>Iguais (sem contar texto livre)</span><strong className={iguais.length < achados.length ? "txt-aviso" : ""}>{iguais.length}<small className="ind-pct">{pct(iguais.length, achados.length)}</small></strong></div>
        <div className="cartao ind"><span>Só no Forms (sem app)</span><strong className={soForms.length ? "txt-aviso" : ""}>{soForms.length}</strong></div>
        <div className="cartao ind"><span>Causa citada no comentário</span><strong>{causasCit.length}/{causasAval.length}<small className="ind-pct">{pct(causasCit.length, causasAval.length)}</small></strong></div>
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
          <thead><tr><th>App</th><th>Operador</th><th>Formulário</th><th>Identificador</th><th>Situação</th><th>Forms</th><th>Diferenças</th><th>Causa no comentário</th></tr></thead>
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
                  <td>{p.difs.map((x) => x.campo).join(", ") || (p.forms ? "—" : "")}
                    {!!p.textos.length && <div className="fraco">texto livre diferente: {p.textos.map((x) => x.campo).join(", ")}</div>}</td>
                  <td>{p.forms && p.causas.filter((c) => c.citada !== null).map((c) => (
                    <div key={c.falha + c.sub}><span className={`selo ${c.citada ? "ok" : "erro"}`}>{c.citada ? "Citada" : "Não citada"}</span> {c.sub}</div>))}
                    {!p.forms && p.causas.some((c) => c.citada !== null) && <div className="fraco">{p.causas.filter((c) => c.citada !== null).map((c) => c.sub).join(", ")}</div>}
                    {p.causas.some((c) => c.citada === null) && <div className="fraco">causa não identificada no app</div>}
                  </td>
                </tr>
                {aberto === p.r.id && (
                  <tr className="detalhe"><td colSpan={8}>
                    <table className="tabela comparativo"><thead><tr><th>Coluna</th><th>App</th><th>Forms</th></tr></thead>
                      <tbody>{p.f.colunas_planilha.map((c, i) => {
                        const a = c.origem === "@carimbo" ? horaBR(new Date(p.r.preenchido_em)) : c.origem === "@email" ? p.r.email_registrado || "" : valorApp(p.r.dados[c.origem]);
                        const b = p.forms ? String(p.forms.linha[i] ?? "") : "";
                        const dif = [...p.difs, ...p.textos].some((x) => x.campo === (p.f.campos.find((k) => k.chave === c.origem)?.rotulo || c.titulo));
                        return <tr key={c.origem} className={dif ? "dif" : ""}><td>{c.titulo}</td><td>{a}</td><td>{b}</td></tr>;
                      })}</tbody></table>
                    {p.causas.some((c) => c.palavras.length) && <p className="fraco">Palavras procuradas: {p.causas.filter((c) => c.palavras.length).map((c) => `${c.sub} → ${c.palavras.join(", ")}`).join(" · ")}</p>}
                  </td></tr>
                )}
              </Fragment>
            ))}
            {!pares.length && <tr><td colSpan={8} className="vazio">Nenhuma resposta pelo app no período.</td></tr>}
          </tbody>
        </table>
      </div>

      <h2>Só no Forms</h2>
      <p className="sub">Lançamentos no Forms de quem usou o app no mesmo dia e formulário, sem resposta correspondente no app.</p>
      <div className="tabela-caixa"><table className="tabela"><thead><tr><th>Forms</th><th>E-mail</th><th>Formulário</th><th>Identificador</th></tr></thead>
        <tbody>{soForms.map((x) => <tr key={x.l.id}><td className="nowrap">{x.l.carimbo}</td><td>{x.email}</td><td>{x.f.titulo}</td><td>{x.ident || "—"}</td></tr>)}
          {!soForms.length && <tr><td colSpan={4} className="vazio">Nada só no Forms.</td></tr>}</tbody></table></div>

      <div className="secao-cab" style={{ marginTop: 28 }}>
        <div><h2 style={{ margin: 0 }}>Palavras-chave das causas</h2>
          <p className="sub">O Forms não tem submotivo. A causa conta como citada quando uma destas palavras aparece na observação, nos detalhes ou nos comentários do Forms (sem diferença de acento ou maiúsculas).</p></div>
        <button className="btn btn-secundario curto" onClick={() => setVerPalavras(!verPalavras)}>{verPalavras ? "Fechar" : "Editar palavras"}</button>
      </div>
      {verPalavras && <EditorPalavras forms={d.forms} palavras={d.palavras} onSalvo={carregar} />}
    </section>
  );
}

function EditorPalavras({ forms, palavras, onSalvo }: { forms: Form[]; palavras: Palavra[]; onSalvo: () => void }) {
  const linhas = forms.flatMap((f) => f.campos.filter((c) => c.causas).flatMap((c) =>
    Object.entries(c.causas!).flatMap(([falha, subs]) => subs.map((sub) => ({ formulario: f.slug, falha, sub })))));
  const inicial = () => Object.fromEntries(linhas.map((l) => {
    const p = palavras.find((x) => x.formulario === l.formulario && x.falha === l.falha && x.submotivo === l.sub);
    return [`${l.formulario}|${l.falha}|${l.sub}`, p ? p.palavras.join(", ") : ""];
  }));
  const [val, setVal] = useState<Record<string, string>>(inicial);
  const [msg, setMsg] = useState("");
  async function salvar() {
    setMsg("Salvando…");
    const registros = linhas.map((l) => {
      const k = `${l.formulario}|${l.falha}|${l.sub}`;
      return { formulario: l.formulario, falha: l.falha, submotivo: l.sub, palavras: (val[k] || "").split(",").map((s) => s.trim()).filter(Boolean), atualizado_em: new Date().toISOString() };
    });
    const vazios = registros.filter((r) => !r.palavras.length);
    const cheios = registros.filter((r) => r.palavras.length);
    const { error } = cheios.length ? await sb.from("palavras_causa").upsert(cheios) : { error: null };
    for (const v of vazios) await sb.from("palavras_causa").delete().match({ formulario: v.formulario, falha: v.falha, submotivo: v.submotivo });
    setMsg(error ? "Erro: " + error.message : "Salvo. Campos vazios usam as palavras sugeridas.");
    if (!error) onSalvo();
  }
  return (
    <div className="cartao">
      <div className="tabela-caixa"><table className="tabela"><thead><tr><th>Falha</th><th>Submotivo</th><th>Palavras (separe por vírgula)</th></tr></thead>
        <tbody>{linhas.map((l) => { const k = `${l.formulario}|${l.falha}|${l.sub}`; return (
          <tr key={k}><td className="nowrap">{l.falha}</td><td>{l.sub}</td>
            <td><input value={val[k] || ""} placeholder={palavrasPadrao(l.sub).join(", ")} onChange={(e) => setVal({ ...val, [k]: e.target.value })} /></td></tr>); })}</tbody></table></div>
      <div className="rodape-acoes"><span className="fraco">{msg || "Em branco, vale a sugestão em cinza."}</span>
        <button className="btn btn-primario curto" onClick={salvar}>Salvar palavras</button></div>
    </div>
  );
}
