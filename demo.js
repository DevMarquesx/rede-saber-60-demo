"use strict";

window.redeSaberDemo = (() => {
  const chave = "rede-saber-60-demo-v1";
  const inicial = () => ({ perfil: null, pedidos: {}, pares: {}, encontros: {}, autor: {}, auditoria: [], ids: {} });
  function lerEstado() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(chave));
      return saved && saved.ids && saved.pedidos ? saved : inicial();
    } catch {
      return inicial();
    }
  }
  let estado = lerEstado();
  const tokens = new Map();
  let baseDados, contrato, centros;
  const hoje = () => new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const uid = () => crypto.randomUUID();
  const cpf = valor => valor.replace(/\D/g,"");
  const exige = (p, mensagem) => { if (!p) throw new Error(mensagem); };
  const registro = (dados, id, msg) => {
    exige(Object.hasOwn(dados,id), msg);
    return dados[id];
  };
  const perfil = id => {
    exige(estado.perfil?.id === id, "Perfil não encontrado.");
    return estado.perfil;
  };
  const pedido = id => registro(estado.pedidos,id,"Pedido não encontrado.");
  const par = id => registro(estado.pares,id,"Pareamento não encontrado.");
  const centro = codigo => {
    const posicao = centros[codigo];
    return posicao && {lat:posicao[0],lon:posicao[1]};
  };
  const saiu = p => p.retirado ?? (estado.auditoria.filter(a=>a.id === p.id &&
    ["retirada","confirmacao"].includes(a.acao)).at(-1)?.acao === "retirada");
  const elegivel = (p, d) => {
    if (!p?.inscrito || p.certidao?.status !== "aprovada" || p.certidao.validade < hoje() ||
        !p.saberes.includes(d.tema) || !p.turnos.includes(d.turno)) return null;
    const escolha = p.escola_preferida;
    if (escolha && escolha.escola_id !== d.escola_id) return null;
    const origem = centro(p.municipio);
    const destino = d.escola ?? centro(d.municipio);
    if (!origem || !destino) return null;
    const km = escolha?.origem_distancia ? escolha.distancia_km : window.redeSaberEscolas.distanciaKm(origem,destino);
    return km <= p.distancia_max_km ? km : null;
  };
  function gravar(papel, acao, id, campos) {
    if (campos) estado.auditoria.push(...campos.map(campo => ({papel, acao, id, campo, em:new Date().toISOString()})));
    try { sessionStorage.setItem(chave,JSON.stringify(estado)); } catch { /* Estado continua nesta página. */ }
  }

  const acoes = {
    cadastro(papel, d) {
      exige(cpf(d.cpf) === cpf(baseDados.config.cpf), "Use o CPF sintético fornecido para a demonstração.");
      exige(!estado.perfil,"CPF já cadastrado nesta demonstração.");
      exige(d.temas.length && d.turnos.length,"Selecione ao menos um saber e um turno.");
      exige(baseDados.municipios.some(m => m.codigo_municipio === d.municipio),"Município fora do recorte.");
      exige(papel !== "idoso" || d.aceite === true,"Confirme que deseja participar do programa.");
      const id = uid();
      estado.perfil = { id, saberes:[...new Set(d.temas)], turnos:[...new Set(d.turnos)],
        municipio:d.municipio, distancia_max_km:d.distancia, experiencia:!!d.experiencia,
        inscrito:papel === "idoso", retirado:false, familiar:papel === "familiar", vinculo_ativo:false, saude:null, certidao:null };
      estado.ids.perfil_id = id;
      gravar(papel,"cadastro",id,["saberes","turnos","municipio","distancia_max_km","experiencia","vinculo"]);
      return {id,status:papel === "idoso" ? "ativo" : "aguardando confirmação do idoso"};
    },
    consultar(papel,d) {
      const p = perfil(d.perfil_id);
      exige(papel !== "familiar" || p.vinculo_ativo,"Sem vínculo ativo ou permissão.");
      const campos = ["saberes","turnos","municipio","distancia_max_km","vinculo_ativo"];
      const resposta = {...Object.fromEntries(campos.map(c=>[c,p[c]])),consentimento_programa:p.inscrito,retirado:saiu(p)};
      if (p.escola_preferida) resposta.escola_preferida = {...p.escola_preferida};
      return resposta;
    },
    async preferencia_escola(papel,d) {
      const p = perfil(d.perfil_id);
      exige(p.inscrito,"Confirme a participação antes de escolher uma escola.");
      const escola = await window.redeSaberEscolas.buscar(d.escola_id);
      exige(escola,"Escola não encontrada.");
      const gps = d.latitude != null || d.longitude != null;
      exige(!gps || d.latitude != null && d.longitude != null && !d.origem_municipio,
        "Informe uma origem válida para calcular a distância.");
      const origem = gps ? {lat:d.latitude,lon:d.longitude} : centro(d.origem_municipio || p.municipio);
      exige(origem,"Município de partida indisponível.");
      const km = window.redeSaberEscolas.distanciaKm(origem,escola);
      exige(km <= p.distancia_max_km,"A escola está fora da distância máxima do cadastro.");
      const escolha = {escola_id:escola.id,nome:escola.nome,municipio:escola.municipio,
        codigo_municipio:escola.codigoMunicipio,distancia_km:km,
        origem_distancia:gps ? "localizacao" : "centro_municipal",localizacao_aproximada:escola.aproximada};
      p.escola_preferida = escolha;
      gravar(papel,"preferencia_escola",p.id,["escola_preferida"]);
      return {...escolha};
    },
    confirmar(papel,d) {
      const p = perfil(d.perfil_id);
      exige(d.aceite === true,"Confirme que deseja participar do programa.");
      exige(!saiu(p),"Use Reativar participação para retornar ao programa.");
      if (p.inscrito) return {status:"ativo"};
      p.inscrito = true;
      p.vinculo_ativo = p.familiar;
      gravar(papel,"confirmacao",p.id,["consentimento_programa","vinculo_ativo"]);
      return {status:"ativo"};
    },
    revogar_vinculo(papel,d) {
      const p = perfil(d.perfil_id);
      p.familiar = p.vinculo_ativo = false;
      gravar(papel,"revogacao",p.id,["vinculo_ativo"]);
      return {status:"revogado"};
    },
    retirar(papel,d) {
      const p = perfil(d.perfil_id);
      p.inscrito = p.familiar = p.vinculo_ativo = false;
      p.retirado = true;
      if (p.saude) p.saude = {resourceType:"Consent",status:"inactive",dateTime:new Date().toISOString()};
      gravar(papel,"retirada",p.id,["consentimento_programa","vinculo_ativo","consentimento_saude"]);
      return {status:"retirado"};
    },
    reativar(papel,d) {
      const p = perfil(d.perfil_id);
      exige(d.aceite === true,"Confirme que deseja voltar ao programa.");
      exige(saiu(p),"A reativação está disponível após a retirada.");
      p.inscrito = true;
      p.retirado = false;
      gravar(papel,"reativacao",p.id,["consentimento_programa"]);
      return {status:"ativo"};
    },
    saude(papel,d) {
      const p = perfil(d.perfil_id);
      exige(!d.ativo || p.inscrito,"A participação precisa estar ativa para conceder consentimento de saúde.");
      p.saude = { resourceType:"Consent",status:d.ativo ? "active" : "inactive",dateTime:new Date().toISOString() };
      gravar(papel,"saude",p.id,["consentimento_saude"]);
      return p.saude;
    },
    certidao(papel,d) {
      const p = perfil(d.perfil_id);
      const vencimento = new Date(hoje() + "T00:00:00Z");
      vencimento.setUTCDate(vencimento.getUTCDate()+90);
      p.certidao = {status:d.status,validade:vencimento.toISOString().slice(0,10)};
      gravar(papel,"triagem_simulada",p.id,["status_certidao","validade"]);
      return p.certidao;
    },
    async publicar(papel,d) {
      exige(baseDados.municipios.some(m => m.codigo_municipio === d.municipio),"Município fora do recorte.");
      const escola = d.escola_id ? await window.redeSaberEscolas.buscar(d.escola_id) : null;
      exige(!d.escola_id || escola?.codigoMunicipio === d.municipio,"Escolha uma escola do município informado.");
      const id = uid();
      estado.pedidos[id] = {...d,escola};
      estado.ids.pedido_id = id;
      estado.ids.par_id = "";
      estado.ids.encontro = "";
      gravar(papel,"pedido",id,["municipio","tema","turno","turma"]);
      return {id,status:"aberto"};
    },
    sugerir(papel,d) {
      const demanda = pedido(d.pedido_id);
      const p = estado.perfil;
      const km = p && elegivel(p,demanda);
      if (km == null) return [];
      const encontrado = Object.entries(estado.pares).find(([,v]) => v.pedido === d.pedido_id);
      const id = encontrado?.[0] ?? uid();
      const sugestao = encontrado?.[1] ?? {pedido:d.pedido_id,status:"pendente"};
      estado.pares[id] = sugestao;
      estado.ids.par_id = id;
      gravar(papel,"sugestao",id,encontrado ? null : ["pedido","perfil","status"]);
      const {pesos,campos} = baseDados.modelo;
      const valores = [1,1,1-km/50,+p.experiencia];
      const efeitos = valores.map((v,i) => v*pesos[i+1]);
      const logit = efeitos.reduce((s,v)=>s+v,pesos[0]);
      return [{id,distancia_estimada_km:Number(km.toFixed(3)),status:sugestao.status,
        probabilidade:+(1/(1+Math.exp(-logit))).toFixed(4),
        contribuicoes_logit:Object.fromEntries(campos.map((c,i)=>[c,+efeitos[i].toFixed(3)]))}];
    },
    aprovar(papel,d) {
      const p = par(d.par_id);
      p.status = d.aprovado ? "aprovado" : "recusado";
      gravar(papel,"decisao",d.par_id,["status"]);
      return {id:d.par_id,status:p.status};
    },
    autorizar(papel,d) {
      pedido(d.pedido_id);
      estado.autor[d.pedido_id] = d.ativo;
      gravar(papel,d.ativo ? "autorizacao" : "revogacao",d.pedido_id,["autorizacao_crianca"]);
      return {status:d.ativo ? "autorizado" : "revogado"};
    },
    agendar(papel,d) {
      const p = par(d.par_id);
      const demanda = pedido(p.pedido);
      exige(p.status === "aprovado","O pareamento precisa ser aprovado pela coordenação.");
      exige(elegivel(estado.perfil,demanda) !== null,"O pareamento precisa seguir elegível. Confira a escola, o raio, o cadastro e a certidão.");
      exige(estado.autor[p.pedido],"A criança precisa de autorização ativa do responsável legal.");
      exige(d.supervisor,"Informe local institucional e confirme a supervisão.");
      exige(d.dia >= hoje(),"Informe uma data a partir de hoje.");
      exige(!Object.values(estado.encontros).some(e=>e.par_id === d.par_id && e.local === d.local &&
        e.dia === d.dia && (!e.horario || e.horario === d.horario)),
        "Já existe um encontro agendado para este pareamento, local e horário.");
      const id = uid();
      estado.encontros[id] = {...d,presente:null};
      estado.ids.encontro = id;
      gravar(papel,"agendamento",id,["par","local","dia","horario","supervisao"]);
      const escola = d.local === "Escola" && demanda.escola;
      return {id,status:"agendado",par:d.par_id,local:d.local,dia:d.dia,horario:d.horario,supervisao:true,
        escola:escola?.nome ?? null,municipio:escola?.municipio ?? null,tema:demanda.tema,turno:demanda.turno};
    },
    presenca(papel,d) {
      const e = registro(estado.encontros,d.encontro,"Encontro não encontrado.");
      exige(Date.now() >= Date.parse(e.dia + "T" + (e.horario || "00:00") + ":00-03:00"),
        "A presença só pode ser registrada a partir do horário do encontro.");
      const p = par(e.par_id);
      exige(p.status === "aprovado" && estado.autor[p.pedido] && elegivel(estado.perfil,pedido(p.pedido)) !== null,
        "A participação está bloqueada. Revise o pareamento, a autorização e a certidão.");
      e.presente = d.presente;
      gravar(papel,"presenca",d.encontro,["presenca"]);
      return {id:d.encontro,presente:d.presente};
    },
  };

  const json = async arquivo => {
    const response = await fetch(arquivo);
    if (!response.ok) throw new Error("Falha ao carregar os dados do site. Atualize a página.");
    return response.json();
  };
  async function carregar(arquivo) {
    if (arquivo === "contrato") {
      contrato ||= json("openapi.json").catch(err=>{ contrato=null; throw err; });
      return contrato;
    }
    return baseDados ??= await json("dados-demo.json");
  }
  function valida(dados, schema) {
    exige(schema.required.every(c => Object.hasOwn(dados,c)), "Confira os campos da operação.");
    for (const [k,v] of Object.entries(dados)) {
      const p = schema.properties[k];
      const ok = p && (p.type === "array" ? Array.isArray(v) && v.every(x=>p.items.enum.includes(x)) :
        typeof v === p.type && (p.type !== "number" || Number.isFinite(v) && v>=p.minimum && v<=p.maximum) &&
        (!p.enum || p.enum.includes(v)) && (!p.pattern || new RegExp(p.pattern).test(v)) && (p.format !== "date" || /^\d{4}-\d{2}-\d{2}$/.test(v) &&
          !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v));
      exige(ok,"Confira o campo " + k + ".");
    }
  }
  async function api(path,payload,token) {
    if (path === "/openapi.json") return carregar("contrato");
    const base = await carregar("dados");
    if (path === "/api/config") return {...base.config,hoje:hoje(),metricas_sinteticas:base.modelo.metricas};
    if (path === "/api/municipios") return base.municipios.slice();
    if (path === "/api/login") {
      exige(base.config.papeis.includes(payload.papel),"Escolha um papel da demonstração.");
      if (!tokens.has(payload.papel)) tokens.set(payload.papel,uid());
      return {token:tokens.get(payload.papel),papel:payload.papel};
    }
    const spec = (await carregar("contrato")).paths[path]?.post;
    const op = path.split("/").at(-1);
    exige(spec && Object.hasOwn(acoes,op),"Operação não encontrada.");
    const papel = [...tokens.entries()].find(([,valor])=>valor===token)?.[0];
    const acesso = spec.description.replace("Papéis da demo: ","").slice(0,-1).split(", ");
    exige(acesso.includes(papel),"Este papel não tem acesso à operação.");
    valida(payload,spec.requestBody.content["application/json"].schema);
    centros ??= await json("municipios_posicoes.json");
    return acoes[op](papel,payload);
  }
  return {api,ids:()=>({...estado.ids}),reiniciar:()=>{tokens.clear();estado=inicial();gravar();}};
})();
