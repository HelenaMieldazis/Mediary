import React, { createElement } from "react";
import { useFotoMedicamento } from "../hooks/useFotoMedicamento";
import { coresDe, iconeDaForma } from "../features/medicamentos/visual";
import type { CorRemedio } from "../types/medicamento";

interface Props {
  id?: number | null;
  forma?: string | null;
  cor?: CorRemedio | null;
  /** Mostra a foto da caixa, se houver (baixa do servidor). */
  temFoto?: boolean;
  tamanho?: "sm" | "md" | "lg";
}

const MEDIDAS = {
  sm: { caixa: "w-10 h-10 rounded-xl", icone: 20 },
  md: { caixa: "w-14 h-14 rounded-2xl", icone: 26 },
  lg: { caixa: "w-20 h-20 rounded-3xl", icone: 36 },
};

/** Foto da caixa ou, sem foto, o ícone da forma na cor do remédio. */
export const RemedioIcone: React.FC<Props> = ({ id = null, forma, cor, temFoto = false, tamanho = "md" }) => {
  const url = useFotoMedicamento(id, temFoto);
  const { forte, clara } = coresDe(cor);
  const m = MEDIDAS[tamanho];
  return (
    <div
      className={`${m.caixa} shrink-0 overflow-hidden flex items-center justify-center`}
      style={{ backgroundColor: clara, color: forte, boxShadow: url ? `0 0 0 3px ${forte}` : undefined }}
    >
      {url ? (
        <img src={url} alt='' className='w-full h-full object-cover' draggable={false} />
      ) : (
        createElement(iconeDaForma(forma), { size: m.icone, strokeWidth: 2.2 })
      )}
    </div>
  );
};
