const $ = id => document.getElementById(id);
const modoServidor = document.body.hasAttribute("data-api");
const modoOnline = !modoServidor && new URLSearchParams(window.location.search).get("modo") === "api";
const apiBase = modoServidor ? window.location.origin : modoOnline ? "https://rede-saber-60-api-devmarquesx.onrender.com" : "";
const storage = "rede-saber-sessao-v2:" + (apiBase ? "api" : "navegador");
let codigoDemo = "6060";
const vazio = () => ({ token: "", papel: "", perfil_id: "", pedido_id: "", par_id: "", encontro: "" });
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
    statusLogin(dados.erro || "Sua sessão expirou. Entre novamente.",true);
  }
  if (!resposta.ok) throw new Error(dados.erro || "A operação falhou.");
  return dados;
}

function statusLogin(texto, erro = false) {
  $("login-status").textContent = texto;
  $("login-status").dataset.erro = erro;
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
function apresentar(acao, valor) {
  const idCampo = {cadastro:"perfil_id", publicar:"pedido_id", agendar:"encontro"}[acao];
  if (idCampo) ses[idCampo] = valor.id;
  if (acao === "publicar") ses.par_id = ses.encontro = "";
  guardar();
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
    label.prepend(input);
    wrapper.append(label);
    return wrapper;
  } else {
    input.type = spec.format === "date" ? "date" : spec.type === "number" ? "number" : "text";
    input.value = ses[nome] || ({dia:config.hoje, distancia:"10"})[nome] || "";
    if (nome === "cpf") {
      input.inputMode = "numeric";
      input.autocomplete = "off";
      input.placeholder = "000.000.000-00";
      input.maxLength = 14;
      input.setAttribute("aria-describedby","ajuda-cadastro-cpf");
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
  if (nome === "cpf") {
    const ajuda = document.createElement("p");
    ajuda.id = "ajuda-cadastro-cpf";
    ajuda.className = "ajuda";
    ajuda.textContent = "O CPF digitado é validado no navegador. Para testar com um número fictício, digite " + config.cpf + ".";
    wrapper.append(ajuda);
  }
  return wrapper;
}

function render() {
  const caminho = $("acao").value;
  const acao = caminho.split("/").pop();
  const operacao = operacoes[caminho]?.post;
  const form = $("formulario");
  form.replaceChildren();
  if (!ses.papel || !operacao) return;
  $("titulo-operacao").textContent = operacao.summary;
  const schema = operacao.requestBody.content["application/json"].schema;
  const avisos = {
    cadastro: "A inscrição usa saberes, disponibilidade e município para sugerir encontros. Propostas do familiar ou do CRAS aguardam confirmação do idoso.",
    confirmar: "A confirmação ativa a participação do idoso e, se houver um familiar indicado, seu acesso ao perfil operacional.",
    saude: "O IVCF-20 simulado é opcional e serve para ajustes de acessibilidade. Deixe a opção desmarcada para revogar.",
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
    form.append(campo(nome, spec, schema.required.includes(nome), acao));
  }
  const pedeAceite = (acao === "cadastro" && ses.papel === "idoso") || acao === "confirmar";
  if (pedeAceite) form.append(campo("aceite", {type:"boolean"}, true, acao));
  const enviar = document.createElement("button");
  enviar.type = "submit";
  enviar.textContent = "Executar";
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
      if (ses.papel && ses.token === tokenDaOperacao) apresentar(acao, resultado);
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
  $("sair").hidden = !ativo;
  $("entrar").textContent = ativo ? "Trocar papel" : "Entrar";
  $("acao").replaceChildren();
  if (!ativo) {
    $("formulario").replaceChildren();
    return;
  }
  for (const [caminho, item] of Object.entries(operacoes)) {
    const descricao = item.post?.description || "";
    if (!descricao.startsWith("Papéis da demo: ")) continue;
    const perfis = descricao.slice("Papéis da demo: ".length,-1).split(", ");
    if (perfis.includes(ses.papel)) $("acao").append(option(caminho,item.post.summary));
  }
  mensagem("");
  render();
}

async function carregarDados() {
  let contrato;
  [config,municipios,contrato] = await Promise.all([api("/api/config"),api("/api/municipios"),api("/openapi.json")]);
  municipios.sort((a,b)=>a.municipio.localeCompare(b.municipio,"pt-BR"));
  operacoes = contrato.paths;
  $("exemplo-cpf").textContent = config.cpf;
  codigoDemo = config.codigo_demo || "6060";
  $("exemplo-codigo").textContent = codigoDemo;
}

async function entrar(papel, codigo) {
  const login = await api("/api/login", {papel,codigo_demo:codigo});
  if (login.nova_sessao) Object.assign(ses,vazio());
  if (!apiBase) Object.assign(ses,window.redeSaberDemo.ids());
  ses.token = login.token;
  ses.papel = login.papel;
  guardar();
  $("papel").value = ses.papel;
  statusLogin("Sessão ativa como " + papeis[ses.papel] + ".");
  atualizarSessao();
}

$("login-form").onsubmit = async event => {
  event.preventDefault();
  const cpf = $("cpf-login");
  const codigo = $("codigo-login");
  if (!cpfValido(cpf.value)) {
    statusLogin("CPF inválido. Confira os 11 dígitos.",true);
    cpf.focus();
    return;
  }
  const botao = $("entrar");
  botao.disabled = true;
  try {
    if (!operacoes) await carregarDados();
    if (codigo.value !== codigoDemo) {
      statusLogin("Confira o código de acesso da demonstração.",true);
      codigo.focus();
      return;
    }
    await entrar($("papel").value,codigo.value);
    $("papel").value = ses.papel;
    cpf.value = "";
    codigo.value = "";
    $("acao").focus();
  } catch (erro) {
    statusLogin(erro.message,true);
  } finally {
    botao.disabled = false;
  }
};

async function iniciar() {
  const modo = $("alternar-modo");
  if (modoOnline && modo) {
    modo.href = "./";
    modo.textContent = "Abrir demonstração no navegador";
    $("modo-atual").textContent = "Nesta versão, as operações usam a API online.";
  }
  $("papel").append(...Object.entries(papeis).map(item=>option(...item)));
  $("acao").onchange = () => { mensagem(""); render(); };
  const botao = $("entrar");
  botao.disabled = true;
  if (apiBase) statusLogin("Conectando à API...");
  try {
    await carregarDados();
    if (ses.papel && ses.token) await entrar(ses.papel,codigoDemo);
    else statusLogin("");
  } catch (erro) {
    statusLogin(erro.message,true);
  } finally {
    botao.disabled = false;
  }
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

async function encerrarSessao() {
  if (apiBase && ses.token) {
    try {
      await api("/api/reiniciar",{});
    } catch {
      // Encerra o acesso neste navegador mesmo se a sessão já expirou.
    }
  } else if (!apiBase) {
    window.redeSaberDemo.reiniciar();
  }
  Object.assign(ses,vazio());
  guardar();
  $("login-form").reset();
  atualizarSessao();
  statusLogin("Sessão encerrada.");
  $("cpf-login").focus();
}
$("sair").onclick = encerrarSessao;
$("reiniciar").onclick = () => {
  if (window.confirm("Reiniciar este cenário fictício?")) return encerrarSessao();
};
iniciar();
