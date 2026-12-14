"""Testes da agenda de remédios (validação e agenda do dia) e da leitura da caixa pela IA.
Não dependem de banco nem de chave de API.
Rodar (dentro de backend/):  python -m unittest discover -s tests -t . -v
"""
import unittest
from datetime import date
from unittest import mock

import ia_service as ia
import medicamentos_service as meds

HOJE = date(2026, 12, 14)  # segunda-feira


def valido(**extra):
    base = {"nome": "Losartana", "dose": "1 comprimido", "horarios": ["08:00"]}
    base.update(extra)
    return base


class CodigoDeBarras(unittest.TestCase):
    def test_ean13_valido_e_invalido(self):
        self.assertTrue(meds.codigo_barras_valido("7891234567895"))
        self.assertFalse(meds.codigo_barras_valido("7891234567890"))   # dígito verificador errado
        self.assertTrue(meds.codigo_barras_valido("4006381333931"))    # EAN-13 de exemplo
        self.assertTrue(meds.codigo_barras_valido("96385074"))         # EAN-8
        self.assertTrue(meds.codigo_barras_valido("036000291452"))     # UPC-A

    def test_formatos_recusados(self):
        for c in ("", "123", "78912345678A5", "789123456789512", None, 7891234567895):
            self.assertFalse(meds.codigo_barras_valido(c), c)

    def test_limpa_espacos_digitados(self):
        self.assertEqual(meds.limpar_codigo_barras(" 789 1234-567895 "), "7891234567895")


class ValidarMedicamento(unittest.TestCase):
    def test_minimo_valido_usa_hoje_e_todos_os_dias(self):
        m, erro = meds.validar_medicamento(valido(), hoje=HOJE)
        self.assertIsNone(erro)
        self.assertEqual((m["data_inicio"], m["data_fim"], m["dias_semana"], m["ativo"]),
                         (HOJE, None, [], True))
        self.assertIsNone(m["principio_ativo"])

    def test_campos_obrigatorios(self):
        self.assertIn("nome", meds.validar_medicamento(valido(nome="  "), HOJE)[1])
        self.assertIn("dose", meds.validar_medicamento(valido(dose=""), HOJE)[1])
        self.assertIn("horário", meds.validar_medicamento(valido(horarios=[]), HOJE)[1])
        self.assertIsNotNone(meds.validar_medicamento("não é dict", HOJE)[1])

    def test_horarios_normalizados_ordenados_e_sem_repeticao(self):
        m, _ = meds.validar_medicamento(valido(horarios=["20:00", "8:00", "08:00"]), HOJE)
        self.assertEqual(m["horarios"], ["08:00", "20:00"])

    def test_horario_invalido(self):
        for h in ("24:00", "8h", "", None, "12:60"):
            self.assertIsNotNone(meds.validar_medicamento(valido(horarios=[h]), HOJE)[1], h)

    def test_limite_de_horarios(self):
        muitos = [f"{h:02d}:00" for h in range(13)]
        self.assertIsNotNone(meds.validar_medicamento(valido(horarios=muitos), HOJE)[1])

    def test_dias_da_semana(self):
        m, _ = meds.validar_medicamento(valido(dias_semana=[4, 0, 0, 2]), HOJE)
        self.assertEqual(m["dias_semana"], [0, 2, 4])
        m, _ = meds.validar_medicamento(valido(dias_semana=list(range(7))), HOJE)
        self.assertEqual(m["dias_semana"], [])  # os 7 dias = todos
        for ruim in ([7], [-1], ["1"], [True], "0,1"):
            self.assertIsNotNone(meds.validar_medicamento(valido(dias_semana=ruim), HOJE)[1], ruim)

    def test_periodo(self):
        m, _ = meds.validar_medicamento(valido(data_inicio="2026-12-01", data_fim="2026-12-10"), HOJE)
        self.assertEqual((m["data_inicio"], m["data_fim"]), (date(2026, 12, 1), date(2026, 12, 10)))
        self.assertIsNotNone(meds.validar_medicamento(
            valido(data_inicio="2026-12-10", data_fim="2026-12-01"), HOJE)[1])
        self.assertIsNotNone(meds.validar_medicamento(valido(data_inicio="10/12/2026"), HOJE)[1])

    def test_forma_e_codigo(self):
        m, _ = meds.validar_medicamento(valido(forma="capsula", codigo_barras="7891234567895"), HOJE)
        self.assertEqual((m["forma"], m["codigo_barras"]), ("CAPSULA", "7891234567895"))
        self.assertIsNotNone(meds.validar_medicamento(valido(forma="BALA"), HOJE)[1])
        self.assertIn("barras", meds.validar_medicamento(valido(codigo_barras="7891234567890"), HOJE)[1])

    def test_textos_limpos_e_limitados(self):
        m, _ = meds.validar_medicamento(valido(nome="Dipi\x00rona   500", observacoes="x" * 900), HOJE)
        self.assertEqual(m["nome"], "Dipirona 500")
        self.assertEqual(len(m["observacoes"]), 500)

    def test_pausar(self):
        m, _ = meds.validar_medicamento(valido(ativo=False), HOJE)
        self.assertFalse(m["ativo"])


class Agenda(unittest.TestCase):
    def med(self, **extra):
        base = {"id": 1, "nome": "Losartana", "dose": "1 comprimido", "horarios": ["08:00", "20:00"],
                "dias_semana": [], "data_inicio": date(2026, 12, 1), "data_fim": None, "ativo": True}
        base.update(extra)
        return base

    def test_banco_ida_e_volta(self):
        self.assertEqual(meds.horarios_do_banco(meds.horarios_para_banco(["08:00", "20:00"])),
                         ["08:00", "20:00"])
        self.assertEqual(meds.dias_do_banco(meds.dias_para_banco([0, 6])), [0, 6])
        self.assertEqual(meds.dias_do_banco(""), [])

    def test_vale_no_dia(self):
        self.assertTrue(meds.vale_no_dia(self.med(), HOJE))
        self.assertFalse(meds.vale_no_dia(self.med(ativo=False), HOJE))
        self.assertFalse(meds.vale_no_dia(self.med(data_inicio=date(2026, 12, 15)), HOJE))
        self.assertFalse(meds.vale_no_dia(self.med(data_fim=date(2026, 12, 13)), HOJE))
        self.assertTrue(meds.vale_no_dia(self.med(data_fim=HOJE), HOJE))
        self.assertTrue(meds.vale_no_dia(self.med(dias_semana=[0]), HOJE))       # segunda
        self.assertFalse(meds.vale_no_dia(self.med(dias_semana=[1, 2]), HOJE))

    def test_agenda_ordenada_com_status(self):
        a = self.med()
        b = self.med(id=2, nome="Vitamina D", horarios=["12:00"])
        c = self.med(id=3, nome="Pausado", ativo=False)
        doses = meds.agenda_do_dia([a, b, c], HOJE, {(1, "08:00"): "tomado"})
        self.assertEqual([(d["nome"], d["horario"], d["status"]) for d in doses],
                         [("Losartana", "08:00", "tomado"), ("Vitamina D", "12:00", None),
                          ("Losartana", "20:00", None)])

    def test_dose_unica_e_doses_avulsas(self):
        agendado = self.med()
        sos = self.med(id=2, nome="Dipirona", horarios=[], uso="dose_unica", cor="laranja")
        pausado_sos = self.med(id=3, nome="Antialérgico", horarios=[], uso="dose_unica",
                               ativo=False)
        tomadas = {
            (2, "14:30"): {"status": "tomado", "observacao": "Dor de cabeça"},
            (1, "15:00"): "tomado",            # dose extra fora do horário
            (3, "09:00"): "tomado",            # pausado depois, mas a dose existiu
            (1, "08:00"): {"status": "pulado", "observacao": None},
            (99, "10:00"): "tomado",           # de remédio que não é da lista: ignorado
        }
        doses = meds.agenda_do_dia([agendado, sos, pausado_sos], HOJE, tomadas)
        self.assertEqual([(d["nome"], d["horario"], d["status"], d["avulsa"]) for d in doses], [
            ("Losartana", "08:00", "pulado", False),
            ("Antialérgico", "09:00", "tomado", True),
            ("Dipirona", "14:30", "tomado", True),
            ("Losartana", "15:00", "tomado", True),
            ("Losartana", "20:00", None, False),
        ])
        dipirona = doses[2]
        self.assertEqual((dipirona["observacao"], dipirona["cor"], dipirona["uso"]),
                         ("Dor de cabeça", "laranja", "dose_unica"))
        self.assertTrue(meds.dose_agendada(agendado, HOJE, "20:00"))
        self.assertFalse(meds.dose_agendada(agendado, HOJE, "15:00"))
        self.assertFalse(meds.dose_agendada(sos, HOJE, "14:30"))


class DoseUnica(unittest.TestCase):
    def test_sem_horarios_e_sem_termino(self):
        m, erro = meds.validar_medicamento({"nome": "Dipirona", "dose": "1 comprimido",
                                            "uso": "dose_unica", "horarios": ["08:00"],
                                            "dias_semana": [1], "data_fim": "2026-12-20"}, HOJE)
        self.assertIsNone(erro)
        self.assertEqual((m["uso"], m["horarios"], m["dias_semana"], m["data_fim"]),
                         ("dose_unica", [], [], None))

    def test_nome_antigo_vira_dose_unica_e_indicacao(self):
        m, erro = meds.validar_medicamento({"nome": "Dipirona", "dose": "1 comprimido",
                                            "uso": "quando_precisar",
                                            "indicacao": "Analgésico e antitérmico"}, HOJE)
        self.assertIsNone(erro)
        self.assertEqual((m["uso"], m["indicacao"]), ("dose_unica", "Analgésico e antitérmico"))

    def test_quando_tomou(self):
        ok, erro = meds.validar_quando_tomou({"data": "2026-12-14", "horario": "14:30"}, HOJE)
        self.assertEqual((ok, erro), ((HOJE, "14:30"), None))
        self.assertIsNotNone(meds.validar_quando_tomou({"data": "2026-12-14"}, HOJE)[1])
        self.assertIsNotNone(meds.validar_quando_tomou("agora", HOJE)[1])
        self.assertIsNotNone(meds.validar_quando_tomou({"data": "2026-12-20", "horario": "08:00"}, HOJE)[1])
        self.assertIsNotNone(meds.validar_quando_tomou({"data": "2025-01-01", "horario": "08:00"}, HOJE)[1])

    def test_uso_e_cor(self):
        base = {"nome": "X", "dose": "1", "horarios": ["08:00"]}
        m, _ = meds.validar_medicamento(base, HOJE)
        self.assertEqual((m["uso"], m["cor"]), ("agendado", None))
        m, _ = meds.validar_medicamento({**base, "cor": "verde"}, HOJE)
        self.assertEqual(m["cor"], "verde")
        self.assertIsNotNone(meds.validar_medicamento({**base, "cor": "#fff"}, HOJE)[1])
        self.assertIsNotNone(meds.validar_medicamento({**base, "uso": "sempre"}, HOJE)[1])
        # agendado continua exigindo horário
        self.assertIsNotNone(meds.validar_medicamento({**base, "horarios": []}, HOJE)[1])


class LerCaixa(unittest.TestCase):
    def saida(self, **extra):
        base = {"e_embalagem_de_remedio": True, "legivel": True, "nome": "Losartana Potássica",
                "principio_ativo": "losartana potássica", "concentracao": "50 mg",
                "forma": "COMPRIMIDO", "quantidade": "30 comprimidos", "codigo_barras": "7891234567895",
                "para_que_serve": "Controle da pressão arterial"}
        base.update(extra)
        return base

    def ler(self, saida):
        with mock.patch.object(ia, "_chamar_modelo", return_value=saida) as chamada:
            r = ia.ler_caixa_medicamento(b"\xff\xd8jpeg-falso")
        return r, chamada

    def test_leitura_ok_e_imagem_enviada(self):
        r, chamada = self.ler(self.saida())
        self.assertEqual(r["situacao"], "ok")
        self.assertEqual(r["rascunho"]["nome"], "Losartana Potássica")
        self.assertEqual(r["rascunho"]["codigo_barras"], "7891234567895")
        self.assertEqual(r["rascunho"]["para_que_serve"], "Controle da pressão arterial")
        modelo, _system, conteudo, schema = chamada.call_args.args[:4]
        self.assertEqual(modelo, "claude-haiku-5-5")
        self.assertEqual(conteudo[0]["type"], "image")
        self.assertEqual(conteudo[0]["source"]["media_type"], "image/jpeg")
        self.assertFalse(schema["additionalProperties"])
        # O schema não tem campo de dose nem de horário: a IA não pode sugerir.
        self.assertNotIn("dose", schema["properties"])
        self.assertNotIn("horarios", schema["properties"])

    def test_codigo_com_verificador_errado_e_descartado(self):
        r, _ = self.ler(self.saida(codigo_barras="7891234567890"))
        self.assertEqual(r["rascunho"]["codigo_barras"], "")
        r, _ = self.ler(self.saida(codigo_barras="789 1234 56789 5"))
        self.assertEqual(r["rascunho"]["codigo_barras"], "7891234567895")

    def test_forma_fora_da_lista_e_texto_limitado(self):
        r, _ = self.ler(self.saida(forma="BALA", nome="A" * 500))
        self.assertEqual(r["rascunho"]["forma"], "")
        self.assertEqual(len(r["rascunho"]["nome"]), 120)

    def test_nao_e_remedio_ou_ilegivel(self):
        r, _ = self.ler(self.saida(e_embalagem_de_remedio=False))
        self.assertEqual(r["situacao"], "nao_e_remedio")
        self.assertEqual(set(r["rascunho"].values()), {""})
        r, _ = self.ler(self.saida(legivel=False))
        self.assertEqual(r["situacao"], "ilegivel")
        r, _ = self.ler(self.saida(nome="  "))
        self.assertEqual(r["situacao"], "ilegivel")

    def test_modelo_configuravel(self):
        with mock.patch.dict("os.environ", {"IA_MODELO_CAIXA": "claude-sonnet-5-5"}):
            _, chamada = self.ler(self.saida())
        self.assertEqual(chamada.call_args.args[0], "claude-sonnet-5-5")


if __name__ == "__main__":
    unittest.main()
