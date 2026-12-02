const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: pause } = require("node:timers/promises");

const [url, perfil, destino = new URL(url).origin] = process.argv.slice(2);
const navegador = process.env.CHROME_PATH || (process.platform === "win32" ?
  "C:/Program Files/Google/Chrome/Application/chrome.exe" : "google-chrome");
const chrome = spawn(navegador,["--headless","--no-first-run","--disable-background-networking",
  ...(process.env.GITHUB_ACTIONS === "true" ? ["--no-sandbox"] : []),
  "--remote-debugging-port=0","--user-data-dir=" + perfil,"about:blank"],
{stdio:"ignore",windowsHide:true});
let erroChrome;
chrome.on("error", erro => { erroChrome = erro; });
let websocket;

async function esperar(descricao, teste) {
  for (let tentativa = 0; tentativa < 240; tentativa++) {
    if (erroChrome) throw erroChrome;
    const valor = await teste();
    if (valor) return valor;
    await pause(100);
  }
  throw new Error("Tempo excedido esperando " + descricao);
}

async function executar() {
  const porta = await esperar("Chrome", async () => {
    try {
      return (await readFile(path.join(perfil,"DevToolsActivePort"),"utf8")).split(/\r?\n/)[0];
    } catch (erro) {
      if (erro.code !== "ENOENT") throw erro;
      return null;
    }
  });
  const resposta = await fetch("http://127.0.0.1:" + porta + "/json/list");
  const [aba] = await resposta.json();
  websocket = new WebSocket(aba.webSocketDebuggerUrl);
  await new Promise((ok, falha) => {
    websocket.addEventListener("open",ok,{once:true});
    websocket.addEventListener("error",falha,{once:true});
  });
  let contador = 0;
  const pendentes = new Map();
  websocket.addEventListener("message", evento => {
    const mensagem = JSON.parse(evento.data);
    const pedido = pendentes.get(mensagem.id);
    if (!pedido) return;
    pendentes.delete(mensagem.id);
    if (mensagem.error) pedido.falha(new Error(mensagem.error.message));
    else pedido.ok(mensagem.result);
  });
  function enviar(method,params={}) {
    const id = ++contador;
    return new Promise((ok,falha)=>{
      pendentes.set(id,{ok,falha});
      websocket.send(JSON.stringify({id,method,params}));
    });
  }
  async function js(expression) {
    const { result, exceptionDetails } = await enviar("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }
  const seletorAcao = 'document.querySelector("#acao")';
  const submit = () => js('document.querySelector("#formulario").requestSubmit()');
  const temAcao = caminho => js(`[...${seletorAcao}.options].some(o=>o.value===${JSON.stringify(caminho)})`);
  const texto = seletor => js(`document.querySelector(${JSON.stringify(seletor)}).textContent`);
  const set = (id,valor)=>js(`document.getElementById(${JSON.stringify(id)}).value=${JSON.stringify(valor)}`);
  async function papel(valor) {
    await js('document.querySelector("#trocar-papel").open = true');
    await clicar(`#lista-papeis [data-papel="${valor}"]`);
    await esperar("papel " + valor,()=>js('!document.querySelector("#papel").disabled && !document.querySelector("#acoes-sessao").hidden'));
  }
  async function acao(nome) {
    await esperar("ação " + nome,()=>temAcao(nome));
    await js(`(() => {
      const botao = [...document.querySelectorAll("button[data-acao]")].find(b=>b.dataset.acao===${JSON.stringify(nome)});
      const menu = botao.closest("details");
      if (menu) menu.open = true;
      botao.click();
    })()`);
  }
  const aguardarMensagem = mensagem => esperar(mensagem,async ()=>(await texto("#mensagem")).includes(mensagem));
  const clicar = seletor => js(`document.querySelector(${JSON.stringify(seletor)}).click()`);

  await enviar("Emulation.setDeviceMetricsOverride",{width:412,height:915,deviceScaleFactor:1,mobile:true});
  await enviar("Page.navigate",{url});
  await esperar("entrada",()=>js('document.querySelector("#painel-entrada")?.hidden === false'));
  assert.equal(await js("location.origin"),destino);
  assert.equal(await js('Boolean(document.querySelector("#alternar-modo"))'),false);
  await clicar("#entrada-cadastro");
  await esperar("cadastro próprio",()=>js('Boolean(document.querySelector("#campo-nome") && document.querySelector("#campo-senha"))'));
  assert.match(await texto("#titulo-operacao"),/Criar cadastro/);
  await papel("coordenacao");
  assert.equal(await temAcao("/api/agendar"),false);
  assert.equal(await texto("#titulo-operacao"),"Comece pelo cadastro");
  await papel("familiar");
  const cpf = process.env.SABER60_TESTE_CPF || "00000000191";
  const senha = "Senha fictícia de teste";
  await set("campo-nome","Maria do Teste");
  await set("campo-senha",senha);
  await set("campo-repetir_senha",senha);
  await js('document.querySelector("#campo-cpf").focus()');
  await enviar("Input.insertText",{text:cpf});
  const cpfFormatado = await js('document.querySelector("#campo-cpf").value');
  assert.match(cpfFormatado,/^\d{3}\.\d{3}\.\d{3}-\d{2}$/);
  const etapa = () => texto('.progresso-cadastro [aria-current="step"]');
  assert.equal(await etapa(),"Conta");
  assert.equal(await js('document.querySelector("[name=temas]").closest(".etapa-cadastro").hidden'),true);
  await submit();
  assert.equal(await etapa(),"Saberes");
  await submit();
  await aguardarMensagem("Escolha pelo menos um tema e um turno");
  await clicar(".controles-etapa button[type=button]");
  assert.equal(await etapa(),"Conta");
  assert.equal(await js('document.querySelector("#campo-cpf").value'),cpfFormatado);
  await submit();
  await clicar('[name=temas][value=Leitura]');
  await clicar('[name=turnos][value=Tarde]');
  await submit();
  assert.equal(await etapa(),"Local");
  await submit();
  await aguardarMensagem("Agora a pessoa idosa precisa confirmar");
  await clicar("#continuar-idoso");
  await esperar("CPF e senha para confirmar",()=>js('!document.querySelector("#painel-entrada").hidden'));
  await set("entrada-cpf",cpfFormatado);
  await set("entrada-senha","senha incorreta");
  await js('document.querySelector("#form-entrada").requestSubmit()');
  await esperar("rejeição de senha",async ()=>(await texto("#erro-entrada")).includes("CPF ou senha incorretos"));
  await set("entrada-senha",senha);
  await js('document.querySelector("#form-entrada").requestSubmit()');
  await esperar("confirmação",()=>js(`${seletorAcao}.value==="/api/confirmar"`));
  assert.equal(await texto("#identificacao-idoso"),"Olá, Maria do Teste");
  assert.equal(await temAcao("mapa-escolas"),false);
  await submit();
  await aguardarMensagem("Confirme a leitura");
  await js('document.querySelector("#campo-aceite").checked=true');
  await submit();
  await esperar("mapa",()=>js('!document.querySelector("#painel-escolas").hidden'));
  await enviar("Browser.grantPermissions",{origin:destino,permissions:["geolocation"]});
  await enviar("Emulation.setGeolocationOverride",{latitude:-1.45,longitude:-48.49,accuracy:20});
  await esperar("escolas",()=>js('Boolean(document.querySelector("#lista-escolas-proximas button"))'));
  await clicar("#usar-localizacao");
  await esperar("localização",async ()=>(await texto("#origem-status")).includes("localização do aparelho"));
  assert.match(await texto("#escola-mais-proxima"),/Mais próxima/);
  await clicar("#ajustar-origem > summary");
  await set("endereco-cep","123");
  await clicar("#buscar-cep");
  assert.match(await texto("#cep-status"),/8 números/);
  await set("endereco-cep","");
  await js('document.querySelector("#endereco-cep").focus()');
  await enviar("Input.insertText",{text:"66053000"});
  assert.equal(await js('document.querySelector("#endereco-cep").value'),"66053-000");
  await clicar("#buscar-cep");
  await esperar("rua preenchida pelo CEP",()=>js('document.querySelector("#endereco-rua").value.includes("Souza Franco")'));
  assert.equal(await js('document.querySelector("#endereco-cidade").value'),"Belém");
  await js('document.querySelector("#form-endereco").requestSubmit()');
  await esperar("endereço encontrado no mapa",()=>js('Boolean(document.querySelector("#endereco-resultados button"))'));
  assert.match(await texto("#endereco-resultados"),/Ponto aproximado/);
  // Uma edição invalida o ponto oferecido, evitando confirmar um endereço antigo.
  await js('document.querySelector("#endereco-rua").dispatchEvent(new Event("input",{bubbles:true}))');
  assert.equal(await js('document.querySelector("#endereco-resultados").children.length'),0);
  await js('document.querySelector("#form-endereco").requestSubmit()');
  await esperar("nova consulta do endereço",()=>js('Boolean(document.querySelector("#endereco-resultados button"))'));
  await clicar("#endereco-resultados button");
  assert.match(await texto("#origem-status"),/Partida:.*Souza Franco/);
  assert.match(await texto("#endereco-status"),/distâncias das escolas foram atualizadas/);
  assert.equal(await js('document.querySelector("#origem-municipio").value'),"");
  assert.match(await texto("#escola-mais-proxima"),/Mais próxima/);
  assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'),true);
  await clicar("#lista-escolas-proximas button");
  await esperar("revisão da escola",()=>js('!document.querySelector("#painel-escola-confirmacao").hidden'));
  assert.equal(await texto("#titulo-escola-confirmacao"),"Confirme sua escola");
  assert.equal(await js('document.querySelector("#painel-escolas").hidden'),true);
  assert.match(await texto("#confirmacao-escola-distancia"),/km em linha reta/);
  const nome = await texto("#confirmacao-escola-nome");
  const escolhaGravada = () => js(`(async () => {
    const {token,perfil_id} = JSON.parse(sessionStorage.getItem("rede-saber-sessao-v2:api"));
    const consulta = await fetch("/api/consultar", {
      method:"POST", headers: {"Content-Type":"application/json",Authorization:"Bearer "+token},
      body:JSON.stringify({perfil_id}),
    });
    return (await consulta.json()).escola_preferida?.nome ?? null;
  })()`);
  assert.equal(await escolhaGravada(),null);
  await clicar("#voltar-mapa");
  await esperar("retorno ao mapa",()=>js('!document.querySelector("#painel-escolas").hidden && Boolean(document.querySelector("#lista-escolas-proximas button"))'));
  await clicar("#lista-escolas-proximas button");
  await clicar("#confirmar-escola");
  await esperar("escola confirmada",async ()=>(await texto("#titulo-escola-confirmacao")) === "Escola confirmada");
  assert.equal(await escolhaGravada(),nome);
  await js("window.antesDaRecarga = true");
  await enviar("Page.reload");
  await esperar("tela da escola após recarregar",()=>js('!window.antesDaRecarga && document.querySelector("#painel-escola-confirmacao")?.hidden === false'));
  assert.equal(await texto("#confirmacao-escola-nome"),nome);
  await clicar("#sair-conta");
  await esperar("saída da conta",()=>js('!document.querySelector("#painel-entrada").hidden'));
  await set("entrada-cpf",cpfFormatado);
  await set("entrada-senha",senha);
  await js('document.querySelector("#form-entrada").requestSubmit()');
  await esperar("escola depois de entrar de novo",()=>js('!document.querySelector("#painel-escola-confirmacao").hidden'));
  assert.equal(await texto("#confirmacao-escola-nome"),nome);

  await papel("triagem");
  await acao("/api/certidao");
  await submit();
  await aguardarMensagem("Operação concluída");
  await papel("escola");
  await acao("/api/publicar");
  await esperar("seleção da escola do encontro",()=>js('Boolean(document.querySelector("#campo-escola_id").value)'));
  assert.equal(await js('document.querySelector("#campo-escola_id").selectedOptions[0].textContent'),nome);
  await submit();
  await aguardarMensagem("Operação concluída");
  await acao("/api/sugerir");
  await submit();
  await aguardarMensagem("1 sugestão");
  assert.match(await texto("#resumo"),/Probabilidade simulada/);

  await papel("coordenacao");
  await acao("/api/aprovar");
  await submit();
  await aguardarMensagem("O responsável legal precisa autorizar");
  assert.equal(await temAcao("/api/agendar"),false);
  await papel("responsavel");
  await acao("/api/autorizar");
  await js('document.querySelector("#campo-ativo").checked=true');
  await submit();
  await aguardarMensagem("Tudo pronto para marcar");
  await clicar("#continuar-agendamento");
  await esperar("formulário de agendamento",()=>js('Boolean(document.querySelector("#campo-horario"))'));
  const dia = await js('document.querySelector("#campo-dia").value');
  await set("campo-horario","14:30");
  await js('document.querySelector("#campo-supervisor").checked=true');
  await submit();
  await aguardarMensagem("O encontro foi confirmado");
  assert.equal(await texto("#titulo-operacao"),"Encontro marcado");
  const detalhes = await texto("#resumo");
  assert.ok(detalhes.includes(dia.split("-").reverse().join("/")));
  assert.ok(detalhes.includes("14:30 (Brasília)"));
  assert.ok(detalhes.includes(nome));
  assert.match(detalhes,/Código do encontro[\da-f-]{36}/i);
  await enviar("Page.navigate",{url:new URL("/observatorio.html",destino).href});
  await esperar("indicadores do Observatório",()=>js('Boolean(document.querySelector("#tabela tbody tr"))'));
  assert.match(await texto("#tabela thead"),/Fora da escola/);
  await set("ordem","foraEscola");
  await js('document.getElementById("ordem").dispatchEvent(new Event("change"))');
  const taxas = await js(`[...document.querySelectorAll("#tabela tbody tr")].map(linha =>
    Number(linha.cells[4].textContent.replace("%","").replace(",",".")))`);
  assert.equal(taxas.length,450);
  assert.ok(taxas.every((valor,i)=>Number.isFinite(valor) && (!i || valor <= taxas[i-1])));
  console.log("Cadastro, consentimento, GPS, CEP, endereço, distância, escola, aprovações e agendamento verificados em",url);
}

executar().catch(erro=>{ console.error(erro); process.exitCode = 1; }).finally(()=>{
  websocket?.close();
  chrome.kill();
});
