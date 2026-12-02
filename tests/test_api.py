from datetime import timedelta
from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch

from api.saber60.online import ServidorOnline
from api.saber60.contas import RepositorioContas, chave_cpf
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
        dados_cadastro = {"cpf": CPF_DEMO, "nome": "Maria de Teste", "senha": "Senha de teste 60",
                          "temas": ["Leitura"], "turnos": ["Tarde"],
                          "municipio": municipio, "distancia": 10}
        familiar = self.login("familiar")
        self.requisicao("/api/login", {"papel": "idoso"}, familiar, 401)
        self.requisicao("/api/cadastro_idoso", dados_cadastro, status=422)
        perfil_id = self.requisicao("/api/cadastro", dados_cadastro, familiar)["id"]
        idoso = self.requisicao("/api/entrar", {"cpf": CPF_DEMO, "senha": dados_cadastro["senha"]})["token"]
        perfil = {"perfil_id": perfil_id}
        self.requisicao("/api/consultar", perfil, self.login("cras"), 404)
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

    def test_busca_endereco_requer_participacao_e_recalcula_distancia(self):
        dados = {"cep": "66053000"}
        self.requisicao("/api/cep", dados, status=401)
        familiar = self.login("familiar")
        self.requisicao("/api/cep", dados, familiar, 403)
        entrada = self.requisicao("/api/cadastro_idoso", {
            "cpf": "000.000.004-34", "senha": "Senha de teste CEP", "nome": "Pessoa Teste CEP",
            "temas": ["Leitura"], "turnos": ["Tarde"], "municipio": "1501402", "distancia": 10, "aceite": True})
        token, perfil = entrada["token"], {"perfil_id": entrada["perfil_id"]}
        with patch.object(self.servidor.localizador, "consultar") as consulta:
            consulta.return_value = {"localidade": "Belém", "uf": "PA", "logradouro": "Rua de Teste"}
            endereco = self.requisicao("/api/cep", dados, token)
            self.assertEqual(endereco["rua"], "Rua de Teste")
            escola = next(e for e in self.servidor.escolas if e["CO_MUNICIPIO"] == "1501402" and e["precisao"] == "exata_osm")
            consulta.return_value = [{"lat": float(escola["lat"]) + .01, "lon": float(escola["lon"]),
                                      "category": "highway", "display_name": "Rua de Teste, Belém, PA",
                                      "address": {"country_code": "br", "ISO3166-2-lvl4": "BR-PA", "city": "Belém"}}]
            local = self.requisicao("/api/localizar_endereco", {"rua": endereco["rua"], "cidade": "Belém", "uf": "PA"}, token)["locais"][0]
            escolha = self.requisicao("/api/preferencia_escola", {**perfil, "escola_id": escola["CO_ENTIDADE"],
                "latitude": local["latitude"], "longitude": local["longitude"], "origem_aproximada": local["aproximada"]}, token)
            self.assertTrue(escolha["localizacao_aproximada"])
            self.assertGreater(escolha["distancia_km"], 1)
            self.assertLess(escolha["distancia_km"], 2)
            self.assertNotIn("latitude", escolha)
            self.requisicao("/api/retirar", perfil, token)
            self.requisicao("/api/cep", dados, token, 403)

    def test_base_publica_contem_450_municipios_com_60_mais(self):
        municipios = self.requisicao("/api/municipios")
        self.assertEqual(len(municipios), 450)
        for m in municipios:
            self.assertLessEqual(m["populacao_65_mais"], m["populacao_60_mais"])
            self.assertAlmostEqual(m["pct_60_mais"], m["populacao_60_mais"] / m["populacao_total"] * 100, places=2)
            self.assertGreaterEqual(m["pct_fora_escola_6_a_14_2022"], 0)
            self.assertLessEqual(m["pct_fora_escola_6_a_14_2022"], 100)
        belem = next(m for m in municipios if m["codigo_municipio"] == "1501402")
        self.assertEqual(belem["pct_fora_escola_6_a_14_2022"], 1.92)

    def test_login_depois_de_reiniciar_o_servidor(self):
        cpf = "000.000.002-72"
        senha = "Senha fictícia do teste"
        segredo = b"chave local usada apenas nos testes"
        cadastro = {"cpf": cpf, "senha": senha, "nome": "  Ana  de Teste ", "temas": ["Leitura"],
                    "turnos": ["Tarde"], "municipio": "1501402", "distancia": 10, "aceite": True}
        with TemporaryDirectory() as pasta:
            caminho = Path(pasta) / "contas.sqlite3"
            self.servidor = ServidorOnline(("127.0.0.1", 0), RepositorioContas(caminho), segredo)
            thread = Thread(target=self.servidor.serve_forever, daemon=True)
            thread.start()
            try:
                entrada = self.requisicao("/api/cadastro_idoso", cadastro)
                perfil_id = entrada["perfil_id"]
                token = entrada["token"]
                escola = next(e for e in self.servidor.escolas if e["CO_MUNICIPIO"] == cadastro["municipio"]
                              and e["precisao"] == "exata_osm")
                escola_id = escola["CO_ENTIDADE"]
                self.requisicao("/api/preferencia_escola", {"perfil_id": perfil_id, "escola_id": escola_id,
                                 "latitude": float(escola["lat"]), "longitude": float(escola["lon"])}, token)
                self.requisicao("/api/cadastro_idoso", cadastro, status=409)
                conta = self.servidor.contas.buscar(chave_cpf(cpf, segredo))
                self.assertNotIn(senha, conta.credencial)
                self.assertNotIn(cpf, conta.estado)
                self.assertNotIn(senha, conta.estado)
                self.requisicao("/api/sair", {}, token)
                self.requisicao("/api/consultar", {"perfil_id": perfil_id}, token, 401)
            finally:
                self.servidor.shutdown()
                self.servidor.server_close()
                thread.join()

            self.servidor = ServidorOnline(("127.0.0.1", 0), RepositorioContas(caminho), segredo)
            thread = Thread(target=self.servidor.serve_forever, daemon=True)
            thread.start()
            try:
                self.requisicao("/api/entrar", {"cpf": cpf, "senha": "senha errada"}, status=401)
                login = self.requisicao("/api/entrar", {"cpf": cpf, "senha": senha})
                self.assertEqual(login["nome"], "Ana de Teste")
                self.assertEqual(login["perfil_id"], perfil_id)
                perfil = self.requisicao("/api/consultar", {"perfil_id": perfil_id}, login["token"])
                self.assertTrue(perfil["consentimento_programa"])
                self.assertEqual(perfil["escola_preferida"]["escola_id"], escola_id)
                self.assertNotIn("nome", perfil)
            finally:
                self.servidor.shutdown()
                self.servidor.server_close()
                thread.join()
