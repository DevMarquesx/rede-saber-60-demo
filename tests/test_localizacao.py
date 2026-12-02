from io import BytesIO
import unittest
from unittest.mock import patch
from urllib.error import URLError
from urllib.parse import parse_qs, urlsplit

from api.saber60.localizacao import Localizador
from api.saber60.plataforma import Regra


def ponto(**alteracoes):
    return {"lat": "-1.4474", "lon": "-48.4874", "category": "highway",
            "display_name": "Avenida de Teste, Belém, Pará, Brasil",
            "address": {"country_code": "br", "ISO3166-2-lvl4": "BR-PA", "city": "Belém",
                        "road": "Avenida de Teste", **alteracoes}}


class Localizacao(unittest.TestCase):
    def setUp(self):
        self.local = Localizador()

    def erro(self, status, metodo, dados):
        with self.assertRaises(Regra) as resultado:
            metodo(dados)
        self.assertEqual(resultado.exception.status, status)

    def test_cep_valido_inexistente_generico_e_formato(self):
        with patch.object(self.local, "consultar") as consulta:
            for valor in (None, 66053000, "123", "12345A78", "../arquivo", "123456789"):
                self.erro(422, self.local.cep, {"cep": valor})
            consulta.assert_not_called()
            consulta.return_value = {"erro": "true"}
            self.erro(404, self.local.cep, {"cep": "99999999"})
            consulta.return_value = {"localidade": "Belém", "uf": "PA", "logradouro": "Avenida de Teste"}
            self.assertEqual(self.local.cep({"cep": "66053-000"})["rua"], "Avenida de Teste")
            consulta.assert_called_with("https://viacep.com.br/ws/66053000/json/")
            consulta.return_value = {"localidade": "Belém", "uf": "PA"}
            self.assertEqual(self.local.cep({"cep": "66053000"})["rua"], "")

    def test_busca_por_rua_sem_cep_e_precisao_do_numero(self):
        dados = {"rua": "Avenida de Teste", "numero": "120", "cidade": "Belem", "uf": "PA"}
        with patch.object(self.local, "consultar", return_value=[ponto(house_number="120")]) as consulta:
            local, = self.local.endereco(dados)["locais"]
            self.assertFalse(local["aproximada"])
            self.assertEqual(local["latitude"], -1.4474)
            query = parse_qs(urlsplit(consulta.call_args.args[0]).query)
            self.assertEqual(query["street"], ["120 Avenida de Teste"])
            self.assertNotIn("postalcode", query)
            consulta.side_effect = [[], [ponto()]]
            self.assertTrue(self.local.endereco(dados)["locais"][0]["aproximada"])
            query = parse_qs(urlsplit(consulta.call_args.args[0]).query)
            self.assertEqual(query["street"], ["Avenida de Teste"])

    def test_rejeita_cidade_estado_pais_incorretos_e_coordenadas_invalidas(self):
        dados = {"rua": "Avenida de Teste", "cidade": "Belém", "uf": "PA"}
        itens = [ponto(city="Belém do Brejo do Cruz"), ponto(**{"ISO3166-2-lvl4": "BR-PB"}),
                 ponto(country_code="pt"), {**ponto(), "lat": "nan"}, {**ponto(), "lon": "999"}]
        with patch.object(self.local, "consultar", return_value=itens):
            self.erro(404, self.local.endereco, dados)
        with patch.object(self.local, "consultar") as consulta:
            self.erro(422, self.local.endereco, {**dados, "rua": []})
            self.erro(422, self.local.endereco, {**dados, "numero": "1" * 16})
            consulta.assert_not_called()

    def test_cache_identificacao_limite_global_e_falha_remota(self):
        with patch("api.saber60.localizacao.urlopen", side_effect=lambda *a, **k: BytesIO(b"[]")) as abrir, \
                patch("api.saber60.localizacao.monotonic", return_value=100), \
                patch("api.saber60.localizacao.sleep") as dormir:
            self.local.consultar("https://example.test/a", mapa=True)
            self.local.consultar("https://example.test/a", mapa=True)
            self.local.consultar("https://example.test/b", mapa=True)
            self.assertEqual(abrir.call_count, 2)
            self.assertGreater(dormir.call_args.args[0], 1)
            self.assertIn("RedeSaber60", abrir.call_args.args[0].get_header("User-agent"))
            self.assertEqual(abrir.call_args.kwargs["timeout"], 7)
        with self.local.lock:
            with self.assertRaises(Regra) as resultado:
                self.local.consultar("https://example.test/c")
            self.assertEqual(resultado.exception.status, 429)
        for falha in (URLError("timeout"), TimeoutError()):
            with patch("api.saber60.localizacao.urlopen", side_effect=falha):
                with self.assertRaises(Regra) as resultado:
                    self.local.consultar("https://example.test/c")
                self.assertEqual(resultado.exception.status, 503)
