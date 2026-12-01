"""Executa a demonstração e verifica as regras exigidas no enunciado."""

from datetime import timedelta

from .dados import centros_municipais, preparar
from .plataforma import CPF_DEMO, Plataforma, Regra, hoje


def checar_bloqueio(acao, texto):
    try:
        acao()
    except Regra as erro:
        assert texto in str(erro), str(erro)
        return str(erro)
    raise AssertionError("A regra deveria bloquear a operação: " + texto)


def demonstrar():
    municipios, escolas, _ = preparar()
    codigo = "1501402"
    escolas_por_codigo = {escola["CO_ENTIDADE"]: escola for escola in escolas}
    sistema = Plataforma({m["codigo_municipio"] for m in municipios},
                         escolas=escolas_por_codigo, centros=centros_municipais())
    escola = next(e for e in escolas if e["CO_MUNICIPIO"] == codigo and e["precisao"] == "exata_osm")
    escola_id = escola["CO_ENTIDADE"]
    perfil = sistema.cadastrar("familiar", CPF_DEMO, ["Leitura"], ["Tarde"], codigo, 10, True)
    perfil_id = perfil["id"]
    assert perfil["status"] == "aguardando confirmação do idoso"
    bloqueios = {
        "familiar antes da confirmação": checar_bloqueio(
            lambda: sistema.consultar("familiar", perfil_id), "vínculo ativo"
        ),
    }
    assert sistema.confirmar("idoso", perfil_id, True)["status"] == "ativo"
    assert sistema.consultar("familiar", perfil_id)["vinculo_ativo"]
    assert CPF_DEMO not in repr(sistema.perfis)
    assert any(a["campo"] == "saberes" and a["ator"] == "familiar-01" for a in sistema.auditoria)
    distancia = sistema.preferencia_escola("idoso", perfil_id, escola_id, latitude=float(escola["lat"]),
                                          longitude=float(escola["lon"]))["distancia_km"]
    pedido = sistema.publicar("escola", codigo, "Leitura", "Tarde", escola_id)["id"]
    sistema.certidao("triagem", perfil_id, "pendente")
    assert sistema.sugerir("escola", pedido) == []
    sistema.certidao("triagem", perfil_id, "aprovada")
    sugestoes = sistema.sugerir("escola", pedido)
    assert len(sugestoes) == 1
    assert sugestoes[0]["distancia_estimada_km"] == distancia
    sugestao = sugestoes[0]
    par = sugestao["id"]

    def agendar(local="Escola", supervisor=True, dia=None):
        return sistema.agendar("coordenacao", par, local, (dia or hoje()).isoformat(), supervisor, "00:00")

    bloqueios["pareamento antes da aprovação"] = checar_bloqueio(agendar, "precisa ser aprovado")
    sistema.aprovar("coordenacao", par, True)
    bloqueios["encontro sem autorização"] = checar_bloqueio(agendar, "autorização ativa")
    assert sistema.autorizar("responsavel", pedido, True)["status"] == "autorizado"
    bloqueios["local particular"] = checar_bloqueio(lambda: agendar("residência"), "institucional")
    bloqueios["sem supervisão"] = checar_bloqueio(lambda: agendar(supervisor=False), "supervisão")
    encontro = agendar()
    bloqueios["agendamento duplicado"] = checar_bloqueio(agendar, "Já existe")
    futuro = agendar(dia=hoje() + timedelta(days=1))
    bloqueios["presença antecipada"] = checar_bloqueio(
        lambda: sistema.presenca("escola", futuro["id"], True), "a partir do horário"
    )
    assert sistema.presenca("escola", encontro["id"], True)["presente"]
    assert sistema.saude("idoso", perfil_id, True)["status"] == "active"
    assert sistema.saude("idoso", perfil_id, False)["status"] == "inactive"
    assert sistema.perfis[perfil_id]["ivcf20"] is None
    assert sistema.revogar_vinculo("idoso", perfil_id)["status"] == "revogado"
    bloqueios["consulta do familiar revogado"] = checar_bloqueio(
        lambda: sistema.consultar("familiar", perfil_id), "vínculo ativo"
    )
    assert sistema.autorizar("responsavel", pedido, False)["status"] == "revogado"
    bloqueios["encontro após a revogação"] = checar_bloqueio(agendar, "autorização ativa")
    bloqueios["presença após a revogação"] = checar_bloqueio(
        lambda: sistema.presenca("escola", encontro["id"], True), "participação está bloqueada"
    )
    assert sistema.retirar("idoso", perfil_id)["status"] == "retirado"
    assert sistema.sugerir("escola", pedido) == []
    bloqueios["confirmação após retirada"] = checar_bloqueio(
        lambda: sistema.confirmar("idoso", perfil_id, True), "Reativar participação"
    )
    bloqueios["consentimento de saúde após retirada"] = checar_bloqueio(
        lambda: sistema.saude("idoso", perfil_id, True), "participação precisa estar ativa"
    )
    assert sistema.reativar("idoso", perfil_id, True)["status"] == "ativo"
    assert not sistema.consultar("idoso", perfil_id)["vinculo_ativo"]
    return {
        "municipios": len(municipios), "escolas": len(escolas),
        "cadastro_por_familiar": perfil["status"], "pareamento": sugestao,
        "encontro": encontro["status"], "presenca": True, "auditoria": len(sistema.auditoria),
        "bloqueios": bloqueios, "metricas": sistema.metricas,
    }


if __name__ == "__main__":
    from pprint import pprint

    pprint(demonstrar(), sort_dicts=False)
