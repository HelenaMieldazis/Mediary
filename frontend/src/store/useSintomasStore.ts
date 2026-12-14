import { create } from "zustand";
import type {
  Sintoma,
  CreateSintomaDTO,
  UpdateSintomaDTO,
} from "../types/sintoma";
import { sintomasService } from "../api/sintomas";
import { medicamentosService } from "../api/medicamentos";

interface SintomasState {
  sintomas: Sintoma[];
  calendarioInfo: Record<string, number>; // data -> total
  /** Doses de remédio tomadas por dia do mês: data -> total. */
  remediosInfo: Record<string, number>;
  isLoading: boolean;
  selectedDate: Date;
  setSelectedDate: (date: Date) => void;
  fetchSintomasMes: (ano: number, mes: number) => Promise<void>;
  fetchCalendarioInfo: (ano: number, mes: number) => Promise<void>;
  fetchSintomasDia: (dataStr: string) => Promise<void>;
  adicionarSintoma: (dto: CreateSintomaDTO) => Promise<void>;
  atualizarSintoma: (id: number, dto: UpdateSintomaDTO) => Promise<void>;
  excluirSintoma: (id: number) => Promise<void>;
}

export const useSintomasStore = create<SintomasState>((set) => ({
  sintomas: [],
  calendarioInfo: {},
  remediosInfo: {},
  isLoading: false,
  selectedDate: new Date(),
  setSelectedDate: (date) => set({ selectedDate: date }),

  fetchSintomasMes: async (ano, mes) => {
    set({ isLoading: true });
    try {
      const data = await sintomasService.getSintomasMes(ano, mes);
      set({ sintomas: data });
    } finally {
      set({ isLoading: false });
    }
  },

  fetchCalendarioInfo: async (ano, mes) => {
    // Sintomas e remédios em paralelo; se um falhar, o outro aparece mesmo assim.
    const [sintomas, remedios] = await Promise.allSettled([
      sintomasService.getCalendarioInfo(ano, mes),
      medicamentosService.calendario(ano, mes),
    ]);
    if (sintomas.status === "fulfilled") set({ calendarioInfo: sintomas.value });
    else console.error("Erro ao carregar calendário:", sintomas.reason);
    set({ remediosInfo: remedios.status === "fulfilled" ? remedios.value : {} });
  },

  fetchSintomasDia: async (dataStr) => {
    set({ isLoading: true });
    try {
      const data = await sintomasService.getSintomasDia(dataStr);
      set({ sintomas: data });
    } finally {
      set({ isLoading: false });
    }
  },

  adicionarSintoma: async (dto) => {
    await sintomasService.adicionar(dto);
  },

  atualizarSintoma: async (id, dto) => {
    await sintomasService.atualizar(id, dto);
  },

  excluirSintoma: async (id) => {
    await sintomasService.excluir(id);
    set((state) => ({
      sintomas: state.sintomas.filter((s) => s.id !== id),
    }));
  },
}));
