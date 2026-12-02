"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { sb, DOMINIO_LOGIN } from "@/lib/supabase";

export default function Login() {
  const router = useRouter();
  const [usuario, setUsuario] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);

  useEffect(() => {
    sb.auth.getSession().then(async ({ data }) => { if (data.session) { const m = await seguir(data.session.user.id); if (m) setErro(m); } });
  }, [router]);

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setErro(""); setCarregando(true);
    const { data, error } = await sb.auth.signInWithPassword({
      email: `${usuario.trim().toLowerCase()}@${DOMINIO_LOGIN}`, password: senha,
    });
    if (error || !data.session) {
      setCarregando(false);
      setErro(/banned/i.test(error?.message || "") ? "Acesso bloqueado." : "Usuário ou senha incorretos.");
      return;
    }
    const msg = await seguir(data.session.user.id);
    if (msg) { setCarregando(false); setErro(msg); }
  }

  // Administrador vai para o painel; operador vai para os formulários (se o site estiver liberado para ele).
  async function seguir(id: string): Promise<string | null> {
    const { data: p } = await sb.from("perfis").select("*").eq("id", id).maybeSingle();
    if (!p || !p.ativo) { await sb.auth.signOut({ scope: "local" }); return "Acesso bloqueado."; }
    if (p.papel === "admin") { router.replace("/painel"); return null; }
    if (p.papel === "supervisor") { router.replace("/dashboard"); return null; }
    if (Array.isArray(p.canais) && !p.canais.includes("site")) {
      await sb.auth.signOut({ scope: "local" });
      return "Seu acesso é só pelo aplicativo no celular. Fale com o administrador para liberar o site.";
    }
    window.location.replace("/app");
    return null;
  }

  return (
    <main className="login">
      <div className="login-marca">
        <img src="/logo.png" alt="Sillion" />
        <p>Central de Produção</p>
      </div>
      <form className="cartao login-cartao" onSubmit={entrar}>
        <h1>Entrar</h1>
        <p className="sub">Formulários de produção e painel de gestão. Use o mesmo usuário e senha do aplicativo.</p>
        <label className="campo"><span>Usuário</span>
          <input value={usuario} onChange={(e) => setUsuario(e.target.value)} autoCapitalize="none" autoComplete="username" required /></label>
        <label className="campo"><span>Senha</span>
          <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" required /></label>
        <p className="erro">{erro}</p>
        <button className="btn btn-primario" disabled={carregando}>{carregando ? "Entrando…" : "Entrar"}</button>
      </form>
    </main>
  );
}
