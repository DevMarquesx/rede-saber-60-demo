"""Consulta explícita de CEP e endereço, com cache e limite global por instância."""

from collections import OrderedDict
import json
from math import isfinite
import os
import re
from threading import Lock
from time import monotonic, sleep
import unicodedata
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .plataforma import Regra, exigir

UFS = {"AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG",
       "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"}
AGENTE = "RedeSaber60/1.3 (+https://github.com/DevMarquesx/rede-saber-60-demo)"


def normalizar(texto):
    if not isinstance(texto, str):
        return ""
    return "".join(c for c in unicodedata.normalize("NFD", texto.casefold())
                   if not unicodedata.combining(c)).strip()


class Localizador:
    def __init__(self):
        self.cache = OrderedDict()
        self.lock = Lock()
        self.proxima = 0
        self.url_mapa = os.environ.get("SABER60_GEOCODER_URL", "https://nominatim.openstreetmap.org/search")

    def consultar(self, url, mapa=False):
        # Não acumular filas de consultas, nem bloquear a autenticação ou o banco.
        exigir(self.lock.acquire(blocking=False), "Há uma busca em andamento. Aguarde e tente novamente.", 429)
        try:
            agora = monotonic()
            if url in self.cache:
                validade, dados = self.cache[url]
                if validade > agora:
                    self.cache.move_to_end(url)
                    return dados
                del self.cache[url]
            if mapa:
                sleep(max(0, self.proxima - agora))
                self.proxima = monotonic() + 1.1
            try:
                pedido = Request(url, headers={"User-Agent": AGENTE, "Accept": "application/json",
                                               "Accept-Language": "pt-BR,pt"})
                with urlopen(pedido, timeout=7) as resposta:
                    conteudo = resposta.read(512_001)
                if len(conteudo) > 512_000:
                    raise ValueError("Resposta grande")
                dados = json.loads(conteudo)
            except (URLError, OSError, ValueError) as erro:
                raise Regra("A consulta de localização está indisponível. Tente novamente ou use a localização do aparelho.", 503) from erro
            self.cache[url] = (monotonic() + 86400, dados)
            while len(self.cache) > 256:
                self.cache.popitem(last=False)
            return dados
        finally:
            self.lock.release()

    def cep(self, dados):
        valor = dados.get("cep")
        exigir(set(dados) == {"cep"} and isinstance(valor, str)
               and re.fullmatch(r"[0-9]{5}-?[0-9]{3}", valor), "Informe um CEP com 8 números.", 422)
        resposta = self.consultar("https://viacep.com.br/ws/" + valor.replace("-", "") + "/json/")
        exigir(isinstance(resposta, dict), "O serviço de CEP retornou uma resposta inválida. Tente novamente.", 503)
        exigir(not resposta.get("erro"), "CEP não encontrado. Confira os números ou preencha o endereço abaixo.", 404)
        exigir(bool(resposta.get("localidade")) and resposta.get("uf") in UFS,
               "O serviço de CEP retornou uma resposta inválida. Tente novamente.", 503)
        return {campo: str(resposta.get(chave, "")) for campo, chave in
                (("cep", "cep"), ("rua", "logradouro"), ("bairro", "bairro"),
                 ("cidade", "localidade"), ("uf", "uf"))}

    def endereco(self, dados):
        exigir({"rua", "cidade", "uf"} <= dados.keys() <= {"rua", "numero", "bairro", "cidade", "uf"},
               "Preencha rua, cidade e estado.", 422)
        exigir(all(isinstance(v, str) and len(v) <= 150 and not any(ord(c) < 32 for c in v)
                   for v in dados.values()), "Confira os campos do endereço.", 422)
        rua, cidade, uf = (dados[c].strip() for c in ("rua", "cidade", "uf"))
        numero = dados.get("numero", "").strip()
        exigir(len(rua) >= 3 and len(cidade) >= 2 and uf in UFS and len(numero) <= 15,
               "Preencha rua, cidade e a sigla do estado. O número é opcional.", 422)
        opcoes = [f"{numero} {rua}".strip()]
        if numero:
            opcoes.append(rua)
        for street in opcoes:
            parametros = {"street": street, "city": cidade, "state": uf, "country": "Brasil",
                          "countrycodes": "br", "format": "jsonv2", "addressdetails": 1, "limit": 5}
            resposta = self.consultar(self.url_mapa + "?" + urlencode(parametros), mapa=True)
            exigir(isinstance(resposta, list), "O mapa retornou uma resposta inválida. Tente novamente.", 503)
            locais = []
            for item in resposta[:5]:
                if not isinstance(item, dict) or not isinstance(item.get("address"), dict):
                    continue
                endereco = item["address"]
                cidades = [endereco.get(c, "") for c in ("city", "town", "village", "municipality")]
                if (endereco.get("country_code") != "br" or
                        endereco.get("ISO3166-2-lvl4") != "BR-" + uf or
                        normalizar(cidade) not in map(normalizar, cidades) or
                        not (endereco.get("road") or item.get("category") == "highway")):
                    continue
                try:
                    lat, lon = float(item["lat"]), float(item["lon"])
                except (KeyError, TypeError, ValueError):
                    continue
                if not (isfinite(lat) and isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180):
                    continue
                locais.append({"latitude": lat, "longitude": lon,
                               "descricao": str(item.get("display_name", rua + ", " + cidade + " - " + uf)),
                               "aproximada": not numero or normalizar(endereco.get("house_number", "")) != normalizar(numero)})
            if locais:
                return {"locais": locais}
        raise Regra("Não encontramos essa rua no mapa. Confira o nome, a cidade e o estado ou use a localização do aparelho.", 404)
