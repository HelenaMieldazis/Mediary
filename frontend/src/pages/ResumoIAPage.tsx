import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, ChevronLeft, FileDown, Loader2, Pencil, Plus, Share2, Sparkles, Trash2 } from "lucide-react";
import { toast } from "react-toastify";
import { iaService, type PeriodoIA } from "../api/ia";
import { getErrorMessage } from "../api/axios";
import { Button } from "../components/Button";
import { ConsentimentoIA } from "../components/ConsentimentoIA";
import { baixarBlob, dataBr, diasAtrasIso, hojeIso, horasBr } from "../features/ia/formatar";
import type { ResumoIA } from "../types/ia";

type Atalho = "30" | "90" | "tudo" | "custom";
const ATALHOS: { id: Atalho; label: string }[] = [
  { id: "30", label: "30 dias" },
  { id: "90", label: "90 dias" },
  { id: "tudo", label: "Tudo" },
  { id: "custom", label: "Escolher datas" },
];

/** Um ponto ou pergunta do resumo. Desmarcar tira do PDF sem apagar o texto. */
interface Item {
  id: number;
  texto: string;
  incluir: boolean;
}
type Secao = "destaques" | "perguntas";
const LIMITE: Record<Secao, number> = { destaques: 6, perguntas: 5 };

/**
 * Resumo por IA para levar à consulta, em dois passos:
 * 1. escolher o período e gerar;
 * 2. revisar: os textos aparecem para leitura, um toque edita um de cada vez, e cada
 *    ponto/pergunta pode sair do PDF sem ser apagado. O botão do PDF fica sempre à mão.
 */
export const ResumoIAPage = () => {
  const navigate = useNavigate();
  const [consentido, setConsentido] = useState<boolean | null>(null);
  const [disponivel, setDisponivel] = useState(true);
  const [atalho, setAtalho] = useState<Atalho>("30");
  const [inicio, setInicio] = useState("");
  const [fim, setFim] = useState("");
  const [gerando, setGerando] = useState(false);
  const [ocupado, setOcupado] = useState<"baixar" | "enviar" | null>(null);
  const [dados, setDados] = useState<ResumoIA | null>(null);
  const [resumo, setResumo] = useState("");
  const [itens, setItens] = useState<Record<Secao, Item[]>>({ destaques: [], perguntas: [] });
  const [periodoUsado, setPeriodoUsado] = useState<{ p: PeriodoIA; rotulo: string }>({ p: {}, rotulo: "" });
  const [mudandoPeriodo, setMudandoPeriodo] = useState(false);
  // Qual texto está aberto para edição: "resumo", "destaques-3", "perguntas-7"...
  const [editando, setEditando] = useState<string | null>(null);
  const proximoId = useRef(1);
  // PDF já gerado para o conteúdo atual: baixar e enviar não pedem de novo ao servidor.
  const pdfPronto = useRef<{ chave: string; arquivo: File } | null>(null);
  // "Enviar" só aparece onde o celular sabe compartilhar arquivos (WhatsApp, e-mail...).
  const [podeEnviar] = useState(() => {
    try {
      return (
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [new File([""], "teste.pdf", { type: "application/pdf" })] })
      );
    } catch {
      return false;
    }
  });

  useEffect(() => {
    iaService
      .status()
      .then((s) => {
        setDisponivel(s.disponivel);
        setConsentido(s.consentido);
      })
      .catch((e) => {
        toast.error(getErrorMessage(e, "Não foi possível abrir esta tela."));
        navigate("/");
      });
  }, [navigate]);

  const periodo = (): PeriodoIA => {
    if (atalho === "30") return { data_inicio: diasAtrasIso(30), data_fim: hojeIso() };
    if (atalho === "90") return { data_inicio: diasAtrasIso(90), data_fim: hojeIso() };
    if (atalho === "tudo") return {};
    return { data_inicio: inicio || undefined, data_fim: fim || undefined };
  };

  const rotuloPeriodo = () => {
    if (atalho === "30") return "Últimos 30 dias";
    if (atalho === "90") return "Últimos 90 dias";
    if (atalho === "tudo") return "Todo o histórico";
    if (inicio && fim) return `${dataBr(inicio)} a ${dataBr(fim)}`;
    if (inicio) return `Desde ${dataBr(inicio)}`;
    if (fim) return `Até ${dataBr(fim)}`;
    return "Todo o histórico";
  };

  const paraItens = (lista: string[]): Item[] =>
    lista.map((texto) => ({ id: proximoId.current++, texto, incluir: true }));

  const gerar = async () => {
    if (atalho === "custom" && inicio && fim && fim < inicio) {
      toast.error("A data final não pode ser anterior à inicial.");
      return;
    }
    const p = periodo();
    setGerando(true);
    try {
      const r = await iaService.gerarResumo(p);
      setDados(r);
      setResumo(r.resumo);
      setItens({ destaques: paraItens(r.destaques), perguntas: paraItens(r.perguntas) });
      setPeriodoUsado({ p, rotulo: rotuloPeriodo() });
      setMudandoPeriodo(false);
      setEditando(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      const resp = (e as { response?: { status?: number; data?: { codigo?: string } } }).response;
      if (resp?.status === 403 && resp.data?.codigo === "consentimento_necessario") setConsentido(false);
      else toast.error(getErrorMessage(e, "Não foi possível gerar o resumo agora."));
    } finally {
      setGerando(false);
    }
  };

  const noPdf = (s: Secao) => itens[s].filter((i) => i.incluir && i.texto.trim());

  /** Gera (ou reaproveita) o PDF com o que está marcado. null = resumo vazio. */
  const obterPdf = async (): Promise<File | null> => {
    if (!resumo.trim()) {
      toast.error("O resumo não pode ficar vazio.");
      setEditando("resumo");
      return null;
    }
    setEditando(null);
    const corpo = {
      resumo: resumo.trim(),
      destaques: noPdf("destaques").map((i) => i.texto.trim()),
      perguntas: noPdf("perguntas").map((i) => i.texto.trim()),
    };
    const chave = JSON.stringify([periodoUsado.p, corpo]);
    if (pdfPronto.current?.chave === chave) return pdfPronto.current.arquivo;
    const blob = await iaService.baixarRelatorio(periodoUsado.p, corpo);
    const arquivo = new File([blob], `mediary_resumo_${hojeIso()}.pdf`, { type: "application/pdf" });
    pdfPronto.current = { chave, arquivo };
    return arquivo;
  };

  const baixar = async () => {
    setOcupado("baixar");
    try {
      const arquivo = await obterPdf();
      if (!arquivo) return;
      baixarBlob(arquivo, arquivo.name);
      toast.success("PDF baixado!");
    } catch (e) {
      toast.error(getErrorMessage(e, "Não foi possível gerar o PDF agora."));
    } finally {
      setOcupado(null);
    }
  };

  const enviar = async () => {
    setOcupado("enviar");
    try {
      const arquivo = await obterPdf();
      if (!arquivo) return;
      await navigator.share({ files: [arquivo], title: "Resumo para a consulta" });
    } catch (e) {
      const nome = (e as { name?: string }).name;
      // Se gerar o PDF demorou, o celular pode exigir um novo toque para abrir o menu.
      if (nome === "NotAllowedError") toast.info("O PDF está pronto. Toque em Enviar de novo.");
      else if (nome !== "AbortError")
        toast.error(getErrorMessage(e, "Não foi possível enviar. Use Baixar PDF."));
    } finally {
      setOcupado(null);
    }
  };

  const aceitar = async () => {
    try {
      await iaService.consentimento(true);
      setConsentido(true);
    } catch (e) {
      toast.error(getErrorMessage(e, "Não foi possível salvar sua escolha."));
    }
  };

  // ── Edição dos itens ────────────────────────────────────────────────────────
  const mudarItem = (s: Secao, id: number, mudanca: Partial<Item>) =>
    setItens((t) => ({ ...t, [s]: t[s].map((i) => (i.id === id ? { ...i, ...mudanca } : i)) }));
  const removerItem = (s: Secao, id: number) => {
    setItens((t) => ({ ...t, [s]: t[s].filter((i) => i.id !== id) }));
    setEditando(null);
  };
  const adicionarItem = (s: Secao) => {
    const id = proximoId.current++;
    setItens((t) => ({ ...t, [s]: [...t[s], { id, texto: "", incluir: true }] }));
    setEditando(`${s}-${id}`);
  };
  /** Abre um texto para editar (ou fecha, com null). Item que ficou em branco some. */
  const abrir = (chave: string | null) => {
    setItens((t) => ({
      destaques: t.destaques.filter((i) => i.texto.trim()),
      perguntas: t.perguntas.filter((i) => i.texto.trim()),
    }));
    setEditando(chave);
  };
  const concluir = () => abrir(null);

  const est = dados?.estatisticas;
  const revisando = Boolean(dados && est) && !mudandoPeriodo;

  const cartaoPeriodo = (
    <section className='bg-white rounded-3xl p-5 border border-gray-100 shadow-sm space-y-4'>
      {dados ? (
        <p className='text-sm text-gray-600 font-medium'>
          Escolha outro período e gere de novo. O resumo atual e as suas edições serão substituídos.
        </p>
      ) : (
        <p className='text-sm text-gray-600 font-medium'>
          A IA lê os sintomas e os remédios tomados que você registrou e escreve um resumo com
          padrões, datas e horários.
          Você revisa e baixa em PDF para levar ao médico.
        </p>
      )}
      <div className='grid grid-cols-3 gap-2'>
        {ATALHOS.map((c) => (
          <button
            key={c.id}
            onClick={() => setAtalho(c.id)}
            aria-pressed={atalho === c.id}
            className={`py-2.5 rounded-2xl text-sm font-black transition-colors ${
              c.id === "custom" ? "col-span-3" : ""
            } ${atalho === c.id ? "bg-brand-navy text-white" : "bg-gray-100 text-brand-navy"}`}
          >
            {c.label}
          </button>
        ))}
      </div>
      {atalho === "custom" && (
        <div className='grid grid-cols-2 gap-3'>
          <label className='text-xs font-bold text-gray-500'>
            De
            <input
              type='date'
              value={inicio}
              max={hojeIso()}
              onChange={(e) => setInicio(e.target.value)}
              className='mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-brand-navy'
            />
          </label>
          <label className='text-xs font-bold text-gray-500'>
            Até
            <input
              type='date'
              value={fim}
              max={hojeIso()}
              onChange={(e) => setFim(e.target.value)}
              className='mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-brand-navy'
            />
          </label>
        </div>
      )}
      <Button onClick={gerar} isLoading={gerando} className='!mb-0'>
        <Sparkles size={20} className='mr-2' />
        {dados ? "Gerar de novo" : "Gerar resumo"}
      </Button>
      {gerando && (
        <p className='text-xs text-gray-500 font-semibold text-center'>
          Lendo seus registros... isso leva alguns segundos.
        </p>
      )}
      {dados && !gerando && (
        <button
          onClick={() => setMudandoPeriodo(false)}
          className='w-full text-sm font-black text-gray-500'
        >
          Cancelar
        </button>
      )}
    </section>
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
            Resumo para a consulta
          </h1>
        </div>
      </div>

      <div className={`px-5 py-6 max-w-md w-full mx-auto ${revisando ? "space-y-5 pb-40" : "space-y-4"}`}>
        {consentido === null && (
          <div className='flex justify-center py-10 text-brand-blue'>
            <Loader2 className='animate-spin' size={32} />
          </div>
        )}

        {consentido !== null && !disponivel && (
          <div className='bg-white rounded-3xl p-5 border border-gray-100 text-gray-600 font-medium'>
            O resumo com IA não está disponível agora. Você ainda pode exportar o relatório simples em
            Configurações.
          </div>
        )}

        {consentido === false && disponivel && (
          <div className='bg-white rounded-3xl border border-gray-100 shadow-sm'>
            <ConsentimentoIA onAceitar={aceitar} onRecusar={() => navigate("/")} />
          </div>
        )}

        {consentido && disponivel && !revisando && cartaoPeriodo}

        {consentido && disponivel && revisando && est && (
          <>
            {/* Período usado, compacto */}
            <div className='flex items-center gap-3 bg-white rounded-3xl px-5 py-3'>
              <div className='flex-1 min-w-0'>
                <p className='font-black text-brand-navy leading-tight'>{periodoUsado.rotulo}</p>
                <p className='text-xs text-gray-500 font-semibold'>
                  {est.total} {est.total === 1 ? "registro" : "registros"} em {est.dias_com_sintoma}{" "}
                  {est.dias_com_sintoma === 1 ? "dia" : "dias"}
                  {est.duracao ? ` · duração média ${horasBr(est.duracao.media_horas)}` : ""}
                </p>
              </div>
              <button
                onClick={() => {
                  setEditando(null);
                  setMudandoPeriodo(true);
                }}
                className='shrink-0 rounded-full bg-gray-100 px-4 py-2 text-xs font-black uppercase tracking-wider text-brand-navy active:scale-95'
              >
                Mudar
              </button>
            </div>

            <p className='flex items-start gap-2 px-1 text-xs text-gray-500 font-medium'>
              <Sparkles size={14} className='shrink-0 mt-0.5 text-brand-teal' />
              <span>
                Escrito pela IA, que pode errar. Toque num texto para corrigir e desmarque o que não
                quiser no PDF.
              </span>
            </p>

            {/* Resumo */}
            <section className='space-y-2'>
              <div className='flex items-center justify-between gap-2 px-1'>
                <h2 className={TITULO}>Resumo do período</h2>
                {editando !== "resumo" && (
                  <button
                    onClick={() => abrir("resumo")}
                    className='flex items-center gap-1 text-xs font-black uppercase tracking-wider text-brand-blue-dark'
                  >
                    <Pencil size={14} /> Editar
                  </button>
                )}
              </div>
              <div className='bg-white rounded-3xl p-4 space-y-3'>
                {editando === "resumo" ? (
                  <>
                    <CaixaTexto
                      valor={resumo}
                      onChange={setResumo}
                      maximo={1800}
                      rotulo='Resumo do período'
                    />
                    <div className='flex items-center justify-between'>
                      <span className='text-[11px] font-bold text-gray-400'>{resumo.length}/1800</span>
                      <BotaoPronto onClick={concluir} />
                    </div>
                  </>
                ) : (
                  <button
                    onClick={() => abrir("resumo")}
                    className='block w-full text-left text-base text-brand-navy font-medium leading-relaxed whitespace-pre-line'
                  >
                    {resumo.trim() || <span className='text-gray-400'>Toque para escrever o resumo.</span>}
                  </button>
                )}
              </div>
            </section>

            <ListaRevisao
              secao='destaques'
              titulo='Pontos observados'
              itens={itens.destaques}
              editando={editando}
              setEditando={abrir}
              onMudar={mudarItem}
              onRemover={removerItem}
              onAdicionar={itens.destaques.length < LIMITE.destaques ? adicionarItem : undefined}
              onConcluir={concluir}
            />
            <ListaRevisao
              secao='perguntas'
              titulo='Perguntas para o médico'
              itens={itens.perguntas}
              editando={editando}
              setEditando={abrir}
              onMudar={mudarItem}
              onRemover={removerItem}
              onAdicionar={itens.perguntas.length < LIMITE.perguntas ? adicionarItem : undefined}
              onConcluir={concluir}
            />
          </>
        )}

      </div>

      {/* Barra fixa: o PDF fica sempre à mão (some enquanto um texto está sendo editado). */}
      {consentido && disponivel && revisando && editando === null && (
        <div className='fixed inset-x-0 bottom-0 z-30 bg-white/95 backdrop-blur border-t border-gray-100 px-5 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]'>
          <div className='max-w-md mx-auto'>
            <p className='text-[11px] font-bold text-gray-500 text-center mb-2'>
              No PDF: resumo, {contagem(noPdf("destaques").length, "ponto", "pontos")},{" "}
              {contagem(noPdf("perguntas").length, "pergunta", "perguntas")} e remédios tomados
            </p>
            <div className='flex gap-3'>
              {podeEnviar && (
                <Button
                  variant='secondary'
                  onClick={enviar}
                  isLoading={ocupado === "enviar"}
                  disabled={ocupado !== null}
                  className='!mb-1 !px-2 !text-base !tracking-wide whitespace-nowrap'
                >
                  <Share2 size={20} className='mr-2' />
                  Enviar
                </Button>
              )}
              <Button
                onClick={baixar}
                isLoading={ocupado === "baixar"}
                disabled={ocupado !== null}
                className={`!mb-1 ${podeEnviar ? "!px-2 !text-base !tracking-wide whitespace-nowrap" : ""}`}
              >
                <FileDown size={20} className='mr-2' />
                Baixar PDF
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const TITULO = "text-xs font-black text-brand-navy/60 uppercase tracking-widest";

const contagem = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

const BotaoPronto = ({ onClick }: { onClick: () => void }) => (
  <button
    onClick={onClick}
    className='flex items-center gap-1 rounded-full bg-brand-navy px-4 py-2 text-xs font-black uppercase tracking-wider text-white active:scale-95'
  >
    <Check size={14} strokeWidth={3} /> Pronto
  </button>
);

/** Caixa de texto que cresce com o conteúdo (sem rolagem dentro dela). */
const CaixaTexto = ({
  valor,
  onChange,
  maximo,
  rotulo,
}: {
  valor: string;
  onChange: (v: string) => void;
  maximo: number;
  rotulo: string;
}) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [valor]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <textarea
      ref={ref}
      value={valor}
      aria-label={rotulo}
      onChange={(e) => onChange(e.target.value)}
      maxLength={maximo}
      rows={2}
      className='w-full resize-none overflow-hidden rounded-2xl border-2 border-brand-blue bg-white p-3 text-sm text-brand-navy font-medium leading-relaxed focus:outline-none'
    />
  );
};

interface ListaProps {
  secao: Secao;
  titulo: string;
  itens: Item[];
  editando: string | null;
  setEditando: (v: string | null) => void;
  onMudar: (s: Secao, id: number, mudanca: Partial<Item>) => void;
  onRemover: (s: Secao, id: number) => void;
  onAdicionar?: (s: Secao) => void;
  onConcluir: () => void;
}

const ListaRevisao = ({
  secao,
  titulo,
  itens,
  editando,
  setEditando,
  onMudar,
  onRemover,
  onAdicionar,
  onConcluir,
}: ListaProps) => {
  const marcados = itens.filter((i) => i.incluir).length;
  return (
    <section className='space-y-2'>
      <div className='flex items-baseline justify-between gap-2 px-1'>
        <h2 className={TITULO}>{titulo}</h2>
        {itens.length > 0 && (
          <span className='text-[11px] font-bold text-gray-400'>
            {marcados} de {itens.length} no PDF
          </span>
        )}
      </div>

      {itens.length === 0 && (
        <p className='px-1 text-sm text-gray-400 font-medium'>Nada por aqui.</p>
      )}

      <ul className='space-y-2'>
        {itens.map((item, n) => {
          const chave = `${secao}-${item.id}`;
          const aberto = editando === chave;
          return (
            <li
              key={item.id}
              className={`rounded-2xl border transition-colors ${
                aberto ? "border-transparent bg-white p-3" : item.incluir ? "border-transparent bg-white" : "border-dashed border-gray-300"
              }`}
            >
              {aberto ? (
                <div className='space-y-2'>
                  <CaixaTexto
                    valor={item.texto}
                    onChange={(v) => onMudar(secao, item.id, { texto: v })}
                    maximo={220}
                    rotulo={`${titulo}, item ${n + 1}`}
                  />
                  <div className='flex items-center justify-between'>
                    <button
                      onClick={() => onRemover(secao, item.id)}
                      className='flex items-center gap-1 text-xs font-black uppercase tracking-wider text-brand-danger'
                    >
                      <Trash2 size={14} /> Apagar
                    </button>
                    <BotaoPronto onClick={onConcluir} />
                  </div>
                </div>
              ) : (
                <div className='flex items-start gap-3 p-4'>
                  <button
                    role='checkbox'
                    aria-checked={item.incluir}
                    aria-label={`Incluir no PDF: ${item.texto}`}
                    onClick={() => onMudar(secao, item.id, { incluir: !item.incluir })}
                    className={`mt-0.5 w-6 h-6 shrink-0 rounded-lg flex items-center justify-center transition-colors ${
                      item.incluir ? "bg-brand-teal text-white" : "bg-white border-2 border-gray-300 text-transparent"
                    }`}
                  >
                    <Check size={16} strokeWidth={3} />
                  </button>
                  <button
                    onClick={() => setEditando(chave)}
                    aria-label={`Editar: ${item.texto}`}
                    className={`flex-1 text-left text-base font-medium leading-snug ${
                      item.incluir ? "text-brand-navy" : "text-gray-400 line-through"
                    }`}
                  >
                    {item.texto}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {onAdicionar && editando === null && (
        <button
          onClick={() => onAdicionar(secao)}
          className='flex items-center gap-1 px-1 text-sm font-black text-brand-blue-dark'
        >
          <Plus size={16} /> Adicionar
        </button>
      )}
    </section>
  );
};
