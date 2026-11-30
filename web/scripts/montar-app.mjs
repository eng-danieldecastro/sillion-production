// Monta os formulários (o mesmo código do aplicativo) dentro do site, em /app/.
// Roda antes do "next build" (também na Vercel).
import { execSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const mobile = resolve(process.cwd(), "../mobile");
const destino = resolve(process.cwd(), "public/app");
if (!existsSync(mobile)) { console.warn("[montar-app] pasta mobile não encontrada; o site fica sem /app/"); process.exit(0); }
const rodar = (cmd) => execSync(cmd, { cwd: mobile, stdio: "inherit", env: { ...process.env, VITE_VERSAO: process.env.VITE_VERSAO || "site" } });
if (!existsSync(resolve(mobile, "node_modules"))) rodar("npm ci --include=dev --no-audit --no-fund");
rmSync(destino, { recursive: true, force: true });
rodar(`npx --no-install vite build --base /app/ --outDir "${destino}" --emptyOutDir`);
console.log("[montar-app] formulários publicados em /app/");
