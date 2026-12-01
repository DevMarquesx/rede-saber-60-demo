from datetime import timedelta
from http.client import HTTPConnection
import json
from threading import Thread
import unittest

from api.saber60.online import ServidorOnline
from api.saber60.plataforma import CPF_DEMO, hoje


class FluxoAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.servidor = ServidorOnline(("127.0.0.1", 0))
        cls.thread = Thread(target=cls.servidor.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.servidor.shutdown()
        cls.servidor.server_close()
        cls.thread.join()

    def requisicao(self, rota, dados=None, token=None, status=200):
        conexao = HTTPConnection("127.0.0.1", self.servidor.server_port, timeout=10)
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        try:
            conexao.request("GET" if dados is None else "POST", rota,
                            None if dados is None else json.dumps(dados), headers)
            resposta = conexao.getresponse()
            corpo = json.loads(resposta.read())
            self.assertEqual(resposta.status, status, corpo)
            return corpo
        finally:
            conexao.close()

    def login(self, papel, token=None):
        return self.requisicao("/api/login", {"papel": papel}, token)["token"]

    def test_fluxo_completo_e_isolamento(self):
        municipio = "1501402"
        escolas = [e for e in self.servidor.escolas if e["CO_MUNICIPIO"] == municipio
                   and e["precisao"] == "exata_osm"]
        preferida, outra = escolas[:2]
        escola_id = preferida["CO_ENTIDADE"]
        dados_cadastro = {"cpf": CPF_DEMO, "temas": ["Leitura"], "turnos": ["Tarde"],
                          "municipio": municipio, "distancia": 10}
        familiar = self.login("familiar")
        idoso = self.login("idoso", familiar)
        self.requisicao("/api/cadastro", dados_cadastro, idoso, 422)
        perfil_id = self.requisicao("/api/cadastro", dados_cadastro, familiar)["id"]
        perfil = {"perfil_id": perfil_id}
        self.requisicao("/api/consultar", perfil, self.login("idoso"), 404)
        self.requisicao("/api/consultar", perfil, familiar, 403)
        self.requisicao("/api/confirmar", perfil, idoso, 422)
        self.requisicao("/api/confirmar", {**perfil, "aceite": False}, idoso, 422)
        self.requisicao("/api/preferencia_escola", {**perfil, "escola_id": escola_id}, idoso, 403)
        self.requisicao("/api/confirmar", {**perfil, "aceite": True}, idoso)
        self.assertTrue(self.requisicao("/api/consultar", perfil, familiar)["vinculo_ativo"])

        escolha = {**perfil, "escola_id": escola_id, "latitude": float(preferida["lat"]) + .01,
                   "longitude": float(preferida["lon"]), "distancia_km": 0}
        self.requisicao("/api/preferencia_escola", {**escolha, "latitude": 0, "longitude": 0}, idoso, 422)
        resultado = self.requisicao("/api/preferencia_escola", escolha, idoso)
        self.assertGreater(resultado["distancia_km"], 1)
        self.assertLess(resultado["distancia_km"], 2)
        self.assertNotIn("latitude", resultado)
        self.assertNotIn("longitude", resultado)

        escola = self.login("escola", familiar)
        coordenacao = self.login("coordenacao", familiar)
        triagem = self.login("triagem", familiar)
        responsavel = self.login("responsavel", familiar)
        demanda = {"municipio": municipio, "tema": "Leitura", "turno": "Tarde"}
        pedido = {"pedido_id": self.requisicao("/api/publicar", {**demanda, "escola_id": escola_id}, escola)["id"]}
        outro = {"pedido_id": self.requisicao("/api/publicar", {**demanda, "escola_id": outra["CO_ENTIDADE"]}, escola)["id"]}
        self.assertEqual(self.requisicao("/api/sugerir", pedido, escola), [])
        self.requisicao("/api/certidao", {**perfil, "status": "aprovada"}, triagem)
        self.assertEqual(self.requisicao("/api/sugerir", outro, escola), [])
        sugestao, = self.requisicao("/api/sugerir", pedido, escola)
        self.assertAlmostEqual(sugestao["distancia_estimada_km"], resultado["distancia_km"], places=3)
        par = {"par_id": sugestao["id"]}
        self.requisicao("/api/aprovar", {**par, "aprovado": True}, coordenacao)
        agendamento = {**par, "local": "Escola", "dia": (hoje() + timedelta(days=1)).isoformat(),
                       "horario": "14:30", "supervisor": True}
        self.requisicao("/api/agendar", agendamento, coordenacao, 403)
        self.requisicao("/api/autorizar", {**pedido, "ativo": True}, responsavel)
        encontro = self.requisicao("/api/agendar", agendamento, coordenacao)
        self.assertEqual(encontro["escola"], preferida["NO_ENTIDADE"])
        self.assertEqual(encontro["dia"], agendamento["dia"])
        self.assertEqual(encontro["horario"], "14:30")
        self.requisicao("/api/agendar", agendamento, coordenacao, 409)
        self.requisicao("/api/presenca", {"encontro": encontro["id"], "presente": True}, escola, 409)

        self.requisicao("/api/saude", {**perfil, "ativo": True}, idoso)
        self.requisicao("/api/retirar", perfil, idoso)
        self.requisicao("/api/saude", {**perfil, "ativo": True}, idoso, 403)
        self.requisicao("/api/confirmar", {**perfil, "aceite": True}, idoso, 409)
        self.requisicao("/api/reativar", {**perfil, "aceite": True}, idoso)
        self.requisicao("/api/consultar", perfil, familiar, 403)

    def test_base_publica_contem_450_municipios_com_60_mais(self):
        municipios = self.requisicao("/api/municipios")
        self.assertEqual(len(municipios), 450)
        for m in municipios:
            self.assertLessEqual(m["populacao_65_mais"], m["populacao_60_mais"])
            self.assertAlmostEqual(m["pct_60_mais"], m["populacao_60_mais"] / m["populacao_total"] * 100, places=2)
