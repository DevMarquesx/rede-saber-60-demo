"""API HTTP da demonstração. Mantém um cenário fictício isolado por visitante."""

from collections import OrderedDict
from dataclasses import dataclass, field
from http import HTTPStatus
import json
import os
from secrets import token_urlsafe
from time import monotonic
from urllib.parse import urlsplit

from .plataforma import ATORES, Plataforma, Regra, exigir
from .servidor import ACOES, CODIGO_DEMO, Requisicao, Servidor, contrato, validar

TEMPO_SESSAO = 2 * 60 * 60
MAX_SESSOES = 128
MAX_EVENTOS = 2_000
ORIGEM_GITHUB = "https://devmarquesx.github.io"


@dataclass
class Cenario:
    plataforma: Plataforma
    tokens: dict = field(default_factory=dict)
    atividade: float = field(default_factory=monotonic)


class ServidorOnline(Servidor):
    def __init__(self, endereco):
        super().__init__(endereco, RequisicaoOnline)
        self.codigos = {m["codigo_municipio"] for m in self.municipios}
        self.cenarios = OrderedDict()

    def sessao_ativa(self, autorizacao):
        token = autorizacao.removeprefix("Bearer ") if autorizacao.startswith("Bearer ") else ""
        chave, _, _ = token.partition(".")
        cenario = self.cenarios.get(chave)
        if cenario is None:
            return None, None, None
        if monotonic() - cenario.atividade > TEMPO_SESSAO:
            self.cenarios.pop(chave)
            return None, None, None
        papel = cenario.tokens.get(token)
        if not papel:
            return None, None, None
        cenario.atividade = monotonic()
        self.cenarios.move_to_end(chave)
        return chave, cenario, papel

    def login(self, papel, autorizacao):
        chave, cenario, _ = self.sessao_ativa(autorizacao)
        nova = cenario is None
        if nova:
            if len(self.cenarios) >= MAX_SESSOES:
                self.cenarios.popitem(last=False)
            chave = token_urlsafe(18)
            cenario = self.cenarios[chave] = Cenario(Plataforma(self.codigos))
        token = next((valor for valor, funcao in cenario.tokens.items() if funcao == papel), None)
        if not token:
            token = chave + "." + token_urlsafe(32)
            cenario.tokens[token] = papel
        return {"token": token, "papel": papel, "nova_sessao": nova}


def contrato_online():
    spec = contrato()
    spec["info"]["description"] = (
        "API online da atividade acadêmica. Os papéis e registros são fictícios. "
        "Envie o token da sessão ao trocar de papel para continuar no mesmo cenário."
    )
    spec["paths"]["/healthz"] = {
        "get": {"summary": "Verificar disponibilidade", "responses": {"200": {"description": "API disponível"}}},
    }
    spec["paths"]["/api/reiniciar"] = {
        "post": {"summary": "Reiniciar o cenário atual", "security": [{"demo": []}],
                 "responses": {"200": {"description": "Cenário descartado"}, "401": {"description": "Sessão necessária"}}},
    }
    return spec


class RequisicaoOnline(Requisicao):
    def end_headers(self):
        origem = self.headers.get("Origin")
        if origem == ORIGEM_GITHUB:
            self.send_header("Access-Control-Allow-Origin", origem)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Vary", "Origin")
        super().end_headers()

    def do_OPTIONS(self):
        caminho = urlsplit(self.path).path
        if caminho.startswith("/api/") or caminho in {"/openapi.json", "/healthz"}:
            self.enviar(HTTPStatus.NO_CONTENT, b"", "text/plain")
        else:
            self.json({"erro": "Página não encontrada."}, HTTPStatus.NOT_FOUND)

    def do_GET(self):
        caminho = urlsplit(self.path).path
        if caminho == "/healthz":
            self.json({"status": "ok", "servico": "Rede Saber 60+ API"})
        elif caminho == "/openapi.json":
            self.json(contrato_online())
        else:
            super().do_GET()

    def do_POST(self):
        caminho = urlsplit(self.path).path
        try:
            tamanho = int(self.headers.get("Content-Length", "0"))
            exigir(0 < tamanho <= 16384, "Envie um objeto JSON com até 16 KB.", 400)
            dados = json.loads(self.rfile.read(tamanho))
            exigir(isinstance(dados, dict), "Envie um objeto JSON.", 400)
            auth = self.headers.get("Authorization", "")
            with self.server.lock:
                if caminho == "/api/login":
                    papel = dados.get("papel")
                    exigir(isinstance(papel, str) and papel in ATORES, "Escolha um papel da demonstração.", 422)
                    exigir(dados.get("codigo_demo") == CODIGO_DEMO, "Confira o código de acesso da demonstração.", 401)
                    resultado = self.server.login(papel, auth)
                else:
                    resultado = self.operar(caminho, dados, auth)
            self.json(resultado)
        except Regra as erro:
            self.json({"erro": str(erro)}, erro.status)
        except (ValueError, UnicodeError):
            self.json({"erro": "Confira o formato dos dados enviados."}, 422)

    def operar(self, caminho, dados, auth):
        acao = caminho.removeprefix("/api/")
        exigir(caminho.startswith("/api/") and (acao in ACOES or acao == "reiniciar"),
               "Operação não encontrada.", 404)
        chave, cenario, papel = self.server.sessao_ativa(auth)
        exigir(cenario is not None, "Sessão expirada. Escolha o papel novamente e reinicie o cenário.", 401)
        if acao == "reiniciar":
            self.server.cenarios.pop(chave)
            return {"status": "reiniciado"}
        _, papeis, obrigatorios, opcionais = ACOES[acao]
        exigir(papel in papeis, "Este papel não tem acesso à operação.")
        exigir(set(obrigatorios) <= dados.keys() <= set((*obrigatorios, *opcionais)),
               "Confira os campos da operação.", 422)
        for campo in dados:
            validar(dados, campo)
        exigir(len(cenario.plataforma.auditoria) < MAX_EVENTOS, "O cenário chegou ao limite. Reinicie para fazer outra demonstração.", 409)
        metodo = "cadastrar" if acao == "cadastro" else acao
        return getattr(cenario.plataforma, metodo)(papel, **dados)


if __name__ == "__main__":
    with ServidorOnline(("0.0.0.0", int(os.environ.get("PORT", "10000")))) as servidor:
        print(f"Rede Saber 60+ API · porta {servidor.server_port}", flush=True)
        try:
            servidor.serve_forever()
        except KeyboardInterrupt:
            pass
