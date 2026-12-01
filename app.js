const $ = id => document.getElementById(id);
const modoServidor = document.body.hasAttribute("data-api");
const modoOnline = !modoServidor && new URLSearchParams(window.location.search).get("modo") === "api";
const apiBase = modoServidor ? window.location.origin : modoOnline ? "https://rede-saber-60-api-devmarquesx.onrender.com" : "";
const storage = "rede-saber-sessao-v2:" + (apiBase ? "api" : "navegador");
const vazio = () => ({ token: "", papel: "", perfil_id: "", pedido_id: "", par_id: "", encontro: "", municipio: "", escola: null, confirmacaoPendente: null });
const ses = vazio();
try { Object.assign(ses, JSON.parse(sessionStorage.getItem(storage))); } catch { /* Estado desta página. */ }
function guardar() {
  try { sessionStorage.setItem(storage, JSON.stringify(ses)); } catch { /* Estado desta página. */ }
}
const papeis = {
  familiar: "Familiar ou cuidador", idoso: "Pessoa idosa", cras: "Profissional do CRAS",
  escola: "Escola", coordenacao: "Coordenação", responsavel: "Responsável legal", triagem: "Equipe de triagem",
};
const rotulos = {
  perfil_id: "Identificador do perfil", pedido_id: "Identificador do pedido",
  par_id: "Identificador do pareamento", encontro: "Identificador do encontro",
  cpf: "CPF da pessoa a cadastrar", temas: "Saberes", turnos: "Turnos disponíveis",
  municipio: "Município", distancia: "Distância máxima em km", experiencia: "Já participou de atividade semelhante",
  vinculo: "Vínculo", tema: "Tema do pedido", turno: "Turno", status: "Resultado da certidão",
  ativo: "Ativar", aprovado: "Aprovar sugestão", dia: "Data", local: "Local institucional",
  supervisor: "Confirmo a presença de um profissional supervisor", presente: "Participante presente",
  aceite: "Confirmo a leitura da finalidade e desejo prosseguir",
};
let config, municipios, operacoes;
const titulos = {"/api/certidao": "Registrar certidão"};
const rotaEscola = "/api/preferencia_escola";
const rotaConfirmacao = "/api/confirmar";
const mapaEscolas = "mapa-escolas";

function option(value, label = value) {
  const item = document.createElement("option");
  item.value = value;
  item.textContent = label;
  return item;
}

async function api(path, payload) {
  if (!apiBase) return window.redeSaberDemo.api(path, payload, ses.token);
  const headers = {Accept: "application/json"};
  if (payload !== undefined) {
    headers["Content-Type"] = "application/json";
    if (ses.token) headers.Authorization = "Bearer " + ses.token;
  }
  const resposta = await fetch(apiBase + path, {
    headers,
    ...(payload === undefined ? {} : {method:"POST",body:JSON.stringify(payload)}),
  });
  if (!(resposta.headers.get("Content-Type") || "").includes("application/json")) {
    throw new Error("A API está iniciando. Aguarde um instante e tente novamente.");
  }
  const dados = await resposta.json();
  if (resposta.status === 401 && path !== "/api/login") {
    Object.assign(ses,vazio());
    guardar();
    atualizarSessao();
    statusAcesso("Sua sessão expirou. Selecione um papel para continuar.",true);
    $("tentar").hidden = false;
  }
  if (!resposta.ok) throw new Error(dados.erro || "A operação falhou.");
  return dados;
}

function statusAcesso(texto, erro = false) {
  $("acesso-status").textContent = texto;
  $("acesso-status").dataset.erro = erro;
}

function formatarCpf(campo) {
  const valor = campo.value;
  const posicao = campo.selectionStart ?? valor.length;
  const digitosAntes = valor.slice(0,posicao).replace(/\D/g,"").length;
  const formatado = valor.replace(/\D/g,"").slice(0,11)
    .replace(/^(\d{3})(\d)/,"$1.$2")
    .replace(/^(\d{3}\.\d{3})(\d)/,"$1.$2")
    .replace(/^(\d{3}\.\d{3}\.\d{3})(\d)/,"$1-$2");
  if (valor === formatado) return;
  campo.value = formatado;
  const posicoes = [...formatado.matchAll(/\d/g)];
  const cursor = digitosAntes === 0 ? 0 : (posicoes[digitosAntes-1]?.index ?? formatado.length-1) + 1;
  campo.setSelectionRange(cursor,cursor);
}

function apagarSeparadorCpf(evento) {
  const campo = evento.currentTarget;
  const cursor = campo.selectionStart;
  if (!evento.cancelable || cursor !== campo.selectionEnd) return;
  const paraTras = evento.inputType === "deleteContentBackward";
  if (!paraTras && evento.inputType !== "deleteContentForward") return;
  const posSeparador = paraTras ? cursor-1 : cursor;
  if (![".","-"].includes(campo.value[posSeparador])) return;
  const inicio = paraTras ? cursor-2 : cursor;
  evento.preventDefault();
  campo.setRangeText("",inicio,inicio+2,"start");
  formatarCpf(campo);
}

function cpfValido(valor) {
  const texto = valor.trim();
  if (!/^(?:[0-9]{11}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2})$/.test(texto)) return false;
  const digitos = texto.replace(/\D/g, "").split("").map(Number);
  if (digitos.every(n => n === digitos[0])) return false;
  for (const pos of [9, 10]) {
    const soma = digitos.slice(0,pos).reduce((total,n,i)=>total+n*(pos+1-i),0);
    if ((soma * 10 % 11) % 10 !== digitos[pos]) return false;
  }
  return true;
}

function mensagem(texto, erro = false) {
  $("mensagem").textContent = texto;
  $("mensagem").dataset.erro = erro;
  $("resumo").hidden = true;
  $("continuar-idoso").hidden = true;
}

function mostrarConfirmacaoPendente() {
  mensagem("Cadastro enviado. Agora a pessoa idosa precisa confirmar.");
  $("continuar-idoso").hidden = false;
}

function mostrar(linhas) {
  const resumo = $("resumo");
  resumo.replaceChildren();
  for (const [chave, valor] of linhas) {
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = chave;
    dd.textContent = valor;
    resumo.append(dt, dd);
  }
  resumo.hidden = !linhas.length;
}

const percentual = new Intl.NumberFormat("pt-BR", {style:"percent", maximumFractionDigits:1});
function apresentar(acao, valor, payload) {
  const idCampo = {cadastro:"perfil_id", publicar:"pedido_id", agendar:"encontro"}[acao];
  if (idCampo) ses[idCampo] = valor.id;
  if (acao === "cadastro") {
    ses.municipio = payload.municipio;
    ses.confirmacaoPendente = valor.status === "aguardando confirmação do idoso";
  }
  if (acao === "confirmar" || acao === "retirar") ses.confirmacaoPendente = false;
  if (acao === "consultar") {
    if (valor.municipio) ses.municipio = valor.municipio;
    if (valor.escola_preferida) ses.escola = valor.escola_preferida;
    if (ses.escola) {
      valor = {...valor, escola_preferida:ses.escola.nome + " · " + ses.escola.municipio};
      if (ses.escola.distancia_km != null) valor.distancia_ate_a_escola =
        ses.escola.distancia_km.toLocaleString("pt-BR") + " km em linha reta";
    }
  }
  if (acao === "publicar") ses.par_id = ses.encontro = "";
  guardar();
  if (acao === "cadastro" && ses.confirmacaoPendente) {
    mostrarConfirmacaoPendente();
    $("continuar-idoso").focus();
    return;
  }
  if (acao === "confirmar") {
    $("acao").value = mapaEscolas;
    render();
    $("cadastro-confirmado").hidden = false;
    $("titulo-escolas").focus();
    return;
  }
  if (acao === "sugerir") {
    const primeiro = valor[0];
    ses.par_id = primeiro?.id || "";
    guardar();
    mensagem(valor.length ? `${valor.length} sugestão(ões) disponível(is).` : "Nenhum perfil elegível.");
    if (primeiro) mostrar([
      ["Pareamento", primeiro.id], ["Chance de continuidade", percentual.format(primeiro.probabilidade)],
      ["Distância estimada", primeiro.distancia_estimada_km + " km"],
      ...Object.entries(primeiro.contribuicoes_logit).map(([nome, efeito]) => [nome + " (logit)", String(efeito)]),
    ]);
    return;
  }
  mensagem("Operação concluída.");
  mostrar(Object.entries(valor).map(([nome, val]) => [
    rotulos[nome] || nome.replaceAll("_"," "), typeof val === "boolean" ? (val ? "Sim" : "Não") : String(val),
  ]));
}

function campo(nome, spec, obrigatorio, acao) {
  const titulo = rotulos[nome] || nome;
  if (spec.type === "array") {
    const set = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = titulo;
    set.append(legend);
    for (const valor of spec.items.enum) {
      const label = document.createElement("label");
      label.className = "check";
      const caixa = document.createElement("input");
      caixa.type = "checkbox";
      caixa.name = nome;
      caixa.value = valor;
      caixa.checked = valor === "Leitura" || valor === "Tarde";
      label.append(caixa, valor);
      set.append(label);
    }
    return set;
  }
  const wrapper = document.createElement("div");
  const label = document.createElement("label");
  label.htmlFor = "campo-" + nome;
  label.textContent = titulo;
  const input = document.createElement(spec.enum || nome === "municipio" ? "select" : "input");
  input.id = label.htmlFor;
  input.name = nome;
  if (input.tagName === "SELECT") {
    const itens = nome === "municipio" ? municipios.map(m => [m.codigo_municipio, m.municipio]) : spec.enum.map(v => [v,v]);
    input.append(...itens.map(item => option(...item)));
    input.value = ({municipio:"1501402", tema:"Leitura", turno:"Tarde", status:"aprovada", local:"Escola", vinculo:"filho"})[nome] || itens[0][0];
  } else if (spec.type === "boolean") {
    input.type = "checkbox";
    input.checked = ["aprovado","presente"].includes(nome);
    label.className = "check";
    if (nome === "ativo") label.textContent = acao === "saude" ? "Conceder consentimento de saúde" : "Autorizar a participação da criança";
    if (nome === "aceite" && acao === "confirmar") label.textContent = "Confirmo meu cadastro e autorizo o vínculo com meu responsável, se houver.";
    label.prepend(input);
    wrapper.append(label);
    return wrapper;
  } else {
    input.type = spec.format === "date" ? "date" : spec.type === "number" ? "number" : "text";
    input.value = ses[nome] || ({dia:config.hoje, distancia:"10"})[nome] || "";
    if (nome === "cpf") {
      input.inputMode = "numeric";
      input.autocomplete = "off";
      input.addEventListener("input", () => formatarCpf(input));
      input.addEventListener("beforeinput", apagarSeparadorCpf);
    }
    if (nome === "dia") input.min = config.hoje;
    if (spec.type === "number") {
      input.min = spec.minimum;
      input.max = spec.maximum;
      input.step = "0.5";
    }
  }
  if (obrigatorio) input.required = true;
  wrapper.append(label, input);
  return wrapper;
}

async function salvarEscola(escolha) {
  const perfil = ses.perfil_id;
  let salva = escolha;
  if (perfil && operacoes[rotaEscola]) {
    const dados = {perfil_id:perfil,escola_id:escolha.escola_id};
    if (escolha.distancia_km != null) dados.distancia_km = escolha.distancia_km;
    salva = await api(rotaEscola,dados);
    if (ses.perfil_id !== perfil) throw new Error("A sessão mudou. Abra o cadastro e escolha a escola novamente.");
  }
  ses.escola = salva;
  guardar();
  return salva;
}

function render() {
  const caminho = $("acao").value;
  const mapaAberto = caminho === mapaEscolas && ses.papel === "idoso";
  $("cadastro-confirmado").hidden = true;
  $("painel-escolas").hidden = !mapaAberto;
  $("painel-operacao").hidden = mapaAberto || !ses.papel;
  if (mapaAberto) {
    $("formulario").replaceChildren();
    window.redeSaberEscolas.abrir({municipios,municipio:ses.municipio,escolha:ses.escola,selecionar:salvarEscola});
    return;
  }
  const acao = caminho.split("/").pop();
  const operacao = operacoes[caminho]?.post;
  const form = $("formulario");
  form.replaceChildren();
  if (!ses.papel || !operacao) return;
  $("titulo-operacao").textContent = titulos[caminho] || operacao.summary;
  const schema = operacao.requestBody.content["application/json"].schema;
  const avisos = {
    cadastro: ses.papel === "idoso" ? "Preencha seus dados para começar." :
      "Preencha os dados da pessoa idosa. Depois, ela poderá confirmar o cadastro e escolher a escola.",
    confirmar: "Marque a caixa e confirme seu cadastro para abrir o mapa de escolas.",
    saude: "O IVCF-20 é opcional e serve para ajustes de acessibilidade. Deixe a opção desmarcada para revogar.",
    autorizar: "O programa usa turma e autorização para organizar um encontro supervisionado. Deixe a opção desmarcada para revogar.",
  };
  if (avisos[acao]) {
    const p = document.createElement("p");
    p.className = "ajuda";
    p.textContent = avisos[acao];
    form.append(p);
  }
  for (const [nome, spec] of Object.entries(schema.properties)) {
    if (nome === "vinculo" && ses.papel !== "familiar") continue;
    if (acao === "confirmar" && nome === "perfil_id" && ses.perfil_id) {
      const perfil = document.createElement("input");
      perfil.type = "hidden";
      perfil.name = nome;
      perfil.value = ses.perfil_id;
      form.append(perfil);
      continue;
    }
    form.append(campo(nome, spec, schema.required.includes(nome), acao));
  }
  const pedeAceite = (acao === "cadastro" && ses.papel === "idoso") || acao === "confirmar";
  if (pedeAceite) form.append(campo("aceite", {type:"boolean"}, true, acao));
  const enviar = document.createElement("button");
  enviar.type = "submit";
  enviar.textContent = ({cadastro:"Enviar cadastro",confirmar:"Confirmar cadastro"})[acao] || "Executar";
  form.append(enviar);
  form.onsubmit = async event => {
    event.preventDefault();
    if (pedeAceite && !form.elements.aceite.checked) {
      mensagem("Confirme a leitura e sua decisão para prosseguir.", true);
      return;
    }
    const values = new FormData(form);
    const cpf = form.elements.cpf;
    if (cpf && !cpfValido(cpf.value)) {
      mensagem("CPF inválido. Confira os 11 dígitos.", true);
      cpf.focus();
      return;
    }
    const payload = {};
    for (const [nome, spec] of Object.entries(schema.properties)) {
      if (!form.elements[nome]) continue;
      if (nome === "cpf") {
        payload.cpf = config.cpf;
        continue;
      }
      payload[nome] = ({
        array: () => values.getAll(nome), boolean: () => form.elements[nome].checked,
        number: () => Number(values.get(nome)), string: () => String(values.get(nome)).trim(),
      })[spec.type]();
    }
    enviar.disabled = true;
    const tokenDaOperacao = ses.token;
    try {
      const resultado = await api(caminho, payload);
      if (cpf) cpf.value = "";
      if (ses.papel && ses.token === tokenDaOperacao) {
        apresentar(acao, resultado, payload);
        if (acao === "cadastro" && ses.papel === "idoso" && ses.escola && operacoes[rotaEscola]) {
          try { await salvarEscola(ses.escola); }
          catch { mensagem("Cadastro concluído. Abra Escolher escola para confirmar a sua escolha.",true); }
        }
      }
    } catch (erro) {
      mensagem(erro.message, true);
    } finally {
      enviar.disabled = false;
    }
  };
}

function atualizarSessao() {
  const ativo = !!ses.papel;
  $("acoes-sessao").hidden = !ativo;
  $("painel-operacao").hidden = !ativo;
  $("acao").replaceChildren();
  if (!ativo) {
    $("painel-escolas").hidden = true;
    $("formulario").replaceChildren();
    return;
  }
  if (ses.papel === "idoso") $("acao").append(option(mapaEscolas,"Escolher escola"));
  for (const [caminho, item] of Object.entries(operacoes)) {
    if (caminho === rotaEscola) continue;
    const descricao = item.post?.description || "";
    if (!descricao.startsWith("Papéis da demo: ")) continue;
    const perfis = descricao.slice("Papéis da demo: ".length,-1).split(", ");
    if (perfis.includes(ses.papel)) $("acao").append(option(caminho,titulos[caminho] || item.post.summary));
  }
  if (ses.papel === "idoso" && ses.confirmacaoPendente) $("acao").value = rotaConfirmacao;
  mensagem("");
  render();
  if (ses.papel !== "idoso" && ses.confirmacaoPendente && $("acao").value === "/api/cadastro") {
    mostrarConfirmacaoPendente();
  }
}

async function carregarDados() {
  const [dados, lista, contrato] = await Promise.all([api("/api/config"),api("/api/municipios"),api("/openapi.json")]);
  config = dados;
  municipios = lista.sort((a,b)=>a.municipio.localeCompare(b.municipio,"pt-BR"));
  operacoes = contrato.paths;
}

async function mudarPapel() {
  const seletor = $("papel");
  const papel = seletor.value;
  seletor.disabled = true;
  $("tentar").hidden = true;
  $("painel-operacao").hidden = true;
  $("painel-escolas").hidden = true;
  $("acoes-sessao").hidden = true;
  $("formulario").replaceChildren();
  statusAcesso("Carregando operações...");
  try {
    if (!operacoes) await carregarDados();
    const acesso = {papel};
    // Aceita versões da API que ainda publicam o código de acesso anterior.
    if (apiBase && config.codigo_demo) acesso.codigo_demo = config.codigo_demo;
    const login = await api("/api/login",acesso);
    if (login.nova_sessao) Object.assign(ses,vazio());
    if (!apiBase) Object.assign(ses,window.redeSaberDemo.ids());
    ses.token = login.token;
    ses.papel = login.papel;
    if (ses.papel === "idoso" && ses.perfil_id && ses.confirmacaoPendente === null) {
      const perfil = await api("/api/consultar",{perfil_id:ses.perfil_id});
      ses.confirmacaoPendente = perfil.consentimento_programa === false;
      if (perfil.municipio) ses.municipio = perfil.municipio;
    }
    guardar();
    statusAcesso("");
    atualizarSessao();
  } catch (erro) {
    if (ses.papel && operacoes) {
      seletor.value = ses.papel;
      atualizarSessao();
    }
    statusAcesso(erro.message,true);
    $("tentar").hidden = false;
  } finally {
    seletor.disabled = false;
  }
}

function iniciar() {
  const modo = $("alternar-modo");
  if (modoOnline && modo) {
    modo.href = "./";
    modo.textContent = "Abrir versão no navegador";
  }
  const seletor = $("papel");
  seletor.append(...Object.entries(papeis).map(item=>option(...item)));
  seletor.value = Object.hasOwn(papeis,ses.papel) ? ses.papel : "familiar";
  seletor.onchange = mudarPapel;
  $("tentar").onclick = mudarPapel;
  $("continuar-idoso").onclick = async () => {
    seletor.value = "idoso";
    await mudarPapel();
    if ($("acao").value === rotaConfirmacao) $("titulo-operacao").focus();
  };
  $("acao").onchange = () => { mensagem(""); render(); };
  mudarPapel();
}
let convite;
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  convite = event;
  $("instalar").hidden = false;
});
$("instalar").onclick = async () => {
  if (convite) await convite.prompt();
  $("instalar").hidden = true;
};
if ("serviceWorker" in navigator) navigator.serviceWorker.register(modoServidor ? "/sw.js" : "./sw.js").catch(() => {});

$("reiniciar").onclick = async () => {
  if (!window.confirm("Reiniciar esta sessão?")) return;
  try {
    if (apiBase && ses.token) await api("/api/reiniciar",{});
    if (!apiBase) window.redeSaberDemo.reiniciar();
  } catch (erro) {
    if (ses.token) {
      mensagem(erro.message,true);
      return;
    }
  }
  Object.assign(ses,vazio());
  guardar();
  window.location.reload();
};
iniciar();
