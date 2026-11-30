// Recursos do aparelho: ditado por voz, busca de placas por Bluetooth e formato do MAC.
import { Capacitor } from "@capacitor/core";
import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { BleClient } from "@capacitor-community/bluetooth-le";

export const nativo = Capacitor.isNativePlatform();
export const CANAL: "app" | "site" = nativo ? "app" : "site";

/* ---------------- MAC ---------------- */
export function soHex(t: string) { return String(t || "").toUpperCase().replace(/[^0-9A-F]/g, ""); }
export function formatarMac(t: string) { return soHex(t).slice(0, 12).replace(/(..)(?=.)/g, "$1:"); }
export function macValido(t: string) { return soHex(t).length === 12 && !/[^0-9A-F:\s-]/i.test(String(t).trim()); }

/* ---------------- Ditado ---------------- */
type WebRec = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void;
  onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null };
function reconhecedorWeb(): WebRec | null {
  const C = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  return C ? new C() : null;
}
export function ditadoDisponivel() { return nativo || !!reconhecedorWeb(); }

// Fala -> texto em português. Devolve o texto reconhecido ("" se nada).
export async function ditar(): Promise<string> {
  if (nativo) {
    const { available } = await SpeechRecognition.available();
    if (!available) throw new Error("O reconhecimento de voz não está disponível neste celular.");
    const perm = await SpeechRecognition.requestPermissions();
    if (perm.speechRecognition !== "granted") throw new Error("Permita o uso do microfone para ditar.");
    const r = await SpeechRecognition.start({ language: "pt-BR", maxResults: 1, popup: true, partialResults: false,
      prompt: "Fale a observação" });
    return (r?.matches?.[0] || "").trim();
  }
  const rec = reconhecedorWeb();
  if (!rec) throw new Error("Este navegador não tem ditado por voz. Use o Google Chrome.");
  return new Promise((ok, erro) => {
    let texto = "";
    rec.lang = "pt-BR"; rec.interimResults = false; rec.continuous = false;
    rec.onresult = (e: any) => { texto = Array.from(e.results).map((x: any) => x[0].transcript).join(" "); };
    rec.onerror = (e: any) => erro(new Error(e.error === "not-allowed" ? "Permita o uso do microfone para ditar." : "Não foi possível ouvir. Tente de novo."));
    rec.onend = () => ok(texto.trim());
    rec.start();
  });
}

/* ---------------- Bluetooth ---------------- */
export type PlacaBle = { mac: string; nome: string; rssi: number };
export function bleDisponivel() { return nativo; }

// Procura aparelhos Bluetooth por alguns segundos. Mais forte (mais perto) primeiro.
export async function buscarPlacas(segundos = 5): Promise<PlacaBle[]> {
  await BleClient.initialize({ androidNeverForLocation: false });
  if (!(await BleClient.isEnabled())) throw new Error("Ligue o Bluetooth do celular.");
  const vistos = new Map<string, PlacaBle>();
  await BleClient.requestLEScan({ allowDuplicates: true }, (r) => {
    const mac = formatarMac(r.device.deviceId);
    if (soHex(mac).length !== 12) return;
    const atual = vistos.get(mac);
    const rssi = r.rssi ?? -127;
    if (!atual || rssi > atual.rssi) vistos.set(mac, { mac, nome: r.localName || r.device.name || "", rssi });
  });
  await new Promise((ok) => setTimeout(ok, segundos * 1000));
  await BleClient.stopLEScan();
  return [...vistos.values()].sort((a, b) => b.rssi - a.rssi);
}
