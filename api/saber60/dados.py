"""Prepara as tabelas públicas a partir das extrações versionadas."""

from collections import Counter
import csv
from decimal import Decimal
from functools import lru_cache
import io
import json
from pathlib import Path
from zipfile import ZipFile

RAIZ = Path(__file__).resolve().parents[1]
UF_NORTE = {"AC", "AP", "AM", "PA", "RO", "RR", "TO"}
CAMPOS_ESCOLA = (
    "CO_ENTIDADE", "NO_ENTIDADE", "CO_MUNICIPIO", "NO_MUNICIPIO", "SG_UF",
    "TP_DEPENDENCIA", "TP_LOCALIZACAO", "IN_INTERNET_ALUNOS", "lat", "lon", "precisao",
)


def ler_csv(arquivo, nome):
    with arquivo.open("csv_json/" + nome) as stream:
        return list(csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig")))


@lru_cache(maxsize=1)
def centros_municipais():
    return json.loads((RAIZ / "web" / "municipios_posicoes.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def preparar():
    with ZipFile(RAIZ / "csv_json.zip") as arquivo:
        municipios = ler_csv(arquivo, "painel_municipios_norte.csv")
        escolas_fonte = ler_csv(arquivo, "escolas_norte_final.csv")
        malha = json.loads(arquivo.read("csv_json/estados.geojson"))

    municipios = [m for m in municipios if m["uf"] in UF_NORTE]
    codigos = {m["codigo_municipio"] for m in municipios}
    escolas = [
        {campo: e[campo] for campo in CAMPOS_ESCOLA}
        for e in escolas_fonte
        if e["TP_SITUACAO_FUNCIONAMENTO"] == "1" and e["SG_UF"] in UF_NORTE
    ]
    if len(codigos) != len(municipios):
        raise ValueError("Códigos municipais duplicados no Censo.")
    if len({e["CO_ENTIDADE"] for e in escolas}) != len(escolas):
        raise ValueError("Códigos INEP duplicados na base de escolas.")
    if {e["CO_MUNICIPIO"] for e in escolas} - codigos:
        raise ValueError("Há escolas sem município correspondente no Censo.")
    if UF_NORTE - {f["properties"].get("sigla") for f in malha["features"]}:
        raise ValueError("Faltam estados da região Norte na malha.")

    total = Counter(e["CO_MUNICIPIO"] for e in escolas)
    publicas = Counter(e["CO_MUNICIPIO"] for e in escolas if e["TP_DEPENDENCIA"] in {"1", "2", "3"})
    exatas = Counter(e["CO_MUNICIPIO"] for e in escolas if e["precisao"] == "exata_osm")
    acesso = Counter(e["CO_MUNICIPIO"] for e in escolas
                     if e["TP_DEPENDENCIA"] in {"1", "2", "3"} and e["IN_INTERNET_ALUNOS"] in {"0", "0.0"})
    respondentes = Counter(e["CO_MUNICIPIO"] for e in escolas
                          if e["TP_DEPENDENCIA"] in {"1", "2", "3"} and e["IN_INTERNET_ALUNOS"] in {"0", "0.0", "1", "1.0"})
    with (RAIZ / "dados" / "idhm_norte.csv").open(encoding="utf-8", newline="") as arquivo:
        idhm = {m["codigo_municipio"]: float(m["idhm"]) if m["idhm"] else None for m in csv.DictReader(arquivo)}
    with (RAIZ / "dados" / "populacao_60_a_64_norte.csv").open(encoding="utf-8-sig", newline="") as arquivo:
        grupo_60_64 = {m["codigo_municipio"]: int(m["populacao_60_a_64"]) for m in csv.DictReader(arquivo)}
    with (RAIZ / "dados" / "frequencia_escolar_2022_norte.csv").open(encoding="utf-8", newline="") as arquivo:
        frequencia_escolar = {}
        for linha in csv.DictReader(arquivo):
            codigo = linha["codigo_municipio"]
            taxa = Decimal(linha["pct_frequencia_escolar_6_a_14_2022"])
            if codigo in frequencia_escolar or not taxa.is_finite() or not 0 <= taxa <= 100:
                raise ValueError(f"Frequência escolar inválida ou duplicada para {codigo}.")
            frequencia_escolar[codigo] = taxa
    if codigos != idhm.keys():
        raise ValueError("O recorte do IDHM e o Censo têm códigos municipais diferentes.")
    if codigos != grupo_60_64.keys():
        raise ValueError("A faixa de 60 a 64 anos não cobre os municípios do Censo.")
    if codigos != frequencia_escolar.keys():
        raise ValueError("A frequência escolar e o Censo têm códigos municipais diferentes.")
    for municipio in municipios:
        codigo = municipio["codigo_municipio"]
        populacao = int(municipio["populacao_total"])
        idosos = int(municipio["populacao_65_mais"]) + grupo_60_64[codigo]
        if not 0 <= idosos <= populacao:
            raise ValueError(f"População de 60 anos ou mais fora do total para o município {codigo}.")
        municipio.update(
            populacao_total=populacao,
            populacao_65_mais=int(municipio["populacao_65_mais"]),
            pct_65_mais=float(municipio["pct_65_mais"]),
            populacao_60_mais=idosos,
            pct_60_mais=round(100 * idosos / populacao, 2),
            escolas_total=total[codigo],
            escolas_publicas=publicas[codigo],
            escolas_privadas=total[codigo] - publicas[codigo],
            escolas_coord_exata=exatas[codigo],
            escolas_publicas_sem_internet_alunos=acesso[codigo],
            escolas_publicas_respostas_internet=respondentes[codigo],
            idhm=idhm[codigo],
            pct_fora_escola_6_a_14_2022=float(100 - frequencia_escolar[codigo]),
        )
    return municipios, escolas, malha


def conteudo_csv(linhas):
    buffer = io.StringIO(newline="")
    writer = csv.DictWriter(buffer, fieldnames=list(linhas[0]))
    writer.writeheader()
    writer.writerows(linhas)
    return buffer.getvalue()


def exportar(destino):
    """Regera as tabelas a partir das extrações do projeto, sem acesso à rede."""
    destino = Path(destino)
    destino.mkdir(parents=True, exist_ok=True)
    municipios, escolas, malha = preparar()
    (destino / "painel_municipios_norte.csv").write_text(conteudo_csv(municipios), encoding="utf-8", newline="")
    (destino / "escolas_norte_final.csv").write_text(conteudo_csv(escolas), encoding="utf-8", newline="")
    (destino / "estados.geojson").write_text(json.dumps(malha, ensure_ascii=False), encoding="utf-8")
    return destino


if __name__ == "__main__":
    import sys

    print(exportar(sys.argv[1] if len(sys.argv) > 1 else RAIZ / "dados" / "publicos"))
