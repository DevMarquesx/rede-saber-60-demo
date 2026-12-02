"""Executa o fluxo de cadastro e agendamento em Chrome com a API."""

from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from threading import Thread
from unittest.mock import patch

from api.saber60.online import ServidorOnline
from api.saber60.localizacao import Localizador

RAIZ = Path(__file__).resolve().parents[1]


def validar(servidor):
    def consultar(_self, url, mapa=False):
        if not mapa:
            return {"cep": "66053-000", "logradouro": "Avenida Visconde de Souza Franco", "bairro": "Reduto",
                    "localidade": "Belém", "uf": "PA"}
        return [{"lat": "-1.4474341", "lon": "-48.4874395", "category": "highway",
                 "display_name": "Avenida Visconde de Souza Franco, Reduto, Belém, Pará, Brasil",
                 "address": {"country_code": "br", "ISO3166-2-lvl4": "BR-PA", "city": "Belém",
                             "road": "Avenida Visconde de Souza Franco"}}]

    with servidor, TemporaryDirectory(prefix="rede-saber-chrome-") as perfil, \
            patch.object(Localizador, "consultar", consultar):
        thread = Thread(target=servidor.serve_forever, daemon=True)
        thread.start()
        try:
            run(["node", str(RAIZ / "tests" / "interface.cjs"),
                 f"http://localhost:{servidor.server_port}", perfil], check=True, timeout=90)
        finally:
            servidor.shutdown()
            thread.join()


if __name__ == "__main__":
    validar(ServidorOnline(("127.0.0.1", 0)))
