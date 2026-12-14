import React, { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Check, ChevronDown, ChevronLeft, Clock, Loader2, Plus, Zap } from "lucide-react";
import { toast } from "react-toastify";
import { medicamentosService } from "../api/medicamentos";
import { getErrorMessage } from "../api/axios";
import { RemedioIcone } from "./RemedioIcone";
import { Button } from "./Button";
import { MOTIVOS } from "../features/medicamentos/visual";
import { isoDe, rotuloDia } from "../features/medicamentos/agenda";
import type { Medicamento } from "../types/medicamento";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** Dia da dose (AAAA-MM-DD). */
  dia: string;
  onRegistrado?: () => void;
}

const horaAgora = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const chip = (ativo: boolean) =>
  `rounded-full px-4 py-2 text-sm font-bold transition-all active:scale-95 ${
    ativo ? "bg-brand-navy text-white shadow" : "bg-white text-brand-navy border-2 border-gray-200"
  }`;

/** Folha "Tomei um remédio": escolhe o remédio, quando e (opcional) para quê. */
export const RegistrarDoseSheet: React.FC<Props> = ({ isOpen, onClose, dia, onRegistrado }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const hoje = isoDe(new Date());
  const ehHoje = dia === hoje;

  const [remedios, setRemedios] = useState<Medicamento[] | null>(null);
  const [escolhido, setEscolhido] = useState<Medicamento | null>(null);
  const [agora, setAgora] = useState(true);
  const [horario, setHorario] = useState("12:00");
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let ativo = true;
    medicamentosService
      .listar()
      .then((lista) => {
        if (!ativo) return;
        // "Quando precisar" primeiro; depois os tratamentos em uso.
        const uteis = lista.filter((m) => m.ativo);
        uteis.sort((a, b) => Number(a.uso === "agendado") - Number(b.uso === "agendado"));
        setRemedios(uteis);
      })
      .catch((e) => {
        if (!ativo) return;
        setRemedios([]);
        toast.error(getErrorMessage(e, "Não foi possível carregar seus remédios."));
      });
    return () => {
      ativo = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const fechar = () => {
    setEscolhido(null);
    setMotivo("");
    setAgora(true);
    setHorario("12:00");
    onClose();
  };

  const outroRemedio = () => {
    fechar();
    const voltar = encodeURIComponent(location.pathname);
    navigate(`/medicamentos/novo?tipo=dose&data=${dia}&voltar=${voltar}`);
  };

  const registrar = async () => {
    if (!escolhido) return;
    const hora = ehHoje && agora ? horaAgora() : horario;
    if (!/^\d{2}:\d{2}$/.test(hora)) {
      toast.error("Informe o horário.");
      return;
    }
    setSalvando(true);
    try {
      await medicamentosService.marcar(escolhido.id, dia, hora, "tomado", motivo.trim() || undefined);
      toast.success(`${escolhido.nome}: dose registrada às ${hora}.`);
      onRegistrado?.();
      fechar();
    } catch (e) {
      toast.error(getErrorMessage(e, "Não foi possível registrar a dose."));
    } finally {
      setSalvando(false);
    }
  };

  const sos = remedios?.filter((m) => m.uso === "quando_precisar") ?? [];
  const tratamentos = remedios?.filter((m) => m.uso === "agendado") ?? [];

  const linha = (m: Medicamento) => (
    <button
      key={m.id}
      onClick={() => setEscolhido(m)}
      className='w-full flex items-center gap-3 bg-white rounded-3xl p-3 border-2 border-transparent hover:border-brand-blue/40 shadow-sm active:scale-[0.99] transition-all text-left'
    >
      <RemedioIcone id={m.id} forma={m.forma} cor={m.cor} temFoto={m.tem_foto} tamanho='sm' />
      <div className='flex-1 min-w-0'>
        <p className='font-black text-brand-navy leading-tight truncate'>
          {m.nome}
          {m.concentracao ? ` ${m.concentracao}` : ""}
        </p>
        <p className='text-xs text-gray-500 font-medium truncate'>{m.dose}</p>
      </div>
      <Plus size={20} className='text-brand-blue-dark shrink-0' />
    </button>
  );

  return (
    <>
      <div className='fixed inset-0 bg-black/40 z-40 animate-fade-in' onClick={fechar} />
      <div
        role='dialog'
        aria-label='Registrar dose de remédio'
        className='fixed bottom-0 left-0 right-0 mx-auto w-full max-w-md z-50 bg-gray-50 rounded-t-[40px] px-5 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] pt-3 max-h-[90dvh] overflow-y-auto overscroll-contain animate-slide-up'
      >
        <div className='flex justify-center'>
          <button onClick={fechar} aria-label='Fechar' className='p-1 text-brand-blue'>
            <ChevronDown size={36} strokeWidth={3} />
          </button>
        </div>

        {!escolhido ? (
          <div className='space-y-4 animate-fade-in'>
            <div className='text-center'>
              <h2 className='text-xl font-black text-brand-navy'>Qual remédio você tomou?</h2>
              <p className='text-sm text-gray-500 font-medium capitalize'>{rotuloDia(dia, hoje)}</p>
            </div>

            {remedios === null && (
              <div className='flex justify-center py-8 text-brand-blue'>
                <Loader2 className='animate-spin' size={28} />
              </div>
            )}

            {sos.length > 0 && (
              <div className='space-y-2'>
                <p className='text-xs font-black text-brand-navy/60 uppercase tracking-widest px-1 flex items-center gap-1'>
                  <Zap size={14} /> Quando precisar
                </p>
                {sos.map(linha)}
              </div>
            )}
            {tratamentos.length > 0 && (
              <div className='space-y-2'>
                <p className='text-xs font-black text-brand-navy/60 uppercase tracking-widest px-1 flex items-center gap-1'>
                  <Clock size={14} /> Tratamentos
                </p>
                {tratamentos.map(linha)}
              </div>
            )}

            <button
              onClick={outroRemedio}
              className='w-full flex items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-brand-blue/60 bg-brand-blue/5 py-4 font-black text-brand-blue-dark active:scale-[0.99]'
            >
              <Plus size={20} strokeWidth={3} />
              {remedios && remedios.length === 0 ? "Cadastrar o remédio" : "Outro remédio"}
            </button>
          </div>
        ) : (
          <div className='space-y-5 animate-fade-in'>
            <button
              onClick={() => setEscolhido(null)}
              className='flex items-center gap-1 text-sm font-black text-brand-blue-dark'
            >
              <ChevronLeft size={18} /> Trocar remédio
            </button>

            <div className='flex flex-col items-center text-center gap-2'>
              <RemedioIcone
                id={escolhido.id}
                forma={escolhido.forma}
                cor={escolhido.cor}
                temFoto={escolhido.tem_foto}
                tamanho='lg'
              />
              <div>
                <p className='text-xl font-black text-brand-navy leading-tight'>
                  {escolhido.nome}
                  {escolhido.concentracao ? ` ${escolhido.concentracao}` : ""}
                </p>
                <p className='text-sm text-gray-500 font-bold'>{escolhido.dose}</p>
              </div>
            </div>

            <div className='space-y-2'>
              <p className='text-xs font-black text-brand-navy/60 uppercase tracking-widest text-center'>
                Quando?
              </p>
              <div className='flex flex-wrap justify-center gap-2'>
                {ehHoje && (
                  <>
                    <button className={chip(agora)} onClick={() => setAgora(true)}>
                      Agora
                    </button>
                    <button
                      className={chip(!agora)}
                      onClick={() => {
                        setAgora(false);
                        setHorario(horaAgora());
                      }}
                    >
                      Outro horário
                    </button>
                  </>
                )}
              </div>
              {(!ehHoje || !agora) && (
                <div className='flex justify-center'>
                  <input
                    type='time'
                    value={horario}
                    aria-label='Horário da dose'
                    onChange={(e) => setHorario(e.target.value)}
                    className='w-36 bg-white border-2 border-gray-200 rounded-2xl px-3 py-3 text-brand-navy font-black text-lg text-center outline-none focus:border-brand-blue'
                  />
                </div>
              )}
            </div>

            <div className='space-y-2'>
              <p className='text-xs font-black text-brand-navy/60 uppercase tracking-widest text-center'>
                Para quê? <span className='normal-case font-bold'>(opcional)</span>
              </p>
              <div className='flex flex-wrap justify-center gap-2'>
                {MOTIVOS.map((m) => (
                  <button
                    key={m}
                    className={chip(motivo === m)}
                    onClick={() => setMotivo(motivo === m ? "" : m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <input
                value={MOTIVOS.includes(motivo) ? "" : motivo}
                maxLength={200}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder='Ou escreva aqui...'
                aria-label='Motivo da dose'
                className='w-full bg-white border-2 border-gray-200 rounded-2xl px-4 py-3 text-brand-navy font-medium outline-none focus:border-brand-blue'
              />
            </div>

            <Button onClick={registrar} isLoading={salvando}>
              <Check size={22} strokeWidth={3} className='mr-2' /> Registrar dose
            </Button>
          </div>
        )}
      </div>
    </>
  );
};
