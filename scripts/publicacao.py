"""Sincroniza os arquivos compartilhados e as bases públicas do site."""

from argparse import ArgumentParser
import json
from pathlib import Path

from api.saber60.dados import conteudo_csv, preparar
from api.saber60.online import contrato_online

RAIZ = Path(__file__).resolve().parents[1]


def arquivos_publicados():
    for nome in ("tema.css", "web/csv.js", "municipios_posicoes.json",
                 "icone-192.png", "icone-512.png"):
        yield "api/web/" + nome.removeprefix("web/"), (RAIZ / nome).read_bytes()

    obs = (RAIZ / "observatorio.html").read_text(encoding="utf-8")
    yield "api/observatorio.html", obs.replace(
        ' · <a href="./entregas.html">Materiais do projeto</a>',
        ' · <a href="https://devmarquesx.github.io/rede-saber-60-demo/entregas.html">Materiais do projeto</a>',
    ).encode()

    municipios, escolas, _ = preparar()
    yield "painel_municipios_norte.csv", conteudo_csv(municipios).encode()
    yield "escolas_norte_final.csv", conteudo_csv(escolas).encode()

    spec = contrato_online()
    spec["info"]["description"] = "Contrato HTTP da Plataforma de Encontros."
    yield "openapi.json", (json.dumps(spec, ensure_ascii=False, indent=2) + "\n").encode()

def texto_normalizado(dados):
    return dados.replace(b"\r\n", b"\n")


def sincronizar(verificar=False):
    divergentes = []
    for nome, dados in arquivos_publicados():
        destino = RAIZ / nome
        atual = destino.read_bytes() if destino.exists() else b""
        if nome.endswith(".png"):
            igual = atual == dados
        else:
            igual = texto_normalizado(atual) == texto_normalizado(dados)
        if igual:
            continue
        if verificar:
            divergentes.append(nome)
        else:
            destino.write_bytes(dados)
    if divergentes:
        raise SystemExit("Rode python -m scripts.publicacao para atualizar: " + ", ".join(divergentes))


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    sincronizar(parser.parse_args().check)
