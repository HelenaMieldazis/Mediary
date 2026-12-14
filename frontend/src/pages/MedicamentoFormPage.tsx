import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  CalendarClock,
  Camera,
  ChevronLeft,
  ImageUp,
  Info,
  Loader2,
  Minus,
  Plus,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { toast } from "react-toastify";
import { medicamentosService } from "../api/medicamentos";
import { iaService } from "../api/ia";
import { getErrorMessage } from "../api/axios";
import { Button } from "../components/Button";
import { ConsentimentoIA } from "../components/ConsentimentoIA";
import { useFotoMedicamento } from "../hooks/useFotoMedicamento";
import { prepararFoto } from "../utils/prepararFoto";
import {
  horariosPorIntervalo,
  intervaloDosHorarios,
  isoDe,
  naOrdemDoDia,
  primeiraDoDia,
  somarDias,
} from "../features/medicamentos/agenda";
import { formatarDose, lerDose, numeroDose, unidadeDe } from "../features/medicamentos/visual";
import { dataBr } from "../features/ia/formatar";
import {
  FORMAS_REMEDIO,
  type FormaRemedio,
  type MedicamentoEntrada,
  type UsoRemedio,
} from "../types/medicamento";

/** Quantas vezes ao dia (horários a cada 24/n horas) ou horários escolhidos à mão. */
type Frequencia = 1 | 2 | 3 | 4 | 6 | "personalizado";
const FREQUENCIAS: { id: Frequencia; titulo: string; sub: string }[] = [
  { id: 1, titulo: "1x ao dia", sub: "a cada 24 h" },
  { id: 2, titulo: "2x ao dia", sub: "de 12 em 12 h" },
  { id: 3, titulo: "3x ao dia", sub: "de 8 em 8 h" },
  { id: 4, titulo: "4x ao dia", sub: "de 6 em 6 h" },
  { id: 6, titulo: "6x ao dia", sub: "de 4 em 4 h" },
  { id: "personalizado", titulo: "Escolher", sub: "horários livres" },
];

/** Por quanto tempo: contínuo ou N dias a partir do início. */
type Duracao = "continuo" | number;
const DURACOES: Duracao[] = ["continuo", 5, 7, 10, 14, 30];
const rotuloDuracao = (d: Duracao) => (d === "continuo" ? "Contínuo" : `${d} dias`);

const diasEntre = (a: string, b: string) => {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
};

const horaAgora = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const vazio = (uso: UsoRemedio): MedicamentoEntrada => ({
  nome: "",
  principio_ativo: "",
  indicacao: "",
  concentracao: "",
  forma: "COMPRIMIDO",
  dose: "",
  horarios: ["08:00"],
  dias_semana: [],
  data_inicio: isoDe(new Date()),
  data_fim: null,
  observacoes: "",
  codigo_barras: "",
  ativo: true,
  uso,
  cor: null,
});

const caixaCampo =
  "w-full rounded-2xl bg-gray-100 border-2 border-transparent px-4 py-3 text-brand-navy font-medium focus:outline-none focus:border-brand-blue";
const rotulo = "text-xs font-bold text-gray-500";
const tituloSecao = "text-xs font-black text-brand-navy/60 uppercase tracking-widest";
const cartao = "bg-white rounded-[28px] p-5 shadow-sm border border-gray-100 space-y-4";
const chip = (ativo: boolean) =>
  `rounded-2xl px-3 py-2.5 text-sm font-bold transition-all active:scale-95 ${
    ativo ? "bg-brand-navy text-white shadow" : "bg-gray-100 text-brand-navy"
  }`;
const botaoFoto =
  "flex-1 flex items-center justify-center gap-2 rounded-2xl py-3 px-2 text-sm font-black active:scale-95 transition-transform";

/**
 * Registro de remédio pela foto da caixa, em uma tela simples:
 * - Dose única: a pessoa diz quando tomou; remédio e dose são gravados juntos e não
 *   viram uma lista para reaproveitar (na próxima vez, registra de novo pela caixa).
 * - Tratamento: a pessoa escolhe os horários e a duração; aparece na agenda.
 * A IA só lê a caixa (nome, princípio ativo...). Dose e horários são sempre da pessoa.
 */
export const MedicamentoFormPage = () => {
  const navigate = useNavigate();
  const { id } = useParams();
  const [busca] = useSearchParams();
  const medId = id && id !== "novo" ? Number(id) : null;
  const hoje = isoDe(new Date());

  const voltarPara = ["/", "/medicamentos"].includes(busca.get("voltar") ?? "")
    ? (busca.get("voltar") as string)
    : "/medicamentos";
  const diaDaUrl = busca.get("data");

  const [form, setForm] = useState<MedicamentoEntrada>(() =>
    vazio(medId || busca.get("tipo") === "tratamento" ? "agendado" : "dose_unica")
  );
  const [carregando, setCarregando] = useState(Boolean(medId));
  const [salvando, setSalvando] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [confirmarExclusao, setConfirmarExclusao] = useState(false);
  const [erros, setErros] = useState<Record<string, string>>({});

  // Dose: contador (quantidade + unidade da forma) ou texto livre.
  const [qtd, setQtd] = useState(1);
  const [doseLivre, setDoseLivre] = useState(false);
  const [doseMexida, setDoseMexida] = useState(false);

  // Tratamento: horários e duração.
  const [freq, setFreq] = useState<Frequencia>(1);
  const [primeiroHorario, setPrimeiroHorario] = useState("08:00");
  const [duracao, setDuracao] = useState<Duracao>("continuo");
  const [duracoes, setDuracoes] = useState<Duracao[]>(DURACOES);

  // Dose única: quando tomou.
  const diaDose = diaDaUrl && /^\d{4}-\d{2}-\d{2}$/.test(diaDaUrl) && diaDaUrl <= hoje ? diaDaUrl : hoje;
  const [doseAgora, setDoseAgora] = useState(diaDose === hoje);
  const [horaDose, setHoraDose] = useState(diaDose === hoje ? horaAgora() : "12:00");

  // Foto da caixa: lida pela IA; guardada só no tratamento.
  const [temFotoSalva, setTemFotoSalva] = useState(false);
  const [removerFotoSalva, setRemoverFotoSalva] = useState(false);
  const [arquivoFoto, setArquivoFoto] = useState<File | null>(null);
  const [fotoNova, setFotoNova] = useState<Blob | null>(null);
  const [previewNova, setPreviewNova] = useState<string | null>(null);
  const urlFotoSalva = useFotoMedicamento(medId, temFotoSalva && !removerFotoSalva);
  const inputCamera = useRef<HTMLInputElement>(null);
  const inputGaleria = useRef<HTMLInputElement>(null);

  // IA
  const [iaDisponivel, setIaDisponivel] = useState(false);
  const [iaConsentido, setIaConsentido] = useState(false);
  const [mostrarConsentimento, setMostrarConsentimento] = useState(false);
  const [lendo, setLendo] = useState(false);
  const [lidoPelaIa, setLidoPelaIa] = useState(false);

  useEffect(() => {
    iaService
      .status()
      .then((s) => {
        setIaDisponivel(s.disponivel);
        setIaConsentido(s.consentido);
      })
      .catch(() => setIaDisponivel(false));
  }, []);

  useEffect(() => {
    if (!medId) return;
    medicamentosService
      .buscar(medId)
      .then((m) => {
        if (m.uso !== "agendado") {
          toast.info("Uma dose única não é editada. Se precisar, desfaça a dose na agenda.");
          navigate("/medicamentos");
          return;
        }
        setForm({
          nome: m.nome,
          principio_ativo: m.principio_ativo ?? "",
          indicacao: m.indicacao ?? "",
          concentracao: m.concentracao ?? "",
          forma: m.forma ?? "",
          dose: m.dose,
          horarios: m.horarios.length ? m.horarios : ["08:00"],
          dias_semana: m.dias_semana,
          data_inicio: m.data_inicio,
          data_fim: m.data_fim,
          observacoes: m.observacoes ?? "",
          codigo_barras: m.codigo_barras ?? "",
          ativo: m.ativo,
          uso: m.uso,
          cor: m.cor,
        });
        setTemFotoSalva(m.tem_foto);
        setDoseMexida(true);
        const q = lerDose(m.dose, m.forma);
        if (q !== null) setQtd(q);
        else setDoseLivre(true);
        if (m.horarios.length) {
          setPrimeiroHorario(primeiraDoDia(m.horarios));
          const passo = m.horarios.length === 1 ? 24 : intervaloDosHorarios(m.horarios);
          const n = passo ? 24 / passo : 0;
          setFreq(([1, 2, 3, 4, 6] as number[]).includes(n) ? (n as Frequencia) : "personalizado");
        }
        if (m.data_fim) {
          const dias = diasEntre(m.data_inicio, m.data_fim) + 1;
          setDuracao(dias);
          if (!DURACOES.includes(dias)) {
            const emDias = [...(DURACOES.filter((d) => d !== "continuo") as number[]), dias];
            setDuracoes(["continuo", ...emDias.sort((x, y) => x - y)]);
          }
        }
      })
      .catch((e) => {
        toast.error(getErrorMessage(e, "Não foi possível abrir este remédio."));
        navigate("/medicamentos");
      })
      .finally(() => setCarregando(false));
  }, [medId, navigate]);

  useEffect(() => {
    return () => {
      if (previewNova) URL.revokeObjectURL(previewNova);
    };
  }, [previewNova]);

  const campo = <K extends keyof MedicamentoEntrada>(k: K, v: MedicamentoEntrada[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErros((e) => ({ ...e, [k]: "" }));
  };

  const tratamento = form.uso === "agendado";
  const unidade = unidadeDe(form.forma);
  const doseFinal = doseLivre ? form.dose.trim() : formatarDose(qtd, form.forma);
  const horariosFinais =
    freq === "personalizado"
      ? [...new Set(form.horarios)].sort()
      : horariosPorIntervalo(primeiroHorario, 24 / freq);
  const dataFimFinal = duracao === "continuo" ? null : somarDias(form.data_inicio, duracao - 1);

  const escolherForma = (forma: FormaRemedio | "") => {
    campo("forma", forma);
    if (!doseMexida) setQtd(unidadeDe(forma).inicial);
  };

  const mudarQtd = (sinal: 1 | -1) => {
    setDoseMexida(true);
    setErros((e) => ({ ...e, dose: "" }));
    setQtd((q) => {
      const novo = Math.round((q + sinal * unidade.passo) * 100) / 100;
      return Math.min(500, Math.max(unidade.passo, novo));
    });
  };

  // ── Leitura da caixa com IA ────────────────────────────────────────────────
  const lerCaixa = async (arquivo: File | null, acabouDeConsentir = false) => {
    if (!arquivo) return;
    if (!iaConsentido && !acabouDeConsentir) {
      setMostrarConsentimento(true);
      return;
    }
    setLendo(true);
    try {
      const foto = await prepararFoto(arquivo, 1568, false);
      const lido = await medicamentosService.lerCaixa(foto);
      if (!lido.nome) {
        toast.info("Não consegui ler o nome na caixa. Tente outra foto, com boa luz, ou digite.");
        return;
      }
      setForm((f) => ({
        ...f,
        nome: lido.nome,
        principio_ativo: lido.principio_ativo || f.principio_ativo,
        concentracao: lido.concentracao || f.concentracao,
        forma: (lido.forma as FormaRemedio | "") || f.forma,
        codigo_barras: lido.codigo_barras || f.codigo_barras,
        indicacao: lido.para_que_serve || "",
      }));
      if (lido.forma && !doseMexida) setQtd(unidadeDe(lido.forma).inicial);
      setErros({});
      setLidoPelaIa(true);
    } catch (e) {
      const resp = (e as { response?: { status?: number; data?: { codigo?: string } } }).response;
      if (resp?.status === 403 && resp.data?.codigo === "consentimento_necessario") {
        setIaConsentido(false);
        setMostrarConsentimento(true);
      } else {
        toast.error(getErrorMessage(e, "Não consegui ler a caixa agora. Digite o nome do remédio."));
      }
    } finally {
      setLendo(false);
    }
  };

  const aceitarIa = async () => {
    try {
      await iaService.consentimento(true);
      setIaConsentido(true);
      setMostrarConsentimento(false);
      void lerCaixa(arquivoFoto, true);
    } catch (e) {
      toast.error(getErrorMessage(e, "Não foi possível salvar sua escolha."));
    }
  };

  // ── Foto ───────────────────────────────────────────────────────────────────
  const escolherFoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const arquivo = e.target.files?.[0];
    e.target.value = "";
    if (!arquivo) return;
    try {
      const blob = await prepararFoto(arquivo, 800, false);
      setArquivoFoto(arquivo);
      setFotoNova(blob);
      setPreviewNova(URL.createObjectURL(blob));
      setRemoverFotoSalva(false);
      setLidoPelaIa(false);
    } catch (erro) {
      toast.error((erro as Error).message);
      return;
    }
    if (iaDisponivel) void lerCaixa(arquivo);
  };

  const removerFoto = () => {
    setArquivoFoto(null);
    setFotoNova(null);
    setPreviewNova(null);
    setLidoPelaIa(false);
    if (temFotoSalva) setRemoverFotoSalva(true);
  };

  const fotoExibida = previewNova ?? (removerFotoSalva ? null : urlFotoSalva);

  // ── Horários ───────────────────────────────────────────────────────────────
  const escolherFreq = (f: Frequencia) => {
    if (f === "personalizado" && freq !== "personalizado") campo("horarios", horariosFinais);
    if (f !== "personalizado" && freq === "personalizado" && form.horarios[0])
      setPrimeiroHorario(primeiraDoDia(form.horarios));
    setFreq(f);
    setErros((e) => ({ ...e, horarios: "" }));
  };
  const mudarHorario = (i: number, v: string) =>
    campo(
      "horarios",
      form.horarios.map((h, j) => (j === i ? v : h))
    );

  // ── Salvar / excluir ───────────────────────────────────────────────────────
  const horaDaDose = diaDose === hoje && doseAgora ? horaAgora() : horaDose;

  const validar = () => {
    const e: Record<string, string> = {};
    if (!form.nome.trim()) e.nome = "Tire uma foto da caixa ou digite o nome do remédio.";
    if (!doseFinal) e.dose = "Informe a dose.";
    if (tratamento) {
      if (!horariosFinais.length || horariosFinais.some((h) => !/^\d{2}:\d{2}$/.test(h)))
        e.horarios = "Informe pelo menos um horário válido.";
    } else if (!/^\d{2}:\d{2}$/.test(horaDaDose)) {
      e.hora = "Informe o horário em que você tomou.";
    } else if (diaDose === hoje && horaDaDose > horaAgora()) {
      e.hora = "Esse horário ainda não chegou.";
    }
    setErros(e);
    return Object.keys(e).length === 0;
  };

  const salvar = async () => {
    if (!validar()) {
      toast.error("Confira os campos destacados.");
      return;
    }
    setSalvando(true);
    const dados: MedicamentoEntrada = tratamento
      ? { ...form, dose: doseFinal, horarios: horariosFinais, data_fim: dataFimFinal }
      : {
          ...form,
          dose: doseFinal,
          horarios: [],
          dias_semana: [],
          data_inicio: diaDose,
          data_fim: null,
          quando_tomou: { data: diaDose, horario: horaDaDose },
        };
    try {
      const salvo = medId
        ? await medicamentosService.atualizar(medId, dados)
        : await medicamentosService.criar(dados);
      if (tratamento) {
        // A foto fica guardada só no tratamento, para reconhecer a caixa na agenda.
        try {
          if (fotoNova) await medicamentosService.salvarFoto(salvo.id, fotoNova);
          else if (removerFotoSalva && temFotoSalva) await medicamentosService.removerFoto(salvo.id);
        } catch (e) {
          toast.warn(getErrorMessage(e, "O tratamento foi salvo, mas a foto não. Tente de novo."));
        }
        toast.success(medId ? "Tratamento atualizado!" : "Tratamento salvo! Os horários estão na agenda.");
      } else {
        toast.success(`Dose registrada às ${horaDaDose}.`);
      }
      navigate(voltarPara);
    } catch (e) {
      toast.error(getErrorMessage(e, "Não foi possível salvar."));
    } finally {
      setSalvando(false);
    }
  };

  const excluir = async () => {
    if (!medId) return;
    setExcluindo(true);
    try {
      await medicamentosService.excluir(medId);
      toast.success("Tratamento excluído.");
      navigate("/medicamentos");
    } catch (e) {
      toast.error(getErrorMessage(e, "Não foi possível excluir."));
      setExcluindo(false);
    }
  };

  return (
    <div className='flex flex-col min-h-screen bg-gray-50'>
      <div className='bg-brand-blue pt-12 pb-10 px-6 rounded-b-[40px] shadow-sm'>
        <div className='flex items-center relative w-full h-10 max-w-md mx-auto'>
          <button
            onClick={() => navigate(voltarPara)}
            aria-label='Voltar'
            className='absolute left-0 w-10 h-10 bg-white/20 flex items-center justify-center rounded-full text-brand-navy active:scale-95 transition-transform'
          >
            <ChevronLeft size={24} strokeWidth={2.5} />
          </button>
          <h1 className='flex-1 px-12 text-center text-base leading-tight font-black text-brand-navy tracking-widest uppercase'>
            {medId ? "Editar tratamento" : "Registrar remédio"}
          </h1>
        </div>
      </div>

      {carregando ? (
        <div className='flex justify-center py-16 text-brand-blue'>
          <Loader2 className='animate-spin' size={32} />
        </div>
      ) : (
        <div className='px-5 py-6 space-y-4 max-w-md w-full mx-auto animate-fade-in'>
          {/* Dose única ou tratamento */}
          {!medId && (
            <div className='grid grid-cols-2 gap-2 bg-white rounded-3xl p-1.5 shadow-sm border border-gray-100'>
              {(
                [
                  ["dose_unica", Zap, "Dose única"],
                  ["agendado", CalendarClock, "Tratamento"],
                ] as const
              ).map(([uso, Icone, texto]) => (
                <button
                  key={uso}
                  onClick={() => campo("uso", uso)}
                  aria-pressed={form.uso === uso}
                  className={`flex items-center justify-center gap-2 rounded-[20px] py-3 text-sm font-black transition-all ${
                    form.uso === uso ? "bg-brand-navy text-white shadow" : "text-brand-navy/60"
                  }`}
                >
                  <Icone size={18} /> {texto}
                </button>
              ))}
            </div>
          )}

          {/* Foto da caixa */}
          <section className={cartao}>
            {fotoExibida ? (
              <div className='relative'>
                <img
                  src={fotoExibida}
                  alt='Foto da caixa do remédio'
                  className='w-full h-44 object-contain rounded-2xl bg-gray-100'
                />
                <button
                  type='button'
                  onClick={removerFoto}
                  aria-label='Remover foto'
                  className='absolute top-2 right-2 w-9 h-9 rounded-full bg-white/90 text-gray-600 flex items-center justify-center shadow active:scale-95'
                >
                  <X size={18} />
                </button>
                {lendo && (
                  <div className='absolute inset-0 rounded-2xl bg-brand-navy/60 flex flex-col items-center justify-center gap-2 text-white'>
                    <Loader2 className='animate-spin' size={28} />
                    <span className='text-sm font-black'>Lendo a caixa...</span>
                  </div>
                )}
              </div>
            ) : (
              <div className='text-center space-y-1 pt-1'>
                <div className='w-14 h-14 mx-auto rounded-2xl bg-brand-blue/15 text-brand-blue-dark flex items-center justify-center'>
                  <Camera size={28} />
                </div>
                <p className='font-black text-brand-navy'>Foto da caixa do remédio</p>
                <p className='text-xs text-gray-500 font-medium'>
                  {iaDisponivel
                    ? "A IA lê o nome e o princípio ativo para você."
                    : "Ajuda a reconhecer o remédio depois."}
                </p>
              </div>
            )}

            <div className='flex gap-2'>
              <button
                type='button'
                onClick={() => inputCamera.current?.click()}
                disabled={lendo}
                className={`${botaoFoto} bg-brand-navy text-white disabled:opacity-60`}
              >
                <Camera size={18} /> {fotoExibida ? "Nova foto" : "Tirar foto"}
              </button>
              <button
                type='button'
                onClick={() => inputGaleria.current?.click()}
                disabled={lendo}
                className={`${botaoFoto} bg-gray-100 text-brand-navy disabled:opacity-60`}
              >
                <ImageUp size={18} /> Galeria
              </button>
            </div>
            {/* capture abre direto a câmera no celular; sem capture, a galeria ou os arquivos. */}
            <input
              ref={inputCamera}
              type='file'
              accept='image/*'
              capture='environment'
              className='hidden'
              aria-label='Tirar foto da caixa'
              onChange={escolherFoto}
            />
            <input
              ref={inputGaleria}
              type='file'
              accept='image/*'
              className='hidden'
              aria-label='Escolher foto da galeria ou dos arquivos'
              onChange={escolherFoto}
            />

            {lidoPelaIa && (
              <p className='flex items-center gap-1.5 text-xs font-bold text-brand-teal'>
                <Sparkles size={14} /> Lido pela IA. Confira os dados abaixo.
              </p>
            )}
            {iaDisponivel && arquivoFoto && !lendo && !lidoPelaIa && (
              <button
                type='button'
                onClick={() => lerCaixa(arquivoFoto)}
                className='w-full text-xs font-black uppercase tracking-wider text-brand-blue-dark'
              >
                Ler a caixa com IA
              </button>
            )}
          </section>

          {/* Dados do remédio */}
          <section className={cartao}>
            <label className='flex flex-col gap-1'>
              <span className={rotulo}>Nome do remédio</span>
              <input
                value={form.nome}
                maxLength={120}
                onChange={(e) => campo("nome", e.target.value)}
                placeholder='Ex.: Dipirona'
                className={`${caixaCampo} font-black ${erros.nome ? "border-brand-danger" : ""}`}
              />
            </label>
            {erros.nome && <p className='text-xs text-brand-danger -mt-2'>{erros.nome}</p>}
            <label className='flex flex-col gap-1'>
              <span className={rotulo}>Princípio ativo</span>
              <input
                value={form.principio_ativo}
                maxLength={120}
                onChange={(e) => campo("principio_ativo", e.target.value)}
                placeholder='Ex.: dipirona monoidratada'
                className={caixaCampo}
              />
            </label>
            <div className='grid grid-cols-2 gap-3'>
              <label className='flex flex-col gap-1 min-w-0'>
                <span className={rotulo}>Concentração</span>
                <input
                  value={form.concentracao}
                  maxLength={60}
                  onChange={(e) => campo("concentracao", e.target.value)}
                  placeholder='Ex.: 500 mg'
                  className={caixaCampo}
                />
              </label>
              <label className='flex flex-col gap-1 min-w-0'>
                <span className={rotulo}>Tipo</span>
                <select
                  value={form.forma}
                  onChange={(e) => escolherForma(e.target.value as FormaRemedio | "")}
                  className={`${caixaCampo} appearance-none`}
                >
                  {FORMAS_REMEDIO.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {form.indicacao && (
              <div className='flex items-start gap-2 text-xs text-brand-navy bg-brand-blue/10 rounded-2xl p-3'>
                <Info size={16} className='shrink-0 mt-0.5' />
                <span>
                  <b>Para que serve:</b> {form.indicacao}. Informação geral, não substitui a
                  orientação do seu médico ou farmacêutico.
                </span>
              </div>
            )}
          </section>

          {/* Dose */}
          <section className={cartao}>
            <div className='flex items-center justify-between'>
              <h2 className={tituloSecao}>{tratamento ? "Quanto por vez?" : "Quanto você tomou?"}</h2>
              <button
                type='button'
                onClick={() => {
                  if (!doseLivre) campo("dose", doseFinal);
                  setDoseLivre(!doseLivre);
                  setDoseMexida(true);
                }}
                className='text-xs font-black text-brand-blue-dark uppercase tracking-wider'
              >
                {doseLivre ? "Usar contador" : "Escrever"}
              </button>
            </div>
            {doseLivre ? (
              <input
                value={form.dose}
                maxLength={60}
                onChange={(e) => campo("dose", e.target.value)}
                placeholder='Ex.: 1 comprimido e meio'
                aria-label='Dose'
                className={`${caixaCampo} ${erros.dose ? "border-brand-danger" : ""}`}
              />
            ) : (
              <div className='flex items-center justify-between gap-3'>
                <button
                  type='button'
                  onClick={() => mudarQtd(-1)}
                  aria-label='Diminuir dose'
                  className='w-12 h-12 rounded-2xl bg-gray-100 text-brand-navy flex items-center justify-center active:scale-90'
                >
                  <Minus size={22} strokeWidth={3} />
                </button>
                <p className='text-center text-brand-navy'>
                  <span className='text-3xl font-black'>{numeroDose(qtd)}</span>{" "}
                  <span className='text-sm font-bold text-gray-500'>{qtd > 1 ? unidade.varios : unidade.um}</span>
                </p>
                <button
                  type='button'
                  onClick={() => mudarQtd(1)}
                  aria-label='Aumentar dose'
                  className='w-12 h-12 rounded-2xl bg-brand-teal text-white flex items-center justify-center active:scale-90'
                >
                  <Plus size={22} strokeWidth={3} />
                </button>
              </div>
            )}
            {erros.dose && <p className='text-xs text-brand-danger'>{erros.dose}</p>}
          </section>

          {tratamento ? (
            <>
              {/* Horários */}
              <section className={cartao}>
                <h2 className={tituloSecao}>Horários</h2>
                <div className='grid grid-cols-3 gap-2'>
                  {FREQUENCIAS.map((f) => (
                    <button
                      key={String(f.id)}
                      type='button'
                      onClick={() => escolherFreq(f.id)}
                      aria-pressed={freq === f.id}
                      className={`rounded-2xl py-2.5 px-1 transition-all active:scale-95 ${
                        freq === f.id ? "bg-brand-navy text-white shadow" : "bg-gray-100 text-brand-navy"
                      }`}
                    >
                      <span className='block text-sm font-black'>{f.titulo}</span>
                      <span className={`block text-[10px] font-bold ${freq === f.id ? "text-white/70" : "text-gray-500"}`}>
                        {f.sub}
                      </span>
                    </button>
                  ))}
                </div>

                {freq === "personalizado" ? (
                  <div className='flex flex-wrap gap-2'>
                    {form.horarios.map((h, i) => (
                      <div key={i} className='flex items-center gap-1 bg-gray-100 rounded-2xl pl-3 pr-1 py-1'>
                        <input
                          type='time'
                          value={h}
                          onChange={(e) => mudarHorario(i, e.target.value)}
                          aria-label={`Horário ${i + 1}`}
                          className='bg-transparent font-black text-brand-navy outline-none w-[6.5rem]'
                        />
                        {form.horarios.length > 1 && (
                          <button
                            type='button'
                            onClick={() => campo("horarios", form.horarios.filter((_, j) => j !== i))}
                            aria-label={`Remover horário ${i + 1}`}
                            className='w-8 h-8 rounded-xl text-gray-500 flex items-center justify-center'
                          >
                            <X size={16} />
                          </button>
                        )}
                      </div>
                    ))}
                    {form.horarios.length < 12 && (
                      <button
                        type='button'
                        onClick={() => campo("horarios", [...form.horarios, "20:00"])}
                        className='flex items-center gap-1 rounded-2xl border-2 border-dashed border-brand-blue/60 px-3 py-2 text-sm font-black text-brand-blue-dark'
                      >
                        <Plus size={16} /> Horário
                      </button>
                    )}
                  </div>
                ) : (
                  <div className='space-y-3'>
                    <label className='flex items-center justify-between gap-3 bg-gray-50 rounded-2xl p-3'>
                      <span className='text-sm font-bold text-brand-navy'>
                        {freq === 1 ? "Horário" : "Primeira dose do dia"}
                      </span>
                      <input
                        type='time'
                        value={primeiroHorario}
                        onChange={(e) => setPrimeiroHorario(e.target.value)}
                        className='bg-white rounded-xl px-3 py-2 font-black text-brand-navy outline-none border-2 border-gray-200 focus:border-brand-blue'
                      />
                    </label>
                    {horariosFinais.length > 1 && (
                      <div className='flex flex-wrap gap-2'>
                        {naOrdemDoDia(horariosFinais, primeiroHorario).map((h) => (
                          <span
                            key={h}
                            className='rounded-full px-3 py-1 text-sm font-black bg-brand-teal/10 text-brand-teal'
                          >
                            {h}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {erros.horarios && <p className='text-xs text-brand-danger'>{erros.horarios}</p>}
              </section>

              {/* Duração */}
              <section className={cartao}>
                <h2 className={tituloSecao}>Por quanto tempo?</h2>
                <div className='grid grid-cols-3 gap-2'>
                  {duracoes.map((d) => (
                    <button
                      key={String(d)}
                      type='button'
                      onClick={() => setDuracao(d)}
                      aria-pressed={duracao === d}
                      className={chip(duracao === d)}
                    >
                      {rotuloDuracao(d)}
                    </button>
                  ))}
                </div>
                <p className='text-xs font-bold text-gray-500'>
                  {dataFimFinal
                    ? `De ${dataBr(form.data_inicio)} até ${dataBr(dataFimFinal)}.`
                    : `A partir de ${dataBr(form.data_inicio)}, sem data para acabar.`}
                </p>
              </section>

              <div className='flex items-start gap-2 text-xs text-brand-navy bg-brand-blue/10 rounded-2xl p-3'>
                <Info size={16} className='shrink-0 mt-0.5' />
                <span>
                  Use a dose e os horários <b>da receita</b> ou da orientação do seu médico ou
                  farmacêutico.
                </span>
              </div>
            </>
          ) : (
            /* Dose única: quando tomou */
            <section className={cartao}>
              <h2 className={tituloSecao}>Quando você tomou?</h2>
              <div className='flex flex-wrap items-center gap-2'>
                {diaDose === hoje ? (
                  <>
                    <button type='button' className={chip(doseAgora)} onClick={() => setDoseAgora(true)}>
                      Agora
                    </button>
                    <button
                      type='button'
                      className={chip(!doseAgora)}
                      onClick={() => {
                        setDoseAgora(false);
                        setHoraDose(horaAgora());
                      }}
                    >
                      Outro horário
                    </button>
                  </>
                ) : (
                  <span className='text-sm font-bold text-brand-navy'>Em {dataBr(diaDose)}, às</span>
                )}
                {(diaDose !== hoje || !doseAgora) && (
                  <input
                    type='time'
                    value={horaDose}
                    aria-label='Horário em que tomou'
                    onChange={(e) => {
                      setHoraDose(e.target.value);
                      setErros((er) => ({ ...er, hora: "" }));
                    }}
                    className={`bg-gray-100 rounded-2xl px-3 py-2 font-black text-brand-navy outline-none border-2 focus:border-brand-blue ${
                      erros.hora ? "border-brand-danger" : "border-transparent"
                    }`}
                  />
                )}
              </div>
              {erros.hora && <p className='text-xs text-brand-danger'>{erros.hora}</p>}
            </section>
          )}

          {medId && (
            <label className='flex items-center justify-between gap-3 bg-white rounded-[28px] p-5 shadow-sm border border-gray-100'>
              <span className='font-bold text-brand-navy'>
                {form.ativo ? "Em uso" : "Pausado (não aparece na agenda)"}
              </span>
              <input
                type='checkbox'
                checked={form.ativo}
                onChange={(e) => campo("ativo", e.target.checked)}
                className='w-6 h-6 accent-brand-blue'
              />
            </label>
          )}

          <div className='pt-2'>
            <Button onClick={salvar} isLoading={salvando} disabled={lendo || excluindo}>
              {tratamento ? (medId ? "Salvar" : "Salvar tratamento") : "Registrar dose"}
            </Button>

            {medId &&
              (confirmarExclusao ? (
                <div className='bg-white rounded-3xl p-4 border border-brand-danger/30 space-y-3 mt-3'>
                  <p className='text-sm font-medium text-gray-700'>
                    Excluir este tratamento e todo o histórico de doses?
                  </p>
                  <Button variant='danger' onClick={excluir} isLoading={excluindo}>
                    Sim, excluir
                  </Button>
                  <Button variant='ghost' onClick={() => setConfirmarExclusao(false)} disabled={excluindo}>
                    Cancelar
                  </Button>
                </div>
              ) : (
                <button
                  type='button'
                  onClick={() => setConfirmarExclusao(true)}
                  className='w-full flex items-center justify-center gap-2 py-3 text-sm font-black uppercase tracking-widest text-brand-danger'
                >
                  <Trash2 size={16} /> Excluir tratamento
                </button>
              ))}
          </div>
        </div>
      )}

      {mostrarConsentimento && (
        <div className='fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center'>
          <div className='bg-white w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-[32px] sm:rounded-[32px] flex flex-col'>
            <ConsentimentoIA onAceitar={aceitarIa} onRecusar={() => setMostrarConsentimento(false)} />
          </div>
        </div>
      )}
    </div>
  );
};
