import {
  Bandage,
  Droplet,
  FlaskConical,
  Milk,
  Pill,
  PillBottle,
  SprayCan,
  Sticker,
  Syringe,
  type LucideIcon,
} from "lucide-react";
import type { CorRemedio, FormaRemedio } from "../../types/medicamento";

export const ICONE_FORMA: Record<FormaRemedio, LucideIcon> = {
  COMPRIMIDO: Pill,
  CAPSULA: PillBottle,
  GOTAS: Droplet,
  XAROPE: Milk,
  SOLUCAO: FlaskConical,
  SUSPENSAO: FlaskConical,
  POMADA: Bandage,
  CREME: Bandage,
  SPRAY: SprayCan,
  INJECAO: Syringe,
  ADESIVO: Sticker,
  OUTRO: Pill,
};

export const iconeDaForma = (forma?: string | null): LucideIcon =>
  ICONE_FORMA[(forma ?? "") as FormaRemedio] ?? Pill;

/** Cores para diferenciar os remédios: forte (ícone) e clara (fundo). */
export const CORES: Record<CorRemedio, { nome: string; forte: string; clara: string }> = {
  azul: { nome: "Azul", forte: "#1F8FD1", clara: "#DCEFFA" },
  verde: { nome: "Verde", forte: "#2E9E6A", clara: "#DDF3E8" },
  roxo: { nome: "Roxo", forte: "#7C5CC4", clara: "#ECE5FA" },
  rosa: { nome: "Rosa", forte: "#D44D8C", clara: "#FAE1EC" },
  laranja: { nome: "Laranja", forte: "#E07A1F", clara: "#FCEBD9" },
  amarelo: { nome: "Amarelo", forte: "#B8860B", clara: "#FBF1CF" },
  vermelho: { nome: "Vermelho", forte: "#D64545", clara: "#FADDDD" },
  cinza: { nome: "Cinza", forte: "#5F6B7A", clara: "#E7EAEE" },
};

const COR_PADRAO = { forte: "#1A8A9A", clara: "#DDF2F5" };
export const coresDe = (cor?: CorRemedio | null) => (cor ? CORES[cor] : COR_PADRAO);

/** Unidade da dose para cada forma: singular, plural e o passo do botão +/−. */
const UNIDADES: Record<FormaRemedio, { um: string; varios: string; passo: number; inicial: number }> = {
  COMPRIMIDO: { um: "comprimido", varios: "comprimidos", passo: 0.5, inicial: 1 },
  CAPSULA: { um: "cápsula", varios: "cápsulas", passo: 1, inicial: 1 },
  GOTAS: { um: "gota", varios: "gotas", passo: 1, inicial: 20 },
  XAROPE: { um: "mL", varios: "mL", passo: 0.5, inicial: 5 },
  SOLUCAO: { um: "mL", varios: "mL", passo: 0.5, inicial: 5 },
  SUSPENSAO: { um: "mL", varios: "mL", passo: 0.5, inicial: 5 },
  POMADA: { um: "aplicação", varios: "aplicações", passo: 1, inicial: 1 },
  CREME: { um: "aplicação", varios: "aplicações", passo: 1, inicial: 1 },
  SPRAY: { um: "jato", varios: "jatos", passo: 1, inicial: 1 },
  INJECAO: { um: "aplicação", varios: "aplicações", passo: 1, inicial: 1 },
  ADESIVO: { um: "adesivo", varios: "adesivos", passo: 1, inicial: 1 },
  OUTRO: { um: "dose", varios: "doses", passo: 1, inicial: 1 },
};

export const unidadeDe = (forma?: string | null) =>
  UNIDADES[(forma || "COMPRIMIDO") as FormaRemedio] ?? UNIDADES.COMPRIMIDO;

/** 0.5 -> "½", 1.5 -> "1 ½", 2 -> "2", 2.25 -> "2,25". */
export function numeroDose(q: number): string {
  const inteiro = Math.floor(q);
  const resto = Math.round((q - inteiro) * 100) / 100;
  if (resto === 0) return String(inteiro);
  if (resto === 0.5) return inteiro ? `${inteiro} ½` : "½";
  return String(q).replace(".", ",");
}

export function formatarDose(q: number, forma?: string | null): string {
  const u = unidadeDe(forma);
  return `${numeroDose(q)} ${q > 1 ? u.varios : u.um}`;
}

/** Se o texto da dose foi gerado por formatarDose, devolve a quantidade. */
export function lerDose(dose: string, forma?: string | null): number | null {
  const u = unidadeDe(forma);
  for (let q = u.passo; q <= 500; q += u.passo) {
    const valor = Math.round(q * 100) / 100;
    if (formatarDose(valor, forma) === dose.trim()) return valor;
  }
  return null;
}

/** Motivos rápidos para uma dose avulsa. */
export const MOTIVOS = [
  "Dor de cabeça",
  "Febre",
  "Cólica",
  "Dor no corpo",
  "Enjoo",
  "Alergia",
  "Azia",
  "Insônia",
];
