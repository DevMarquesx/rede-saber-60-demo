"""Executa a demonstração e verifica as regras exigidas no enunciado."""

from datetime import date

from .dados import preparar
from .plataforma import CPF_DEMO, Plataforma, Regra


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
    sistema = Plataforma({m["codigo_municipio"] for m in municipios})
    perfil = sistema.cadastrar("familiar", CPF_DEMO, ["Leitura"], ["Tarde"], codigo, 10, True)
    perfil_id = perfil["id"]
    assert perfil["status"] == "aguardando confirmação do idoso"
    bloqueios = {
        "familiar antes da confirmação": checar_bloqueio(
            lambda: sistema.consultar("familiar", perfil_id), "vínculo ativo"
        ),
    }
    assert sistema.confirmar("idoso", perfil_id)["status"] == "ativo"
    assert sistema.consultar("familiar", perfil_id)["vinculo_ativo"]
    assert CPF_DEMO not in repr(sistema.perfis)
    assert any(a["campo"] == "saberes" and a["ator"] == "familiar-01" for a in sistema.auditoria)
    pedido = sistema.publicar("escola", codigo, "Leitura", "Tarde")["id"]
    sistema.certidao("triagem", perfil_id, "pendente")
    assert sistema.sugerir("escola", pedido) == []
    sistema.certidao("triagem", perfil_id, "aprovada")
    sugestoes = sistema.sugerir("escola", pedido)
    assert len(sugestoes) == 1
    sugestao = sugestoes[0]
    par = sugestao["id"]

    def agendar(local="Escola", supervisor=True):
        return sistema.agendar("coordenacao", par, local, date.today().isoformat(), supervisor)

    bloqueios["pareamento antes da aprovação"] = checar_bloqueio(agendar, "precisa ser aprovado")
    sistema.aprovar("coordenacao", par, True)
    bloqueios["encontro sem autorização"] = checar_bloqueio(agendar, "autorização ativa")
    assert sistema.autorizar("responsavel", pedido, True)["status"] == "autorizado"
    bloqueios["local particular"] = checar_bloqueio(lambda: agendar("residência"), "institucional")
    bloqueios["sem supervisão"] = checar_bloqueio(lambda: agendar(supervisor=False), "supervisão")
    encontro = agendar()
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
    return {
        "municipios": len(municipios), "escolas": len(escolas),
        "cadastro_por_familiar": perfil["status"], "pareamento": sugestao,
        "encontro": encontro["status"], "presenca": True, "auditoria": len(sistema.auditoria),
        "bloqueios": bloqueios, "metricas": sistema.metricas,
    }


if __name__ == "__main__":
    from pprint import pprint

    pprint(demonstrar(), sort_dicts=False)
