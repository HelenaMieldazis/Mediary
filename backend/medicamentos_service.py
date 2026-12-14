"""
Agenda de remédios do Mediary: validação dos dados e montagem da agenda do dia.

Este módulo não importa Flask nem acessa o banco, para ser testável sozinho.
Quem decide dose e horários é a pessoa (pela receita); o app só organiza.
"""
import re
from datetime import date, datetime

FORMAS = {
    "COMPRIMIDO": "Comprimido", "CAPSULA": "Cápsula", "GOTAS": "Gotas",
    "XAROPE": "Xarope", "SOLUCAO": "Solução", "SUSPENSAO": "Suspensão",
    "POMADA": "Pomada", "CREME": "Creme", "SPRAY": "Spray", "INJECAO": "Injeção",
    "ADESIVO": "Adesivo", "OUTRO": "Outro",
}
STATUS_TOMADA = ("tomado", "pulado")

# "agendado": tratamento com horários (contínuo ou por alguns dias).
# "dose_unica": a pessoa registra, a partir da caixa, um remédio que tomou uma vez
# (ex.: um analgésico para dor de cabeça). Vai para o histórico e não vira lista.
USOS = ("agendado", "dose_unica")
# Nome usado numa versão anterior; o banco é convertido no init_db.
_USO_ANTIGO = {"quando_precisar": "dose_unica"}
# Cores para a pessoa diferenciar os remédios na agenda e no calendário.
CORES = ("azul", "verde", "roxo", "rosa", "laranja", "amarelo", "vermelho", "cinza")

MAX_HORARIOS = 12
_RE_HORA = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
_RE_CONTROLE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def texto(v, limite):
    """Texto limpo: sem caracteres de controle, espaços colapsados, tamanho limitado."""
    if not isinstance(v, str):
        return ""
    v = _RE_CONTROLE.sub("", v)
    return re.sub(r"\s+", " ", v).strip()[:limite]


def hora_valida(v):
    """'8:05' ou '08:05' -> '08:05'; inválido -> None."""
    if not isinstance(v, str):
        return None
    v = v.strip()
    if re.match(r"^\d:\d\d$", v):
        v = "0" + v
    return v if _RE_HORA.match(v) else None


def data_valida(v):
    if isinstance(v, date) and not isinstance(v, datetime):
        return v
    try:
        return datetime.strptime(str(v).strip(), "%Y-%m-%d").date()
    except ValueError:
        return None


def codigo_barras_valido(codigo):
    """EAN-8, UPC-A (12), EAN-13 ou GTIN-14 com o dígito verificador correto."""
    if not isinstance(codigo, str) or not codigo.isdigit() or len(codigo) not in (8, 12, 13, 14):
        return False
    digitos = [int(c) for c in codigo]
    corpo, verificador = digitos[:-1], digitos[-1]
    # Da direita para a esquerda (sem o verificador): pesos 3, 1, 3, 1...
    soma = sum(d * (3 if i % 2 == 0 else 1) for i, d in enumerate(reversed(corpo)))
    return (10 - soma % 10) % 10 == verificador


def limpar_codigo_barras(v):
    """Só dígitos; aceita espaços/hífens digitados. '' se vazio."""
    return re.sub(r"[\s\-.]", "", v) if isinstance(v, str) else ""


def validar_medicamento(dados, hoje=None):
    """Valida o corpo de POST/PUT /api/medicamentos.

    Retorna (medicamento_limpo, None) ou (None, mensagem_de_erro_em_portugues).
    """
    if not isinstance(dados, dict):
        return None, "Dados inválidos."
    hoje = hoje or date.today()

    nome = texto(dados.get("nome"), 120)
    if not nome:
        return None, "Informe o nome do remédio."
    dose = texto(dados.get("dose"), 60)
    if not dose:
        return None, "Informe a dose (por exemplo: 1 comprimido, 20 gotas)."

    forma = texto(dados.get("forma"), 20).upper()
    if forma and forma not in FORMAS:
        return None, "Forma do remédio inválida."

    uso = dados.get("uso") or "agendado"
    uso = _USO_ANTIGO.get(uso, uso)
    if uso not in USOS:
        return None, "Tipo de uso inválido."
    cor = dados.get("cor") or None
    if cor is not None and cor not in CORES:
        return None, "Cor inválida."

    horarios, dias = [], []
    if uso == "agendado":
        brutos = dados.get("horarios")
        if not isinstance(brutos, list) or not brutos:
            return None, "Escolha pelo menos um horário."
        for h in brutos:
            valido = hora_valida(h)
            if not valido:
                return None, "Horário inválido. Use o formato HH:MM."
            horarios.append(valido)
        horarios = sorted(set(horarios))
        if len(horarios) > MAX_HORARIOS:
            return None, f"Use no máximo {MAX_HORARIOS} horários por dia."

        dias = dados.get("dias_semana") or []
        if not isinstance(dias, list) or any(not isinstance(d, int) or isinstance(d, bool)
                                             or d < 0 or d > 6 for d in dias):
            return None, "Dias da semana inválidos."
        dias = sorted(set(dias))
        if len(dias) == 7:
            dias = []  # todos os dias

    if dados.get("data_inicio") in (None, ""):
        inicio = hoje
    else:
        inicio = data_valida(dados.get("data_inicio"))
        if not inicio:
            return None, "Data de início inválida."
    fim = None
    if uso == "agendado" and dados.get("data_fim") not in (None, ""):
        fim = data_valida(dados.get("data_fim"))
        if not fim:
            return None, "Data de término inválida."
        if fim < inicio:
            return None, "A data de término não pode ser antes do início."

    codigo = limpar_codigo_barras(dados.get("codigo_barras"))
    if codigo and not codigo_barras_valido(codigo):
        return None, "Código de barras inválido. Confira os números abaixo das barras."

    return {
        "nome": nome,
        "principio_ativo": texto(dados.get("principio_ativo"), 160) or None,
        "indicacao": texto(dados.get("indicacao"), 160) or None,
        "concentracao": texto(dados.get("concentracao"), 60) or None,
        "forma": forma or None,
        "dose": dose,
        "horarios": horarios,
        "dias_semana": dias,
        "data_inicio": inicio,
        "data_fim": fim,
        "observacoes": texto(dados.get("observacoes"), 500) or None,
        "codigo_barras": codigo or None,
        "ativo": dados.get("ativo") is not False,
        "uso": uso,
        "cor": cor,
    }, None


def validar_quando_tomou(valor, hoje):
    """{'data': 'AAAA-MM-DD', 'horario': 'HH:MM'} da dose única.

    Retorna ((dia, horario), None) ou (None, mensagem). Aceita até 1 ano para trás e
    1 dia à frente (margem para o fuso do celular)."""
    if not isinstance(valor, dict):
        return None, "Informe quando você tomou o remédio."
    dia = data_valida(valor.get("data")) if valor.get("data") else None
    horario = hora_valida(valor.get("horario"))
    if not dia or not horario:
        return None, "Informe o dia e o horário em que você tomou."
    if (dia - hoje).days > 1 or (hoje - dia).days > 366:
        return None, "Só dá para registrar doses de hoje ou de dias anteriores."
    return (dia, horario), None


# ── Conversão para o banco (listas viram texto "08:00,20:00" / "0,2,4") ──────

def horarios_para_banco(horarios):
    return ",".join(horarios)


def horarios_do_banco(valor):
    return [h for h in (valor or "").split(",") if hora_valida(h)]


def dias_para_banco(dias):
    return ",".join(str(d) for d in dias)


def dias_do_banco(valor):
    return [int(d) for d in (valor or "").split(",") if d.isdigit() and int(d) <= 6]


def vale_no_dia(med, dia):
    """O remédio tem dose marcada nesse dia? (ativo, dentro do período e no dia da semana)."""
    if not med.get("ativo"):
        return False
    if dia < med["data_inicio"]:
        return False
    if med.get("data_fim") and dia > med["data_fim"]:
        return False
    dias = med.get("dias_semana") or []
    return not dias or dia.weekday() in dias


def _tomada(valor):
    """Aceita 'tomado' ou {'status': ..., 'observacao': ...}."""
    if isinstance(valor, dict):
        return valor.get("status"), valor.get("observacao")
    return valor, None


def _dose(med, horario, status, observacao, avulsa):
    return {
        "medicamento_id": med["id"],
        "nome": med["nome"],
        "dose": med["dose"],
        "concentracao": med.get("concentracao"),
        "forma": med.get("forma"),
        "cor": med.get("cor"),
        "uso": med.get("uso") or "agendado",
        "tem_foto": bool(med.get("tem_foto")),
        "horario": horario,
        "status": status,
        "observacao": observacao,
        "avulsa": avulsa,
    }


def dose_agendada(med, dia, horario):
    """Esse horário é uma dose prevista do remédio nesse dia?"""
    return (med.get("uso") or "agendado") == "agendado" and horario in med["horarios"] \
        and vale_no_dia(med, dia)


def agenda_do_dia(medicamentos, dia, tomadas):
    """Doses do dia em ordem de horário.

    medicamentos: dicts já convertidos (horarios/dias_semana em lista, datas em date).
    tomadas: {(medicamento_id, 'HH:MM'): 'tomado'|'pulado' ou {'status', 'observacao'}}
             registradas nesse dia.
    As doses previstas aparecem mesmo sem marcação. As registradas fora da agenda
    (dose única ou dose extra de um tratamento) aparecem como avulsas.
    """
    doses, previstas = [], set()
    por_id = {m["id"]: m for m in medicamentos}
    for med in medicamentos:
        if (med.get("uso") or "agendado") != "agendado" or not vale_no_dia(med, dia):
            continue
        for horario in med["horarios"]:
            previstas.add((med["id"], horario))
            status, obs = _tomada(tomadas.get((med["id"], horario)))
            doses.append(_dose(med, horario, status, obs, False))
    for (med_id, horario), valor in tomadas.items():
        if (med_id, horario) in previstas or med_id not in por_id:
            continue
        status, obs = _tomada(valor)
        doses.append(_dose(por_id[med_id], horario, status, obs, True))
    doses.sort(key=lambda d: (d["horario"], d["nome"].lower()))
    return doses
