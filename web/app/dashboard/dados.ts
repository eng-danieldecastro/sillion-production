// Monta os dados do dashboard de STD a partir das linhas da planilha (backup no Supabase).
// Triagem = Registro_Placas_Danificadas; Manutenção = Registro_Placas_Manutencao; RST_Mini = RST_Mini.

export type Resultado = "reparada" | "sem_falha" | "nao_precisou";
export type Manutencao = {
  n: number; ts: Date; dia: string; tecnico: string; modelo: string; mac: string;
  componentes: string[]; descricao: string; resultado: Resultado; triagem: Triagem | null;
};
export type Triagem = {
  n: number; ts: Date; dia: string; tecnico: string; modelo: string; id: string; mac: string;
  falhas: string[]; temFalha: boolean; sintomas: string[]; detalhes: string; comentarios: string;
  submotivos: { falha: string; sub: string }[];
  causas: { nome: string; origem: "triagem" | "manutencao" }[];
  manutencoes: Manutencao[]; man: Manutencao | null;
  diasAteManutencao: number | null; horasAteManutencao: number | null; diasEsperando: number | null;
};
export type Rst = {
  n: number; ts: Date; dia: string; tecnico: string; id: string; versao: string; reportou: string;
  falhas: string[]; temFalha: boolean; comentarios: string; triagem: Triagem | null;
  situacao: "id_nao_encontrado" | "triagem_sem_falha" | "apos_manutencao" | "aguardando_manutencao" | "sem_falha";
};
export type Dados = {
  triagem: Triagem[]; manutencao: Manutencao[]; rst: Rst[];
  manSemTriagem: Manutencao[]; atualizadoEm: string | null; hoje: string;
};

const APELIDOS: Record<string, string> = { "TRANSITOR": "TRANSISTOR", "RASTREADOR COM DEFEITO": "RST-MINI COM DEFEITO" };
const SEM_FALHA = new Set(["SEM FALHA"]);
export const ROTULO_RESULTADO: Record<Resultado, string> = {
  reparada: "Reparada", sem_falha: "Placa sem falha", nao_precisou: "Não precisou de manutenção",
};

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
export const chave = (s: string) => { let t = semAcento(s).toUpperCase().replace(/\s+/g, " ").replace(/[:.]+$/, "").trim(); for (const [a, b] of Object.entries(APELIDOS)) if (t === a) t = b; return t; };
const hexMac = (s: string) => { const h = String(s || "").toUpperCase().replace(/[^0-9A-F]/g, ""); return h.length === 12 && !/^(.)\1+$/.test(h) ? h : ""; };
const normId = (s: string) => { const t = String(s || "").replace(/\D/g, ""); return t.length >= 4 && !/^(.)\1+$/.test(t) ? t : ""; };
export const fmtMac = (h: string) => h ? h.match(/../g)!.join(":") : "";

function data(t: string) {
  const m = String(t || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const dia = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return { ts: new Date(`${dia}T${m[4].padStart(2, "0")}:${m[5]}:${m[6] || "00"}-03:00`), dia };
}
export function diaHoje() { return new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }); }
export const diasEntre = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);

// Une grafias diferentes do mesmo item ("Max" e "MAX") e mostra a mais usada.
class Nomes {
  private cont = new Map<string, Map<string, number>>();
  add(s: string) { const k = chave(s); if (!k) return ""; const m = this.cont.get(k) || new Map(); m.set(s.trim(), (m.get(s.trim()) || 0) + 1); this.cont.set(k, m); return k; }
  nome(k: string) { const m = this.cont.get(k); if (!m) return k; let melhor = k, n = -1; for (const [s, c] of m) if (c > n || (c === n && s === s.toUpperCase())) { melhor = s; n = c; } return APELIDOS[chave(melhor)] ? APELIDOS[chave(melhor)] : melhor; }
}

const lista = (s: string) => String(s || "").split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);

export function montar(bruto: { triagem: string[][]; manutencao: string[][]; rst: string[][]; nomes: Record<string, string>; atualizado_em: string | null }): Dados {
  const hoje = diaHoje();
  const nomesTec = bruto.nomes || {};
  const tecnico = (email: string) => {
    const e = String(email || "").trim().toLowerCase();
    if (nomesTec[e]) return nomesTec[e];
    const u = e.split("@")[0];
    return u ? u.split(/[._-]+/).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ") : "Não informado";
  };
  const nFalha = new Nomes(), nSint = new Nomes(), nComp = new Nomes(), nSub = new Nomes(), nRst = new Nomes();

  // Triagem
  const triagem: Triagem[] = [];
  bruto.triagem.forEach((l, n) => {
    const d = data(l[0]); if (!d) return;
    const falhasK = lista(l[5]).map((f) => nFalha.add(f)).filter(Boolean);
    const sintK = lista(l[6]).map((s) => nSint.add(/^outros:?$/i.test(s) ? "Outros" : s)).filter(Boolean);
    // causa identificada: "FALHA: submotivo, FALHA: submotivo"
    const subs = String(l[9] || "").split(/,\s+(?=[^,:]+:\s)/).map((x) => x.trim()).filter(Boolean).map((x) => {
      const p = x.indexOf(": "); return p > 0 ? { falha: x.slice(0, p), sub: x.slice(p + 2) } : { falha: "", sub: x };
    }).filter((x) => x.sub && !/n[aã]o identificada/i.test(x.sub));
    triagem.push({
      n, ts: d.ts, dia: d.dia, tecnico: tecnico(l[1]), modelo: String(l[2] || "").trim() || "Não informado",
      id: normId(l[3]), mac: hexMac(l[4]), falhas: falhasK, temFalha: falhasK.some((f) => !SEM_FALHA.has(f)),
      sintomas: sintK, detalhes: String(l[7] || ""), comentarios: String(l[8] || ""),
      submotivos: subs.map((x) => ({ falha: x.falha, sub: nSub.nome(nSub.add(x.sub)) })), causas: [],
      manutencoes: [], man: null, diasAteManutencao: null, horasAteManutencao: null, diasEsperando: null,
    });
  });

  // Manutenção
  const manutencao: Manutencao[] = [];
  bruto.manutencao.forEach((l, n) => {
    const d = data(l[0]); if (!d) return;
    const comps = lista(l[3]).map((c) => nComp.add(c)).filter(Boolean);
    const outros = comps.filter((c) => c !== "PLACA SEM FALHA" && c !== "NAO POSSUI MANUTENCAO");
    const resultado: Resultado = outros.length ? "reparada" : comps.includes("PLACA SEM FALHA") ? "sem_falha" : comps.includes("NAO POSSUI MANUTENCAO") ? "nao_precisou" : "reparada";
    manutencao.push({ n, ts: d.ts, dia: d.dia, tecnico: tecnico(l[1]), modelo: String(l[2] || "").trim(), mac: hexMac(l[5]), componentes: comps, descricao: String(l[4] || ""), resultado, triagem: null });
  });

  // Liga triagem e manutenção pelo MAC: a placa "passou pela manutenção" quando existe manutenção do mesmo MAC
  // depois da triagem (tolerância de 2 h por diferença de relógio). Cada manutenção fica com a triagem mais recente antes dela.
  const porMac = new Map<string, Triagem[]>();
  for (const t of triagem) if (t.mac) { const a = porMac.get(t.mac) || []; a.push(t); porMac.set(t.mac, a); }
  for (const a of porMac.values()) a.sort((x, y) => x.ts.getTime() - y.ts.getTime());
  const manPorMac = new Map<string, Manutencao[]>();
  for (const m of manutencao) if (m.mac) { const a = manPorMac.get(m.mac) || []; a.push(m); manPorMac.set(m.mac, a); }
  for (const a of manPorMac.values()) a.sort((x, y) => x.ts.getTime() - y.ts.getTime());
  const manSemTriagem: Manutencao[] = [];
  for (const m of manutencao) {
    let alvo: Triagem | null = null;
    for (const t of (m.mac && porMac.get(m.mac)) || []) if (t.ts.getTime() <= m.ts.getTime() + 2 * 36e5) alvo = t;
    if (alvo) { m.triagem = alvo; alvo.manutencoes.push(m); } else manSemTriagem.push(m);
  }
  for (const t of triagem) {
    const depois = ((t.mac && manPorMac.get(t.mac)) || []).find((m) => m.ts.getTime() >= t.ts.getTime() - 2 * 36e5);
    if (depois && !t.manutencoes.includes(depois)) t.manutencoes.unshift(depois);
  }
  for (const t of triagem) {
    t.man = t.manutencoes[0] || null;
    if (t.man) { t.diasAteManutencao = Math.max(0, diasEntre(t.dia, t.man.dia)); t.horasAteManutencao = Math.max(0, (t.man.ts.getTime() - t.ts.getTime()) / 36e5); }
    else if (t.temFalha) t.diasEsperando = Math.max(0, diasEntre(t.dia, hoje));
    // causa: submotivo da triagem; sem ele, o componente trocado na manutenção
    if (t.submotivos.length) t.causas = t.submotivos.map((s) => ({ nome: s.sub, origem: "triagem" as const }));
    else if (t.man?.resultado === "reparada") t.causas = t.man.componentes.filter((c) => c !== "PLACA SEM FALHA" && c !== "NAO POSSUI MANUTENCAO").map((c) => ({ nome: nComp.nome(c), origem: "manutencao" as const }));
  }

  // RST_Mini: falhas que só apareceram depois da triagem e da manutenção
  const porId = new Map<string, Triagem[]>();
  for (const t of triagem) if (t.id) { const a = porId.get(t.id) || []; a.push(t); porId.set(t.id, a); }
  const rst: Rst[] = [];
  bruto.rst.forEach((l, n) => {
    const d = data(l[0]); if (!d) return;
    const falhas = lista(l[6]).map((f) => nRst.add(f)).filter(Boolean);
    const temFalha = falhas.some((f) => f !== "SEM FALHA");
    const id = normId(l[2]);
    let tri: Triagem | null = null;
    for (const t of (id && porId.get(id)) || []) if (t.ts.getTime() <= d.ts.getTime() + 2 * 36e5) tri = t;
    const situacao: Rst["situacao"] = !temFalha ? "sem_falha" : !tri ? "id_nao_encontrado" : !tri.temFalha ? "triagem_sem_falha" : tri.man ? "apos_manutencao" : "aguardando_manutencao";
    rst.push({ n, ts: d.ts, dia: d.dia, tecnico: tecnico(l[1]), id: id || String(l[2] || ""), versao: String(l[3] || ""), reportou: String(l[5] || ""), falhas: falhas.map((f) => nRst.nome(f)), temFalha, comentarios: String(l[7] || ""), triagem: tri, situacao });
  });

  // nomes de exibição
  for (const t of triagem) { t.falhas = t.falhas.map((f) => nFalha.nome(f)); t.sintomas = t.sintomas.map((s) => nSint.nome(s)); }
  for (const m of manutencao) m.componentes = m.componentes.map((c) => nComp.nome(c));
  return { triagem, manutencao, rst, manSemTriagem, atualizadoEm: bruto.atualizado_em, hoje };
}

export const SITUACAO_RST: Record<Rst["situacao"], string> = {
  id_nao_encontrado: "ID não encontrado na triagem",
  triagem_sem_falha: "Triagem deu sem falha",
  apos_manutencao: "Falha depois da manutenção",
  aguardando_manutencao: "Ainda sem manutenção",
  sem_falha: "Sem falha",
};
