"""Regressão logística didática para continuidade após seis meses."""

from functools import lru_cache
from math import exp
from random import Random

CAMPOS = ("saberes em comum", "turnos em comum", "proximidade", "experiência anterior")


def sigmoide(n):
    return 1 / (1 + exp(-max(-40, min(40, n))))


def proporcao(pesos, valores):
    return sigmoide(sum(p * v for p, v in zip(pesos, (1, *valores), strict=True)))


@lru_cache(maxsize=1)
def treinar():
    rng = Random(60)
    pares = []
    for _ in range(1800):
        valores = (rng.randint(0, 3), rng.randint(0, 3), rng.random(), rng.randint(0, 1))
        p = proporcao((-2.6, 0.9, 0.7, 1.6, 0.5), valores)
        pares.append((valores, int(rng.random() < p)))
    rng.shuffle(pares)
    treino, teste = pares[:1350], pares[1350:]
    pesos = [0.0] * 5
    for _ in range(280):
        gradiente = [0.0] * 5
        for valores, real in treino:
            erro = proporcao(pesos, valores) - real
            for i, valor in enumerate((1, *valores)):
                gradiente[i] += erro * valor
        for i in range(len(pesos)):
            pesos[i] -= 0.24 * (gradiente[i] / len(treino) + 0.002 * pesos[i])
    positivos, negativos = [], []
    for valores, real in teste:
        (positivos if real else negativos).append(proporcao(pesos, valores))
    acertos = sum(p >= 0.5 for p in positivos) + sum(p < 0.5 for p in negativos)
    auc = sum((p > n) + 0.5 * (p == n) for p in positivos for n in negativos)
    metricas = {
        "treino": len(treino), "teste": len(teste),
        "acuracia": acertos / len(teste),
        "classe_majoritaria": max(len(positivos), len(negativos)) / len(teste),
        "auc": auc / (len(positivos) * len(negativos)),
    }
    return tuple(pesos), metricas


def explicar(pesos, entradas):
    return {
        "probabilidade": round(proporcao(pesos, entradas), 4),
        "contribuicoes_logit": {
            campo: round(entrada * peso, 3)
            for campo, entrada, peso in zip(CAMPOS, entradas, pesos[1:], strict=True)
        },
    }
