const $ = id => document.getElementById(id);
const storage = "rede-saber-sessao-v2:api";
const vazio = () => ({
  token:"", tokenIdoso:"", nome:"", papel:"", perfil_id:"", pedido_id:"", par_id:"", encontro:"", municipio:"",
  escola:null, distanciaMaxima:null, confirmacaoPendente:null, inscrito:false, retirado:false,
  pareamentoAprovado:false, responsavelAutorizou:false,
});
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
  nome: "Nome da pessoa idosa", senha: "Senha de acesso",
  cpf: "CPF da pessoa a cadastrar", temas: "Saberes", turnos: "Turnos disponíveis",
  municipio: "Município", distancia: "Distância máxima em km", experiencia: "Já participou de atividade semelhante",
  vinculo: "Vínculo", tema: "Tema do pedido", turno: "Turno", status: "Resultado da certidão",
  ativo: "Ativar", aprovado: "Aprovar sugestão", dia: "Data", local: "Local institucional",
  horario: "Horário de Brasília", escola_id: "Escola do encontro",
  supervisor: "Confirmo a presença de um profissional supervisor", presente: "Participante presente",
  aceite: "Confirmo a leitura da finalidade e desejo prosseguir",
};
let config, municipios, operacoes;
const titulos = {"/api/certidao": "Registrar certidão"};
const rotaEscola = "/api/preferencia_escola";
const rotaConfirmacao = "/api/confirmar";
const rotaAgendar = "/api/agendar";
const rotaCadastroIdoso = "/api/cadastro_idoso";
const mapaEscolas = "mapa-escolas";
const telaEscola = "escola-escolhida";
let escolaPendente = null;
let modoAcesso = "";
const podeAgendar = () => ses.inscrito && ses.perfil_id && ses.par_id &&
  ses.pareamentoAprovado && ses.responsavelAutorizou;

function option(value, label = value) {
  const item = document.createElement("option");
  item.value = value;
  item.textContent = label;
  return item;
}

async function api(path, payload, token = ses.token) {
  const headers = {Accept: "application/json"};
  if (payload !== undefined) {
    headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = "Bearer " + token;
  }
  let resposta;
  try {
    resposta = await fetch(path, {
      headers, signal:AbortSignal.timeout(25000),
      ...(payload === undefined ? {} : {method:"POST",body:JSON.stringify(payload)}),
    });
  } catch (erro) {
    if (erro.name === "TimeoutError") throw new Error("O servidor demorou a responder. Tente novamente em instantes.");
    throw new Error("Não foi possível acessar o servidor. Confira a conexão e tente novamente.");
  }
  if (!(resposta.headers.get("Content-Type") || "").includes("application/json")) {
    throw new Error("A API está iniciando. Aguarde um instante e tente novamente.");
  }
  const dados = await resposta.json();
  if (resposta.status === 401 && !["/api/login","/api/entrar"].includes(path) && token === ses.token) {
    const pessoaIdosa = ses.papel === "idoso";
    escolaPendente = null;
    Object.assign(ses,vazio());
    guardar();
    abrirEntrada(false);
    statusAcesso(pessoaIdosa ? "Sua sessão expirou. Entre com CPF e senha novamente." :
      "Sua sessão expirou. Entre na sua conta ou selecione um papel.",true);
    $("tentar").hidden = false;
  }
  if (!resposta.ok) throw new Error(dados.erro || "A operação falhou.");
  return dados;
}

function statusAcesso(texto, erro = false) {
  $("acesso-status").textContent = texto;
  $("acesso-status").dataset.erro = erro;
}

function abrirEntrada(focar = true) {
  modoAcesso = "entrar";
  escolaPendente = null;
  $("papel").value = "";
  $("erro-entrada").textContent = "";
  $("entrada-senha").value = "";
  statusAcesso("");
  atualizarSessao();
  if (focar) $("titulo-entrada").focus();
}

async function abrirCadastroIdoso() {
  abrirEntrada(false);
  statusAcesso("Carregando cadastro...");
  try {
    if (!operacoes) await carregarDados();
    modoAcesso = "cadastro";
    statusAcesso("");
    atualizarSessao();
    $("titulo-operacao").focus();
  } catch (erro) {
    statusAcesso(erro.message,true);
  }
}

async function registrarEntrada(login) {
  const perfil = await api("/api/consultar",{perfil_id:login.perfil_id},login.token);
  Object.assign(ses,vazio(),{
    token:login.token,tokenIdoso:login.token,papel:"idoso",nome:login.nome,perfil_id:login.perfil_id,
    pedido_id:login.pedido_id,par_id:login.par_id,encontro:login.encontro,
    pareamentoAprovado:login.pareamento_aprovado,responsavelAutorizou:login.responsavel_autorizou,
  });
  registrarStatusPerfil(perfil);
  modoAcesso = "";
  $("papel").value = "idoso";
  guardar();
  statusAcesso("");
  atualizarSessao();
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
  $("continuar-agendamento").hidden = true;
}

function mostrarConfirmacaoPendente() {
  $("titulo-operacao").textContent = "Cadastro enviado";
  $("formulario").replaceChildren();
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
const distanciaTexto = new Intl.NumberFormat("pt-BR",{maximumFractionDigits:2});

function registrarStatusPerfil(valor) {
  ses.inscrito = valor.consentimento_programa;
  ses.retirado = Boolean(valor.retirado);
  ses.confirmacaoPendente = !ses.inscrito && !ses.retirado;
  ses.municipio = valor.municipio;
  ses.distanciaMaxima = valor.distancia_max_km;
  ses.escola = valor.escola_preferida ?? null;
}

function abrirMapaConfirmado() {
  atualizarSessao();
  $("acao").value = mapaEscolas;
  render();
  $("cadastro-confirmado").hidden = false;
  $("titulo-escolas").focus();
}

function apresentar(acao, valor, payload) {
  const idCampo = {cadastro:"perfil_id", publicar:"pedido_id", agendar:"encontro"}[acao];
  if (idCampo) ses[idCampo] = valor.id;
  if (acao === "cadastro") {
    ses.municipio = payload.municipio;
    ses.distanciaMaxima = payload.distancia;
    ses.escola = null;
    ses.inscrito = valor.status === "ativo";
    ses.retirado = false;
    ses.confirmacaoPendente = valor.status === "aguardando confirmação do idoso";
  }
  if (["confirmar","reativar","retirar"].includes(acao)) {
    ses.inscrito = acao !== "retirar";
    ses.retirado = acao === "retirar";
    ses.confirmacaoPendente = false;
  }
  if (acao === "consultar") {
    registrarStatusPerfil(valor);
    if (ses.escola) {
      valor = {...valor, escola_preferida:ses.escola.nome + " · " + ses.escola.municipio};
      if (ses.escola.distancia_km != null) valor.distancia_ate_a_escola =
        distanciaTexto.format(ses.escola.distancia_km) + " km em linha reta";
    }
  }
  if (acao === "publicar") {
    ses.par_id = ses.encontro = "";
    ses.pareamentoAprovado = ses.responsavelAutorizou = false;
  }
  if (acao === "aprovar") ses.pareamentoAprovado = valor.status === "aprovado" && valor.id === ses.par_id;
  if (acao === "autorizar") ses.responsavelAutorizou = valor.status === "autorizado" && payload.pedido_id === ses.pedido_id;
  guardar();
  if (acao === "cadastro" && ses.confirmacaoPendente) {
    mostrarConfirmacaoPendente();
    $("continuar-idoso").focus();
    return;
  }
  if (["confirmar","reativar","cadastro"].includes(acao) && ses.inscrito) {
    abrirMapaConfirmado();
    return;
  }
  if (acao === "retirar") {
    atualizarSessao();
    mensagem("Participação retirada. Para voltar, escolha Reativar participação.");
    return;
  }
  if (acao === "agendar") {
    $("titulo-operacao").textContent = "Encontro marcado";
    $("formulario").replaceChildren();
    mensagem("O encontro foi confirmado.");
    mostrar([
      ["Data", valor.dia.split("-").reverse().join("/")],
      ["Horário", valor.horario + " (Brasília)"],
      ["Local", [valor.escola || valor.local,valor.municipio].filter(Boolean).join(" · ")],
      ["Atividade", valor.tema],
      ["Supervisão", valor.supervisao ? "Confirmada" : "Pendente"],
      ["Código do encontro", valor.id],
    ]);
    $("titulo-operacao").focus();
    return;
  }
  if (acao === "aprovar" || acao === "autorizar") {
    atualizarSessao();
    $("acao").value = "/api/" + acao;
    render();
    const aprovado = valor.status === "aprovado" || valor.status === "autorizado";
    const proximo = acao === "aprovar" ? "O responsável legal precisa autorizar a participação." :
      "A coordenação precisa aprovar o pareamento.";
    mensagem(aprovado ? (podeAgendar() ? "Tudo pronto para marcar o encontro." : proximo) :
      (acao === "aprovar" ? "Pareamento recusado." : "Autorização retirada."));
    $("continuar-agendamento").hidden = !podeAgendar();
    return;
  }
  if (acao === "sugerir") {
    const primeiro = valor[0];
    const metricas = config.metricas_sinteticas;
    ses.par_id = primeiro?.id || "";
    ses.pareamentoAprovado = primeiro?.status === "aprovado";
    guardar();
    mensagem(valor.length ? `${valor.length} sugestão(ões) disponível(is).` :
      "Nenhum perfil elegível. Confira a certidão, a escola escolhida, o tema, o turno e a distância máxima.");
    if (primeiro) mostrar([
      ["Pareamento", primeiro.id], ["Probabilidade simulada de continuidade", percentual.format(primeiro.probabilidade)],
      ["Distância em linha reta", distanciaTexto.format(primeiro.distancia_estimada_km) + " km"],
      ...(metricas ? [["Teste do modelo", metricas.teste + " pares sintéticos · acurácia " +
        percentual.format(metricas.acuracia) + " · AUC " + metricas.auc.toLocaleString("pt-BR",{maximumFractionDigits:3})]] : []),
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
    set.className = "escolhas-cadastro";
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
      label.append(caixa, valor);
      set.append(label);
    }
    return set;
  }
  const wrapper = document.createElement("div");
  const label = document.createElement("label");
  label.htmlFor = "campo-" + nome;
  label.textContent = titulo;
  const input = document.createElement(spec.enum || ["municipio","escola_id"].includes(nome) ? "select" : "input");
  input.id = label.htmlFor;
  input.name = nome;
  if (input.tagName === "SELECT") {
    const itens = nome === "municipio" ? municipios.map(m => [m.codigo_municipio, m.rotulo]) :
      nome === "escola_id" ? [["","Escolha uma escola"]] : spec.enum.map(v => [v,v]);
    input.append(...itens.map(item => option(...item)));
    input.value = ({municipio:"1501402", tema:"Leitura", turno:"Tarde", status:"aprovada", local:"Escola", vinculo:"filho"})[nome] || itens[0][0];
  } else if (spec.type === "boolean") {
    input.type = "checkbox";
    input.checked = ["aprovado","presente"].includes(nome);
    label.className = "check";
    if (nome === "ativo") label.textContent = acao === "saude" ? "Conceder consentimento de saúde" : "Autorizar a participação da criança";
    if (nome === "aceite" && acao === "confirmar") label.textContent = "Confirmo meu cadastro e autorizo o vínculo com meu responsável, se houver.";
    if (nome === "aceite" && acao === "reativar") label.textContent = "Quero voltar a participar do programa.";
    label.prepend(input);
    wrapper.append(label);
    return wrapper;
  } else {
    input.type = nome === "horario" ? "time" : spec.format === "date" ? "date" : spec.type === "number" ? "number" : "text";
    input.value = ["nome","senha","cpf"].includes(nome) ? "" : ses[nome] || ({dia:config.hoje, distancia:"10"})[nome] || "";
    if (nome === "nome") {
      input.autocomplete = "name";
      label.textContent = "Nome da pessoa idosa";
    }
    if (nome === "senha") {
      input.type = "password";
      input.autocomplete = "new-password";
      label.textContent = "Crie uma senha (mínimo de 8 caracteres)";
    }
    if (nome === "repetir_senha") {
      input.type = "password";
      input.autocomplete = "new-password";
      label.textContent = "Repita a senha";
    }
    if (spec.minLength) input.minLength = spec.minLength;
    if (spec.maxLength) input.maxLength = spec.maxLength;
    if (nome === "cpf") {
      input.inputMode = "numeric";
      input.autocomplete = "off";
      input.addEventListener("input", () => formatarCpf(input));
      input.addEventListener("beforeinput", apagarSeparadorCpf);
      const dica = document.createElement("small");
      dica.id = "ajuda-cpf";
      dica.className = "ajuda";
      dica.textContent = "Use o mesmo CPF ao entrar na conta.";
      input.setAttribute("aria-describedby",dica.id);
      wrapper.append(label,input,dica);
      input.required = obrigatorio;
      return wrapper;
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
  if (!perfil || !ses.inscrito) throw new Error("Confirme o cadastro antes de escolher a escola.");
  const {escola_id,origem_municipio,latitude,longitude,origem_aproximada} = escolha;
  const dados = {perfil_id:perfil,escola_id};
  if (origem_municipio) dados.origem_municipio = origem_municipio;
  if (latitude != null && longitude != null) Object.assign(dados,{latitude,longitude});
  if (origem_aproximada != null) dados.origem_aproximada = origem_aproximada;
  const salva = await api(rotaEscola,dados);
  if (ses.perfil_id !== perfil) throw new Error("A sessão mudou. Abra o cadastro e escolha a escola novamente.");
  ses.escola = salva;
  guardar();
  return salva;
}

function revisarEscola(escolha) {
  escolaPendente = escolha;
  atualizarSessao();
  $("titulo-escola-confirmacao").focus();
}

function mostrarEscola() {
  const escola = escolaPendente ?? ses.escola;
  $("titulo-escola-confirmacao").textContent = escolaPendente ? "Confirme sua escola" : "Escola confirmada";
  $("confirmacao-escola-nome").textContent = escola.nome;
  const uf = escola.uf ?? municipios.find(m => m.codigo_municipio === escola.codigo_municipio)?.uf;
  $("confirmacao-escola-municipio").textContent = uf ? escola.municipio + " (" + uf + ")" : escola.municipio;
  $("confirmacao-escola-distancia").textContent = [
    escola.distancia_km == null ? "" : distanciaTexto.format(escola.distancia_km) + " km em linha reta",
    escola.localizacao_aproximada ? "Localização aproximada" : "",
  ].filter(Boolean).join(" · ");
  $("confirmacao-escola-orientacao").textContent = escolaPendente ?
    "Confira os dados e confirme se deseja atender nesta escola." :
    "Sua escolha foi salva. A escola pode publicar um pedido para organizar o encontro.";
  $("confirmacao-escola-erro").textContent = "";
  $("confirmar-escola").hidden = !escolaPendente;
  $("voltar-mapa").textContent = escolaPendente ? "Voltar ao mapa" : "Trocar escola";
}

function render() {
  atualizarAtalhos();
  const cadastroProprio = modoAcesso === "cadastro";
  const entrada = modoAcesso === "entrar";
  const caminho = cadastroProprio ? rotaCadastroIdoso : $("acao").value;
  const papel = cadastroProprio ? "idoso" : ses.papel;
  const podeEscolher = !modoAcesso && papel === "idoso" && ses.inscrito;
  const mapaAberto = podeEscolher && caminho === mapaEscolas;
  const escolaAberta = podeEscolher && caminho === telaEscola && Boolean(escolaPendente ?? ses.escola);
  $("cadastro-confirmado").hidden = true;
  $("painel-escolas").hidden = !mapaAberto;
  $("painel-escola-confirmacao").hidden = !escolaAberta;
  $("painel-entrada").hidden = !entrada;
  $("painel-operacao").hidden = entrada || mapaAberto || escolaAberta || !papel;
  if (entrada) {
    $("formulario").replaceChildren();
    return;
  }
  if (escolaAberta) {
    $("formulario").replaceChildren();
    mostrarEscola();
    return;
  }
  if (mapaAberto) {
    $("formulario").replaceChildren();
    window.redeSaberEscolas.abrir({municipios,perfil:ses.perfil_id,municipio:ses.municipio,
      distanciaMaxima:ses.distanciaMaxima,escolha:ses.escola,selecionar:revisarEscola,consultar:api});
    return;
  }
  const acao = cadastroProprio ? "cadastro" : caminho.split("/").pop();
  const operacao = operacoes[caminho]?.post;
  const form = $("formulario");
  form.replaceChildren();
  form.noValidate = acao === "cadastro";
  if (!papel) return;
  if (!operacao) {
    $("titulo-operacao").textContent = "Comece pelo cadastro";
    mensagem("Abra Trocar papel e escolha Pessoa idosa ou Familiar ou cuidador para começar o cadastro.");
    return;
  }
  $("titulo-operacao").textContent = titulos[caminho] || operacao.summary;
  const schema = operacao.requestBody.content["application/json"].schema;
  const avisos = {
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
  const campos = acao === "publicar" ? ["municipio","escola_id","tema","turno"]
    .filter(nome=>Object.hasOwn(schema.properties,nome)).map(nome=>[nome,schema.properties[nome]]) :
    Object.entries(schema.properties);
  const pedeAceite = (acao === "cadastro" && papel === "idoso") || ["confirmar","reativar"].includes(acao);
  const cadastro = acao === "cadastro" ? prepararEtapas(form, papel) : null;
  const proximoPainel = (nome) => cadastro ? cadastro.conteudo(nome) : form;
  for (const [nome, spec] of campos) {
    if (nome === "vinculo" && papel !== "familiar") continue;
    if (nome === "aceite" && !pedeAceite) continue;
    if (["perfil_id","pedido_id","par_id","encontro"].includes(nome) && ses[nome]) {
      const perfil = document.createElement("input");
      perfil.type = "hidden";
      perfil.name = nome;
      perfil.value = ses[nome];
      form.append(perfil);
      continue;
    }
    const destino = proximoPainel(nome);
    destino.append(campo(nome, spec, schema.required.includes(nome) || nome === "escola_id", acao));
    if (nome === "senha") destino.append(campo("repetir_senha",spec,true,acao));
  }
  const enviar = document.createElement("button");
  enviar.type = "submit";
  enviar.textContent = ({cadastro:"Enviar cadastro",confirmar:"Confirmar cadastro",reativar:"Reativar participação",
    publicar:"Publicar pedido",agendar:"Marcar encontro",certidao:"Salvar situação da certidão",
    sugerir:"Buscar sugestões",autorizar:"Salvar decisão",aprovar:"Salvar decisão",
    presenca:"Salvar presença",consultar:"Ver perfil",saude:"Salvar preferência de saúde",
    retirar:"Retirar participação",revogar_vinculo:"Desfazer vínculo"})[acao] || "Confirmar";
  if (cadastro) cadastro.adicionarBotoes(enviar);
  else form.append(enviar);
  if (acao === "publicar" && form.elements.escola_id) {
    const municipio = form.elements.municipio;
    const seletor = form.elements.escola_id;
    municipio.value = ses.escola?.codigo_municipio || ses.municipio || municipio.value;
    const atualizarEscolas = async () => {
      const codigo = municipio.value;
      enviar.disabled = true;
      seletor.disabled = true;
      seletor.replaceChildren(option("","Carregando escolas..."));
      try {
        const escolas = await window.redeSaberEscolas.listar(codigo);
        if (!seletor.isConnected || codigo !== municipio.value) return;
        seletor.replaceChildren(option("",escolas.length ? "Escolha uma escola" : "Nenhuma escola disponível"),
          ...escolas.map(e=>option(e.id,e.nome)));
        if (escolas.some(e=>e.id === ses.escola?.escola_id)) seletor.value = ses.escola.escola_id;
        seletor.disabled = enviar.disabled = !escolas.length;
      } catch {
        if (seletor.isConnected && codigo === municipio.value) {
          seletor.replaceChildren(option("","Escolas indisponíveis"));
          mensagem("Falha ao carregar as escolas. Escolha o município novamente para tentar.",true);
        }
      }
    };
    municipio.onchange = atualizarEscolas;
    atualizarEscolas();
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (cadastro && !cadastro.prontoParaEnviar()) return;
    if (pedeAceite && !form.elements.aceite.checked) {
      mensagem("Confirme a leitura e sua decisão para prosseguir.", true);
      return;
    }
    if (form.elements.senha && form.elements.senha.value !== form.elements.repetir_senha.value) {
      mensagem("As duas senhas precisam ser iguais.",true);
      form.elements.repetir_senha.focus();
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
        payload.cpf = cpf.value.trim();
        continue;
      }
      if (nome === "senha") {
        payload.senha = form.elements.senha.value;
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
      const resultado = await api(caminho, payload, cadastroProprio ? "" : tokenDaOperacao);
      if (cpf) cpf.value = "";
      if (form.elements.senha) form.elements.senha.value = "";
      if (cadastroProprio) {
        await registrarEntrada(resultado);
        abrirMapaConfirmado();
        return;
      }
      if (ses.papel && ses.token === tokenDaOperacao) {
        apresentar(acao, resultado, payload);
      }
    } catch (erro) {
      mensagem(erro.message, true);
    } finally {
      enviar.disabled = false;
    }
  };
}

function prepararEtapas(form, papel) {
  const etapas = [
    {nome:"Conta", titulo:"Dados de acesso", texto:papel === "idoso" ?
      "Você usará o CPF e a senha para entrar de novo." :
      "Preencha com a pessoa idosa. Ela usará o CPF e a senha para confirmar o cadastro."},
    {nome:"Saberes", titulo:"O que você quer compartilhar?", texto:"Escolha pelo menos um tema e um turno."},
    {nome:"Local", titulo:"Onde você quer participar?", texto:"Defina a cidade e até que distância você pode ir."},
  ];
  let atual = 0;
  const progresso = document.createElement("ol");
  progresso.className = "progresso-cadastro";
  progresso.setAttribute("aria-label","Etapas do cadastro");
  const secoes = etapas.map(({nome,titulo,texto}) => {
    const passo = document.createElement("li");
    passo.textContent = nome;
    progresso.append(passo);
    const painel = document.createElement("section");
    painel.className = "etapa-cadastro";
    const h = document.createElement("h3");
    h.textContent = titulo;
    h.tabIndex = -1;
    const p = document.createElement("p");
    p.className = "ajuda";
    p.textContent = texto;
    painel.append(h,p);
    return painel;
  });
  form.append(progresso,...secoes);
  const rodape = document.createElement("div");
  rodape.className = "controles-etapa";
  const voltar = document.createElement("button");
  voltar.type = "button";
  voltar.className = "secundario";
  voltar.textContent = "Voltar";
  let enviar, textoFinal;

  function mostrarEtapa(focar = false) {
    secoes.forEach((painel,i) => { painel.hidden = i !== atual; });
    [...progresso.children].forEach((passo,i) => {
      if (i === atual) passo.setAttribute("aria-current","step");
      else passo.removeAttribute("aria-current");
      passo.classList.toggle("concluida",i < atual);
    });
    voltar.hidden = atual === 0;
    enviar.textContent = atual < etapas.length - 1 ? "Continuar" : textoFinal;
    if (focar) {
      mensagem("");
      secoes[atual].querySelector("h3").focus();
    }
  }
  voltar.onclick = () => { atual -= 1; mostrarEtapa(true); };
  return {
    conteudo(nome) {
      if (["temas","turnos","experiencia"].includes(nome)) return secoes[1];
      if (["municipio","distancia","aceite"].includes(nome)) return secoes[2];
      return secoes[0];
    },
    adicionarBotoes(botao) {
      enviar = botao;
      textoFinal = botao.textContent;
      rodape.append(voltar,botao);
      form.append(rodape);
      mostrarEtapa();
    },
    prontoParaEnviar() {
      const painel = secoes[atual];
      for (const controle of painel.querySelectorAll("input,select")) {
        if (!controle.reportValidity()) return false;
      }
      if (atual === 0 && !cpfValido(form.elements.cpf.value)) {
        mensagem("CPF inválido. Confira os 11 dígitos.",true);
        form.elements.cpf.focus();
        return false;
      }
      if (atual === 0 && form.elements.senha.value !== form.elements.repetir_senha.value) {
        mensagem("As duas senhas precisam ser iguais.",true);
        form.elements.repetir_senha.focus();
        return false;
      }
      if (atual === 1 && ["temas","turnos"].some(nome=>!painel.querySelector(`[name="${nome}"]:checked`))) {
        mensagem("Escolha pelo menos um tema e um turno para continuar.",true);
        return false;
      }
      if (atual === etapas.length - 1) return true;
      atual += 1;
      mostrarEtapa(true);
      return false;
    },
  };
}

function atualizarAtalhos() {
  const seletor = $("acao");
  const principais = [], conta = [];
  for (const item of seletor.options) {
    const botao = document.createElement("button");
    botao.type = "button";
    botao.dataset.acao = item.value;
    botao.textContent = item.textContent;
    botao.setAttribute("aria-pressed",String(item.value === seletor.value));
    botao.onclick = () => {
      if (seletor.disabled || item.value === seletor.value) return;
      seletor.value = item.value;
      seletor.dispatchEvent(new Event("change"));
      const titulo = ["titulo-escolas","titulo-escola-confirmacao","titulo-operacao"]
        .map($).find(h=>!h.closest("section").hidden);
      titulo?.focus();
    };
    if (ses.papel === "idoso" && ["/api/consultar","/api/revogar_vinculo","/api/retirar","/api/saude"].includes(item.value)) {
      conta.push(botao);
    } else {
      principais.push(botao);
    }
  }
  $("atalhos-operacao").replaceChildren(...principais);
  $("atalhos-conta").replaceChildren(...conta);
  $("mais-acoes").hidden = !conta.length;
  if (!conta.length) $("mais-acoes").open = false;
  const papel = ses.papel && !modoAcesso ? ses.papel : "";
  $("titulo-papeis").textContent = papel ? "Trocar papel · " + papeis[papel] : "Acessar como familiar, escola ou equipe";
  for (const botao of $("lista-papeis").children) {
    botao.setAttribute("aria-pressed",String(botao.dataset.papel === papel));
  }
}

function atualizarSessao() {
  const ativo = Boolean(ses.papel && !modoAcesso);
  const pessoaIdosa = ativo && ses.papel === "idoso";
  $("abrir-entrada").hidden = pessoaIdosa || modoAcesso === "entrar";
  $("abrir-cadastro-idoso").hidden = pessoaIdosa || Boolean(modoAcesso);
  $("identificacao-idoso").hidden = !pessoaIdosa;
  $("identificacao-idoso").textContent = pessoaIdosa ? "Olá, " + ses.nome : "";
  $("sair-conta").hidden = !pessoaIdosa;
  $("reiniciar").hidden = pessoaIdosa;
  $("acoes-sessao").hidden = !ativo;
  $("painel-operacao").hidden = !ativo;
  $("acao").replaceChildren();
  if (!ativo) {
    mensagem("");
    render();
    return;
  }
  if (ses.papel === "idoso" && ses.inscrito) {
    if (escolaPendente || ses.escola) {
      $("acao").append(option(telaEscola,escolaPendente ? "Confirmar escola" : "Ver escola confirmada"));
    }
    $("acao").append(option(mapaEscolas,"Escolher escola"));
  }
  for (const [caminho, item] of Object.entries(operacoes)) {
    if (caminho === rotaEscola) continue;
    if (!ses.perfil_id && caminho !== "/api/cadastro") continue;
    if (caminho === "/api/cadastro" && ses.perfil_id && ses.papel === "idoso") continue;
    if (caminho === rotaConfirmacao && !ses.confirmacaoPendente) continue;
    if (caminho === "/api/reativar" && !ses.retirado) continue;
    if (caminho === rotaAgendar && !podeAgendar()) continue;
    if (caminho === "/api/presenca" && !ses.encontro) continue;
    const descricao = item.post?.description || "";
    if (!descricao.startsWith("Papéis da demo: ")) continue;
    const perfis = descricao.slice("Papéis da demo: ".length,-1).split(", ");
    if (perfis.includes(ses.papel)) $("acao").append(option(caminho,titulos[caminho] || item.post.summary));
  }
  if (ses.papel === "idoso" && ses.confirmacaoPendente) $("acao").value = rotaConfirmacao;
  if (ses.papel === "idoso" && ses.retirado) $("acao").value = "/api/reativar";
  mensagem("");
  render();
  if (ses.papel !== "idoso" && ses.confirmacaoPendente && $("acao").value === "/api/cadastro") {
    mostrarConfirmacaoPendente();
  }
}

async function carregarDados() {
  const [dados, lista, contrato] = await Promise.all([api("/api/config"),api("/api/municipios"),api("/openapi.json")]);
  config = dados;
  municipios = lista.map(m=>({...m,rotulo:m.municipio.endsWith(" - "+m.uf) ?
    m.municipio : m.municipio + " - " + m.uf})).sort((a,b)=>a.rotulo.localeCompare(b.rotulo,"pt-BR"));
  operacoes = contrato.paths;
}

async function mudarPapel() {
  const seletor = $("papel");
  const papel = seletor.value;
  if (!papel || papel === "idoso" && !ses.tokenIdoso) {
    abrirEntrada();
    return;
  }
  modoAcesso = "";
  seletor.disabled = true;
  $("tentar").hidden = true;
  $("painel-operacao").hidden = true;
  $("painel-entrada").hidden = true;
  $("painel-escolas").hidden = true;
  $("painel-escola-confirmacao").hidden = true;
  escolaPendente = null;
  $("acoes-sessao").hidden = true;
  $("formulario").replaceChildren();
  statusAcesso("Carregando operações...");
  try {
    if (!operacoes) await carregarDados();
    if (papel === "idoso") {
      const login = await api("/api/login",{papel},ses.tokenIdoso);
      await registrarEntrada(login);
      return;
    }
    const login = await api("/api/login",{papel});
    if (login.nova_sessao) Object.assign(ses,vazio());
    ses.token = login.token;
    ses.papel = login.papel;
    guardar();
    statusAcesso("");
    atualizarSessao();
  } catch (erro) {
    if (papel === "idoso") {
      ses.tokenIdoso = "";
      if (ses.papel === "idoso") Object.assign(ses,vazio());
      guardar();
      abrirEntrada();
      statusAcesso(erro.message,true);
      return;
    }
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
  const seletor = $("papel");
  seletor.append(option("","Escolha um papel"),...Object.entries(papeis).map(item=>option(...item)));
  seletor.disabled = false;
  seletor.value = Object.hasOwn(papeis,ses.papel) ? ses.papel : "";
  seletor.onchange = mudarPapel;
  $("lista-papeis").replaceChildren(...Object.entries(papeis).map(([valor,rotulo]) => {
    const botao = document.createElement("button");
    botao.type = "button";
    botao.textContent = rotulo;
    botao.dataset.papel = valor;
    botao.onclick = async () => {
      if (seletor.disabled) return;
      seletor.value = valor;
      $("trocar-papel").open = false;
      await mudarPapel();
      const titulo = ["titulo-entrada","titulo-operacao","titulo-escolas","titulo-escola-confirmacao"]
        .map($).find(h=>!h.closest("section").hidden);
      titulo?.focus();
    };
    return botao;
  }));
  $("abrir-entrada").onclick = () => abrirEntrada();
  $("abrir-cadastro-idoso").onclick = abrirCadastroIdoso;
  $("entrada-cadastro").onclick = abrirCadastroIdoso;
  $("entrada-cpf").addEventListener("input", evento => formatarCpf(evento.currentTarget));
  $("entrada-cpf").addEventListener("beforeinput", apagarSeparadorCpf);
  $("mostrar-senha").onchange = event => {
    $("entrada-senha").type = event.currentTarget.checked ? "text" : "password";
  };
  $("form-entrada").onsubmit = async event => {
    event.preventDefault();
    const cpf = $("entrada-cpf").value.trim();
    if (!cpfValido(cpf)) {
      $("erro-entrada").textContent = "CPF inválido. Confira os 11 dígitos.";
      $("entrada-cpf").focus();
      return;
    }
    $("enviar-entrada").disabled = true;
    $("erro-entrada").textContent = "";
    try {
      if (!operacoes) await carregarDados();
      const login = await api("/api/entrar",{cpf,senha:$("entrada-senha").value},"");
      $("form-entrada").reset();
      $("entrada-senha").type = "password";
      await registrarEntrada(login);
      if (ses.confirmacaoPendente) $("titulo-operacao").focus();
      else $("identificacao-idoso").focus();
    } catch (erro) {
      $("entrada-senha").value = "";
      $("erro-entrada").textContent = erro.message;
      $("entrada-senha").focus();
    } finally {
      $("enviar-entrada").disabled = false;
    }
  };
  $("sair-conta").onclick = async () => {
    try {
      await api("/api/sair",{},ses.tokenIdoso);
    } catch (erro) {
      statusAcesso(erro.message,true);
      return;
    }
    Object.assign(ses,vazio());
    guardar();
    abrirEntrada();
  };
  $("tentar").onclick = mudarPapel;
  $("continuar-idoso").onclick = async () => {
    seletor.value = "idoso";
    await mudarPapel();
    if ($("acao").value === rotaConfirmacao) $("titulo-operacao").focus();
  };
  $("continuar-agendamento").onclick = async () => {
    seletor.value = "coordenacao";
    await mudarPapel();
    if (podeAgendar() && ses.papel === "coordenacao") {
      $("acao").value = rotaAgendar;
      render();
      $("titulo-operacao").focus();
    }
  };
  $("confirmar-escola").onclick = async () => {
    const escolha = escolaPendente;
    if (!escolha) return;
    const controles = ["confirmar-escola","voltar-mapa","papel","acao"].map($);
    for (const controle of controles) controle.disabled = true;
    $("confirmacao-escola-erro").textContent = "";
    try {
      await salvarEscola(escolha);
      if (escolaPendente !== escolha || $("acao").value !== telaEscola) return;
      escolaPendente = null;
      atualizarSessao();
      $("titulo-escola-confirmacao").focus();
    } catch (erro) {
      if (escolaPendente === escolha) $("confirmacao-escola-erro").textContent = erro.message;
    } finally {
      for (const controle of controles) controle.disabled = false;
    }
  };
  $("voltar-mapa").onclick = () => {
    escolaPendente = null;
    atualizarSessao();
    if ($("acao").value !== mapaEscolas) {
      $("acao").value = mapaEscolas;
      render();
    }
    $("titulo-escolas").focus();
  };
  $("acao").onchange = () => { mensagem(""); render(); };
  if (seletor.value) mudarPapel();
  else abrirEntrada(false);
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
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(erro => {
    console.warn("Recurso de instalação indisponível.",erro);
    $("instalar").hidden = true;
  });
}

$("reiniciar").onclick = async () => {
  if (!window.confirm("Reiniciar esta sessão?")) return;
  try {
    if (ses.token) await api("/api/reiniciar",{});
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
