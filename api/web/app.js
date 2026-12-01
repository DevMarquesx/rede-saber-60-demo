const $ = id => document.getElementById(id);
const storage = "rede-saber-api-sessao-v1";
const vazio = () => ({ token: "", perfil_id: "", pedido_id: "", par_id: "", encontro: "" });
const ses = vazio();
try { Object.assign(ses, JSON.parse(sessionStorage.getItem(storage))); } catch { /* Use esta aba sem persistência. */ }
function guardar() {
  try { sessionStorage.setItem(storage, JSON.stringify(ses)); } catch { /* A sessão continua ativa nesta aba. */ }
}
const papeis = {
  familiar: "Familiar ou cuidador", idoso: "Pessoa idosa", cras: "Profissional do CRAS",
  escola: "Escola", coordenacao: "Coordenação", responsavel: "Responsável legal", triagem: "Equipe de triagem",
};
const rotulos = {
  perfil_id: "Identificador do perfil", pedido_id: "Identificador do pedido",
  par_id: "Identificador do pareamento", encontro: "Identificador do encontro",
  cpf: "CPF sintético da demonstração", temas: "Saberes", turnos: "Turnos disponíveis",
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
  const resposta = await fetch(path, payload === undefined ? {} : {
    method: "POST", headers: {"Content-Type":"application/json", Authorization:"Bearer " + ses.token},
    body: JSON.stringify(payload),
  });
  if ((resposta.headers.get("Content-Type") || "").indexOf("application/json") < 0) {
    throw new Error("A API está iniciando. Aguarde um instante e tente novamente.");
  }
  const dados = await resposta.json();
  if (resposta.status === 401 && path !== "/api/login") {
    Object.assign(ses,vazio());
    guardar();
  }
  if (!resposta.ok) throw new Error(dados.erro || "A operação falhou.");
  return dados;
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
    input.value = ses[nome] || ({dia:config.hoje, distancia:"10", cpf:config.cpf})[nome] || "";
    if (nome === "cpf") input.readOnly = true;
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

function render() {
  const caminho = $("acao").value;
  const acao = caminho.split("/").pop();
  const operacao = operacoes[caminho]?.post;
  const form = $("formulario");
  form.replaceChildren();
  if (!operacao) return;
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
    if (nome === "vinculo" && $("papel").value !== "familiar") continue;
    form.append(campo(nome, spec, schema.required.includes(nome), acao));
  }
  const pedeAceite = (acao === "cadastro" && $("papel").value === "idoso") || acao === "confirmar";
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
    const payload = {};
    for (const [nome, spec] of Object.entries(schema.properties)) {
      if (!form.elements[nome]) continue;
      payload[nome] = ({
        array: () => values.getAll(nome), boolean: () => form.elements[nome].checked,
        number: () => Number(values.get(nome)), string: () => String(values.get(nome)).trim(),
      })[spec.type]();
    }
    enviar.disabled = true;
    try {
      apresentar(acao, await api(caminho, payload));
    } catch (erro) {
      mensagem(erro.message, true);
    } finally {
      enviar.disabled = false;
    }
  };
}

async function mudarPapel() {
  $("formulario").replaceChildren();
  $("acao").replaceChildren();
  mensagem("");
  const papel = $("papel").value;
  try {
    const login = await api("/api/login", {papel});
    if ($("papel").value !== papel) return;
    if (login.nova_sessao) Object.assign(ses,vazio());
    ses.token = login.token;
    guardar();
    for (const [caminho, item] of Object.entries(operacoes)) {
      const descricao = item.post?.description || "";
      const roles = descricao.slice("Papéis da demo: ".length, -1).split(", ");
      if (roles.includes(papel)) $("acao").append(option(caminho, item.post.summary));
    }
    render();
  } catch (erro) {
    mensagem(erro.message, true);
  }
}

async function iniciar() {
  try {
    let contrato;
    [config, municipios, contrato] = await Promise.all([api("/api/config"), api("/api/municipios"), api("/openapi.json")]);
    operacoes = contrato.paths;
    municipios.sort((a,b) => a.municipio.localeCompare(b.municipio,"pt-BR"));
    $("papel").append(...Object.entries(papeis).map(item => option(...item)));
    $("papel").onchange = mudarPapel;
    $("acao").onchange = () => { mensagem(""); render(); };
    await mudarPapel();
  } catch (erro) {
    mensagem("A conexão com a API falhou. " + erro.message, true);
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
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
$("reiniciar").onclick = async () => {
  if (!window.confirm("Reiniciar este cenário fictício?")) return;
  try {
    if (ses.token) await api("/api/reiniciar",{});
    Object.assign(ses,vazio());
    guardar();
    window.location.reload();
  } catch (erro) {
    if (!ses.token) window.location.reload();
    else mensagem(erro.message,true);
  }
};
iniciar();
