import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pill,
  Plus,
  RotateCcw,
  SkipForward,
  Zap,
} from "lucide-react";
import { toast } from "react-toastify";
import { medicamentosService } from "../api/medicamentos";
import { getErrorMessage } from "../api/axios";
import { RemedioIcone } from "../components/RemedioIcone";
import { RegistrarDoseSheet } from "../components/RegistrarDoseSheet";
import {
  descreverFrequencia,
  isoDe,
  rotuloDia,
  somarDias,
} from "../features/medicamentos/agenda";
import { coresDe } from "../features/medicamentos/visual";
import { dataBr } from "../features/ia/formatar";
import type { DoseAgenda, Medicamento } from "../types/medicamento";

export const MedicamentosPage = () => {
  const navigate = useNavigate();
  const [busca] = useSearchParams();
  const hoje = isoDe(new Date());
  const diaUrl = busca.get("data");
  const [dia, setDia] = useState(diaUrl && /^\d{4}-\d{2}-\d{2}$/.test(diaUrl) ? diaUrl : hoje);
  const [agenda, setAgenda] = useState<{ data: string; versao: number; doses: DoseAgenda[] } | null>(null);
  const [versao, setVersao] = useState(0);
  const [remedios, setRemedios] = useState<Medicamento[] | null>(null);
  const [marcando, setMarcando] = useState<string | null>(null);
  const [registrando, setRegistrando] = useState(false);

  // Enquanto a agenda do dia escolhido não chega, mostra o carregando.
  const doses = agenda?.data === dia && agenda.versao === versao ? agenda.doses : null;

  useEffect(() => {
    let ativo = true;
    medicamentosService
      .agenda(dia)
      .then((r) => ativo && setAgenda({ data: dia, versao, doses: r.doses }))
      .catch((e) => {
        if (!ativo) return;
        setAgenda({ data: dia, versao, doses: [] });
        toast.error(getErrorMessage(e, "Não foi possível carregar a agenda."));
      });
    return () => {
      ativo = false;
    };
  }, [dia, versao]);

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
      if (!novo && dose.avulsa) {
        // Dose avulsa desfeita some da agenda.
        setAgenda((a) => a && { ...a, doses: a.doses.filter((d) => chave(d) !== chave(dose)) });
      } else {
        setAgenda((a) =>
          a && { ...a, doses: a.doses.map((d) => (chave(d) === chave(dose) ? { ...d, status: novo } : d)) }
        );
      }
    } catch (e) {
      toast.error(getErrorMessage(e, "Não foi possível registrar a dose."));
    } finally {
      setMarcando(null);
    }
  };

  const previstas = doses?.filter((d) => !d.avulsa) ?? [];
  const tomadasPrevistas = previstas.filter((d) => d.status === "tomado").length;
  const tratamentos = remedios?.filter((r) => r.uso === "agendado") ?? [];
  const sos = remedios?.filter((r) => r.uso === "quando_precisar") ?? [];
  const ordenar = (l: Medicamento[]) => [...l].sort((a, b) => Number(b.ativo) - Number(a.ativo));

  const cartaoRemedio = (r: Medicamento) => (
    <button
      key={r.id}
      onClick={() => navigate(`/medicamentos/${r.id}`)}
      className={`w-full text-left flex items-center gap-3 bg-white rounded-3xl p-4 border border-gray-100 shadow-sm active:scale-[0.99] transition-transform ${
        r.ativo ? "" : "opacity-60"
      }`}
    >
      <RemedioIcone id={r.id} forma={r.forma} cor={r.cor} temFoto={r.tem_foto} />
      <div className='flex-1 min-w-0'>
        <p className='font-black text-brand-navy leading-tight truncate'>
          {r.nome}
          {r.concentracao ? ` ${r.concentracao}` : ""}
        </p>
        <p className='text-xs text-gray-500 font-medium truncate'>{r.dose}</p>
        <p className='text-xs font-bold truncate' style={{ color: coresDe(r.cor).forte }}>
          {!r.ativo
            ? "Pausado"
            : r.uso === "quando_precisar"
              ? "Quando precisar"
              : `${descreverFrequencia(r.horarios, r.dias_semana)}${r.data_fim ? ` · até ${dataBr(r.data_fim)}` : ""}`}
        </p>
      </div>
      <ChevronRight size={20} className='text-gray-300 shrink-0' />
    </button>
  );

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
            aria-label='Cadastrar remédio'
            title='Cadastrar remédio'
            className='absolute right-0 w-10 h-10 bg-brand-navy flex items-center justify-center rounded-full text-brand-blue active:scale-95 transition-transform'
          >
            <Plus size={22} strokeWidth={2.5} />
          </button>
        </div>
      </div>

      <div className='px-5 py-6 space-y-6 max-w-md w-full mx-auto'>
        {/* Agenda do dia */}
        <section className='bg-white rounded-[28px] p-5 border border-gray-100 shadow-sm space-y-4'>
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
              {previstas.length > 0 && (
                <p className='text-xs font-bold text-gray-500'>
                  {tomadasPrevistas} de {previstas.length}{" "}
                  {previstas.length === 1 ? "dose tomada" : "doses tomadas"}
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

          {previstas.length > 0 && (
            <div className='h-2 rounded-full bg-gray-100 overflow-hidden'>
              <div
                className='h-full bg-brand-teal transition-all'
                style={{ width: `${(tomadasPrevistas / previstas.length) * 100}%` }}
              />
            </div>
          )}

          {dia !== hoje && (
            <button
              onClick={() => setDia(hoje)}
              className='w-full text-xs font-black uppercase tracking-widest text-brand-blue-dark'
            >
              Voltar para hoje
            </button>
          )}

          {podeMarcar && (
            <button
              onClick={() => setRegistrando(true)}
              className='w-full flex items-center justify-center gap-2 rounded-2xl bg-brand-teal text-white py-3.5 font-black uppercase tracking-wider text-sm shadow-[0_4px_0_0_rgba(0,0,0,0.15)] active:translate-y-1 active:shadow-none transition-all'
            >
              <Zap size={18} /> Tomei um remédio
            </button>
          )}

          {doses === null && (
            <div className='flex justify-center py-6 text-brand-blue'>
              <Loader2 className='animate-spin' size={28} />
            </div>
          )}

          {doses && doses.length === 0 && (
            <p className='text-sm text-gray-500 font-medium text-center py-2'>Nenhuma dose neste dia.</p>
          )}

          {doses && doses.length > 0 && (
            <ul className='space-y-2.5'>
              {doses.map((d) => {
                const ocupado = marcando === chave(d);
                const cor = coresDe(d.cor);
                return (
                  <li
                    key={chave(d)}
                    className={`flex items-center gap-3 rounded-2xl py-2.5 pl-3 pr-3 border-l-[6px] transition-colors ${
                      d.status === "pulado" ? "bg-gray-50" : d.status ? "" : "bg-white shadow-sm"
                    }`}
                    style={{
                      borderLeftColor: cor.forte,
                      backgroundColor: d.status === "tomado" ? cor.clara : undefined,
                    }}
                  >
                    <p className='w-12 shrink-0 font-black text-brand-navy leading-none'>{d.horario}</p>
                    <div className='flex-1 min-w-0'>
                      <p
                        className={`font-bold text-brand-navy leading-tight line-clamp-2 ${
                          d.status === "pulado" ? "line-through text-gray-400" : ""
                        }`}
                      >
                        {d.nome}
                        {d.concentracao ? ` ${d.concentracao}` : ""}
                      </p>
                      <p className='text-xs text-gray-500 font-medium truncate'>
                        {d.dose}
                        {d.avulsa && d.observacao ? ` · ${d.observacao}` : ""}
                      </p>
                      {(d.avulsa || d.status) && (
                        <p className='text-[11px] font-black uppercase tracking-wider' style={{ color: cor.forte }}>
                          {d.avulsa ? "Dose avulsa" : d.status === "tomado" ? "Tomado" : "Pulado"}
                        </p>
                      )}
                    </div>
                    {ocupado ? (
                      <Loader2 className='animate-spin text-brand-blue' size={22} />
                    ) : d.status ? (
                      <button
                        onClick={() => alterar(d, null)}
                        aria-label={d.avulsa ? "Apagar dose" : "Desfazer"}
                        title={d.avulsa ? "Apagar dose" : "Desfazer"}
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
                          className='w-10 h-10 rounded-full text-white flex items-center justify-center active:scale-95'
                          style={{ backgroundColor: cor.forte }}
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

        {remedios === null && (
          <div className='flex justify-center py-6 text-brand-blue'>
            <Loader2 className='animate-spin' size={28} />
          </div>
        )}

        {remedios && remedios.length === 0 && (
          <div className='bg-white rounded-[28px] p-6 border border-gray-100 text-center space-y-3'>
            <div className='w-14 h-14 mx-auto rounded-2xl bg-brand-blue/15 text-brand-blue-dark flex items-center justify-center'>
              <Pill size={28} />
            </div>
            <p className='text-sm text-gray-600 font-medium'>
              Cadastre um tratamento para ver os horários na agenda, ou registre um remédio que você
              tomou só uma vez.
            </p>
            <button
              onClick={() => navigate("/medicamentos/novo")}
              className='text-sm font-black uppercase tracking-widest text-brand-blue-dark'
            >
              Cadastrar remédio
            </button>
          </div>
        )}

        {tratamentos.length > 0 && (
          <section className='space-y-3'>
            <h2 className='text-sm font-black text-brand-navy uppercase tracking-widest px-1 flex items-center gap-2'>
              <CalendarClock size={16} /> Tratamentos
            </h2>
            {ordenar(tratamentos).map(cartaoRemedio)}
          </section>
        )}

        {sos.length > 0 && (
          <section className='space-y-3'>
            <h2 className='text-sm font-black text-brand-navy uppercase tracking-widest px-1 flex items-center gap-2'>
              <Zap size={16} /> Quando precisar
            </h2>
            {ordenar(sos).map(cartaoRemedio)}
          </section>
        )}

        <p className='text-xs text-gray-400 text-center px-4'>
          O Mediary ajuda a organizar, mas não substitui a orientação do seu médico ou
          farmacêutico.
        </p>
      </div>

      <RegistrarDoseSheet
        isOpen={registrando}
        onClose={() => setRegistrando(false)}
        dia={dia}
        onRegistrado={() => setVersao((v) => v + 1)}
      />
    </div>
  );
};
