"""Regras compartilhadas entre o notebook e os dois modos de acesso."""

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
from hmac import new as hmac
import re
from secrets import token_bytes
from uuid import uuid4

from .modelo import explicar, treinar

ATORES = {
    "idoso": "idoso-01",
    "familiar": "familiar-01",
    "cras": "cras-01",
    "escola": "escola-01",
    "coordenacao": "escola-01-coordenacao",
    "responsavel": "responsavel-01",
    "triagem": "triagem-01",
}
TEMAS = {"Leitura", "Histórias", "Matemática", "Ofícios"}
TURNOS = {"Manhã", "Tarde"}
LOCAIS = {"Escola", "CRAS", "Biblioteca"}
# Identificadores artificiais em faixa de teste. Nenhuma consulta cadastral.
CPF_DEMO = "000.000.001-91"


class Regra(Exception):
    def __init__(self, mensagem, status=403):
        super().__init__(mensagem)
        self.status = status


def cpf_valido(cpf):
    if not re.fullmatch(r"(?:[0-9]{11}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2})", cpf):
        return False
    digits = [int(n) for n in re.sub(r"\D", "", cpf)]
    if len(set(digits)) == 1:
        return False
    for i in (9, 10):
        digito = sum(n * peso for n, peso in zip(digits[:i], range(i + 1, 1, -1), strict=True))
        if (digito * 10 % 11) % 10 != digits[i]:
            return False
    return True


def exigir(condicao, mensagem, status=403):
    if not condicao:
        raise Regra(mensagem, status)


def agora():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@dataclass
class Plataforma:
    municipios: set
    perfis: dict = field(default_factory=dict)
    pedidos: dict = field(default_factory=dict)
    pareamentos: dict = field(default_factory=dict)
    encontros: dict = field(default_factory=dict)
    auditoria: list = field(default_factory=list)
    autorizacao: dict = field(default_factory=dict)
    segredo: bytes = field(default_factory=lambda: token_bytes(32))
    escolas: dict = field(default_factory=dict)

    def __post_init__(self):
        self.pesos, self.metricas = treinar()

    def auditar(self, ator, operacao, registro, campos):
        for campo in campos:
            self.auditoria.append({
                "ator": ATORES[ator], "operacao": operacao, "registro": registro,
                "campo": campo, "quando": agora(),
            })

    def cadastrar(self, ator, cpf, temas, turnos, municipio, distancia, experiencia=False, vinculo="filho"):
        exigir(ator in {"familiar", "idoso", "cras"}, "Papel sem permissão de cadastro.")
        exigir(cpf_valido(cpf), "CPF de demonstração inválido.", 422)
        exigir(re.sub(r"\D", "", cpf) == re.sub(r"\D", "", CPF_DEMO),
               "Use o CPF sintético fornecido para a demonstração.", 422)
        exigir(municipio in self.municipios, "Município fora do recorte.", 422)
        exigir(bool(temas) and set(temas) <= TEMAS and bool(turnos) and set(turnos) <= TURNOS,
               "Selecione saberes e turnos válidos.", 422)
        exigir(0 <= distancia <= 50, "Informe um raio entre 0 e 50 km.", 422)
        exigir(vinculo in {"filho", "neto", "cuidador"}, "Informe o vínculo com o idoso.", 422)
        digest = hmac(self.segredo, re.sub(r"\D", "", cpf).encode(), sha256).hexdigest()
        exigir(not any(p["cpf_hash"] == digest for p in self.perfis.values()),
               "CPF já cadastrado no ambiente de demonstração.", 409)
        perfil_id = str(uuid4())
        self.perfis[perfil_id] = {
            "cpf_hash": digest, "idoso": ATORES["idoso"], "saberes": sorted(set(temas)),
            "turnos": sorted(set(turnos)), "municipio": municipio, "distancia_max_km": distancia,
            "experiencia": bool(experiencia), "consentimento_programa": ator == "idoso",
            "familiar": ATORES["familiar"] if ator == "familiar" else None,
            "tipo_vinculo": vinculo if ator == "familiar" else None,
            "vinculo_ativo": False, "saude": None, "ivcf20": None, "certidao": None,
        }
        campos = ["cpf_hash", "saberes", "turnos", "municipio", "distancia_max_km", "experiencia"]
        if ator == "familiar":
            campos += ["familiar", "tipo_vinculo"]
        if ator == "idoso":
            campos.append("consentimento_programa")
        self.auditar(ator, "cadastro", perfil_id, campos)
        return {"id": perfil_id, "status": "ativo" if ator == "idoso" else "aguardando confirmação do idoso"}

    def perfil(self, perfil_id):
        exigir(perfil_id in self.perfis, "Perfil não encontrado.", 404)
        return self.perfis[perfil_id]

    def confirmar(self, ator, perfil_id):
        exigir(ator == "idoso", "Somente o idoso confirma o cadastro e o vínculo.")
        perfil = self.perfil(perfil_id)
        perfil["consentimento_programa"] = True
        perfil["vinculo_ativo"] = bool(perfil["familiar"])
        self.auditar(ator, "confirmacao", perfil_id, ["consentimento_programa", "vinculo_ativo"])
        return {"status": "ativo"}

    def consultar(self, ator, perfil_id):
        perfil = self.perfil(perfil_id)
        exigir(ator == "idoso" or (ator == "familiar" and perfil["vinculo_ativo"]) or ator == "cras",
               "Sem vínculo ativo ou permissão.")
        campos = ["saberes", "turnos", "municipio", "distancia_max_km", "vinculo_ativo", "consentimento_programa"]
        resultado = {campo: perfil[campo] for campo in campos}
        if "escola_preferida" in perfil:
            resultado["escola_preferida"] = perfil["escola_preferida"].copy()
        return resultado

    def preferencia_escola(self, ator, perfil_id, escola_id, distancia_km=None):
        exigir(ator == "idoso", "Somente o idoso pode escolher sua escola.")
        perfil = self.perfil(perfil_id)
        exigir(escola_id in self.escolas, "Escola não encontrada.", 404)
        e = self.escolas[escola_id]
        escolha = {"escola_id": escola_id, "nome": e["NO_ENTIDADE"], "municipio": e["NO_MUNICIPIO"]}
        if distancia_km is not None:
            escolha["distancia_km"] = round(distancia_km, 1)
        perfil["escola_preferida"] = escolha
        self.auditar(ator, "preferencia_escola", perfil_id, ["escola_preferida"])
        return escolha.copy()

    def revogar_vinculo(self, ator, perfil_id):
        exigir(ator == "idoso", "Somente o idoso pode desfazer o vínculo.")
        perfil = self.perfil(perfil_id)
        perfil.update(familiar=None, tipo_vinculo=None, vinculo_ativo=False)
        self.auditar(ator, "revogacao", perfil_id, ["vinculo_ativo"])
        return {"status": "revogado"}

    def retirar(self, ator, perfil_id):
        exigir(ator == "idoso", "Somente o idoso pode retirar o próprio perfil.")
        perfil = self.perfil(perfil_id)
        perfil.update(consentimento_programa=False, familiar=None, tipo_vinculo=None,
                      vinculo_ativo=False, ivcf20=None)
        if perfil["saude"] is not None:
            perfil["saude"] = {"resourceType": "Consent", "status": "inactive", "dateTime": agora()}
        self.auditar(ator, "retirada", perfil_id, ["consentimento_programa", "vinculo_ativo", "consentimento_saude"])
        return {"status": "retirado"}

    def saude(self, ator, perfil_id, ativo):
        exigir(ator == "idoso", "Somente o idoso concede ou revoga o consentimento de saúde.")
        perfil = self.perfil(perfil_id)
        estado = "active" if ativo else "inactive"
        perfil["saude"] = {"resourceType": "Consent", "status": estado, "dateTime": agora()}
        perfil["ivcf20"] = 4 if ativo else None
        self.auditar(ator, "saude", perfil_id, ["consentimento_saude"])
        return perfil["saude"].copy()

    def certidao(self, ator, perfil_id, status):
        exigir(ator == "triagem", "Somente a equipe de triagem registra a certidão.")
        exigir(status in {"aprovada", "pendente", "reprovada"}, "Escolha um status válido.", 422)
        perfil = self.perfil(perfil_id)
        validade = (date.today() + timedelta(days=90)).isoformat()
        perfil["certidao"] = {"status": status, "validade": validade}
        self.auditar(ator, "triagem_simulada", perfil_id, ["status_certidao", "validade"])
        return perfil["certidao"].copy()

    def publicar(self, ator, municipio, tema, turno):
        exigir(ator == "escola", "Somente a escola registra a demanda.")
        exigir(municipio in self.municipios and tema in TEMAS and turno in TURNOS, "Pedido inválido.", 422)
        pedido_id = str(uuid4())
        self.pedidos[pedido_id] = {
            "municipio": municipio, "tema": tema, "turno": turno,
            "escola": ATORES["escola"], "turma": "3º B (fictícia)", "crianca": "turma-3b-01",
        }
        self.auditar(ator, "pedido", pedido_id, ["municipio", "tema", "turno", "turma"])
        return {"id": pedido_id, "status": "aberto"}

    def candidato(self, perfil, pedido):
        certidao = perfil["certidao"]
        distancia = 3 if perfil["municipio"] == pedido["municipio"] else 15
        if (not perfil["consentimento_programa"] or not certidao or certidao["status"] != "aprovada"
                or date.fromisoformat(certidao["validade"]) < date.today()
                or pedido["tema"] not in perfil["saberes"] or pedido["turno"] not in perfil["turnos"]
                or distancia > perfil["distancia_max_km"]):
            return None
        entrada = (1, 1, 1 - distancia / 15, int(perfil["experiencia"]))
        return distancia, explicar(self.pesos, entrada)

    def sugerir(self, ator, pedido_id):
        exigir(ator in {"escola", "coordenacao"}, "Acesso restrito à escola e sua coordenação.")
        exigir(pedido_id in self.pedidos, "Pedido não encontrado.", 404)
        pedido = self.pedidos[pedido_id]
        sugestoes = []
        for perfil_id, perfil in self.perfis.items():
            candidato = self.candidato(perfil, pedido)
            if candidato is None:
                continue
            distancia, explicacao = candidato
            par_id = next((k for k, par in self.pareamentos.items()
                           if (par["pedido"], par["perfil"]) == (pedido_id, perfil_id)), None)
            if par_id is None:
                par_id = str(uuid4())
                self.pareamentos[par_id] = {"pedido": pedido_id, "perfil": perfil_id, "status": "pendente"}
                self.auditar(ator, "sugestao", par_id, ["pedido", "perfil", "status"])
            sugestoes.append({"id": par_id, "distancia_estimada_km": distancia,
                              "status": self.pareamentos[par_id]["status"], **explicacao})
        return sorted(sugestoes, key=lambda item: -item["probabilidade"])

    def aprovar(self, ator, par_id, aprovado):
        exigir(ator == "coordenacao", "Somente a coordenação decide o pareamento.")
        exigir(par_id in self.pareamentos, "Pareamento não encontrado.", 404)
        par = self.pareamentos[par_id]
        par["status"] = "aprovado" if aprovado else "recusado"
        self.auditar(ator, "decisao", par_id, ["status"])
        return {"id": par_id, "status": par["status"]}

    def autorizar(self, ator, pedido_id, ativo):
        exigir(ator == "responsavel", "Somente o responsável legal autoriza ou revoga.")
        exigir(pedido_id in self.pedidos, "Pedido não encontrado.", 404)
        self.autorizacao[pedido_id] = {"ativo": ativo, "quando": agora(), "responsavel": ATORES[ator]}
        self.auditar(ator, "autorizacao" if ativo else "revogacao", pedido_id, ["autorizacao_crianca"])
        return {"status": "autorizado" if ativo else "revogado"}

    def agendar(self, ator, par_id, local, dia, supervisor):
        exigir(ator == "coordenacao", "Somente a coordenação agenda o encontro.")
        exigir(par_id in self.pareamentos, "Pareamento não encontrado.", 404)
        par = self.pareamentos[par_id]
        exigir(par["status"] == "aprovado", "O pareamento precisa ser aprovado pela coordenação.")
        exigir(self.candidato(self.perfil(par["perfil"]), self.pedidos[par["pedido"]]) is not None,
               "O perfil precisa estar ativo e com certidão válida.")
        exigir(self.autorizacao.get(par["pedido"], {}).get("ativo"),
               "A criança precisa de autorização ativa do responsável legal.")
        exigir(local in LOCAIS and bool(supervisor), "Informe local institucional e confirme a supervisão.", 422)
        exigir(date.fromisoformat(dia) >= date.today(), "Informe uma data a partir de hoje.", 422)
        encontro = str(uuid4())
        self.encontros[encontro] = {"par": par_id, "local": local, "dia": dia, "presente": None}
        self.auditar(ator, "agendamento", encontro, ["par", "local", "dia", "supervisao"])
        return {"id": encontro, "status": "agendado"}

    def presenca(self, ator, encontro, presente):
        exigir(ator in {"escola", "coordenacao"}, "Somente a escola ou a coordenação registra presença.")
        exigir(encontro in self.encontros, "Encontro não encontrado.", 404)
        evento = self.encontros[encontro]
        par = self.pareamentos[evento["par"]]
        exigir(par["status"] == "aprovado" and self.autorizacao.get(par["pedido"], {}).get("ativo")
               and self.candidato(self.perfil(par["perfil"]), self.pedidos[par["pedido"]]) is not None,
               "A participação está bloqueada. Revise o pareamento, a autorização e a certidão.")
        evento["presente"] = presente
        self.auditar(ator, "presenca", encontro, ["presenca"])
        return {"id": encontro, "presente": presente}
