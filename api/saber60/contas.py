"""Credenciais e progresso persistente da pessoa idosa."""

from contextlib import contextmanager
from dataclasses import dataclass
from hashlib import scrypt
from hmac import compare_digest, digest
from secrets import token_bytes
import sqlite3


class BancoIndisponivel(Exception):
    pass


def chave_cpf(cpf, segredo):
    numeros = "".join(numero for numero in cpf if numero.isascii() and numero.isdigit())
    return digest(segredo, numeros.encode(), "sha256").hex()


def proteger_senha(senha, sal=None):
    sal = bytes.fromhex(sal) if sal else token_bytes(16)
    hash_senha = scrypt(senha.encode(), salt=sal, n=2**16, r=8, p=2, maxmem=96 * 1024**2)
    return sal.hex() + ":" + hash_senha.hex()


def conferir_senha(senha, credencial):
    sal, _, _ = credencial.partition(":")
    calculada = proteger_senha(senha, sal)
    return compare_digest(calculada, credencial)


@dataclass(frozen=True)
class Conta:
    nome: str
    credencial: str
    estado: str
    versao: int


class RepositorioContas:
    def __init__(self, caminho=":memory:", url=None):
        self.url = url
        if url:
            import psycopg
            self.driver = psycopg
        else:
            self.driver = sqlite3
            self.sqlite = sqlite3.connect(caminho, check_same_thread=False)
        if url and self.executar("SELECT to_regclass('public.saber60_contas')", retornar=True)[0]:
            return
        self.executar("""
            CREATE TABLE IF NOT EXISTS saber60_contas (
                chave TEXT PRIMARY KEY,
                nome TEXT NOT NULL,
                credencial TEXT NOT NULL,
                estado TEXT NOT NULL,
                versao INTEGER NOT NULL
            )
        """)

    @contextmanager
    def conexao(self):
        try:
            if self.url:
                with self.driver.connect(self.url, connect_timeout=5, sslmode="require") as conexao:
                    yield conexao
            else:
                with self.sqlite as conexao:
                    yield conexao
        except self.driver.Error:
            raise BancoIndisponivel("O cadastro está temporariamente indisponível. Tente novamente.") from None

    def executar(self, sql, parametros=(), retornar=False):
        with self.conexao() as conexao:
            cursor = conexao.execute(sql.replace("?", "%s") if self.url else sql, parametros)
            return cursor.fetchone() if retornar else cursor.rowcount

    def buscar(self, chave):
        linha = self.executar("SELECT nome, credencial, estado, versao FROM saber60_contas WHERE chave = ?",
                              (chave,), retornar=True)
        return Conta(*linha) if linha else None

    def criar(self, chave, nome, credencial, estado):
        return self.executar(
            "INSERT INTO saber60_contas (chave, nome, credencial, estado, versao) VALUES (?, ?, ?, ?, 0) "
            "ON CONFLICT (chave) DO NOTHING",
            (chave, nome, credencial, estado),
        ) == 1

    def atualizar(self, chave, estado, versao):
        return self.executar(
            "UPDATE saber60_contas SET estado = ?, versao = versao + 1 WHERE chave = ? AND versao = ?",
            (estado, chave, versao),
        ) == 1

    def fechar(self):
        if not self.url:
            self.sqlite.close()
