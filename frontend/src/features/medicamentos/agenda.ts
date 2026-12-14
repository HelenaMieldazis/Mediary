import { DIAS_SEMANA } from "../../types/medicamento";

const p2 = (n: number) => String(n).padStart(2, "0");

export function isoDe(d: Date): string {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

export function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.split("-").map(Number);
  return isoDe(new Date(a, m - 1, d + dias));
}

/** "Hoje", "Ontem", "Amanhã" ou "qua, 16/12". */
export function rotuloDia(iso: string, hoje: string): string {
  if (iso === hoje) return "Hoje";
  if (iso === somarDias(hoje, -1)) return "Ontem";
  if (iso === somarDias(hoje, 1)) return "Amanhã";
  const [a, m, d] = iso.split("-").map(Number);
  const semana = new Date(a, m - 1, d).toLocaleDateString("pt-BR", { weekday: "short" });
  return `${semana.replace(".", "")}, ${p2(d)}/${p2(m)}`;
}

/**
 * Horários "a cada X horas" a partir do primeiro, dentro de 24 h.
 * Ex.: 08:00 a cada 8 h -> 08:00, 16:00, 00:00.
 */
export function horariosPorIntervalo(primeiro: string, intervaloHoras: number): string[] {
  const [h, m] = primeiro.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m) || intervaloHoras < 1 || intervaloHoras > 24) return [];
  const inicio = h * 60 + m;
  const lista: string[] = [];
  for (let t = 0; t < 24 * 60; t += intervaloHoras * 60) {
    const total = (inicio + t) % (24 * 60);
    lista.push(`${p2(Math.floor(total / 60))}:${p2(total % 60)}`);
  }
  return [...new Set(lista)].sort();
}

/**
 * Horário que parece ser a "primeira dose do dia": o primeiro a partir das 05:00
 * (ex.: 00:00, 08:00, 16:00 -> 08:00). Sem nenhum depois das 05:00, o menor.
 */
export function primeiraDoDia(horarios: string[]): string {
  const ordenados = [...horarios].sort();
  return ordenados.find((h) => h >= "05:00") ?? ordenados[0];
}

/** Lista na ordem do dia a partir da primeira dose (08:00, 16:00, 00:00). */
export function naOrdemDoDia(horarios: string[], primeira: string): string[] {
  const ordenados = [...horarios].sort();
  const i = Math.max(0, ordenados.indexOf(primeira));
  return [...ordenados.slice(i), ...ordenados.slice(0, i)];
}

/** Se os horários formam um intervalo regular, devolve as horas (ex.: 8). */
export function intervaloDosHorarios(horarios: string[]): number | null {
  if (horarios.length < 2) return null;
  const n = horarios.length;
  if ((24 * 60) % n !== 0) return null;
  const passo = (24 * 60) / n;
  if (passo % 60 !== 0) return null;
  const esperado = horariosPorIntervalo(horarios[0], passo / 60);
  return esperado.join() === [...horarios].sort().join() ? passo / 60 : null;
}

/** Texto curto da frequência: "3x ao dia · seg, qua, sex". */
export function descreverFrequencia(horarios: string[], dias: number[]): string {
  const vezes = horarios.length === 1 ? "1x ao dia" : `${horarios.length}x ao dia`;
  if (!dias.length) return `${vezes} · todos os dias`;
  return `${vezes} · ${dias.map((d) => DIAS_SEMANA[d].toLowerCase()).join(", ")}`;
}
