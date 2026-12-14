export type FormaRemedio =
  | "COMPRIMIDO"
  | "CAPSULA"
  | "GOTAS"
  | "XAROPE"
  | "SOLUCAO"
  | "SUSPENSAO"
  | "POMADA"
  | "CREME"
  | "SPRAY"
  | "INJECAO"
  | "ADESIVO"
  | "OUTRO";

export const FORMAS_REMEDIO: { id: FormaRemedio; label: string }[] = [
  { id: "COMPRIMIDO", label: "Comprimido" },
  { id: "CAPSULA", label: "Cápsula" },
  { id: "GOTAS", label: "Gotas" },
  { id: "XAROPE", label: "Xarope" },
  { id: "SOLUCAO", label: "Solução" },
  { id: "SUSPENSAO", label: "Suspensão" },
  { id: "POMADA", label: "Pomada" },
  { id: "CREME", label: "Creme" },
  { id: "SPRAY", label: "Spray" },
  { id: "INJECAO", label: "Injeção" },
  { id: "ADESIVO", label: "Adesivo" },
  { id: "OUTRO", label: "Outro" },
];

export const rotuloForma = (forma?: string | null) =>
  FORMAS_REMEDIO.find((f) => f.id === forma)?.label ?? "";

/** "agendado": tratamento com horários. "dose_unica": registrada na hora, pela caixa. */
export type UsoRemedio = "agendado" | "dose_unica";

export type CorRemedio =
  | "azul"
  | "verde"
  | "roxo"
  | "rosa"
  | "laranja"
  | "amarelo"
  | "vermelho"
  | "cinza";

/** Dias da semana como o servidor usa: 0 = segunda ... 6 = domingo. */
export const DIAS_SEMANA = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

/** Dados que o usuário envia para criar ou editar um remédio. */
export interface MedicamentoEntrada {
  nome: string;
  principio_ativo: string;
  /** Para que o remédio serve, em poucas palavras (lido pela IA). */
  indicacao: string;
  concentracao: string;
  forma: FormaRemedio | "";
  dose: string;
  horarios: string[];
  /** Vazio = todos os dias. */
  dias_semana: number[];
  data_inicio: string;
  /** null = uso contínuo. */
  data_fim: string | null;
  observacoes: string;
  codigo_barras: string;
  ativo: boolean;
  uso: UsoRemedio;
  cor: CorRemedio | null;
  /** Só na dose única: quando a pessoa tomou. Remédio e dose são gravados juntos. */
  quando_tomou?: { data: string; horario: string };
}

export interface Medicamento extends Omit<MedicamentoEntrada, "forma" | "indicacao" | "quando_tomou"> {
  indicacao: string | null;
  id: number;
  forma: FormaRemedio | null;
  tem_foto: boolean;
  criado_em: string;
}

export type StatusDose = "tomado" | "pulado" | null;

export interface DoseAgenda {
  medicamento_id: number;
  nome: string;
  dose: string;
  concentracao: string | null;
  forma: FormaRemedio | null;
  cor: CorRemedio | null;
  uso: UsoRemedio;
  tem_foto: boolean;
  horario: string;
  status: StatusDose;
  /** Motivo de uma dose avulsa (ex.: "Dor de cabeça"). */
  observacao: string | null;
  /** Dose registrada fora da agenda (dose única ou dose extra de um tratamento). */
  avulsa: boolean;
}

export interface AgendaDia {
  data: string;
  doses: DoseAgenda[];
}

/** O que a IA conseguiu ler da caixa. Nunca traz dose nem horário. */
export interface LeituraCaixa {
  nome: string;
  principio_ativo: string;
  concentracao: string;
  forma: FormaRemedio | "";
  quantidade: string;
  codigo_barras: string;
  /** Classe ou uso geral (ex.: "Analgésico e antitérmico"). Nunca dose nem horário. */
  para_que_serve: string;
}
