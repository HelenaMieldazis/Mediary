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

    brutos = dados.get("horarios")
    if not isinstance(brutos, list) or not brutos:
        return None, "Escolha pelo menos um horário."
    horarios = []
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
    if dados.get("data_fim") not in (None, ""):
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
    }, None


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


def agenda_do_dia(medicamentos, dia, tomadas):
    """Doses do dia em ordem de horário.

    medicamentos: dicts já convertidos (horarios/dias_semana em lista, datas em date).
    tomadas: {(medicamento_id, 'HH:MM'): 'tomado'|'pulado'} registradas nesse dia.
    """
    doses = []
    for med in medicamentos:
        if not vale_no_dia(med, dia):
            continue
        for horario in med["horarios"]:
            doses.append({
                "medicamento_id": med["id"],
                "nome": med["nome"],
                "dose": med["dose"],
                "concentracao": med.get("concentracao"),
                "forma": med.get("forma"),
                "tem_foto": bool(med.get("tem_foto")),
                "horario": horario,
                "status": tomadas.get((med["id"], horario)),
            })
    doses.sort(key=lambda d: (d["horario"], d["nome"].lower()))
    return doses
