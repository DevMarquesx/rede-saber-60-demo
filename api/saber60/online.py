"""API HTTP e autenticação das contas da pessoa idosa."""

from collections import OrderedDict
from dataclasses import dataclass, field
from http import HTTPStatus
import json
import os
from pathlib import Path
from secrets import token_bytes, token_urlsafe
from time import monotonic
from urllib.parse import urlsplit

from .contas import BancoIndisponivel, RepositorioContas, chave_cpf, conferir_senha, proteger_senha
from .localizacao import Localizador
from .plataforma import ATORES, Plataforma, Regra, cpf_valido, exigir
from .servidor import ACOES, TIPOS, Requisicao, Servidor, contrato, corpo_schema, validar

TEMPO_SESSAO = 2 * 60 * 60
MAX_SESSOES = 128
MAX_EVENTOS = 2_000
TEMPO_BLOQUEIO = 15 * 60
MAX_TENTATIVAS = 5
ESTADO = ("perfis", "pedidos", "pareamentos", "encontros", "auditoria", "autorizacao")
CADASTRO = ("nome", "cpf", "senha", *ACOES["cadastro"][2][1:])
CADASTRO_OPCIONAIS = ACOES["cadastro"][3]


@dataclass
class Cenario:
    plataforma: Plataforma
    tokens: dict = field(default_factory=dict)
    atividade: float = field(default_factory=monotonic)
    chave_conta: str | None = None
    nome: str = ""
    versao: int = 0

    def salvar_estado(self):
        return json.dumps({campo: getattr(self.plataforma, campo) for campo in ESTADO}, ensure_ascii=False)

    def restaurar_estado(self, estado):
        dados = json.loads(estado)
        for campo in ESTADO:
            setattr(self.plataforma, campo, dados[campo])

    def dados_fluxo(self):
        p = self.plataforma
        perfil = next(iter(p.perfis), "")
        pedido = next(reversed(p.pedidos), "")
        par = next((id_ for id_, item in p.pareamentos.items() if item["pedido"] == pedido), "")
        encontro = next((id_ for id_, item in reversed(p.encontros.items()) if item["par"] == par), "")
        return {"perfil_id": perfil, "pedido_id": pedido, "par_id": par, "encontro": encontro,
                "pareamento_aprovado": p.pareamentos.get(par, {}).get("status") == "aprovado",
                "responsavel_autorizou": bool(p.autorizacao.get(pedido, {}).get("ativo"))}


class ServidorOnline(Servidor):
    def __init__(self, endereco, contas=None, segredo=None):
        super().__init__(endereco, RequisicaoOnline)
        self.codigos = {m["codigo_municipio"] for m in self.municipios}
        self.cenarios = OrderedDict()
        self.contas = contas if contas is not None else RepositorioContas()
        self.segredo_contas = segredo if segredo is not None else token_bytes(32)
        self.tentativas = OrderedDict()
        self.localizador = Localizador()
        self.credencial_cega = proteger_senha(token_urlsafe(24))

    def server_close(self):
        super().server_close()
        if hasattr(self, "contas"):
            self.contas.fechar()

    def novo_cenario(self):
        return Cenario(Plataforma(self.codigos, escolas=self.escolas_por_codigo,
                                  centros=self.centros, contas_externas=True))

    def guardar_cenario(self, cenario):
        if len(self.cenarios) >= MAX_SESSOES:
            self.cenarios.popitem(last=False)
        chave = token_urlsafe(18)
        self.cenarios[chave] = cenario
        return chave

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
        chave, cenario, papel_atual = self.sessao_ativa(autorizacao)
        if papel == "idoso":
            exigir(papel_atual == "idoso", "Entre com CPF e senha para acessar sua conta.", 401)
            return self.dados_entrada(cenario, autorizacao.removeprefix("Bearer "))
        nova = cenario is None
        if nova:
            cenario = self.novo_cenario()
            chave = self.guardar_cenario(cenario)
        token = next((valor for valor, funcao in cenario.tokens.items() if funcao == papel), None)
        if not token:
            token = chave + "." + token_urlsafe(32)
            cenario.tokens[token] = papel
        return {"token": token, "papel": papel, "nova_sessao": nova}

    def dados_entrada(self, cenario, token):
        return {"token": token, "papel": "idoso", "nome": cenario.nome, **cenario.dados_fluxo()}

    def emitir_entrada(self, chave, cenario):
        token = chave + "." + token_urlsafe(32)
        anteriores = [t for t, papel in cenario.tokens.items() if papel == "idoso"]
        if len(anteriores) >= 8:
            cenario.tokens.pop(anteriores[0])
        cenario.tokens[token] = "idoso"
        cenario.atividade = monotonic()
        self.cenarios.move_to_end(chave)
        return self.dados_entrada(cenario, token)

    def cadastrar_conta(self, cenario, papel, dados):
        validar_campos(dados, CADASTRO, CADASTRO_OPCIONAIS)
        cpf = dados["cpf"]
        exigir(cpf_valido(cpf), "Confira os dígitos do CPF.", 422)
        nome = " ".join(dados["nome"].split())
        exigir(2 <= len(nome) <= 100 and nome.isprintable(), "Informe o nome da pessoa idosa.", 422)
        senha = dados["senha"]
        exigir(8 <= len(senha) <= 128, "Escolha uma senha de 8 a 128 caracteres.", 422)
        exigir(not cenario.chave_conta, "Este cadastro já está vinculado à sessão.", 409)
        chave = chave_cpf(cpf, self.segredo_contas)
        antes = cenario.salvar_estado()
        try:
            perfil = cenario.plataforma.cadastrar(papel, **{k: v for k, v in dados.items() if k not in {"nome", "senha"}})
            exigir(self.contas.criar(chave, nome, proteger_senha(senha), cenario.salvar_estado()),
                   "CPF já cadastrado. Entre com CPF e senha.", 409)
        except (BancoIndisponivel, Regra):
            cenario.restaurar_estado(antes)
            raise
        cenario.chave_conta = chave
        cenario.nome = nome
        return perfil

    def entrar(self, dados):
        validar_campos(dados, ("cpf", "senha"))
        cpf, senha = dados["cpf"], dados["senha"]
        exigir(cpf_valido(cpf) and 1 <= len(senha) <= 128, "CPF ou senha incorretos.", 401)
        chave_conta = chave_cpf(cpf, self.segredo_contas)
        instante = monotonic()
        inicio, erros = self.tentativas.get(chave_conta, (instante, 0))
        if instante - inicio >= TEMPO_BLOQUEIO:
            inicio, erros = instante, 0
        exigir(erros < MAX_TENTATIVAS, "Muitas tentativas. Aguarde 15 minutos para tentar novamente.", 429)
        conta = self.contas.buscar(chave_conta)
        confere = conferir_senha(senha, conta.credencial if conta else self.credencial_cega)
        if not conta or not confere:
            self.tentativas[chave_conta] = (inicio, erros + 1)
            self.tentativas.move_to_end(chave_conta)
            if len(self.tentativas) > 4096:
                self.tentativas.popitem(last=False)
            raise Regra("CPF ou senha incorretos.", 401)
        self.tentativas.pop(chave_conta, None)
        for chave, cenario in list(self.cenarios.items()):
            if cenario.chave_conta == chave_conta:
                if monotonic() - cenario.atividade <= TEMPO_SESSAO:
                    if cenario.versao != conta.versao:
                        cenario.restaurar_estado(conta.estado)
                        cenario.versao = conta.versao
                    return self.emitir_entrada(chave, cenario)
                self.cenarios.pop(chave)
        cenario = self.novo_cenario()
        cenario.chave_conta, cenario.nome, cenario.versao = chave_conta, conta.nome, conta.versao
        cenario.restaurar_estado(conta.estado)
        return self.emitir_entrada(self.guardar_cenario(cenario), cenario)

    def persistir(self, cenario, antes):
        try:
            salvo = self.contas.atualizar(cenario.chave_conta, cenario.salvar_estado(), cenario.versao)
            if not salvo:
                atual = self.contas.buscar(cenario.chave_conta)
                if atual:
                    cenario.restaurar_estado(atual.estado)
                    cenario.versao = atual.versao
                else:
                    cenario.restaurar_estado(antes)
                raise Regra("O cadastro foi atualizado em outro acesso. Tente novamente.", 409)
        except BancoIndisponivel:
            cenario.restaurar_estado(antes)
            raise
        cenario.versao += 1


def validar_campos(dados, obrigatorios, opcionais=()):
    exigir(set(obrigatorios) <= dados.keys() <= set((*obrigatorios, *opcionais)),
           "Confira os campos da operação.", 422)
    for campo in dados:
        validar(dados, campo)


def contrato_online():
    spec = contrato()
    spec["info"]["version"] = "1.3.0"
    spec["info"]["description"] = (
        "A pessoa idosa entra com CPF e senha. Os papéis institucionais usam o token do cenário."
    )
    spec["paths"]["/api/login"]["post"]["summary"] = "Acessar um papel do cenário"
    spec["paths"]["/api/login"]["post"]["description"] = (
        "O papel de pessoa idosa exige um token emitido após entrar na conta."
    )
    spec["paths"]["/api/cadastro"]["post"]["description"] = "Papéis da demo: familiar, cras."
    campos = (*CADASTRO, *CADASTRO_OPCIONAIS)
    cadastro = spec["paths"]["/api/cadastro"]["post"]["requestBody"]["content"]["application/json"]["schema"]
    cadastro["required"] = list(CADASTRO)
    cadastro["properties"] = {campo: TIPOS.get(campo, {"type": "string"}) for campo in campos}
    for caminho, titulo, campos, exigidos in [
        ("cadastro_idoso", "Criar cadastro da pessoa idosa", campos, (*CADASTRO, "aceite")),
        ("entrar", "Entrar com CPF e senha", ("cpf", "senha"), ("cpf", "senha")),
    ]:
        spec["paths"]["/api/" + caminho] = {"post": {
            "summary": titulo,
            "requestBody": corpo_schema({"type": "object", "required": list(exigidos), "additionalProperties": False,
                                         "properties": {c: TIPOS.get(c, {"type": "string"}) for c in campos}}),
            "responses": {"200": {"description": "Acesso autorizado"}, "401": {"description": "Credenciais inválidas"},
                          "409": {"description": "Cadastro já existe"}, "422": {"description": "Campos inválidos"},
                          "429": {"description": "Limite de tentativas"}},
        }}
    spec["paths"]["/api/sair"] = {"post": {
        "summary": "Encerrar o acesso", "security": [{"demo": []}],
        "responses": {"200": {"description": "Acesso encerrado"}},
    }}
    spec["paths"]["/healthz"] = {
        "get": {"summary": "Verificar disponibilidade", "responses": {"200": {"description": "API disponível"}}},
    }
    spec["paths"]["/api/reiniciar"] = {
        "post": {"summary": "Reiniciar o cenário atual", "security": [{"demo": []}],
                 "responses": {"200": {"description": "Cenário descartado"}, "401": {"description": "Sessão necessária"}}},
    }
    for rota, titulo, obrigatorios, campos in [
        ("cep", "Preencher endereço pelo CEP (ViaCEP)", ["cep"], ["cep"]),
        ("localizar_endereco", "Localizar rua no OpenStreetMap", ["rua", "cidade", "uf"],
         ["rua", "numero", "bairro", "cidade", "uf"]),
    ]:
        spec["paths"]["/api/" + rota] = {"post": {
            "summary": titulo, "security": [{"demo": []}],
            "requestBody": corpo_schema({"type": "object", "required": obrigatorios,
                                         "additionalProperties": False,
                                         "properties": {c: {"type": "string"} for c in campos}}),
            "responses": {str(c): {"description": d} for c, d in (
                (200, "Endereço encontrado"), (401, "Entre na conta"), (403, "Confirme a participação"),
                (404, "Endereço não encontrado"), (422, "Endereço inválido"),
                (429, "Aguarde antes de consultar novamente"), (503, "Serviço de localização indisponível"))},
        }}
    return spec


class RequisicaoOnline(Requisicao):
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
            if caminho in {"/api/cep", "/api/localizar_endereco"}:
                with self.server.lock:
                    _, cenario, papel = self.server.sessao_ativa(auth)
                    exigir(cenario is not None, "Entre na sua conta para buscar o endereço.", 401)
                    exigir(papel == "idoso" and any(p["consentimento_programa"] for p in cenario.plataforma.perfis.values()),
                           "Confirme sua participação antes de buscar o endereço.", 403)
                # Rede externa fora do lock das contas. Endereço nunca entra nos logs ou no banco.
                metodo = self.server.localizador.cep if caminho == "/api/cep" else self.server.localizador.endereco
                self.json(metodo(dados))
                return
            with self.server.lock:
                if caminho == "/api/login":
                    papel = dados.get("papel")
                    exigir(isinstance(papel, str) and papel in ATORES, "Escolha um papel da demonstração.", 422)
                    resultado = self.server.login(papel, auth)
                elif caminho == "/api/entrar":
                    resultado = self.server.entrar(dados)
                elif caminho == "/api/cadastro_idoso":
                    cenario = self.server.novo_cenario()
                    self.server.cadastrar_conta(cenario, "idoso", dados)
                    resultado = self.server.emitir_entrada(self.server.guardar_cenario(cenario), cenario)
                elif caminho == "/api/sair":
                    _, cenario, _ = self.server.sessao_ativa(auth)
                    if cenario:
                        cenario.tokens.pop(auth.removeprefix("Bearer "), None)
                    resultado = {"status": "encerrado"}
                else:
                    resultado = self.operar(caminho, dados, auth)
            self.json(resultado)
        except Regra as erro:
            self.json({"erro": str(erro)}, erro.status)
        except BancoIndisponivel as erro:
            self.json({"erro": str(erro)}, HTTPStatus.SERVICE_UNAVAILABLE)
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
        if acao == "cadastro":
            exigir(papel != "idoso", "Use a tela de cadastro da pessoa idosa.")
            return self.server.cadastrar_conta(cenario, papel, dados)
        validar_campos(dados, obrigatorios, opcionais)
        exigir(len(cenario.plataforma.auditoria) < MAX_EVENTOS, "O cenário chegou ao limite. Reinicie para fazer outra demonstração.", 409)
        if acao == "consultar" or not cenario.chave_conta:
            return getattr(cenario.plataforma, acao)(papel, **dados)
        antes = cenario.salvar_estado()
        resultado = getattr(cenario.plataforma, acao)(papel, **dados)
        if cenario.salvar_estado() != antes:
            self.server.persistir(cenario, antes)
        return resultado


def servidor_configurado(endereco):
    url = os.environ.get("SABER60_DATABASE_URL")
    segredo = os.environ.get("SABER60_SEGREDO")
    if url or os.environ.get("RENDER") == "true":
        if not url or not segredo or len(segredo) < 32:
            raise SystemExit("Configure SABER60_DATABASE_URL e SABER60_SEGREDO no ambiente do serviço.")
        return ServidorOnline(endereco, RepositorioContas(url=url), segredo.encode())

    caminho = Path(os.environ.get("SABER60_DB_PATH", "saber60.sqlite3"))
    chave = caminho.with_suffix(".segredo")
    try:
        with os.fdopen(os.open(chave, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as arquivo:
            arquivo.write(token_bytes(32))
    except FileExistsError:
        pass
    segredo_local = chave.read_bytes()
    if len(segredo_local) != 32:
        raise SystemExit("O arquivo local com a chave dos cadastros está inválido.")
    return ServidorOnline(endereco, RepositorioContas(caminho), segredo_local)


if __name__ == "__main__":
    with servidor_configurado(("0.0.0.0", int(os.environ.get("PORT", "10000")))) as servidor:
        print(f"Rede Saber 60+ API · porta {servidor.server_port}", flush=True)
        try:
            servidor.serve_forever()
        except KeyboardInterrupt:
            pass
