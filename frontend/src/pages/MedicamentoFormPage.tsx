import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Camera, ChevronLeft, Info, Loader2, Pill, Plus, ScanLine, Trash2, X } from "lucide-react";
import { toast } from "react-toastify";
import { medicamentosService } from "../api/medicamentos";
import { iaService } from "../api/ia";
import { getErrorMessage } from "../api/axios";
import { Button } from "../components/Button";
import { Input } from "../components/Input";
import { ConsentimentoIA } from "../components/ConsentimentoIA";
import { useFotoMedicamento } from "../hooks/useFotoMedicamento";
import { prepararFoto } from "../utils/prepararFoto";
import {
  horariosPorIntervalo,
  intervaloDosHorarios,
  isoDe,
} from "../features/medicamentos/agenda";
import {
  DIAS_SEMANA,
  FORMAS_REMEDIO,
  type FormaRemedio,
  type MedicamentoEntrada,
} from "../types/medicamento";

type ModoHorario = "fixos" | "intervalo";

const INTERVALOS = [4, 6, 8, 12, 24];

const vazio = (): MedicamentoEntrada => ({
  nome: "",
  principio_ativo: "",
  concentracao: "",
  forma: "",
  dose: "",
  horarios: ["08:00"],
  dias_semana: [],
  data_inicio: isoDe(new Date()),
  data_fim: null,
  observacoes: "",
  codigo_barras: "",
  ativo: true,
});

const rotuloCampo = "text-sm font-medium text-brand-navy";
const caixaCampo =
  "w-full rounded-xl bg-gray-100 border-none px-4 py-3 text-brand-navy focus:outline-none focus:ring-2 focus:ring-brand-blue";

export const MedicamentoFormPage = () => {
  const navigate = useNavigate();
  const { id } = useParams();
  const medId = id && id !== "novo" ? Number(id) : null;

  const [form, setForm] = useState<MedicamentoEntrada>(vazio);
  const [carregando, setCarregando] = useState(Boolean(medId));
  const [salvando, setSalvando] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [confirmarExclusao, setConfirmarExclusao] = useState(false);
  const [erros, setErros] = useState<Record<string, string>>({});

  const [modo, setModo] = useState<ModoHorario>("fixos");
  const [intervalo, setIntervalo] = useState(8);
  const [primeiroHorario, setPrimeiroHorario] = useState("08:00");
  const [diasEspecificos, setDiasEspecificos] = useState(false);

  // Foto: a que já está salva no servidor e a nova escolhida agora.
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
          horarios: m.horarios,
          dias_semana: m.dias_semana,
          data_inicio: m.data_inicio,
          data_fim: m.data_fim,
          observacoes: m.observacoes ?? "",
          codigo_barras: m.codigo_barras ?? "",
          ativo: m.ativo,
        });
        setTemFotoSalva(m.tem_foto);
        setDiasEspecificos(m.dias_semana.length > 0);
        const passo = intervaloDosHorarios(m.horarios);
        if (passo) {
          setModo("intervalo");
          setIntervalo(passo);
          setPrimeiroHorario(m.horarios[0]);
        }
      })
      .catch((e) => {
        toast.error(getErrorMessage(e, "Não foi possível abrir este remédio."));
        navigate("/medicamentos");
      })
      .finally(() => setCarregando(false));
  }, [medId, navigate]);

  // Libera a URL local da foto nova quando ela muda ou a tela fecha.
  useEffect(() => {
    return () => {
      if (previewNova) URL.revokeObjectURL(previewNova);
    };
  }, [previewNova]);

  const campo = <K extends keyof MedicamentoEntrada>(k: K, v: MedicamentoEntrada[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErros((e) => ({ ...e, [k]: "" }));
  };

  const horariosFinais =
    modo === "intervalo" ? horariosPorIntervalo(primeiroHorario, intervalo) : form.horarios;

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
      setErros({});
      toast.success("Pronto! Confira os dados lidos e preencha a dose e os horários da receita.");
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
  const mudarHorario = (i: number, v: string) =>
    campo(
      "horarios",
      form.horarios.map((h, j) => (j === i ? v : h))
    );
  const adicionarHorario = () => {
    if (form.horarios.length >= 12) return;
    campo("horarios", [...form.horarios, "20:00"]);
  };
  const removerHorario = (i: number) =>
    campo(
      "horarios",
      form.horarios.filter((_, j) => j !== i)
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
    if (!form.dose.trim()) e.dose = "Informe a dose (ex.: 1 comprimido).";
    if (!horariosFinais.length || horariosFinais.some((h) => !/^\d{2}:\d{2}$/.test(h)))
      e.horarios = "Informe pelo menos um horário válido.";
    if (diasEspecificos && !form.dias_semana.length) e.dias_semana = "Escolha pelo menos um dia.";
    if (form.data_fim && form.data_fim < form.data_inicio)
      e.data_fim = "O término não pode ser antes do início.";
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
      horarios: horariosFinais,
      dias_semana: diasEspecificos ? form.dias_semana : [],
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
      toast.success(medId ? "Remédio atualizado!" : "Remédio cadastrado!");
      navigate("/medicamentos");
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

  return (
    <div className='flex flex-col min-h-screen bg-gray-50'>
      <div className='bg-brand-blue pt-12 pb-10 px-6 rounded-b-[40px] shadow-sm'>
        <div className='flex items-center relative w-full h-10 max-w-md mx-auto'>
          <button
            onClick={() => navigate("/medicamentos")}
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

      {carregando ? (
        <div className='flex justify-center py-16 text-brand-blue'>
          <Loader2 className='animate-spin' size={32} />
        </div>
      ) : (
        <div className='px-5 py-6 space-y-5 max-w-md w-full mx-auto'>
          {/* Foto */}
          <section className='bg-white rounded-3xl p-5 border border-gray-100 shadow-sm space-y-4'>
            <div className='flex items-center gap-4'>
              <div className='w-24 h-24 shrink-0 rounded-2xl overflow-hidden bg-brand-blue/15 text-brand-blue-dark flex items-center justify-center'>
                {fotoExibida ? (
                  <img src={fotoExibida} alt='Foto do remédio' className='w-full h-full object-cover' />
                ) : (
                  <Pill size={36} />
                )}
              </div>
              <div className='flex-1 space-y-2'>
                <button
                  type='button'
                  onClick={() => inputFoto.current?.click()}
                  className='w-full flex items-center justify-center gap-2 rounded-2xl bg-gray-100 py-3 text-sm font-black text-brand-navy uppercase tracking-wider active:scale-95'
                >
                  <Camera size={18} /> {fotoExibida ? "Trocar foto" : "Foto da caixa"}
                </button>
                {fotoExibida && (
                  <button
                    type='button'
                    onClick={tirarFoto}
                    className='w-full text-xs font-black text-gray-500 uppercase tracking-wider'
                  >
                    Remover foto
                  </button>
                )}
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

            {iaDisponivel && (
              <>
                <button
                  type='button'
                  onClick={() => lerCaixa()}
                  disabled={lendo}
                  className='w-full flex items-center justify-center gap-2 rounded-2xl bg-brand-navy py-3 text-sm font-black text-brand-blue uppercase tracking-wider active:scale-95 disabled:opacity-70'
                >
                  {lendo ? <Loader2 size={18} className='animate-spin' /> : <ScanLine size={18} />}
                  {lendo ? "Lendo a caixa..." : "Ler caixa com IA"}
                </button>
                <p className='text-xs text-gray-500'>
                  Fotografe a frente da caixa com boa luz. A IA preenche nome, concentração, forma e
                  código de barras. Ela não sugere dose nem horário. Evite fotografar a receita ou
                  qualquer papel com seu nome.
                </p>
              </>
            )}
          </section>

          {/* Dados do remédio */}
          <section className='bg-white rounded-3xl p-5 border border-gray-100 shadow-sm space-y-4'>
            <Input
              label='Nome do remédio *'
              value={form.nome}
              maxLength={120}
              onChange={(e) => campo("nome", e.target.value)}
              error={erros.nome}
              placeholder='Ex.: Dipirona'
            />
            <Input
              label='Princípio ativo'
              value={form.principio_ativo}
              maxLength={120}
              onChange={(e) => campo("principio_ativo", e.target.value)}
              placeholder='Ex.: dipirona monoidratada'
            />
            <div className='grid grid-cols-2 gap-3'>
              <Input
                label='Concentração'
                value={form.concentracao}
                maxLength={60}
                onChange={(e) => campo("concentracao", e.target.value)}
                placeholder='Ex.: 500 mg'
              />
              <div className='flex flex-col gap-1'>
                <label className={rotuloCampo} htmlFor='forma'>
                  Forma
                </label>
                <select
                  id='forma'
                  value={form.forma}
                  onChange={(e) => campo("forma", e.target.value as FormaRemedio | "")}
                  className={caixaCampo}
                >
                  <option value=''>—</option>
                  {FORMAS_REMEDIO.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <Input
              label='Código de barras'
              value={form.codigo_barras}
              inputMode='numeric'
              maxLength={14}
              onChange={(e) => campo("codigo_barras", e.target.value.replace(/\D/g, ""))}
              placeholder='Opcional'
            />
          </section>

          {/* Dose e horários */}
          <section className='bg-white rounded-3xl p-5 border border-gray-100 shadow-sm space-y-4'>
            <div className='flex items-start gap-2 text-xs text-brand-navy bg-brand-blue/10 rounded-2xl p-3'>
              <Info size={16} className='shrink-0 mt-0.5' />
              <span>
                Preencha a dose e os horários <b>conforme a receita</b> ou a orientação do seu
                médico.
              </span>
            </div>

            <Input
              label='Dose *'
              value={form.dose}
              maxLength={60}
              onChange={(e) => campo("dose", e.target.value)}
              error={erros.dose}
              placeholder='Ex.: 1 comprimido, 20 gotas'
            />

            <div className='space-y-3'>
              <span className={rotuloCampo}>Horários *</span>
              <div className='grid grid-cols-2 gap-2'>
                {(["fixos", "intervalo"] as ModoHorario[]).map((m) => (
                  <button
                    key={m}
                    type='button'
                    onClick={() => {
                      if (m === modo) return;
                      if (m === "fixos") campo("horarios", horariosFinais);
                      else if (form.horarios[0]) setPrimeiroHorario([...form.horarios].sort()[0]);
                      setModo(m);
                    }}
                    className={`rounded-xl py-2 text-xs font-black uppercase tracking-wider ${
                      modo === m ? "bg-brand-blue text-brand-navy" : "bg-gray-100 text-gray-500"
                    }`}
                  >
                    {m === "fixos" ? "Horários fixos" : "A cada X horas"}
                  </button>
                ))}
              </div>

              {modo === "fixos" ? (
                <div className='space-y-2'>
                  {form.horarios.map((h, i) => (
                    <div key={i} className='flex items-center gap-2'>
                      <input
                        type='time'
                        value={h}
                        onChange={(e) => mudarHorario(i, e.target.value)}
                        aria-label={`Horário ${i + 1}`}
                        className={caixaCampo}
                      />
                      {form.horarios.length > 1 && (
                        <button
                          type='button'
                          onClick={() => removerHorario(i)}
                          aria-label={`Remover horário ${i + 1}`}
                          className='w-11 h-11 shrink-0 rounded-xl bg-gray-100 text-gray-500 flex items-center justify-center'
                        >
                          <X size={18} />
                        </button>
                      )}
                    </div>
                  ))}
                  {form.horarios.length < 12 && (
                    <button
                      type='button'
                      onClick={adicionarHorario}
                      className='flex items-center gap-1 text-xs font-black uppercase tracking-wider text-brand-blue-dark'
                    >
                      <Plus size={16} /> Adicionar horário
                    </button>
                  )}
                </div>
              ) : (
                <div className='space-y-3'>
                  <div className='grid grid-cols-2 gap-3'>
                    <div className='flex flex-col gap-1'>
                      <label className='text-xs font-medium text-gray-500' htmlFor='primeiro'>
                        Primeira dose
                      </label>
                      <input
                        id='primeiro'
                        type='time'
                        value={primeiroHorario}
                        onChange={(e) => setPrimeiroHorario(e.target.value)}
                        className={caixaCampo}
                      />
                    </div>
                    <div className='flex flex-col gap-1'>
                      <label className='text-xs font-medium text-gray-500' htmlFor='intervalo'>
                        Intervalo
                      </label>
                      <select
                        id='intervalo'
                        value={intervalo}
                        onChange={(e) => setIntervalo(Number(e.target.value))}
                        className={caixaCampo}
                      >
                        {INTERVALOS.map((n) => (
                          <option key={n} value={n}>
                            {n === 24 ? "1x ao dia" : `A cada ${n} h`}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className='flex flex-wrap gap-2'>
                    {horariosFinais.map((h) => (
                      <span
                        key={h}
                        className='rounded-full bg-brand-blue/15 px-3 py-1 text-xs font-black text-brand-navy'
                      >
                        {h}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {erros.horarios && <span className='text-xs text-brand-danger'>{erros.horarios}</span>}
            </div>

            <div className='space-y-3'>
              <span className={rotuloCampo}>Dias</span>
              <div className='grid grid-cols-2 gap-2'>
                {[false, true].map((esp) => (
                  <button
                    key={String(esp)}
                    type='button'
                    onClick={() => {
                      setDiasEspecificos(esp);
                      if (!esp) campo("dias_semana", []);
                    }}
                    className={`rounded-xl py-2 text-xs font-black uppercase tracking-wider ${
                      diasEspecificos === esp ? "bg-brand-blue text-brand-navy" : "bg-gray-100 text-gray-500"
                    }`}
                  >
                    {esp ? "Dias específicos" : "Todos os dias"}
                  </button>
                ))}
              </div>
              {diasEspecificos && (
                <div className='flex flex-wrap gap-2'>
                  {DIAS_SEMANA.map((nome, d) => (
                    <button
                      key={nome}
                      type='button'
                      onClick={() => alternarDia(d)}
                      aria-pressed={form.dias_semana.includes(d)}
                      className={`w-11 h-11 rounded-full text-xs font-black ${
                        form.dias_semana.includes(d)
                          ? "bg-brand-navy text-brand-blue"
                          : "bg-gray-100 text-gray-500"
                      }`}
                    >
                      {nome}
                    </button>
                  ))}
                </div>
              )}
              {erros.dias_semana && (
                <span className='text-xs text-brand-danger'>{erros.dias_semana}</span>
              )}
            </div>

            <div className='grid grid-cols-2 gap-3'>
              <Input
                label='Início'
                type='date'
                value={form.data_inicio}
                onChange={(e) => campo("data_inicio", e.target.value)}
              />
              <Input
                label='Término'
                type='date'
                value={form.data_fim ?? ""}
                min={form.data_inicio}
                onChange={(e) => campo("data_fim", e.target.value || null)}
                error={erros.data_fim}
              />
            </div>
            <p className='text-xs text-gray-500 -mt-2'>Deixe o término vazio para uso contínuo.</p>

            <div className='flex flex-col gap-1'>
              <label className={rotuloCampo} htmlFor='obs'>
                Observações
              </label>
              <textarea
                id='obs'
                value={form.observacoes}
                maxLength={500}
                rows={3}
                onChange={(e) => campo("observacoes", e.target.value)}
                placeholder='Ex.: tomar depois do café'
                className={`${caixaCampo} resize-none`}
              />
            </div>

            {medId && (
              <label className='flex items-center justify-between gap-3 rounded-2xl bg-gray-50 p-3'>
                <span className='text-sm font-bold text-brand-navy'>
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
          </section>

          <div className='pt-2'>
            <Button onClick={salvar} isLoading={salvando} disabled={lendo || excluindo}>
              Salvar
            </Button>

            {medId &&
              (confirmarExclusao ? (
                <div className='bg-white rounded-3xl p-4 border border-brand-danger/30 space-y-3 mt-3'>
                  <p className='text-sm font-medium text-gray-700'>
                    Excluir este remédio e todo o histórico de doses marcadas?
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
