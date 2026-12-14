import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Loader2 } from "lucide-react";
import { medicamentosService } from "../api/medicamentos";
import { RemedioIcone } from "./RemedioIcone";
import { coresDe } from "../features/medicamentos/visual";
import type { DoseAgenda } from "../types/medicamento";

/** Remédios registrados no dia (tomados e pulados), para o resumo do calendário. */
export const RemediosDoDia: React.FC<{ dia: string; versao?: number }> = ({ dia, versao = 0 }) => {
  const navigate = useNavigate();
  const [estado, setEstado] = useState<{ chave: string; doses: DoseAgenda[] | null; erro: boolean } | null>(null);
  const chave = `${dia}#${versao}`;

  useEffect(() => {
    let ativo = true;
    medicamentosService
      .agenda(dia)
      .then((r) => ativo && setEstado({ chave, doses: r.doses, erro: false }))
      .catch(() => ativo && setEstado({ chave, doses: null, erro: true }));
    return () => {
      ativo = false;
    };
  }, [dia, chave]);

  const atual = estado?.chave === chave ? estado : null;
  const registradas = atual?.doses?.filter((d) => d.status) ?? [];
  const pendentes = atual?.doses?.filter((d) => !d.status).length ?? 0;

  return (
    <div className='space-y-3'>
      <div className='flex items-center justify-between'>
        <h3 className='text-xs font-black text-brand-navy/60 uppercase tracking-widest'>Remédios</h3>
        <button
          onClick={() => navigate(`/medicamentos?data=${dia}`)}
          className='flex items-center text-xs font-black text-brand-blue-dark uppercase tracking-wider'
        >
          Agenda <ChevronRight size={16} />
        </button>
      </div>

      {!atual && (
        <div className='flex justify-center py-4 text-brand-blue'>
          <Loader2 className='animate-spin' size={24} />
        </div>
      )}
      {atual?.erro && (
        <p className='text-sm text-gray-400 font-medium text-center bg-white rounded-2xl py-4'>
          Não foi possível carregar os remédios.
        </p>
      )}
      {atual && !atual.erro && registradas.length === 0 && (
        <p className='text-sm text-gray-400 font-medium text-center bg-white rounded-2xl py-4'>
          Nenhum remédio registrado neste dia.
        </p>
      )}

      {registradas.length > 0 && (
        <ul className='space-y-2'>
          {registradas.map((d) => {
            const cor = coresDe(d.cor);
            return (
              <li
                key={`${d.medicamento_id}-${d.horario}`}
                className='flex items-center gap-3 bg-white rounded-2xl p-2.5 shadow-sm border-l-[6px]'
                style={{ borderLeftColor: cor.forte }}
              >
                <RemedioIcone forma={d.forma} cor={d.cor} tamanho='sm' />
                <div className='flex-1 min-w-0'>
                  <p
                    className={`font-bold text-brand-navy leading-tight truncate ${
                      d.status === "pulado" ? "line-through text-gray-400" : ""
                    }`}
                  >
                    {d.nome}
                    {d.concentracao ? ` ${d.concentracao}` : ""}
                  </p>
                  <p className='text-xs text-gray-500 font-medium truncate'>
                    {d.dose}
                    {d.observacao ? ` · ${d.observacao}` : ""}
                  </p>
                </div>
                <div className='text-right shrink-0'>
                  <p className='font-black text-brand-navy text-sm'>{d.horario}</p>
                  <p className='text-[10px] font-black uppercase' style={{ color: d.status === "pulado" ? "#9CA3AF" : cor.forte }}>
                    {d.status === "pulado" ? "Pulado" : "Tomado"}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {pendentes > 0 && (
        <p className='text-xs text-gray-500 font-bold text-center'>
          {pendentes} {pendentes === 1 ? "dose prevista sem marcação" : "doses previstas sem marcação"}
        </p>
      )}
    </div>
  );
};
