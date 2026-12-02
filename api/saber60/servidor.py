"""Servidor local do protótipo. Use apenas as identidades fictícias da interface."""

from datetime import date
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import re
from pathlib import Path
from secrets import token_urlsafe
from threading import RLock
from urllib.parse import parse_qs, urlsplit

from .dados import RAIZ, centros_municipais, conteudo_csv, preparar
from .modelo import treinar
from .plataforma import ATORES, CPF_DEMO, LOCAIS, TEMAS, TURNOS, Plataforma, Regra, exigir, hoje

ACOES = {
    "cadastro": ("Cadastrar idoso", ("familiar", "idoso", "cras"),
                 ("cpf", "temas", "turnos", "municipio", "distancia"), ("experiencia", "vinculo", "aceite")),
    "consultar": ("Consultar perfil", ("familiar", "idoso", "cras"), ("perfil_id",), ()),
    "preferencia_escola": ("Escolher escola", ("idoso",), ("perfil_id", "escola_id"),
                          ("origem_municipio", "latitude", "longitude", "distancia_km", "origem_aproximada")),
    "confirmar": ("Confirmar cadastro e vínculo", ("idoso",), ("perfil_id", "aceite"), ()),
    "reativar": ("Reativar participação", ("idoso",), ("perfil_id", "aceite"), ()),
    "revogar_vinculo": ("Revogar vínculo", ("idoso",), ("perfil_id",), ()),
    "retirar": ("Retirar participação", ("idoso",), ("perfil_id",), ()),
    "saude": ("Conceder ou revogar consentimento de saúde", ("idoso",), ("perfil_id", "ativo"), ()),
    "certidao": ("Registrar certidão", ("triagem",), ("perfil_id", "status"), ()),
    "publicar": ("Publicar pedido escolar", ("escola",), ("municipio", "tema", "turno"), ("escola_id",)),
    "sugerir": ("Sugerir pareamentos", ("escola", "coordenacao"), ("pedido_id",), ()),
    "aprovar": ("Decidir pareamento", ("coordenacao",), ("par_id", "aprovado"), ()),
    "autorizar": ("Conceder ou revogar autorização da criança", ("responsavel",), ("pedido_id", "ativo"), ()),
    "agendar": ("Agendar encontro supervisionado", ("coordenacao",), ("par_id", "local", "dia", "horario", "supervisor"), ()),
    "presenca": ("Registrar presença", ("escola", "coordenacao"), ("encontro", "presente"), ()),
}
TIPOS = {
    "origem_aproximada": {"type": "boolean", "description": "O endereço localizou apenas um ponto aproximado da rua."},
    "nome": {"type": "string", "minLength": 2, "maxLength": 100},
    "senha": {"type": "string", "minLength": 8, "maxLength": 128, "writeOnly": True},
    "distancia": {"type": "number", "minimum": 0, "maximum": 50},
    "escola_id": {"type": "string", "description": "Código INEP da escola escolhida"},
    "distancia_km": {"type": "number", "minimum": 0, "maximum": 20050,
                     "description": "Campo legado. A API recalcula a distância e desconsidera este valor."},
    "origem_municipio": {"type": "string", "pattern": "^[0-9]{7}$"},
    "latitude": {"type": "number", "minimum": -90, "maximum": 90, "description": "Usada somente no cálculo da distância."},
    "longitude": {"type": "number", "minimum": -180, "maximum": 180, "description": "Usada somente no cálculo da distância."},
    "temas": {"type": "array", "items": {"type": "string", "enum": sorted(TEMAS)}},
    "turnos": {"type": "array", "items": {"type": "string", "enum": sorted(TURNOS)}},
    "tema": {"type": "string", "enum": sorted(TEMAS)},
    "turno": {"type": "string", "enum": sorted(TURNOS)},
    "dia": {"type": "string", "format": "date"},
    "horario": {"type": "string", "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$", "description": "Hora de Brasília (HH:mm)."},
    "local": {"type": "string", "enum": sorted(LOCAIS)},
    "municipio": {"type": "string", "pattern": "^[0-9]{7}$"},
    "vinculo": {"type": "string", "enum": ["filho", "neto", "cuidador"]},
    "status": {"type": "string", "enum": ["aprovada", "pendente", "reprovada"]},
    **{campo: {"type": "boolean"} for campo in ("ativo", "aprovado", "presente", "supervisor", "experiencia", "aceite")},
}
PAGINAS = {
    "/": "web/index.html", "/app": "web/index.html", "/app.js": "web/app.js",
    "/tema.css": "web/tema.css", "/manifest.webmanifest": "web/manifest.webmanifest",
    "/encontros.css": "web/encontros.css", "/leitura-encontros.webp": "web/leitura-encontros.webp",
    "/sw.js": "web/sw.js", "/icone-192.png": "web/icone-192.png", "/icone-512.png": "web/icone-512.png",
    "/observatorio.html": "observatorio.html", "/web/csv.js": "web/csv.js",
    "/escolas.js": "web/escolas.js", "/municipios_posicoes.json": "web/municipios_posicoes.json",
}


def corpo_schema(schema):
    return {"required": True, "content": {"application/json": {"schema": schema}}}


def contrato():
    respostas = {"200": {"description": "Operação concluída"}, "401": {"description": "Sessão necessária"},
                 "403": {"description": "Regra de acesso ou elegibilidade"},
                 "404": {"description": "Registro indisponível"},
                 "409": {"description": "Registro duplicado"}, "422": {"description": "Campos inválidos"}}
    paths = {
        "/api/config": {"get": {"summary": "Configuração da demonstração", "responses": {"200": respostas["200"]}}},
        "/api/login": {"post": {"summary": "Entrar com papel fictício", "requestBody": corpo_schema(
            {"type": "object", "required": ["papel"], "properties": {"papel": {"type": "string", "enum": list(ATORES)}}}
        ), "responses": {"200": respostas["200"], "422": respostas["422"]}}},
        "/api/municipios": {"get": {"summary": "Indicadores por município", "responses": {"200": respostas["200"]}}},
    }
    for nome, (titulo, papeis, obrigatorios, opcionais) in ACOES.items():
        paths["/api/" + nome] = {"post": {
            "summary": titulo, "description": "Papéis da demo: " + ", ".join(papeis) + ".",
            "security": [{"demo": []}], "requestBody": corpo_schema({
                "type": "object", "required": list(obrigatorios), "additionalProperties": False,
                "properties": {c: TIPOS.get(c, {"type": "string"}) for c in (*obrigatorios, *opcionais)},
            }), "responses": respostas,
        }}
    paths["/api/agendar"]["post"]["responses"] = {**respostas, "200": {
        "description": "Encontro marcado com os dados para confirmar ao usuário",
        "content": {"application/json": {"schema": {
            "type": "object",
            "required": ["id", "status", "dia", "horario", "local", "tema", "supervisao"],
            "properties": {
                "id": {"type": "string", "format": "uuid"}, "status": {"type": "string", "enum": ["agendado"]},
                **{campo: TIPOS[campo] for campo in ("dia", "horario", "local", "tema", "turno")},
                "escola": {"type": "string", "nullable": True},
                "municipio": {"type": "string", "nullable": True},
                "supervisao": {"type": "boolean"},
            },
        }}},
    }}
    return {"openapi": "3.0.3", "info": {"title": "Rede Saber 60+ · API do MVP", "version": "1.1.0"},
            "paths": paths, "components": {"securitySchemes": {"demo": {"type": "http", "scheme": "bearer"}}}}


def validar(dados, campo):
    valor = dados[campo]
    regra = TIPOS.get(campo, {"type": "string"})
    tipo = regra["type"]
    validadores = {
        "string": lambda: isinstance(valor, str),
        "boolean": lambda: type(valor) is bool,
        "number": lambda: type(valor) in {int, float} and regra["minimum"] <= valor <= regra["maximum"],
        "array": lambda: isinstance(valor, list) and all(isinstance(x, str) and x in regra["items"]["enum"] for x in valor),
    }
    exigir(validadores[tipo]() and ("enum" not in regra or valor in regra["enum"])
           and ("pattern" not in regra or re.fullmatch(regra["pattern"], valor))
           and (regra.get("format") != "date" or date.fromisoformat(valor).isoformat() == valor),
           f"Campo inválido: {campo}.", 422)


class Servidor(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, endereco, handler):
        self.municipios, self.escolas, self.malha = preparar()
        self.escolas_por_codigo = {e["CO_ENTIDADE"]: e for e in self.escolas}
        self.centros = centros_municipais()
        self.plataforma = Plataforma(
            {m["codigo_municipio"] for m in self.municipios},
            escolas=self.escolas_por_codigo,
            centros=self.centros,
        )
        self.sessao = {papel: token_urlsafe(24) for papel in ATORES}
        self.lock = RLock()
        self.arquivos = {
            "/painel_municipios_norte.csv": (conteudo_csv(self.municipios).encode(), "text/csv; charset=utf-8"),
            "/escolas_norte_final.csv": (conteudo_csv(self.escolas).encode(), "text/csv; charset=utf-8"),
            "/estados.geojson": (json.dumps(self.malha).encode(), "application/geo+json"),
        }
        super().__init__(endereco, handler)


class Requisicao(BaseHTTPRequestHandler):
    def enviar(self, status, dados, tipo):
        self.send_response(status)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(dados)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(dados)

    def json(self, dados, status=HTTPStatus.OK):
        self.enviar(status, json.dumps(dados, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def do_GET(self):
        url = urlsplit(self.path)
        caminho = url.path
        if caminho in PAGINAS:
            arquivo = RAIZ / PAGINAS[caminho]
            tipo = mimetypes.guess_type(arquivo.name)[0] or "application/octet-stream"
            if arquivo.suffix == ".webmanifest":
                tipo = "application/manifest+json"
            if arquivo.suffix in {".html", ".css", ".js"}:
                tipo += "; charset=utf-8"
            self.enviar(200, arquivo.read_bytes(), tipo)
        elif caminho in self.server.arquivos:
            self.enviar(200, *self.server.arquivos[caminho])
        elif caminho == "/openapi.json":
            self.json(contrato())
        elif caminho == "/api/config":
            self.json({"papeis": list(ATORES), "cpf": CPF_DEMO, "temas": sorted(TEMAS), "turnos": sorted(TURNOS),
                       "locais": sorted(LOCAIS), "hoje": hoje().isoformat(), "metricas_sinteticas": treinar()[1]})
        elif caminho == "/api/municipios":
            uf = parse_qs(url.query).get("uf", [None])[0]
            self.json([m for m in self.server.municipios if not uf or m["uf"] == uf])
        else:
            self.json({"erro": "Página não encontrada."}, 404)

    def do_POST(self):
        caminho = urlsplit(self.path).path
        try:
            tamanho = int(self.headers.get("Content-Length", "0"))
            exigir(0 < tamanho <= 16384, "Envie um objeto JSON com até 16 KB.", 400)
            dados = json.loads(self.rfile.read(tamanho))
            exigir(isinstance(dados, dict), "Envie um objeto JSON.", 400)
            if caminho == "/api/login":
                papel = dados.get("papel")
                exigir(isinstance(papel, str) and papel in ATORES, "Escolha um papel da demonstração.", 422)
                self.json({"token": self.server.sessao[papel], "papel": papel})
                return
            acao = caminho.removeprefix("/api/")
            exigir(caminho.startswith("/api/") and acao in ACOES, "Operação não encontrada.", 404)
            autorizacao = self.headers.get("Authorization", "")
            papel = next((k for k, v in self.server.sessao.items() if autorizacao == "Bearer " + v), None)
            exigir(papel is not None, "Entre com um papel da demonstração.", 401)
            _, papeis, obrigatorios, opcionais = ACOES[acao]
            exigir(papel in papeis, "Este papel não tem acesso à operação.")
            exigir(set(obrigatorios) <= dados.keys() <= set((*obrigatorios, *opcionais)),
                   "Confira os campos da operação.", 422)
            for campo in dados:
                validar(dados, campo)
            with self.server.lock:
                metodo = "cadastrar" if acao == "cadastro" else acao
                resultado = getattr(self.server.plataforma, metodo)(papel, **dados)
            self.json(resultado)
        except Regra as erro:
            self.json({"erro": str(erro)}, erro.status)
        except (ValueError, UnicodeError):
            self.json({"erro": "Confira o formato dos dados enviados."}, 422)


if __name__ == "__main__":
    from argparse import ArgumentParser
    from .online import servidor_configurado

    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--porta", type=int, default=8000)
    args = parser.parse_args()
    with servidor_configurado(("127.0.0.1", args.porta)) as servidor:
        print(f"Plataforma: http://localhost:{servidor.server_port}", flush=True)
        print(f"Observatório: http://localhost:{servidor.server_port}/observatorio.html", flush=True)
        try:
            servidor.serve_forever()
        except KeyboardInterrupt:
            pass
