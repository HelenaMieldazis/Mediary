import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  CalendarClock,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  Minus,
  Plus,
  ScanLine,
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
import {
  CORES,
  MOTIVOS,
  coresDe,
  formatarDose,
  iconeDaForma,
  lerDose,
  numeroDose,
  unidadeDe,
} from "../features/medicamentos/visual";
import { dataBr } from "../features/ia/formatar";
import {
  DIAS_SEMANA,
  FORMAS_REMEDIO,
  type CorRemedio,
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

/** Por quanto tempo: contínuo, N dias ou até uma data. */
type Duracao = "continuo" | number | "data";
const DURACOES: Duracao[] = ["continuo", 3, 5, 7, 10, 14, 30, "data"];
const rotuloDuracao = (d: Duracao) =>
  d === "continuo" ? "Uso contínuo" : d === "data" ? "Até uma data" : `${d} dias`;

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
const tituloSecao = "text-xs font-black text-brand-navy/60 uppercase tracking-widest";
const cartao = "bg-white rounded-[28px] p-5 shadow-sm border border-gray-100 space-y-4";
const chip = (ativo: boolean) =>
  `rounded-2xl px-3 py-2.5 text-sm font-bold transition-all active:scale-95 ${
    ativo ? "bg-brand-navy text-white shadow" : "bg-gray-100 text-brand-navy"
  }`;

export const MedicamentoFormPage = () => {
  const navigate = useNavigate();
  const { id } = useParams();
  const [busca] = useSearchParams();
  const medId = id && id !== "novo" ? Number(id) : null;
  const hoje = isoDe(new Date());

  const tipoInicial = busca.get("tipo");
  const voltarPara = ["/", "/medicamentos"].includes(busca.get("voltar") ?? "")
    ? (busca.get("voltar") as string)
    : "/medicamentos";
  const diaDaUrl = busca.get("data");

  // Remédio novo sem tipo definido: primeiro a pessoa escolhe como vai usar.
  const [escolhendoUso, setEscolhendoUso] = useState(!medId && !tipoInicial);
  const [form, setForm] = useState<MedicamentoEntrada>(() =>
    vazio(tipoInicial === "dose" ? "quando_precisar" : "agendado")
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

  // Horários e duração (tratamento).
  const [freq, setFreq] = useState<Frequencia>(1);
  const [primeiroHorario, setPrimeiroHorario] = useState("08:00");
  const [diasEspecificos, setDiasEspecificos] = useState(false);
  const [duracao, setDuracao] = useState<Duracao>("continuo");

  // Dose agora (remédio novo "quando precisar").
  const [registrarAgora, setRegistrarAgora] = useState(true);
  const diaDoseInicial = diaDaUrl && diaDaUrl <= hoje ? diaDaUrl : hoje;
  const [diaDose] = useState(diaDoseInicial);
  const [doseAgora, setDoseAgora] = useState(diaDoseInicial === hoje);
  const [horaDose, setHoraDose] = useState(diaDoseInicial === hoje ? horaAgora() : "12:00");
  const [motivo, setMotivo] = useState("");

  // Foto
  const [temFotoSalva, setTemFotoSalva] = useState(false);
  const [removerFotoSalva, setRemoverFotoSalva] = useState(false);
  const [arquivoFoto, setArquivoFoto] = useState<File | null>(null);
  const [fotoNova, setFotoNova] = useState<Blob | null>(null);
  const [previewNova, setPreviewNova] = useState<string | null>(null);
  const urlFotoSalva = useFotoMedicamento(medId, temFotoSalva && !removerFotoSalva);
  const inputFoto = useRef<HTMLInputElement>(null);

  // IA
  const [iaDisponivel, setIaDisponivel] = useState(false);
  const [iaConsentido, setIaConsentido] = useState(false);
  const [mostrarConsentimento, setMostrarConsentimento] = useState(false);
  const [lendo, setLendo] = useState(false);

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
        setForm({
          nome: m.nome,
          principio_ativo: m.principio_ativo ?? "",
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
        setDiasEspecificos(m.dias_semana.length > 0);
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
        if (!m.data_fim) setDuracao("continuo");
        else {
          const dias = diasEntre(m.data_inicio, m.data_fim) + 1;
          setDuracao(DURACOES.includes(dias) ? dias : "data");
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

  const agendado = form.uso === "agendado";
  const unidade = unidadeDe(form.forma);
  const doseFinal = doseLivre ? form.dose.trim() : formatarDose(qtd, form.forma);
  const horariosFinais =
    freq === "personalizado"
      ? [...new Set(form.horarios)].sort()
      : horariosPorIntervalo(primeiroHorario, 24 / freq);
  const dataFimFinal =
    duracao === "continuo"
      ? null
      : duracao === "data"
        ? form.data_fim
        : somarDias(form.data_inicio, duracao - 1);
  const cores = coresDe(form.cor);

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
    } catch (erro) {
      toast.error((erro as Error).message);
    }
  };

  const tirarFoto = () => {
    setArquivoFoto(null);
    setFotoNova(null);
    setPreviewNova(null);
    if (temFotoSalva) setRemoverFotoSalva(true);
  };

  const fotoExibida = previewNova ?? (removerFotoSalva ? null : urlFotoSalva);

  // ── Leitura da caixa com IA ────────────────────────────────────────────────
  const lerCaixa = async (acabouDeConsentir = false) => {
    if (!arquivoFoto) {
      toast.info("Primeiro tire uma foto da frente da caixa.");
      inputFoto.current?.click();
      return;
    }
    if (!iaConsentido && !acabouDeConsentir) {
      setMostrarConsentimento(true);
      return;
    }
    setLendo(true);
    try {
      const foto = await prepararFoto(arquivoFoto, 1568, false);
      const lido = await medicamentosService.lerCaixa(foto);
      setForm((f) => ({
        ...f,
        nome: lido.nome || f.nome,
        principio_ativo: lido.principio_ativo || f.principio_ativo,
        concentracao: lido.concentracao || f.concentracao,
        forma: (lido.forma as FormaRemedio | "") || f.forma,
        codigo_barras: lido.codigo_barras || f.codigo_barras,
        observacoes:
          lido.quantidade && !f.observacoes.includes(lido.quantidade)
            ? [f.observacoes, `Embalagem: ${lido.quantidade}`].filter(Boolean).join("\n")
            : f.observacoes,
      }));
      if (lido.forma && !doseMexida) setQtd(unidadeDe(lido.forma).inicial);
      setErros({});
      toast.success("Pronto! Confira os dados lidos e preencha a dose conforme a receita.");
    } catch (e) {
      const resp = (e as { response?: { status?: number; data?: { codigo?: string } } }).response;
      if (resp?.status === 403 && resp.data?.codigo === "consentimento_necessario") {
        setIaConsentido(false);
        setMostrarConsentimento(true);
      } else {
        toast.error(getErrorMessage(e, "Não consegui ler a caixa agora. Preencha à mão."));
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
      void lerCaixa(true);
    } catch (e) {
      toast.error(getErrorMessage(e, "Não foi possível salvar sua escolha."));
    }
  };

  // ── Horários e dias ────────────────────────────────────────────────────────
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
  const alternarDia = (d: number) => {
    const lista = form.dias_semana.includes(d)
      ? form.dias_semana.filter((x) => x !== d)
      : [...form.dias_semana, d].sort();
    campo("dias_semana", lista.length === 7 ? [] : lista);
  };

  // ── Salvar / excluir ───────────────────────────────────────────────────────
  const validar = () => {
    const e: Record<string, string> = {};
    if (!form.nome.trim()) e.nome = "Informe o nome do remédio.";
    if (!doseFinal) e.dose = "Informe a dose.";
    if (agendado) {
      if (!horariosFinais.length || horariosFinais.some((h) => !/^\d{2}:\d{2}$/.test(h)))
        e.horarios = "Informe pelo menos um horário válido.";
      if (diasEspecificos && !form.dias_semana.length) e.dias_semana = "Escolha pelo menos um dia.";
      if (duracao === "data" && !form.data_fim) e.data_fim = "Escolha a data de término.";
      if (dataFimFinal && dataFimFinal < form.data_inicio)
        e.data_fim = "O término não pode ser antes do início.";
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
    const dados: MedicamentoEntrada = {
      ...form,
      dose: doseFinal,
      horarios: agendado ? horariosFinais : [],
      dias_semana: agendado && diasEspecificos ? form.dias_semana : [],
      data_fim: agendado ? dataFimFinal : null,
    };
    try {
      const salvo = medId
        ? await medicamentosService.atualizar(medId, dados)
        : await medicamentosService.criar(dados);
      try {
        if (fotoNova) await medicamentosService.salvarFoto(salvo.id, fotoNova);
        else if (removerFotoSalva && temFotoSalva) await medicamentosService.removerFoto(salvo.id);
      } catch (e) {
        toast.warn(getErrorMessage(e, "O remédio foi salvo, mas a foto não. Tente de novo."));
      }
      if (!medId && !agendado && registrarAgora) {
        const hora = diaDose === hoje && doseAgora ? horaAgora() : horaDose;
        try {
          await medicamentosService.marcar(salvo.id, diaDose, hora, "tomado", motivo.trim() || undefined);
          toast.success(`Dose registrada às ${hora}.`);
        } catch (e) {
          toast.warn(getErrorMessage(e, "O remédio foi salvo, mas a dose não. Registre de novo."));
        }
      } else {
        toast.success(medId ? "Remédio atualizado!" : "Remédio cadastrado!");
      }
      navigate(voltarPara);
    } catch (e) {
      toast.error(getErrorMessage(e, "Não foi possível salvar o remédio."));
    } finally {
      setSalvando(false);
    }
  };

  const excluir = async () => {
    if (!medId) return;
    setExcluindo(true);
    try {
      await medicamentosService.excluir(medId);
      toast.success("Remédio excluído.");
      navigate("/medicamentos");
    } catch (e) {
      toast.error(getErrorMessage(e, "Não foi possível excluir o remédio."));
      setExcluindo(false);
    }
  };

  const escolherUso = (uso: UsoRemedio) => {
    campo("uso", uso);
    setEscolhendoUso(false);
  };

  // ── Telas ──────────────────────────────────────────────────────────────────
  const cabecalho = (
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
          {medId ? "Editar remédio" : "Novo remédio"}
        </h1>
      </div>
    </div>
  );

  if (escolhendoUso) {
    const opcoes = [
      {
        uso: "quando_precisar" as UsoRemedio,
        Icone: Zap,
        cor: CORES.laranja,
        titulo: "Só uma dose ou quando precisar",
        texto: "Para dor de cabeça, febre, cólica... Você registra cada vez que tomar.",
      },
      {
        uso: "agendado" as UsoRemedio,
        Icone: CalendarClock,
        cor: { forte: "#1A8A9A", clara: "#DDF2F5" },
        titulo: "Tratamento com horários",
        texto: "Uso contínuo ou por alguns dias. As doses aparecem na sua agenda.",
      },
    ];
    return (
      <div className='flex flex-col min-h-screen bg-gray-50'>
        {cabecalho}
        <div className='px-5 py-8 space-y-5 max-w-md w-full mx-auto animate-fade-in'>
          <h2 className='text-2xl font-black text-brand-navy text-center leading-tight'>
            Como você vai usar este remédio?
          </h2>
          {opcoes.map(({ uso, Icone, cor, titulo, texto }) => (
            <button
              key={uso}
              onClick={() => escolherUso(uso)}
              className='w-full flex items-center gap-4 bg-white rounded-[28px] p-5 shadow-sm border-2 border-transparent hover:border-brand-blue/40 active:scale-[0.99] transition-all text-left'
            >
              <div
                className='w-16 h-16 rounded-3xl flex items-center justify-center shrink-0'
                style={{ backgroundColor: cor.clara, color: cor.forte }}
              >
                <Icone size={32} strokeWidth={2.2} />
              </div>
              <div className='flex-1'>
                <p className='font-black text-brand-navy text-lg leading-tight'>{titulo}</p>
                <p className='text-sm text-gray-500 font-medium mt-1'>{texto}</p>
              </div>
              <ChevronRight className='text-gray-300 shrink-0' />
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className='flex flex-col min-h-screen bg-gray-50'>
      {cabecalho}

      {carregando ? (
        <div className='flex justify-center py-16 text-brand-blue'>
          <Loader2 className='animate-spin' size={32} />
        </div>
      ) : (
        <div className='px-5 py-6 space-y-4 max-w-md w-full mx-auto animate-fade-in'>
          {/* Tipo de uso */}
          <div className='grid grid-cols-2 gap-2 bg-white rounded-3xl p-1.5 shadow-sm border border-gray-100'>
            {(
              [
                ["quando_precisar", Zap, "Quando precisar"],
                ["agendado", CalendarClock, "Tratamento"],
              ] as const
            ).map(([uso, Icone, rotulo]) => (
              <button
                key={uso}
                onClick={() => campo("uso", uso)}
                aria-pressed={form.uso === uso}
                className={`flex items-center justify-center gap-2 rounded-[20px] py-3 text-sm font-black transition-all ${
                  form.uso === uso ? "bg-brand-navy text-white shadow" : "text-brand-navy/60"
                }`}
              >
                <Icone size={18} /> {rotulo}
              </button>
            ))}
          </div>

          {/* Remédio: foto + nome */}
          <section className={cartao}>
            <div className='flex items-center gap-4'>
              <button
                type='button'
                onClick={() => inputFoto.current?.click()}
                aria-label={fotoExibida ? "Trocar foto" : "Tirar foto da caixa"}
                className='relative w-24 h-24 shrink-0 rounded-3xl overflow-hidden flex items-center justify-center active:scale-95 transition-transform'
                style={{ backgroundColor: cores.clara, color: cores.forte }}
              >
                {fotoExibida ? (
                  <img src={fotoExibida} alt='Foto do remédio' className='w-full h-full object-cover' />
                ) : (
                  <div className='flex flex-col items-center gap-1'>
                    <Camera size={30} />
                    <span className='text-[10px] font-black uppercase tracking-wider'>Foto</span>
                  </div>
                )}
              </button>
              <div className='flex-1 min-w-0 space-y-2'>
                <input
                  value={form.nome}
                  maxLength={120}
                  onChange={(e) => campo("nome", e.target.value)}
                  placeholder='Nome do remédio'
                  aria-label='Nome do remédio'
                  className={`${caixaCampo} text-lg font-black ${erros.nome ? "border-brand-danger" : ""}`}
                />
                <input
                  value={form.concentracao}
                  maxLength={60}
                  onChange={(e) => campo("concentracao", e.target.value)}
                  placeholder='Concentração (ex.: 500 mg)'
                  aria-label='Concentração'
                  className={`${caixaCampo} text-sm py-2`}
                />
              </div>
              <input
                ref={inputFoto}
                type='file'
                accept='image/*'
                capture='environment'
                className='hidden'
                onChange={escolherFoto}
              />
            </div>
            {erros.nome && <p className='text-xs text-brand-danger -mt-2'>{erros.nome}</p>}
            {fotoExibida && (
              <button
                type='button'
                onClick={tirarFoto}
                className='text-xs font-black text-gray-400 uppercase tracking-wider'
              >
                Remover foto
              </button>
            )}

            {iaDisponivel && (
              <div className='space-y-2'>
                <button
                  type='button'
                  onClick={() => lerCaixa()}
                  disabled={lendo}
                  className='w-full flex items-center justify-center gap-2 rounded-2xl bg-brand-navy py-3 text-sm font-black text-brand-blue uppercase tracking-wider active:scale-95 disabled:opacity-70'
                >
                  {lendo ? <Loader2 size={18} className='animate-spin' /> : <ScanLine size={18} />}
                  {lendo ? "Lendo a caixa..." : "Ler caixa com IA"}
                </button>
                <p className='text-xs text-gray-500 text-center'>
                  A IA lê o que está impresso na caixa. Ela não sugere dose nem horário. Evite
                  fotografar a receita ou papéis com seu nome.
                </p>
              </div>
            )}
          </section>

          {/* Forma */}
          <section className={cartao}>
            <h2 className={tituloSecao}>Tipo de remédio</h2>
            <div className='grid grid-cols-4 gap-2'>
              {FORMAS_REMEDIO.map((f) => {
                const Icone = iconeDaForma(f.id);
                const ativo = form.forma === f.id;
                return (
                  <button
                    key={f.id}
                    type='button'
                    onClick={() => escolherForma(f.id)}
                    aria-pressed={ativo}
                    className={`flex flex-col items-center gap-1 rounded-2xl py-2.5 px-1 border-2 transition-all active:scale-95 ${
                      ativo ? "shadow-sm" : "border-transparent bg-gray-50"
                    }`}
                    style={ativo ? { borderColor: cores.forte, backgroundColor: cores.clara } : undefined}
                  >
                    <Icone size={24} style={{ color: ativo ? cores.forte : "#6B7280" }} />
                    <span
                      className={`text-[11px] leading-tight font-bold ${ativo ? "text-brand-navy" : "text-gray-500"}`}
                    >
                      {f.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Dose */}
          <section className={cartao}>
            <div className='flex items-center justify-between'>
              <h2 className={tituloSecao}>Dose</h2>
              <button
                type='button'
                onClick={() => {
                  if (!doseLivre) campo("dose", doseFinal);
                  setDoseLivre(!doseLivre);
                  setDoseMexida(true);
                }}
                className='text-xs font-black text-brand-blue-dark uppercase tracking-wider'
              >
                {doseLivre ? "Usar contador" : "Escrever de outro jeito"}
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
                  className='w-14 h-14 rounded-2xl bg-gray-100 text-brand-navy flex items-center justify-center active:scale-90'
                >
                  <Minus size={26} strokeWidth={3} />
                </button>
                <div className='text-center'>
                  <p className='text-4xl font-black text-brand-navy leading-none'>{numeroDose(qtd)}</p>
                  <p className='text-sm font-bold text-gray-500 mt-1'>{qtd > 1 ? unidade.varios : unidade.um}</p>
                </div>
                <button
                  type='button'
                  onClick={() => mudarQtd(1)}
                  aria-label='Aumentar dose'
                  className='w-14 h-14 rounded-2xl text-white flex items-center justify-center active:scale-90'
                  style={{ backgroundColor: cores.forte }}
                >
                  <Plus size={26} strokeWidth={3} />
                </button>
              </div>
            )}
            {erros.dose && <p className='text-xs text-brand-danger'>{erros.dose}</p>}
            <div className='flex items-start gap-2 text-xs text-brand-navy bg-brand-blue/10 rounded-2xl p-3'>
              <Info size={16} className='shrink-0 mt-0.5' />
              <span>
                Use a dose e os horários <b>da receita</b> ou da orientação do seu médico ou
                farmacêutico.
              </span>
            </div>
          </section>

          {agendado ? (
            <>
              {/* Horários */}
              <section className={cartao}>
                <h2 className={tituloSecao}>Quantas vezes por dia?</h2>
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
                  <div className='space-y-2'>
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
                            className='rounded-full px-3 py-1 text-sm font-black'
                            style={{ backgroundColor: cores.clara, color: cores.forte }}
                          >
                            {h}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {erros.horarios && <p className='text-xs text-brand-danger'>{erros.horarios}</p>}

                <div className='space-y-2 pt-1'>
                  <h3 className={tituloSecao}>Em quais dias?</h3>
                  <div className='grid grid-cols-2 gap-2'>
                    {[false, true].map((esp) => (
                      <button
                        key={String(esp)}
                        type='button'
                        onClick={() => {
                          setDiasEspecificos(esp);
                          if (!esp) campo("dias_semana", []);
                        }}
                        className={chip(diasEspecificos === esp)}
                      >
                        {esp ? "Dias específicos" : "Todos os dias"}
                      </button>
                    ))}
                  </div>
                  {diasEspecificos && (
                    <div className='flex justify-between gap-1'>
                      {DIAS_SEMANA.map((nome, d) => {
                        const ativo = form.dias_semana.includes(d);
                        return (
                          <button
                            key={nome}
                            type='button'
                            onClick={() => alternarDia(d)}
                            aria-pressed={ativo}
                            className='w-11 h-11 rounded-full text-xs font-black transition-all'
                            style={
                              ativo
                                ? { backgroundColor: cores.forte, color: "#fff" }
                                : { backgroundColor: "#F3F4F6", color: "#6B7280" }
                            }
                          >
                            {nome}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {erros.dias_semana && <p className='text-xs text-brand-danger'>{erros.dias_semana}</p>}
                </div>
              </section>

              {/* Duração */}
              <section className={cartao}>
                <h2 className={tituloSecao}>Por quanto tempo?</h2>
                <div className='grid grid-cols-4 gap-2'>
                  {DURACOES.map((d) => (
                    <button
                      key={String(d)}
                      type='button'
                      onClick={() => {
                        setDuracao(d);
                        setErros((e) => ({ ...e, data_fim: "" }));
                      }}
                      aria-pressed={duracao === d}
                      className={`${chip(duracao === d)} px-1 text-xs ${
                        d === "continuo" || d === "data" ? "col-span-2" : ""
                      }`}
                    >
                      {rotuloDuracao(d)}
                    </button>
                  ))}
                </div>
                <div className='grid grid-cols-2 gap-3'>
                  <label className='flex flex-col gap-1'>
                    <span className='text-xs font-bold text-gray-500'>Começa em</span>
                    <input
                      type='date'
                      value={form.data_inicio}
                      onChange={(e) => campo("data_inicio", e.target.value || hoje)}
                      className={caixaCampo}
                    />
                  </label>
                  {duracao === "data" ? (
                    <label className='flex flex-col gap-1'>
                      <span className='text-xs font-bold text-gray-500'>Termina em</span>
                      <input
                        type='date'
                        value={form.data_fim ?? ""}
                        min={form.data_inicio}
                        onChange={(e) => campo("data_fim", e.target.value || null)}
                        className={`${caixaCampo} ${erros.data_fim ? "border-brand-danger" : ""}`}
                      />
                    </label>
                  ) : (
                    <div className='flex flex-col gap-1'>
                      <span className='text-xs font-bold text-gray-500'>Termina em</span>
                      <p className='rounded-2xl bg-gray-50 px-4 py-3 font-black text-brand-navy'>
                        {dataFimFinal ? dataBr(dataFimFinal) : "Sem data"}
                      </p>
                    </div>
                  )}
                </div>
                {erros.data_fim && <p className='text-xs text-brand-danger'>{erros.data_fim}</p>}
              </section>
            </>
          ) : medId ? (
            <section className={`${cartao} flex items-start gap-3`}>
              <Zap size={20} className='shrink-0 text-brand-blue-dark mt-0.5' />
              <p className='text-sm text-gray-600 font-medium -mt-0'>
                Para registrar uma dose, use <b>Tomei um remédio</b> na agenda ou no calendário.
              </p>
            </section>
          ) : (
            /* Dose agora (remédio novo "quando precisar") */
            <section className={cartao}>
              <label className='flex items-center justify-between gap-3'>
                <span className='font-black text-brand-navy'>Já tomei, registrar a dose</span>
                <input
                  type='checkbox'
                  checked={registrarAgora}
                  onChange={(e) => setRegistrarAgora(e.target.checked)}
                  className='w-6 h-6 accent-brand-blue'
                />
              </label>
              {registrarAgora && (
                <div className='space-y-4 animate-fade-in'>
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
                        aria-label='Horário da dose'
                        onChange={(e) => setHoraDose(e.target.value)}
                        className='bg-gray-100 rounded-2xl px-3 py-2 font-black text-brand-navy outline-none border-2 border-transparent focus:border-brand-blue'
                      />
                    )}
                  </div>
                  <div className='space-y-2'>
                    <p className={tituloSecao}>
                      Para quê? <span className='normal-case'>(opcional)</span>
                    </p>
                    <div className='flex flex-wrap gap-2'>
                      {MOTIVOS.map((m) => (
                        <button
                          key={m}
                          type='button'
                          className={`${chip(motivo === m)} rounded-full`}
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
                      className={caixaCampo}
                    />
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Cor */}
          <section className={cartao}>
            <h2 className={tituloSecao}>Cor para identificar</h2>
            <div className='flex flex-wrap gap-3'>
              {(Object.keys(CORES) as CorRemedio[]).map((c) => (
                <button
                  key={c}
                  type='button'
                  onClick={() => campo("cor", form.cor === c ? null : c)}
                  aria-label={CORES[c].nome}
                  aria-pressed={form.cor === c}
                  className='w-10 h-10 rounded-full flex items-center justify-center transition-transform active:scale-90'
                  style={{
                    backgroundColor: CORES[c].forte,
                    boxShadow: form.cor === c ? `0 0 0 3px #fff, 0 0 0 5px ${CORES[c].forte}` : undefined,
                  }}
                >
                  {form.cor === c && <Check size={20} color='#fff' strokeWidth={3} />}
                </button>
              ))}
            </div>
          </section>

          {/* Detalhes */}
          <details className='bg-white rounded-[28px] shadow-sm border border-gray-100 group'>
            <summary className='list-none cursor-pointer p-5 flex items-center justify-between'>
              <span className={tituloSecao}>Mais detalhes (opcional)</span>
              <ChevronRight size={18} className='text-gray-400 transition-transform group-open:rotate-90' />
            </summary>
            <div className='px-5 pb-5 space-y-3'>
              <label className='flex flex-col gap-1'>
                <span className='text-xs font-bold text-gray-500'>Princípio ativo</span>
                <input
                  value={form.principio_ativo}
                  maxLength={120}
                  onChange={(e) => campo("principio_ativo", e.target.value)}
                  placeholder='Ex.: dipirona monoidratada'
                  className={caixaCampo}
                />
              </label>
              <label className='flex flex-col gap-1'>
                <span className='text-xs font-bold text-gray-500'>Código de barras</span>
                <input
                  value={form.codigo_barras}
                  inputMode='numeric'
                  maxLength={14}
                  onChange={(e) => campo("codigo_barras", e.target.value.replace(/\D/g, ""))}
                  className={caixaCampo}
                />
              </label>
              <label className='flex flex-col gap-1'>
                <span className='text-xs font-bold text-gray-500'>Observações</span>
                <textarea
                  value={form.observacoes}
                  maxLength={500}
                  rows={3}
                  onChange={(e) => campo("observacoes", e.target.value)}
                  placeholder='Ex.: tomar depois do café'
                  className={`${caixaCampo} resize-none`}
                />
              </label>
            </div>
          </details>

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
              {!medId && !agendado && registrarAgora ? "Salvar e registrar dose" : "Salvar"}
            </Button>

            {medId &&
              (confirmarExclusao ? (
                <div className='bg-white rounded-3xl p-4 border border-brand-danger/30 space-y-3 mt-3'>
                  <p className='text-sm font-medium text-gray-700'>
                    Excluir este remédio e todo o histórico de doses?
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
                  <Trash2 size={16} /> Excluir remédio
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
