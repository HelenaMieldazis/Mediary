import { useEffect, useState } from "react";
import { medicamentosService } from "../api/medicamentos";

/**
 * Baixa a foto do remédio com o token do usuário e devolve uma URL local
 * (object URL), liberada quando o componente sai da tela.
 */
export function useFotoMedicamento(id: number | null, temFoto: boolean) {
  const [foto, setFoto] = useState<{ id: number; url: string } | null>(null);

  useEffect(() => {
    if (!id || !temFoto) return;
    let ativo = true;
    let criada: string | null = null;
    medicamentosService
      .baixarFoto(id)
      .then((blob) => {
        if (!ativo) return;
        criada = URL.createObjectURL(blob);
        setFoto({ id, url: criada });
      })
      .catch(() => undefined);
    return () => {
      ativo = false;
      if (criada) URL.revokeObjectURL(criada);
    };
  }, [id, temFoto]);

  return id && temFoto && foto?.id === id ? foto.url : null;
}
