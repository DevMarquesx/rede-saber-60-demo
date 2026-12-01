"""Executa o fluxo de cadastro e agendamento em Chrome nos dois modos."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from threading import Thread

from api.saber60.online import ServidorOnline

RAIZ = Path(__file__).resolve().parents[1]


def validar(servidor):
    with servidor, TemporaryDirectory(prefix="rede-saber-chrome-") as perfil:
        thread = Thread(target=servidor.serve_forever, daemon=True)
        thread.start()
        try:
            run(["node", str(RAIZ / "tests" / "interface.cjs"),
                 f"http://localhost:{servidor.server_port}", perfil], check=True, timeout=90)
        finally:
            servidor.shutdown()
            thread.join()


if __name__ == "__main__":
    validar(ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=RAIZ)))
    validar(ServidorOnline(("127.0.0.1", 0)))
