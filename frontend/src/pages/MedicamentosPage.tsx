import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pill,
  Plus,
  RotateCcw,
  SkipForward,
} from "lucide-react";
import { toast } from "react-toastify";
import { medicamentosService } from "../api/medicamentos";
import { getErrorMessage } from "../api/axios";
import { useFotoMedicamento } from "../hooks/useFotoMedicamento";
import {
  descreverFrequencia,
  isoDe,
  rotuloDia,
  somarDias,
} from "../features/medicamentos/agenda";
import { dataBr } from "../features/ia/formatar";
import { rotuloForma, type DoseAgenda, type Medicamento } from "../types/medicamento";

/** Miniatura da foto do remédio (ou um ícone, se não tiver foto). */
const FotoRemedio = ({ id, temFoto, tamanho = "w-12 h-12" }: { id: number; temFoto: boolean; tamanho?: string }) => {
  const url = useFotoMedicamento(id, temFoto);
  return (
    <div
      className={`${tamanho} shrink-0 rounded-2xl overflow-hidden bg-brand-blue/15 text-brand-blue-dark flex items-center justify-center`}
    >
      {url ? (
        <img src={url} alt='' className='w-full h-full object-cover' draggable={false} />
      ) : (
        <Pill size={22} />
      )}
    </div>
  );
};

export const MedicamentosPage = () => {
  const navigate = useNavigate();
  const hoje = isoDe(new Date());
  const [dia, setDia] = useState(hoje);
  const [agenda, setAgenda] = useState<{ data: string; doses: DoseAgenda[] } | null>(null);
  const [remedios, setRemedios] = useState<Medicamento[] | null>(null);
  const [marcando, setMarcando] = useState<string | null>(null);

  // Enquanto a agenda do dia escolhido não chega, mostra o carregando.
  const doses = agenda?.data === dia ? agenda.doses : null;

  useEffect(() => {
    let ativo = true;
    medicamentosService
      .agenda(dia)
      .then((r) => ativo && setAgenda({ data: dia, doses: r.doses }))
      .catch((e) => {
        if (!ativo) return;
        setAgenda({ data: dia, doses: [] });
        toast.error(getErrorMessage(e, "Não foi possível carregar a agenda."));
      });
    return () => {
      ativo = false;
    };
  }, [dia]);

  useEffect(() => {
    medicamentosService
      .listar()
      .then(setRemedios)
      .catch((e) => {
        setRemedios([]);
        toast.error(getErrorMessage(e, "Não foi possível carregar seus remédios."));
      });
  }, []);

  const chave = (d: DoseAgenda) => `${d.medicamento_id}-${d.horario}`;
  const podeMarcar = dia <= hoje;

  const alterar = async (dose: DoseAgenda, novo: "tomado" | "pulado" | null) => {
    setMarcando(chave(dose));
    try {
      if (novo) await medicamentosService.marcar(dose.medicamento_id, dia, dose.horario, novo);
      else await medicamentosService.desmarcar(dose.medicamento_id, dia, dose.horario);
      setAgenda((a) =>
        a && a.data === dia
          ? { ...a, doses: a.doses.map((d) => (chave(d) === chave(dose) ? { ...d, status: novo } : d)) }
          : a
      );
    } catch (e) {
      toast.error(getErrorMessage(e, "Não foi possível registrar a dose."));
    } finally {
      setMarcando(null);
    }
  };

  const tomadas = doses?.filter((d) => d.status === "tomado").length ?? 0;
  const ativos = remedios?.filter((r) => r.ativo) ?? [];
  const pausados = remedios?.filter((r) => !r.ativo) ?? [];

  return (
    <div className='flex flex-col min-h-screen bg-gray-50'>
      <div className='bg-brand-blue pt-12 pb-10 px-6 rounded-b-[40px] shadow-sm'>
        <div className='flex items-center relative w-full h-10 max-w-md mx-auto'>
          <button
            onClick={() => navigate("/")}
            aria-label='Voltar'
            className='absolute left-0 w-10 h-10 bg-white/20 flex items-center justify-center rounded-full text-brand-navy active:scale-95 transition-transform'
          >
            <ChevronLeft size={24} strokeWidth={2.5} />
          </button>
          <h1 className='flex-1 px-12 text-center text-base leading-tight font-black text-brand-navy tracking-widest uppercase'>
            Meus remédios
          </h1>
          <button
            onClick={() => navigate("/medicamentos/novo")}
            aria-label='Adicionar remédio'
            title='Adicionar remédio'
            className='absolute right-0 w-10 h-10 bg-brand-navy flex items-center justify-center rounded-full text-brand-blue active:scale-95 transition-transform'
          >
            <Plus size={22} strokeWidth={2.5} />
          </button>
        </div>
      </div>

      <div className='px-5 py-6 space-y-6 max-w-md w-full mx-auto'>
        {/* Agenda do dia */}
        <section className='bg-white rounded-3xl p-5 border border-gray-100 shadow-sm space-y-4'>
          <div className='flex items-center justify-between'>
            <button
              onClick={() => setDia((d) => somarDias(d, -1))}
              aria-label='Dia anterior'
              className='w-10 h-10 rounded-full bg-gray-100 flex items-center justify-center text-brand-navy active:scale-95'
            >
              <ChevronLeft size={20} />
            </button>
            <div className='text-center'>
              <p className='font-black text-brand-navy text-lg capitalize'>{rotuloDia(dia, hoje)}</p>
              {doses && doses.length > 0 && (
                <p className='text-xs font-bold text-gray-500'>
                  {tomadas} de {doses.length} {doses.length === 1 ? "dose tomada" : "doses tomadas"}
                </p>
              )}
            </div>
            <button
              onClick={() => setDia((d) => somarDias(d, 1))}
              aria-label='Próximo dia'
              className='w-10 h-10 rounded-full bg-gray-100 flex items-center justify-center text-brand-navy active:scale-95'
            >
              <ChevronRight size={20} />
            </button>
          </div>

          {dia !== hoje && (
            <button
              onClick={() => setDia(hoje)}
              className='w-full text-xs font-black uppercase tracking-widest text-brand-blue-dark'
            >
              Voltar para hoje
            </button>
          )}

          {doses === null && (
            <div className='flex justify-center py-6 text-brand-blue'>
              <Loader2 className='animate-spin' size={28} />
            </div>
          )}

          {doses && doses.length === 0 && (
            <p className='text-sm text-gray-500 font-medium text-center py-4'>
              Nenhuma dose neste dia.
            </p>
          )}

          {doses && doses.length > 0 && (
            <ul className='space-y-3'>
              {doses.map((d) => {
                const ocupado = marcando === chave(d);
                return (
                  <li
                    key={chave(d)}
                    className={`flex items-center gap-3 rounded-2xl p-3 border ${
                      d.status === "tomado"
                        ? "bg-brand-teal/10 border-brand-teal/30"
                        : d.status === "pulado"
                          ? "bg-gray-100 border-gray-200"
                          : "bg-white border-gray-100"
                    }`}
                  >
                    <span className='w-14 shrink-0 text-center font-black text-brand-navy'>
                      {d.horario}
                    </span>
                    <div className='flex-1 min-w-0'>
                      <p
                        className={`font-bold text-brand-navy leading-tight line-clamp-2 break-words ${
                          d.status === "pulado" ? "line-through text-gray-400" : ""
                        }`}
                      >
                        {d.nome}
                        {d.concentracao ? ` ${d.concentracao}` : ""}
                      </p>
                      <p className='text-xs text-gray-500 font-medium truncate'>
                        {d.dose}
                        {d.status === "tomado" && " · tomado"}
                        {d.status === "pulado" && " · pulado"}
                      </p>
                    </div>
                    {ocupado ? (
                      <Loader2 className='animate-spin text-brand-blue' size={22} />
                    ) : d.status ? (
                      <button
                        onClick={() => alterar(d, null)}
                        aria-label='Desfazer'
                        title='Desfazer'
                        className='w-10 h-10 rounded-full bg-white border border-gray-200 text-gray-500 flex items-center justify-center active:scale-95'
                      >
                        <RotateCcw size={18} />
                      </button>
                    ) : podeMarcar ? (
                      <div className='flex gap-2'>
                        <button
                          onClick={() => alterar(d, "pulado")}
                          aria-label={`Pulei ${d.nome} das ${d.horario}`}
                          title='Pulei'
                          className='w-10 h-10 rounded-full bg-gray-100 text-gray-500 flex items-center justify-center active:scale-95'
                        >
                          <SkipForward size={18} />
                        </button>
                        <button
                          onClick={() => alterar(d, "tomado")}
                          aria-label={`Tomei ${d.nome} das ${d.horario}`}
                          title='Tomei'
                          className='w-10 h-10 rounded-full bg-brand-teal text-white flex items-center justify-center active:scale-95'
                        >
                          <Check size={20} strokeWidth={3} />
                        </button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Lista de remédios */}
        <section className='space-y-3'>
          <h2 className='text-sm font-black text-brand-navy uppercase tracking-widest px-1'>
            Remédios cadastrados
          </h2>

          {remedios === null && (
            <div className='flex justify-center py-6 text-brand-blue'>
              <Loader2 className='animate-spin' size={28} />
            </div>
          )}

          {remedios && remedios.length === 0 && (
            <div className='bg-white rounded-3xl p-6 border border-gray-100 text-center space-y-3'>
              <div className='w-14 h-14 mx-auto rounded-2xl bg-brand-blue/15 text-brand-blue-dark flex items-center justify-center'>
                <Pill size={28} />
              </div>
              <p className='text-sm text-gray-600 font-medium'>
                Cadastre seus remédios para acompanhar os horários e marcar cada dose.
              </p>
              <button
                onClick={() => navigate("/medicamentos/novo")}
                className='text-sm font-black uppercase tracking-widest text-brand-blue-dark'
              >
                Adicionar remédio
              </button>
            </div>
          )}

          {[...ativos, ...pausados].map((r) => (
            <button
              key={r.id}
              onClick={() => navigate(`/medicamentos/${r.id}`)}
              className={`w-full text-left flex items-center gap-3 bg-white rounded-3xl p-4 border border-gray-100 shadow-sm active:scale-[0.99] transition-transform ${
                r.ativo ? "" : "opacity-60"
              }`}
            >
              <FotoRemedio id={r.id} temFoto={r.tem_foto} tamanho='w-14 h-14' />
              <div className='flex-1 min-w-0'>
                <p className='font-black text-brand-navy truncate'>
                  {r.nome}
                  {r.concentracao ? ` ${r.concentracao}` : ""}
                </p>
                <p className='text-xs text-gray-500 font-medium truncate'>
                  {r.dose}
                  {r.forma && !r.dose.toLowerCase().includes(rotuloForma(r.forma).toLowerCase().slice(0, 5))
                    ? ` · ${rotuloForma(r.forma).toLowerCase()}`
                    : ""}
                </p>
                <p className='text-xs text-gray-500 font-medium truncate'>
                  {r.ativo ? descreverFrequencia(r.horarios, r.dias_semana) : "Pausado"}
                  {r.ativo && r.data_fim ? ` · até ${dataBr(r.data_fim)}` : ""}
                </p>
              </div>
              <ChevronRight size={20} className='text-gray-300 shrink-0' />
            </button>
          ))}
        </section>

        <p className='text-xs text-gray-400 text-center px-4'>
          O Mediary ajuda a organizar, mas não substitui a orientação do seu médico ou
          farmacêutico.
        </p>
      </div>
    </div>
  );
};
