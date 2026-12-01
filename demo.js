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
  let baseDados, contrato;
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
  const elegivel = (p, d) => {
    const km = p.municipio === d.municipio ? 3 : 15;
    return p.inscrito && p.certidao?.status === "aprovada" && p.certidao?.validade >= hoje() &&
      p.saberes.includes(d.tema) && p.turnos.includes(d.turno) && km <= p.distancia_max_km ? km : null;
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
      const id = uid();
      estado.perfil = { id, saberes:[...new Set(d.temas)], turnos:[...new Set(d.turnos)],
        municipio:d.municipio, distancia_max_km:d.distancia, experiencia:!!d.experiencia,
        inscrito:papel === "idoso", familiar:papel === "familiar", vinculo_ativo:false, saude:null, certidao:null };
      estado.ids.perfil_id = id;
      gravar(papel,"cadastro",id,["saberes","turnos","municipio","distancia_max_km","experiencia","vinculo"]);
      return {id,status:papel === "idoso" ? "ativo" : "aguardando confirmação do idoso"};
    },
    consultar(papel,d) {
      const p = perfil(d.perfil_id);
      exige(papel !== "familiar" || p.vinculo_ativo,"Sem vínculo ativo ou permissão.");
      const campos = ["saberes","turnos","municipio","distancia_max_km","vinculo_ativo"];
      const resposta = {...Object.fromEntries(campos.map(c=>[c,p[c]])),consentimento_programa:p.inscrito};
      if (p.escola_preferida) resposta.escola_preferida = {...p.escola_preferida};
      return resposta;
    },
    async preferencia_escola(papel,d) {
      const p = perfil(d.perfil_id);
      const escola = await window.redeSaberEscolas.buscar(d.escola_id);
      exige(escola,"Escola não encontrada.");
      const escolha = {escola_id:escola.id,nome:escola.nome,municipio:escola.municipio};
      if (d.distancia_km != null) escolha.distancia_km = d.distancia_km;
      p.escola_preferida = escolha;
      gravar(papel,"preferencia_escola",p.id,["escola_preferida"]);
      return {...escolha};
    },
    confirmar(papel,d) {
      const p = perfil(d.perfil_id);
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
      if (p.saude) p.saude = {resourceType:"Consent",status:"inactive",dateTime:new Date().toISOString()};
      gravar(papel,"retirada",p.id,["consentimento_programa","vinculo_ativo","consentimento_saude"]);
      return {status:"retirado"};
    },
    saude(papel,d) {
      const p = perfil(d.perfil_id);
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
    publicar(papel,d) {
      exige(baseDados.municipios.some(m => m.codigo_municipio === d.municipio),"Município fora do recorte.");
      const id = uid();
      estado.pedidos[id] = d;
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
      const valores = [1,1,1-km/15,+p.experiencia];
      const efeitos = valores.map((v,i) => v*pesos[i+1]);
      const logit = efeitos.reduce((s,v)=>s+v,pesos[0]);
      return [{id,distancia_estimada_km:km,status:sugestao.status,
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
      exige(p.status === "aprovado","O pareamento precisa ser aprovado pela coordenação.");
      exige(elegivel(estado.perfil,pedido(p.pedido)) !== null,"O perfil precisa estar ativo e com certidão válida.");
      exige(estado.autor[p.pedido],"A criança precisa de autorização ativa do responsável legal.");
      exige(d.supervisor,"Informe local institucional e confirme a supervisão.");
      exige(d.dia >= hoje(),"Informe uma data a partir de hoje.");
      const id = uid();
      estado.encontros[id] = {...d,presente:null};
      estado.ids.encontro = id;
      gravar(papel,"agendamento",id,["par","local","dia","supervisao"]);
      return {id,status:"agendado"};
    },
    presenca(papel,d) {
      const e = registro(estado.encontros,d.encontro,"Encontro não encontrado.");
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
        (!p.enum || p.enum.includes(v)) && (p.format !== "date" || /^\d{4}-\d{2}-\d{2}$/.test(v) &&
          !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v));
      exige(ok,"Confira o campo " + k + ".");
    }
  }
  async function api(path,payload,token) {
    if (path === "/openapi.json") return carregar("contrato");
    const base = await carregar("dados");
    if (path === "/api/config") return {...base.config,hoje:hoje()};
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
    return acoes[op](papel,payload);
  }
  return {api,ids:()=>({...estado.ids}),reiniciar:()=>{tokens.clear();estado=inicial();gravar();}};
})();
