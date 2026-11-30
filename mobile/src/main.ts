import "./style.css";
import { createClient, type Session } from "@supabase/supabase-js";
import { SUPABASE_URL, SUPABASE_CHAVE_PUBLICA, DOMINIO_LOGIN, VERSAO_APP } from "./config";
import type { Campo, Formulario, Perfil, RespostaPendente } from "./tipos";
import { telaPainel, limparCachePainel } from "./painel";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { CANAL, nativo, ditar, ditadoDisponivel, buscarPlacas, bleDisponivel, formatarMac, macValido, soHex } from "./recursos";

/* ------------------------------------------------------------------ */
/* Estado                                                              */
/* ------------------------------------------------------------------ */
// A sessão fica salva no aparelho: o login vale até sair, desinstalar o app
// ou o administrador trocar a senha / bloquear o usuário.
const sb = createClient(SUPABASE_URL, SUPABASE_CHAVE_PUBLICA, {
  // No site, usa a mesma sessão do login da página inicial (entra uma vez só).
  auth: { persistSession: true, autoRefreshToken: true, storageKey: nativo ? "cps-sessao" : "cps-painel" },
});

const CHAVE_FILA = "cps-fila";
const CHAVE_FORMS = "cps-formularios";
const CHAVE_PERFIL = "cps-perfil";

let perfil: Perfil | null = lerJSON<Perfil>(CHAVE_PERFIL);
let formularios: Formulario[] = lerJSON<Formulario[]>(CHAVE_FORMS) || [];
let enviando = false;
// Produto escolhido no menu principal. Cada formulário pertence a um produto.
type Produto = "std" | "streamax";
const PRODUTOS: Record<Produto, { nome: string; codigo: string; descricao: string; slugs: string[] }> = {
  std: { nome: "STD", codigo: "PRD-01", descricao: "Triagem, manutenção e RST_MINI", slugs: ["placas_danificadas", "manutencao_placas", "rst_mini"] },
  streamax: { nome: "Streamax", codigo: "PRD-02", descricao: "Triagem, manutenção e movimentação", slugs: ["streamax_geral", "insumos"] },
};
// Para onde o botão ‹ do topo (e o botão voltar do celular) leva na tela atual.
// null = tela raiz (login ou menu principal): o voltar do celular minimiza o app.
let voltarPara: (() => void) | null = null;

const app = document.getElementById("app")!;

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */
function lerJSON<T>(chave: string): T | null {
  try { const v = localStorage.getItem(chave); return v ? (JSON.parse(v) as T) : null; } catch { return null; }
}
function gravarJSON(chave: string, valor: unknown) {
  try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* armazenamento cheio */ }
}
function esc(t: unknown) {
  return String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}
function fila(): RespostaPendente[] { return lerJSON<RespostaPendente[]>(CHAVE_FILA) || []; }
function salvarFila(f: RespostaPendente[]) { gravarJSON(CHAVE_FILA, f); }
function primeiroNome(n: string) { return (n || "").split(" ")[0]; }
function aviso(texto: string, tipo: "ok" | "erro" = "ok") {
  const el = document.createElement("div");
  el.className = `aviso aviso-${tipo}`;
  el.textContent = texto;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add("visivel"));
  setTimeout(() => { el.classList.remove("visivel"); setTimeout(() => el.remove(), 300); }, 3200);
}

const LOGO = `<img class="logo" src="./logo.png" alt="Sillion" />`;

/* ------------------------------------------------------------------ */
/* Login                                                               */
/* ------------------------------------------------------------------ */
function telaLogin(mensagem = "") {
  voltarPara = null;
  app.innerHTML = `
    <main class="tela-login">
      <div class="login-topo">${LOGO}<p class="login-nome">Central de Produção</p></div>
      <form class="cartao login-cartao" id="f-login" autocomplete="on">
        <h1>Entrar</h1>
        <label class="campo"><span>Usuário</span>
          <input name="usuario" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="username" required /></label>
        <label class="campo"><span>Senha</span>
          <div class="senha-linha">
            <input name="senha" type="password" autocomplete="current-password" required />
            <button type="button" class="btn-olho" aria-label="Mostrar senha">Mostrar</button>
          </div></label>
        <p class="erro" id="erro-login">${esc(mensagem)}</p>
        <button class="btn btn-primario" type="submit">Entrar</button>
      </form>
      <p class="rodape">Versão ${VERSAO_APP}</p>
    </main>`;
  const form = document.getElementById("f-login") as HTMLFormElement;
  const olho = form.querySelector(".btn-olho") as HTMLButtonElement;
  olho.onclick = () => {
    const i = form.senha as HTMLInputElement;
    i.type = i.type === "password" ? "text" : "password";
    olho.textContent = i.type === "password" ? "Mostrar" : "Ocultar";
  };
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector("button[type=submit]") as HTMLButtonElement;
    const erro = document.getElementById("erro-login")!;
    const usuario = String(form.usuario.value).trim().toLowerCase();
    const senha = String(form.senha.value);
    if (!navigator.onLine) { erro.textContent = "Sem internet. O primeiro acesso precisa de conexão."; return; }
    btn.disabled = true; btn.textContent = "Entrando…"; erro.textContent = "";
    const { error } = await sb.auth.signInWithPassword({ email: `${usuario}@${DOMINIO_LOGIN}`, password: senha });
    if (error) {
      btn.disabled = false; btn.textContent = "Entrar";
      erro.textContent = /banned/i.test(error.message) ? "Acesso bloqueado. Fale com o administrador."
        : "Usuário ou senha incorretos.";
      return;
    }
    await iniciarSessao();
  };
}

async function carregarPerfil(sessao: Session): Promise<Perfil | null> {
  const { data, error } = await sb.from("perfis")
    .select("*")
    .eq("id", sessao.user.id).maybeSingle();
  if (error) throw error;
  return data as Perfil | null;
}

async function carregarFormularios() {
  const { data, error } = await sb.from("formularios")
    .select("slug, titulo, descricao, campos, ordem").eq("ativo", true).order("ordem");
  if (error) throw error;
  formularios = (data || []) as Formulario[];
  gravarJSON(CHAVE_FORMS, formularios);
}

async function iniciarSessao() {
  const { data } = await sb.auth.getSession();
  const sessao = data.session;
  if (!sessao) { telaLogin(); return; }

  // Abre na hora com o que já está salvo no aparelho (funciona sem internet)
  // e atualiza perfil e formulários em segundo plano.
  const jaAbriu = !!perfil && perfil.id === sessao.user.id && formularios.length > 0;
  if (jaAbriu && !perfil!.trocar_senha && !acessoBloqueado()) telaInicio();

  if (navigator.onLine) {
    try {
      const p = await carregarPerfil(sessao);
      if (!p || !p.ativo) { await sair(true, "Acesso bloqueado. Fale com o administrador."); return; }
      perfil = p; gravarJSON(CHAVE_PERFIL, p);
      await carregarFormularios();
    } catch {
      // sem conexão estável: segue com o que está salvo no aparelho
    }
  }
  if (!perfil) { telaLogin("Não foi possível carregar seu perfil. Verifique a internet."); return; }
  if (perfil.trocar_senha && navigator.onLine) { telaTrocarSenha(true); return; }
  const bloqueio = acessoBloqueado();
  if (bloqueio) { telaSemAcesso(bloqueio); return; }
  // só redesenha se o operador ainda estiver na tela inicial
  if (!jaAbriu || document.querySelector(".tela-inicio")) telaInicio();
  enviarFila();
}

/* Permissões individuais ------------------------------------------- */
const ehAdmin = () => perfil?.papel === "admin";
function produtoLiberado(p: Produto) { return ehAdmin() || !perfil?.produtos || perfil.produtos.includes(p); }
function acessoBloqueado(): string | null {
  if (!perfil || ehAdmin() || !perfil.canais) return null;
  if (!perfil.canais.includes(CANAL)) return CANAL === "site"
    ? "Seu acesso pelo site não está liberado. Use o aplicativo no celular."
    : "Seu acesso pelo aplicativo não está liberado. Use o site no navegador.";
  return null;
}
function telaSemAcesso(msg: string) {
  voltarPara = null;
  app.innerHTML = `
    ${cabecalho("")}
    <main class="conteudo centro">
      <div class="cartao enviado">
        <h1>Acesso não liberado</h1>
        <p class="sub">${esc(msg)} Se precisar, fale com o administrador.</p>
        <button class="btn btn-secundario" id="btn-sair">Sair</button>
      </div>
    </main>`;
  document.getElementById("btn-sair")!.onclick = () => sair(true);
}

async function sair(forcado = false, mensagem = "") {
  const pendentes = fila().length;
  if (!forcado && pendentes > 0) {
    if (!confirm(`Há ${pendentes} resposta(s) ainda não enviada(s). Se sair agora, elas serão perdidas. Sair mesmo assim?`)) return;
  }
  try { await sb.auth.signOut({ scope: "local" }); } catch { /* ignora */ }
  localStorage.removeItem(CHAVE_PERFIL);
  limparCachePainel();
  // Saída voluntária (já confirmada) limpa a fila. Saída forçada (sessão expirada)
  // mantém as respostas no aparelho para enviar quando o mesmo usuário entrar de novo.
  if (!forcado) salvarFila([]);
  perfil = null;
  telaLogin(mensagem);
}

/* ------------------------------------------------------------------ */
/* Troca de senha                                                      */
/* ------------------------------------------------------------------ */
function telaTrocarSenha(obrigatoria: boolean) {
  voltarPara = obrigatoria ? null : () => telaConfiguracoes();
  app.innerHTML = `
    ${cabecalho(obrigatoria ? "" : "voltar")}
    <main class="conteudo">
      <form class="cartao" id="f-senha">
        <h1>${obrigatoria ? "Crie a sua senha" : "Trocar senha"}</h1>
        <p class="sub">${obrigatoria ? "Antes de começar, troque a senha provisória por uma senha só sua." : "A nova senha vale a partir de agora."}</p>
        <label class="campo"><span>Nova senha</span><input name="s1" type="password" minlength="6" required autocomplete="new-password" /></label>
        <label class="campo"><span>Repita a nova senha</span><input name="s2" type="password" minlength="6" required autocomplete="new-password" /></label>
        <p class="erro" id="erro-senha"></p>
        <button class="btn btn-primario" type="submit">Salvar senha</button>
      </form>
    </main>`;
  ligarCabecalho();
  const f = document.getElementById("f-senha") as HTMLFormElement;
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const erro = document.getElementById("erro-senha")!;
    const s1 = String(f.s1.value), s2 = String(f.s2.value);
    if (s1.length < 6) { erro.textContent = "Use pelo menos 6 caracteres."; return; }
    if (s1 !== s2) { erro.textContent = "As senhas não são iguais."; return; }
    const btn = f.querySelector("button[type=submit]") as HTMLButtonElement;
    btn.disabled = true; btn.textContent = "Salvando…";
    const { error } = await sb.auth.updateUser({ password: s1 });
    if (error) {
      btn.disabled = false; btn.textContent = "Salvar senha";
      erro.textContent = /different/i.test(error.message) ? "A nova senha precisa ser diferente da atual." : "Não foi possível salvar. Tente de novo.";
      return;
    }
    await sb.rpc("marcar_senha_trocada");
    if (perfil) { perfil.trocar_senha = false; gravarJSON(CHAVE_PERFIL, perfil); }
    aviso("Senha alterada.");
    if (obrigatoria) telaInicio(); else telaConfiguracoes();
  };
}

/* ------------------------------------------------------------------ */
/* Início                                                              */
/* ------------------------------------------------------------------ */
const ICONE_ENGRENAGEM = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>`;

function cabecalho(acao: "" | "voltar" | "inicio") {
  if (acao === "inicio") {
    return `
    <header class="topo topo-inicio">
      <div class="topo-marca">
        ${LOGO}
        <div class="topo-nome"><strong>Central de Produção</strong><span>REGISTRO DE PRODUÇÃO</span></div>
      </div>
      <button class="topo-btn" id="btn-config" aria-label="Configurações">${ICONE_ENGRENAGEM}</button>
    </header>`;
  }
  return `
    <header class="topo">
      ${acao === "voltar" ? `<button class="topo-btn" id="btn-voltar" aria-label="Voltar">‹</button>` : `<span class="topo-espaco"></span>`}
      ${LOGO}
      <span class="topo-espaco"></span>
    </header>`;
}
function ligarCabecalho() {
  const v = document.getElementById("btn-voltar"); if (v) v.onclick = () => voltarPara?.();
  const c = document.getElementById("btn-config"); if (c) c.onclick = () => telaConfiguracoes();
}

/* ------------------------------------------------------------------ */
/* Configurações                                                       */
/* ------------------------------------------------------------------ */
function telaConfiguracoes() {
  voltarPara = () => telaInicio();
  const pend = fila().length;
  app.innerHTML = `
    ${cabecalho("voltar")}
    <main class="conteudo">
      <header class="tela-cab">
        <p class="rotulo-tec">SYS / CONFIG</p>
        <h1>Configurações</h1>
      </header>
      <section class="cfg-grupo">
        <h2 class="rotulo-tec">Conta</h2>
        <div class="cfg-lista">
          <p class="cfg-linha"><span>Nome</span><strong>${esc(perfil?.nome)}</strong></p>
          <p class="cfg-linha"><span>Usuário</span><strong class="mono">${esc(perfil?.usuario)}</strong></p>
          <p class="cfg-linha"><span>Acesso</span><strong class="mono">${perfil?.papel === "admin" ? "ADMIN" : "OPERADOR"}</strong></p>
        </div>
      </section>
      <section class="cfg-grupo">
        <h2 class="rotulo-tec">Segurança</h2>
        <div class="cfg-lista">
          <button class="cfg-linha cfg-acao" id="cfg-senha"><span>Trocar senha</span><b>›</b></button>
        </div>
      </section>
      <section class="cfg-grupo">
        <h2 class="rotulo-tec">Aplicativo</h2>
        <div class="cfg-lista">
          <p class="cfg-linha"><span>Versão</span><strong class="mono">${esc(VERSAO_APP)}</strong></p>
          <p class="cfg-linha"><span>Conexão</span><strong class="mono">${navigator.onLine ? "ONLINE" : "OFFLINE"}</strong></p>
          <p class="cfg-linha"><span>Respostas na fila</span><strong class="mono">${pend}</strong></p>
        </div>
      </section>
      <button class="btn btn-secundario btn-sair" id="cfg-sair">Sair da conta</button>
    </main>`;
  ligarCabecalho();
  window.scrollTo(0, 0);
  document.getElementById("cfg-senha")!.onclick = () => {
    if (!navigator.onLine) aviso("Precisa de internet para trocar a senha.", "erro"); else telaTrocarSenha(false);
  };
  document.getElementById("cfg-sair")!.onclick = () => sair();
}

function resumoFila() {
  const f = fila();
  if (!f.length) return "";
  return `<div class="faixa-fila" id="faixa-fila">
    <span><strong>${f.length}</strong> resposta(s) aguardando envio${navigator.onLine ? "" : " · sem internet"}</span>
    <button class="btn-link" id="btn-enviar">Enviar agora</button></div>`;
}

function formsDoProduto(p: Produto) {
  const slugs = PRODUTOS[p].slugs;
  return formularios.filter((f) => slugs.includes(f.slug)).sort((a, b) => a.ordem - b.ordem);
}
// Formulário novo, ainda sem produto definido: aparece em uma lista à parte.
function formsSemProduto() {
  const todos = Object.values(PRODUTOS).flatMap((p) => p.slugs);
  return formularios.filter((f) => !todos.includes(f.slug)).sort((a, b) => a.ordem - b.ordem);
}

function telaInicio() {
  voltarPara = null;
  const online = navigator.onLine;
  const extra = formsSemProduto();
  const prods = (Object.keys(PRODUTOS) as Produto[]).filter(produtoLiberado);
  const verPainel = ehAdmin() || perfil?.ver_dashboard !== false;
  const blocoProduto = (p: Produto) => {
    const info = PRODUTOS[p], n = formsDoProduto(p).length;
    return `
      <button class="produto produto-${p}" data-produto="${p}">
        <span class="pr-codigo mono">${info.codigo}</span>
        <span class="pr-nome">${esc(info.nome)}</span>
        <span class="pr-desc">${esc(info.descricao)}</span>
        <span class="pr-rodape mono"><span>${n} FORMULÁRIO${n === 1 ? "" : "S"}</span><b>›</b></span>
      </button>`;
  };
  app.innerHTML = `
    ${cabecalho("inicio")}
    <div class="faixa-status mono">
      <span><i class="led ${online ? "on" : "off"}"></i>${online ? "ONLINE" : "OFFLINE"}</span>
      <span>OP: ${esc((perfil?.usuario || "").toUpperCase())}</span>
      <span>${esc(VERSAO_APP)}</span>
    </div>
    <main class="conteudo tela-inicio">
      <section class="saudacao">
        <p class="sub">Olá, ${esc(primeiroNome(perfil?.nome || ""))}</p>
      </section>
      ${resumoFila()}
      <section class="secao-tec">
        <h2 class="rotulo-tec"><span class="mono">01</span> Selecione o produto</h2>
        ${prods.length && formularios.length ? `<div class="produtos">${prods.map(blocoProduto).join("")}</div>` : `<p class="vazio">Nenhum formulário liberado para você. Conecte-se à internet e abra de novo, ou fale com o administrador.</p>`}
        ${extra.length ? `<div class="lista-forms lista-extra">${extra.map((f) => htmlItemForm(f)).join("")}</div>` : ""}
      </section>
      ${!nativo ? `<section class="secao-tec">
        <h2 class="rotulo-tec"><span class="mono">02</span> Enviar MAC para o celular</h2>
        <div class="cartao envio-mac">
          <p class="sub">Copie o MAC no programa do notebook e cole aqui (Ctrl+V). O formulário aberto no celular preenche o MAC sozinho.</p>
          <input id="mac-notebook" class="mono" placeholder="Cole o MAC aqui" autocomplete="off" />
          <p class="dica" id="mac-notebook-estado"></p>
        </div>
      </section>` : ""}
      ${verPainel ? `<section class="secao-tec">
        <h2 class="rotulo-tec"><span class="mono">${nativo ? "02" : "03"}</span> Painel da produção</h2>
        <div id="painel"></div>
      </section>` : ""}
    </main>`;
  ligarCabecalho();
  app.querySelectorAll<HTMLButtonElement>(".produto").forEach((b) => {
    b.onclick = () => telaProduto(b.dataset.produto as Produto);
  });
  ligarItensForm();
  const painelEl = document.getElementById("painel"); if (painelEl) telaPainel(painelEl, sb);
  if (!nativo) ligarEnvioMac();
  const be = document.getElementById("btn-enviar"); if (be) be.onclick = () => enviarFila(true);
}

/* Site (notebook): envia o MAC colado para o formulário aberto no celular */
function ligarEnvioMac() {
  const inp = document.getElementById("mac-notebook") as HTMLInputElement | null;
  const estado = document.getElementById("mac-notebook-estado");
  if (!inp || !estado) return;
  let ultimo = "";
  const enviar = async (texto: string, automatico: boolean) => {
    const mac = formatarMac(texto);
    if (soHex(texto).length !== 12) { if (!automatico) { estado.textContent = "Isso não parece um MAC (12 caracteres de 0-9 e A-F)."; estado.className = "dica erro"; } return; }
    if (automatico && mac === ultimo) return;
    estado.textContent = "Enviando…"; estado.className = "dica";
    const { error } = await sb.from("mac_transferencia").insert({ mac });
    if (error) { estado.textContent = "Não foi possível enviar. Verifique a internet."; estado.className = "dica erro"; return; }
    ultimo = mac; inp.value = "";
    estado.innerHTML = `Enviado <strong class="mono">${esc(mac)}</strong> ${new Date().toLocaleTimeString("pt-BR").slice(0, 5)}. Abra ou volte ao formulário no celular.`;
    estado.className = "dica ok";
  };
  inp.addEventListener("paste", (e) => { const t = e.clipboardData?.getData("text") || ""; e.preventDefault(); enviar(t, false); });
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") enviar(inp.value, false); });
  // Ao voltar para esta aba, lê a área de transferência sozinho (se o navegador permitir).
  const lerAreaTransferencia = async () => {
    if (!document.getElementById("mac-notebook") || !navigator.clipboard?.readText) return;
    try { const t = await navigator.clipboard.readText(); if (soHex(t).length === 12 && t.trim().length <= 20) enviar(t, true); } catch { /* sem permissão */ }
  };
  window.addEventListener("focus", lerAreaTransferencia);
  inp.focus();
}

function htmlItemForm(f: Formulario, n?: number) {
  return `
    <button class="cartao cartao-form" data-slug="${esc(f.slug)}">
      ${n ? `<span class="cf-num mono">${String(n).padStart(2, "0")}</span>` : ""}
      <span class="cf-titulo">${esc(f.titulo)}</span>
      <span class="cf-seta">›</span>
    </button>`;
}
function ligarItensForm() {
  app.querySelectorAll<HTMLButtonElement>(".cartao-form").forEach((b) => {
    b.onclick = () => { const f = formularios.find((x) => x.slug === b.dataset.slug); if (f) telaFormulario(f); };
  });
}

function telaProduto(p: Produto) {
  voltarPara = () => telaInicio();
  const info = PRODUTOS[p];
  const lista = formsDoProduto(p);
  app.innerHTML = `
    ${cabecalho("voltar")}
    <main class="conteudo">
      <header class="tela-cab tela-cab-${p}">
        <p class="rotulo-tec">${info.codigo} / FORMULÁRIOS</p>
        <h1>${esc(info.nome)}</h1>
        <p class="sub">Escolha o formulário que vai responder.</p>
      </header>
      ${resumoFila()}
      <section class="lista-forms">
        ${lista.length ? lista.map((f, i) => htmlItemForm(f, i + 1)).join("") : `<p class="vazio">Nenhum formulário de ${esc(info.nome)} disponível.</p>`}
      </section>
    </main>`;
  ligarCabecalho();
  window.scrollTo(0, 0);
  app.querySelectorAll<HTMLButtonElement>(".cartao-form").forEach((b) => {
    const f = formularios.find((x) => x.slug === b.dataset.slug);
    b.onclick = () => { if (f) telaFormulario(f, () => telaProduto(p)); };
  });
  const be = document.getElementById("btn-enviar"); if (be) be.onclick = () => enviarFila(true);
}

/* ------------------------------------------------------------------ */
/* Formulário                                                          */
/* ------------------------------------------------------------------ */
function htmlCampo(c: Campo, i: number) {
  const id = `c${i}`;
  const obr = c.obrigatorio ? `<em class="obr" aria-label="obrigatório">*</em>` : "";
  const titulo = `<span class="campo-rotulo">${esc(c.rotulo)} ${obr}</span>`;
  const op = c.opcoes || [];
  switch (c.tipo) {
    case "texto":
      if (c.chave === "mac") {
        return `<div class="campo campo-mac" data-chave="mac"><label for="${id}">${titulo}</label>
          <input id="${id}" name="mac" class="mono" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="AA:BB:CC:DD:EE:FF" maxlength="17" />
          <div class="mac-acoes">
            ${bleDisponivel() ? `<button type="button" class="btn-mini" data-mac-ble>Buscar por Bluetooth</button>` : ""}
            ${nativo ? `<span class="mac-escuta" data-mac-escuta>Aguardando MAC do notebook…</span>` : ""}
          </div>
          <div class="mac-sugestao" data-mac-sugestao></div>
          <div class="mac-lista" data-mac-lista></div></div>`;
      }
      if (c.chave === "descricao" && ditadoDisponivel()) return campoComMicrofone(c, id, titulo, `<input id="${id}" name="${esc(c.chave)}" autocomplete="off" />`);
      return `<label class="campo" data-chave="${esc(c.chave)}">${titulo}<input id="${id}" name="${esc(c.chave)}" autocomplete="off" /></label>`;
    case "paragrafo":
      if (ditadoDisponivel()) return campoComMicrofone(c, id, titulo, `<textarea id="${id}" name="${esc(c.chave)}" rows="3"></textarea>`);
      return `<label class="campo" data-chave="${esc(c.chave)}">${titulo}<textarea id="${id}" name="${esc(c.chave)}" rows="3"></textarea></label>`;
    case "lista":
      return `<label class="campo" data-chave="${esc(c.chave)}">${titulo}<select id="${id}" name="${esc(c.chave)}">
        <option value="">Escolher</option>${op.map((o) => `<option>${esc(o)}</option>`).join("")}</select></label>`;
    case "radio":
      return `<fieldset class="campo" data-chave="${esc(c.chave)}"><legend>${titulo}</legend><div class="opcoes">
        ${op.map((o) => `<label class="opcao"><input type="radio" name="${esc(c.chave)}" value="${esc(o)}" /><span>${esc(o)}</span></label>`).join("")}
        </div></fieldset>`;
    case "caixas": {
      const caixa = (o: string) => `<label class="opcao"><input type="checkbox" name="${esc(c.chave)}" value="${esc(o)}" /><span>${esc(o)}</span></label>`;
      // Com grupos (Hardware / Software / Outros): uma subseção por grupo. Os valores gravados não mudam.
      const corpo = c.grupos && c.grupos.length
        ? c.grupos.map((g) => `<div class="grupo-opcoes" data-grupo="${esc(g.titulo)}">
            <p class="grupo-titulo">${esc(g.titulo)}<span>${g.opcoes.length}</span></p>
            <div class="opcoes">${g.opcoes.map(caixa).join("")}</div></div>`).join("")
        : `<div class="opcoes">${op.map(caixa).join("")}</div>`;
      return `<fieldset class="campo" data-chave="${esc(c.chave)}"><legend>${titulo}<small>Pode marcar mais de uma</small></legend>
        ${op.length > 8 ? `<input class="filtro" type="search" placeholder="Filtrar opções" data-filtro="${esc(c.chave)}" />` : ""}
        ${corpo}</fieldset>${c.causas ? `<div class="causas" data-causas-de="${esc(c.chave)}"></div>` : ""}`;
    }
  }
}

const ICONE_MIC = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>`;
function campoComMicrofone(c: Campo, id: string, titulo: string, controle: string) {
  return `<div class="campo campo-voz" data-chave="${esc(c.chave)}"><label for="${id}">${titulo}</label>
    <div class="voz-linha">${controle}<button type="button" class="btn-mic" data-mic="${id}" aria-label="Ditar por voz">${ICONE_MIC}</button></div></div>`;
}

/* Liga o microfone e as ajudas do MAC no formulário aberto. Devolve a função que encerra a escuta. */
function ligarRecursos(form: HTMLFormElement): () => void {
  form.querySelectorAll<HTMLButtonElement>("[data-mic]").forEach((b) => {
    b.onclick = async () => {
      const alvo = document.getElementById(b.dataset.mic!) as HTMLInputElement | HTMLTextAreaElement;
      b.classList.add("ouvindo"); b.disabled = true;
      try {
        const t = await ditar();
        if (t) {
          alvo.value = alvo.value.trim() ? `${alvo.value.trim()} ${t}` : t.charAt(0).toUpperCase() + t.slice(1);
          alvo.dispatchEvent(new Event("input", { bubbles: true }));
        }
      } catch (e: any) { aviso(e?.message || "Não foi possível usar o microfone.", "erro"); }
      finally { b.classList.remove("ouvindo"); b.disabled = false; }
    };
  });

  const mac = form.querySelector<HTMLInputElement>('input[name="mac"]');
  if (!mac) return () => {};
  const bloco = mac.closest(".campo") as HTMLElement;
  const preencher = (v: string, origem: string) => {
    mac.value = formatarMac(v); bloco.classList.remove("invalido");
    mac.dispatchEvent(new Event("input", { bubbles: true }));
    aviso(`MAC preenchido ${origem}.`);
  };
  mac.addEventListener("input", (e) => {
    if ((e as InputEvent).inputType === undefined) return; // preenchido pelo app
    const pos = mac.selectionStart === mac.value.length; const f = formatarMac(mac.value);
    if (mac.value !== f) { mac.value = f; if (pos) mac.setSelectionRange(f.length, f.length); }
  });
  mac.addEventListener("blur", () => { if (mac.value) bloco.classList.toggle("invalido", !macValido(mac.value)); });

  // Bluetooth: lista as placas por perto, a mais próxima primeiro
  const lista = bloco.querySelector<HTMLElement>("[data-mac-lista]")!;
  const bBle = bloco.querySelector<HTMLButtonElement>("[data-mac-ble]");
  if (bBle) bBle.onclick = async () => {
    bBle.disabled = true; bBle.textContent = "Procurando…"; lista.innerHTML = "";
    try {
      const placas = (await buscarPlacas(5)).slice(0, 8);
      lista.innerHTML = placas.length ? placas.map((p, i) => `<button type="button" class="mac-item" data-mac="${p.mac}">
          <span class="mono">${p.mac}</span><span>${esc(p.nome || "sem nome")}</span><small>${i === 0 ? "mais perto · " : ""}${p.rssi} dBm</small></button>`).join("")
        : `<p class="dica">Nenhum aparelho Bluetooth encontrado. Confira se a placa está ligada.</p>`;
      lista.querySelectorAll<HTMLButtonElement>(".mac-item").forEach((x) => { x.onclick = () => { preencher(x.dataset.mac!, "pelo Bluetooth"); lista.innerHTML = ""; }; });
    } catch (e: any) { lista.innerHTML = `<p class="dica erro">${esc(e?.message || "Não foi possível usar o Bluetooth.")}</p>`; }
    finally { bBle.disabled = false; bBle.textContent = "Buscar por Bluetooth"; }
  };

  // Histórico: MAC já registrado para o ID digitado
  const sug = bloco.querySelector<HTMLElement>("[data-mac-sugestao]")!;
  const idCampo = form.querySelector<HTMLInputElement>('input[name="id_rastr"]');
  let ultimoId = "";
  if (idCampo) idCampo.addEventListener("blur", async () => {
    const id = idCampo.value.replace(/\D/g, "");
    if (id.length < 4 || id === ultimoId || mac.value) return;
    ultimoId = id;
    const { data } = await sb.rpc("mac_por_id", { p_id: id });
    if (data && !mac.value) {
      sug.innerHTML = `<button type="button" class="mac-item"><span>Histórico do ID ${esc(id)}:</span><span class="mono">${esc(data)}</span><small>tocar para usar</small></button>`;
      sug.querySelector("button")!.onclick = () => { preencher(String(data), "pelo histórico do ID"); sug.innerHTML = ""; };
    }
  });

  // Notebook -> celular: pega o MAC enviado pelo site nos últimos 10 minutos
  if (!nativo) return () => {};
  const escuta = bloco.querySelector<HTMLElement>("[data-mac-escuta]");
  const abertoEm = Date.now();
  let parado = false;
  const verificar = async () => {
    if (parado || mac.value || !navigator.onLine || document.hidden) return;
    const desde = new Date(Math.max(abertoEm - 10 * 60e3, Date.now() - 10 * 60e3)).toISOString();
    const { data } = await sb.from("mac_transferencia").select("id, mac").is("usado_em", null)
      .gte("criado_em", desde).order("criado_em", { ascending: false }).limit(1);
    const item = data?.[0];
    if (item && !mac.value && !parado) {
      await sb.from("mac_transferencia").update({ usado_em: new Date().toISOString() }).eq("id", item.id);
      preencher(item.mac, "pelo notebook");
    }
  };
  const t = setInterval(() => { verificar(); if (escuta) escuta.style.visibility = mac.value ? "hidden" : ""; }, 2500);
  verificar();
  return () => { parado = true; clearInterval(t); };
}

function lerValor(form: HTMLFormElement, c: Campo): string | string[] {
  if (c.tipo === "caixas") {
    return Array.from(form.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${CSS.escape(c.chave)}"]:checked`)).map((i) => i.value);
  }
  if (c.tipo === "radio") {
    const m = form.querySelector<HTMLInputElement>(`input[type=radio][name="${CSS.escape(c.chave)}"]:checked`);
    return m ? m.value : "";
  }
  const el = form.querySelector<HTMLInputElement>(`[name="${CSS.escape(c.chave)}"]`);
  return el ? el.value.trim() : "";
}

/* Causa das falhas ------------------------------------------------- */
const SEM_CAUSA = "causa não identificada";
type EstadoCausa = { sim: boolean | null; sel: Set<string> };

function htmlCausas(c: Campo, marcadas: string[], estado: Map<string, EstadoCausa>) {
  const comCausa = marcadas.filter((m) => (c.causas?.[m] || []).length);
  if (!comCausa.length) return "";
  return `<p class="causas-titulo">Causa da falha</p>` + comCausa.map((falha) => {
    const e = estado.get(falha) || { sim: null, sel: new Set<string>() };
    const id = `causa-${(c.opcoes || []).indexOf(falha)}`;
    const subs = c.causas![falha];
    return `<div class="causa-cartao" data-falha="${esc(falha)}">
      <p class="causa-falha">${esc(falha)}</p>
      <p class="causa-pergunta">É possível identificar a causa? <em class="obr">*</em></p>
      <div class="opcoes opcoes-2">
        <label class="opcao"><input type="radio" name="${id}" value="sim" data-resp ${e.sim === true ? "checked" : ""} /><span>Sim</span></label>
        <label class="opcao"><input type="radio" name="${id}" value="nao" data-resp ${e.sim === false ? "checked" : ""} /><span>Não</span></label>
      </div>
      ${e.sim === true ? `<p class="causa-pergunta">Qual a causa? <small>Pode marcar mais de uma</small></p>
      <div class="opcoes">${subs.map((s) => `<label class="opcao"><input type="checkbox" value="${esc(s)}" data-sub ${e.sel.has(s) ? "checked" : ""} /><span>${esc(s)}</span></label>`).join("")}</div>` : ""}
      ${e.sim === false ? `<p class="causa-nota">Registrado como ${SEM_CAUSA}.</p>` : ""}
    </div>`;
  }).join("");
}

function ligarCausas(form: HTMLFormElement, c: Campo, estado: Map<string, EstadoCausa>) {
  const caixa = form.querySelector<HTMLElement>(`.causas[data-causas-de="${CSS.escape(c.chave)}"]`);
  if (!caixa) return;
  const desenhar = () => { caixa.innerHTML = htmlCausas(c, lerValor(form, c) as string[], estado); };
  form.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${CSS.escape(c.chave)}"]`).forEach((i) => {
    i.addEventListener("change", desenhar);
  });
  caixa.addEventListener("change", (ev) => {
    const inp = ev.target as HTMLInputElement;
    const cartao = inp.closest<HTMLElement>(".causa-cartao"); if (!cartao) return;
    const falha = cartao.dataset.falha!;
    const e = estado.get(falha) || { sim: null, sel: new Set<string>() };
    if (inp.hasAttribute("data-resp")) { e.sim = inp.value === "sim"; estado.set(falha, e); desenhar(); }
    if (inp.hasAttribute("data-sub")) { if (inp.checked) e.sel.add(inp.value); else e.sel.delete(inp.value); estado.set(falha, e); }
    caixa.querySelector(`.causa-cartao[data-falha="${CSS.escape(falha)}"]`)?.classList.remove("invalido");
  });
  desenhar();
}

// Lê as causas: devolve os valores "FALHA: submotivo" e o primeiro cartão incompleto (se houver).
function lerCausas(form: HTMLFormElement, c: Campo, estado: Map<string, EstadoCausa>) {
  const valores: string[] = [];
  let incompleto: HTMLElement | null = null;
  for (const falha of lerValor(form, c) as string[]) {
    if (!(c.causas?.[falha] || []).length) continue;
    const e = estado.get(falha);
    const cartao = form.querySelector<HTMLElement>(`.causa-cartao[data-falha="${CSS.escape(falha)}"]`);
    const ok = !!e && (e.sim === false || (e.sim === true && e.sel.size > 0));
    cartao?.classList.toggle("invalido", !ok);
    if (!ok) { if (!incompleto) incompleto = cartao; continue; }
    if (e!.sim === false) valores.push(`${falha}: ${SEM_CAUSA}`);
    else for (const s of c.causas![falha]) if (e!.sel.has(s)) valores.push(`${falha}: ${s}`);
  }
  return { valores, incompleto };
}

function produtoDe(slug: string): Produto | null {
  return (Object.keys(PRODUTOS) as Produto[]).find((p) => PRODUTOS[p].slugs.includes(slug)) || null;
}
function telaFormulario(f: Formulario, voltar?: () => void) {
  const prod = produtoDe(f.slug);
  const destino = voltar || (prod ? () => telaProduto(prod) : () => telaInicio());
  // Ao sair de um formulário já começado, confirma antes de descartar o que foi preenchido.
  let alterado = false;
  let pararRecursos: () => void = () => {};
  voltarPara = () => {
    if (alterado && !confirm("Sair sem enviar? O que foi preenchido neste formulário será perdido.")) return;
    pararRecursos();
    destino();
  };
  app.innerHTML = `
    ${cabecalho("voltar")}
    <main class="conteudo">
      <form class="formulario" id="f-resp" novalidate>
        <header class="form-cab">
          ${prod ? `<p class="rotulo-tec">${PRODUTOS[prod].codigo} / ${esc(PRODUTOS[prod].nome)}</p>` : ""}
          <h1>${esc(f.titulo)}</h1>
          ${f.descricao ? `<p class="sub">${esc(f.descricao)}</p>` : ""}
          <p class="nota"><em class="obr">*</em> obrigatório</p>
        </header>
        ${f.campos.map(htmlCampo).join("")}
        <div class="acoes"><button class="btn btn-primario" type="submit">Enviar resposta</button></div>
      </form>
    </main>`;
  ligarCabecalho();
  window.scrollTo(0, 0);
  const form = document.getElementById("f-resp") as HTMLFormElement;

  form.querySelectorAll<HTMLInputElement>("input[data-filtro]").forEach((inp) => {
    inp.oninput = () => {
      const t = inp.value.trim().toLowerCase();
      const bloco = inp.parentElement!;
      bloco.querySelectorAll<HTMLLabelElement>(".opcao").forEach((l) => {
        l.style.display = !t || l.textContent!.toLowerCase().includes(t) || (l.querySelector("input") as HTMLInputElement).checked ? "" : "none";
      });
      bloco.querySelectorAll<HTMLElement>(".grupo-opcoes").forEach((g) => {
        g.style.display = Array.from(g.querySelectorAll<HTMLElement>(".opcao")).some((l) => l.style.display !== "none") ? "" : "none";
      });
    };
  });
  form.addEventListener("input", () => { alterado = true; });
  pararRecursos = ligarRecursos(form);
  const estadoCausas = new Map<string, Map<string, EstadoCausa>>();
  for (const c of f.campos) if (c.causas) { const m = new Map<string, EstadoCausa>(); estadoCausas.set(c.chave, m); ligarCausas(form, c, m); }
  form.addEventListener("change", (ev) => {
    alterado = true;
    const bloco = (ev.target as HTMLElement).closest(".campo"); if (bloco) bloco.classList.remove("invalido");
  });

  form.onsubmit = (ev) => {
    ev.preventDefault();
    const dados: Record<string, string | string[]> = {};
    let primeiroErro: HTMLElement | null = null;
    for (const c of f.campos) {
      const v = lerValor(form, c);
      const vazio = Array.isArray(v) ? v.length === 0 : v === "";
      const bloco = form.querySelector<HTMLElement>(`.campo[data-chave="${CSS.escape(c.chave)}"]`)!;
      bloco.classList.toggle("invalido", c.obrigatorio && vazio);
      if (c.obrigatorio && vazio && !primeiroErro) primeiroErro = bloco;
      if (!vazio) dados[c.chave] = v;
      if (c.causas && c.causa_chave) {
        const r = lerCausas(form, c, estadoCausas.get(c.chave)!);
        if (r.incompleto && !primeiroErro) primeiroErro = r.incompleto;
        if (r.valores.length) dados[c.causa_chave] = r.valores;
      }
    }
    const campoMac = form.querySelector<HTMLInputElement>('input[name="mac"]');
    if (!primeiroErro && campoMac && campoMac.value && !macValido(campoMac.value)) {
      const b = campoMac.closest(".campo") as HTMLElement; b.classList.add("invalido");
      b.scrollIntoView({ behavior: "smooth", block: "center" });
      aviso("O MAC precisa ter 12 caracteres (0-9 e A-F).", "erro");
      return;
    }
    if (dados.mac && typeof dados.mac === "string") dados.mac = formatarMac(dados.mac);
    if (primeiroErro) {
      primeiroErro.scrollIntoView({ behavior: "smooth", block: "center" });
      aviso("Preencha os campos obrigatórios.", "erro");
      return;
    }
    pararRecursos();
    const item: RespostaPendente = {
      id_cliente: uuid(), formulario: f.slug, titulo: f.titulo,
      usuario_id: perfil!.id, email_registrado: perfil!.email_sillion,
      preenchido_em: new Date().toISOString(), dados, tentativas: 0, canal: CANAL,
    };
    salvarFila([...fila(), item]);
    telaEnviado(f, destino);
    enviarFila();
  };
}

function telaEnviado(f: Formulario, voltar: () => void) {
  voltarPara = voltar;
  app.innerHTML = `
    ${cabecalho("voltar")}
    <main class="conteudo centro">
      <div class="cartao enviado">
        <div class="check">✓</div>
        <h1>Resposta registrada</h1>
        <p class="sub" id="estado-envio">${navigator.onLine ? "Enviando…" : "Sem internet. Será enviada assim que a conexão voltar."}</p>
        <button class="btn btn-primario" id="btn-de-novo">Responder de novo</button>
        <button class="btn btn-secundario" id="btn-inicio">Voltar ao início</button>
      </div>
    </main>`;
  ligarCabecalho();
  document.getElementById("btn-de-novo")!.onclick = () => telaFormulario(f, voltar);
  document.getElementById("btn-inicio")!.onclick = () => telaInicio();
}

/* ------------------------------------------------------------------ */
/* Envio (com fila offline)                                            */
/* ------------------------------------------------------------------ */
async function enviarFila(manual = false) {
  if (enviando) return;
  const pendentes = fila();
  if (!pendentes.length) return;
  if (!navigator.onLine) { if (manual) aviso("Sem internet no momento.", "erro"); return; }
  enviando = true;
  let enviados = 0;
  try {
    const { data } = await sb.auth.getSession();
    if (!data.session) { await sair(true, "Sua sessão terminou. Entre de novo."); return; }
    for (const item of pendentes) {
      if (item.sem_permissao && !manual) continue;
      const { error } = await sb.from("respostas").insert({
        id_cliente: item.id_cliente, formulario: item.formulario, usuario_id: item.usuario_id,
        email_registrado: item.email_registrado, preenchido_em: item.preenchido_em, dados: item.dados,
        canal: item.canal || "app",
      });
      if (!error || error.code === "23505") { // 23505 = já enviada antes
        salvarFila(fila().filter((x) => x.id_cliente !== item.id_cliente));
        enviados++;
      } else {
        const f = fila().map((x) => x.id_cliente === item.id_cliente ? { ...x, tentativas: x.tentativas + 1, ultimo_erro: error.message } : x);
        salvarFila(f);
        if (/JWT|token/i.test(error.message)) {
          await sair(true, "Sua sessão terminou ou o acesso foi bloqueado. Entre de novo.");
          return;
        }
        if (/row-level|permission/i.test(error.message)) {
          // formulário não liberado para este usuário (ou acesso bloqueado): guarda e segue com as outras
          salvarFila(fila().map((x) => x.id_cliente === item.id_cliente ? { ...x, sem_permissao: true } : x));
          aviso(`"${item.titulo}" não está liberado para você. Fale com o administrador.`, "erro");
          continue;
        }
        break; // erro de rede: tenta depois
      }
    }
  } finally {
    enviando = false;
  }
  const estado = document.getElementById("estado-envio");
  if (estado && enviados) estado.textContent = fila().length ? "Enviada. Ainda há respostas na fila." : "Enviada com sucesso.";
  if (manual && enviados) aviso(`${enviados} resposta(s) enviada(s).`);
  const faixa = document.getElementById("faixa-fila");
  if (faixa) faixa.outerHTML = resumoFila() || "";
  const be = document.getElementById("btn-enviar"); if (be) be.onclick = () => enviarFila(true);
}

// Botão voltar do celular (Android): navega dentro do app, igual ao ‹ do topo.
if (Capacitor.isNativePlatform()) {
  App.addListener("backButton", () => {
    if (voltarPara) voltarPara();
    else App.minimizeApp();
  });
}

window.addEventListener("online", () => enviarFila());
setInterval(() => enviarFila(), 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) enviarFila(); });

sb.auth.onAuthStateChange((evento) => {
  // refresh negado (senha trocada / usuário bloqueado): volta ao login
  if (evento === "SIGNED_OUT" && perfil) { perfil = null; localStorage.removeItem(CHAVE_PERFIL); telaLogin("Sua sessão terminou. Entre de novo."); }
});

iniciarSessao();
