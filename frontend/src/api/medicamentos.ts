import api from "./axios";
import type {
  AgendaDia,
  LeituraCaixa,
  Medicamento,
  MedicamentoEntrada,
  StatusDose,
} from "../types/medicamento";

const comFoto = (foto: Blob) => {
  const form = new FormData();
  form.append("foto", foto, "foto.jpg");
  return form;
};

// O axios do app manda JSON por padrão; aqui o navegador define o multipart.
const multipart = { headers: { "Content-Type": "multipart/form-data" } };

export const medicamentosService = {
  /** Só os tratamentos (a dose única não vira lista). */
  listar: async (): Promise<Medicamento[]> => (await api.get("/api/medicamentos")).data,

  buscar: async (id: number): Promise<Medicamento> =>
    (await api.get(`/api/medicamentos/${id}`)).data,

  criar: async (dados: MedicamentoEntrada): Promise<Medicamento> =>
    (await api.post("/api/medicamentos", dados)).data,

  atualizar: async (id: number, dados: MedicamentoEntrada): Promise<Medicamento> =>
    (await api.put(`/api/medicamentos/${id}`, dados)).data,

  excluir: async (id: number): Promise<void> => {
    await api.delete(`/api/medicamentos/${id}`);
  },

  agenda: async (data: string): Promise<AgendaDia> =>
    (await api.get("/api/medicamentos/agenda", { params: { data } })).data,

  marcar: async (
    id: number,
    data: string,
    horario: string,
    status: "tomado" | "pulado",
    observacao?: string
  ): Promise<StatusDose> =>
    (await api.post(`/api/medicamentos/${id}/tomadas`, { data, horario, status, observacao }))
      .data.status,

  /** Doses tomadas por dia do mês: { "2026-12-14": 2 }. */
  calendario: async (ano: number, mes: number): Promise<Record<string, number>> =>
    (await api.get("/api/medicamentos/calendario", { params: { ano, mes } })).data,

  desmarcar: async (id: number, data: string, horario: string): Promise<void> => {
    await api.delete(`/api/medicamentos/${id}/tomadas`, { data: { data, horario } });
  },

  salvarFoto: async (id: number, foto: Blob): Promise<void> => {
    await api.put(`/api/medicamentos/${id}/foto`, comFoto(foto), multipart);
  },

  baixarFoto: async (id: number): Promise<Blob> =>
    (await api.get(`/api/medicamentos/${id}/foto`, { responseType: "blob" })).data as Blob,

  removerFoto: async (id: number): Promise<void> => {
    await api.delete(`/api/medicamentos/${id}/foto`);
  },

  /** A IA lê a caixa e devolve um rascunho. Nada é salvo no servidor. */
  lerCaixa: async (foto: Blob): Promise<LeituraCaixa> =>
    (await api.post("/api/ia/medicamento/ler-caixa", comFoto(foto), multipart)).data,
};
