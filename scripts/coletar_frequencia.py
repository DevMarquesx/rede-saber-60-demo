"""Atualiza a extração municipal da tabela 10056 do SIDRA (IBGE)."""

import csv
from decimal import Decimal
import json
from pathlib import Path
from urllib.request import urlopen

URL = ("https://apisidra.ibge.gov.br/values/t/10056/n6/in%20n2%201/v/3795"
       "/p/2022/c58/31615/c2/6794/c86/95251")
RAIZ = Path(__file__).resolve().parents[1]
BASE = RAIZ / "api" if (RAIZ / "api/dados").is_dir() else RAIZ
DESTINO = BASE / "dados/frequencia_escolar_2022_norte.csv"


def coletar():
    with urlopen(URL, timeout=40) as resposta:
        _, *linhas = json.load(resposta)
    codigos = set()
    dados = []
    for linha in sorted(linhas, key=lambda item: item["D1C"]):
        codigo = linha["D1C"]
        if (codigo in codigos or len(codigo) != 7 or not codigo.isdecimal()
                or codigo[:2] not in {"11", "12", "13", "14", "15", "16", "17"}
                or tuple(linha[c] for c in ("D2C", "D3C", "D4C", "D5C", "D6C"))
                != ("3795", "2022", "31615", "6794", "95251")):
            raise ValueError("Resposta do SIDRA incompatível com o recorte do projeto.")
        taxa = Decimal(linha["V"])
        if not taxa.is_finite() or not 0 <= taxa <= 100:
            raise ValueError(f"Taxa de frequência escolar inválida em {codigo}.")
        codigos.add(codigo)
        dados.append((codigo, taxa))
    if len(dados) != 450:
        raise ValueError(f"Esperados 450 municípios da região Norte. Recebidos: {len(dados)}.")
    with DESTINO.open("w", encoding="utf-8", newline="") as arquivo:
        escritor = csv.writer(arquivo, lineterminator="\n")
        escritor.writerow(("codigo_municipio", "pct_frequencia_escolar_6_a_14_2022"))
        escritor.writerows(dados)


if __name__ == "__main__":
    coletar()
