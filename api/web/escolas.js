"use strict";

window.redeSaberEscolas = (() => {
  const el = id => document.getElementById(id);
  const painel = el("painel-escolas");
  const mapa = el("mapa-escolas");
  const passo = 8;
  const fator = Math.PI / 180;
  const comparador = new Intl.Collator("pt-BR");
  const formatar = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
  const normalizar = valor => valor.normalize("NFD").replace(/\p{Diacritic}/gu,"").toLowerCase().trim();
  let conjuntos, carga, contexto, origem, escolhida;
  let ranking = [], resultados = [], limite = passo, geracaoLocal = 0;
  let geracaoEndereco = 0, geracaoCep = 0;

  function invalidarEndereco() {
    geracaoEndereco += 1;
    geracaoCep += 1;
    el("endereco-resultados").replaceChildren();
    // Uma origem digitada deixa de valer assim que o usuário edita o endereço.
    if (origem?.endereco) {
      geracaoLocal += 1;
      adotarOrigem(null);
      status("origem-status","Endereço alterado. Localize e confirme o novo ponto de partida.");
    }
    status("endereco-status","");
    status("cep-status","");
  }

  async function buscarCep() {
    const cep = el("endereco-cep").value.replace(/\D/g,"");
    if (cep.length !== 8) {
      status("cep-status","Digite os 8 números do CEP.",true);
      el("endereco-cep").focus();
      return;
    }
    invalidarEndereco();
    const pedido = geracaoCep, perfil = contexto.perfil;
    el("buscar-cep").disabled = true;
    status("cep-status","Buscando seu endereço...");
    try {
      const dados = await contexto.consultar("/api/cep",{cep});
      if (pedido !== geracaoCep || perfil !== contexto.perfil || painel.hidden) return;
      for (const campo of ["rua","bairro","cidade","uf"]) el("endereco-"+campo).value = dados[campo];
      el("endereco-numero").value = "";
      status("cep-status",dados.rua ? "Endereço preenchido. Confira a rua e informe o número, se houver." :
        "Este CEP identifica uma região. Digite o nome da sua rua antes de localizar.");
      el(dados.rua ? "endereco-numero" : "endereco-rua").focus();
    } catch (erro) {
      if (pedido === geracaoCep && perfil === contexto.perfil && !painel.hidden) status("cep-status",erro.message,true);
    } finally {
      el("buscar-cep").disabled = false;
    }
  }

  async function localizarEndereco(evento) {
    evento.preventDefault();
    invalidarEndereco();
    const pedido = geracaoEndereco, local = ++geracaoLocal, perfil = contexto.perfil;
    const dados = Object.fromEntries(["rua","numero","bairro","cidade","uf"].map(c=>[c,el("endereco-"+c).value.trim()]));
    dados.uf = dados.uf.toUpperCase();
    el("localizar-endereco").disabled = true;
    status("endereco-status","Localizando a rua no mapa...");
    const atual = () => pedido === geracaoEndereco && local === geracaoLocal && perfil === contexto.perfil && !painel.hidden;
    try {
      const resposta = await contexto.consultar("/api/localizar_endereco",dados);
      if (!atual()) return;
      const itens = resposta.locais.map(ponto=>{
        const li = document.createElement("li"), info = document.createElement("div");
        const descricao = document.createElement("strong"), precisao = document.createElement("small");
        descricao.textContent = ponto.descricao;
        precisao.textContent = ponto.aproximada ? "Ponto aproximado da rua. O número não foi localizado." : "Número encontrado no mapa.";
        const mapa = linkMapa({lat:ponto.latitude,lon:ponto.longitude,aproximada:false});
        mapa.textContent = "Conferir ponto no mapa";
        info.append(descricao,precisao,mapa);
        const usar = document.createElement("button");
        usar.type = "button";
        usar.textContent = "Usar este endereço";
        usar.onclick = () => {
          if (!atual()) return;
          geracaoLocal += 1;
          el("origem-municipio").value = "";
          adotarOrigem({lat:ponto.latitude,lon:ponto.longitude,endereco:true,aproximada:ponto.aproximada});
          el("endereco-resultados").replaceChildren();
          status("endereco-status","Endereço confirmado. As distâncias das escolas foram atualizadas.");
          status("origem-status","Partida: " + ponto.descricao + (ponto.aproximada ? " · Posição aproximada da rua." : ""));
          el("escolas-status").scrollIntoView({block:"center",behavior:"smooth"});
        };
        li.append(info,usar);
        return li;
      });
      el("endereco-resultados").replaceChildren(...itens);
      status("endereco-status",itens.length ? "3. Confira o ponto no mapa e toque em Usar este endereço." :
        "Endereço não encontrado. Confira a rua ou use a localização do aparelho.",!itens.length);
    } catch (erro) {
      if (atual()) status("endereco-status",erro.message,true);
    } finally {
      el("localizar-endereco").disabled = false;
    }
  }

  function distanciaKm(a,b) {
    const dLat = (b.lat - a.lat) * fator;
    const dLon = (b.lon - a.lon) * fator;
    const h = Math.sin(dLat/2)**2 + Math.cos(a.lat*fator)*Math.cos(b.lat*fator)*Math.sin(dLon/2)**2;
    return 6371.0088 * 2 * Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
  }

  async function carregar() {
    if (conjuntos) return conjuntos;
    if (!carga) {
      carga = Promise.all(["escolas_norte_final.csv","estados.geojson","municipios_posicoes.json"].map(async url => {
        const r = await fetch(url);
        if (!r.ok) throw new Error("Dados indisponíveis.");
        return url.endsWith(".csv") ? r.text() : r.json();
      })).then(([csv,malha,centros]) => {
        const escolas = lerTabelaCSV(csv.replace(/^\uFEFF/,"")).filter(e=>Number.isFinite(e.lat) && Number.isFinite(e.lon))
          .map(e=>({
            id:e.CO_ENTIDADE, nome:e.NO_ENTIDADE, municipio:e.NO_MUNICIPIO, codigoMunicipio:e.CO_MUNICIPIO, uf:e.SG_UF,
            lat:e.lat,lon:e.lon, aproximada:e.precisao !== "exata_osm",
            busca:normalizar(e.NO_ENTIDADE + " " + e.NO_MUNICIPIO + " " + e.SG_UF),
          })).sort((a,b)=>comparador.compare(a.nome,b.nome));
        conjuntos = { escolas, mapaPorId:new Map(escolas.map(e=>[e.id,e])), malha:malha.features, centros };
        atualizarRanking();
        return conjuntos;
      }).catch(erro=>{carga=null;throw erro;});
    }
    return carga;
  }

  function atualizarRanking() {
    ranking = conjuntos.escolas.map(escola=>({escola,km:origem ? distanciaKm(origem,escola) : null}));
    if (origem) ranking.sort((a,b)=>a.km-b.km || +a.escola.aproximada - +b.escola.aproximada);
  }

  function status(id,texto,erro=false) {
    const alvo = el(id);
    alvo.textContent = texto;
    alvo.dataset.erro = erro;
  }

  function legendaDistancia(km) {
    return km == null ? "" : km < 1 ? formatar.format(Math.round(km*1000)) + " m" : formatar.format(km) + " km";
  }

  function adotarOrigem(valor) {
    origem = valor;
    limite = passo;
    atualizarRanking();
    renderizar();
  }

  function selecionarMunicipio() {
    geracaoLocal += 1;
    el("endereco-resultados").replaceChildren();
    status("endereco-status","");
    const seletor = el("origem-municipio");
    const centro = conjuntos.centros[seletor.value];
    if (!centro) {
      adotarOrigem(null);
      status("origem-status","");
      return;
    }
    adotarOrigem({lat:centro[0],lon:centro[1],codigoMunicipio:seletor.value,aproximada:true});
    status("origem-status","Origem no centro de " + seletor.selectedOptions[0].textContent + ".");
  }

  function localizar() {
    if (!navigator.geolocation) {
      status("origem-status","Escolha o município para definir o ponto de partida.",true);
      return;
    }
    const pedido = ++geracaoLocal;
    el("endereco-resultados").replaceChildren();
    status("endereco-status","");
    const botao = el("usar-localizacao");
    botao.disabled = true;
    status("origem-status","Buscando localização...");
    function concluir(resolver) {
      botao.disabled = false;
      if (pedido === geracaoLocal) resolver();
    }
    navigator.geolocation.getCurrentPosition(
      ({coords})=>concluir(()=>{
        el("origem-municipio").value = "";
        adotarOrigem({lat:coords.latitude,lon:coords.longitude});
        status("origem-status","Origem definida pela localização do aparelho.");
      }),
      ()=>concluir(()=>status("origem-status","Localização indisponível. Digite seu endereço ou escolha o município de partida.",true)),
      {timeout:10000,maximumAge:60000},
    );
  }

  function linkMapa(escola) {
    const a = document.createElement("a");
    const marca = new URLSearchParams({mlat:String(escola.lat),mlon:String(escola.lon)});
    a.href = "https://www.openstreetmap.org/?" + marca + "#map=17/" + escola.lat + "/" + escola.lon;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = escola.aproximada ? "Ver centro do município no mapa" : "Abrir localização no mapa";
    return a;
  }

  function mostrarEscolha() {
    const escola = escolhida && conjuntos.mapaPorId.get(escolhida.escola_id);
    el("escola-preferida").hidden = !escola;
    if (!escola) return;
    el("escola-preferida-nome").textContent = escola.nome + " · " + escola.municipio + " (" + escola.uf + ")";
    const km = origem ? distanciaKm(origem,escola) : escolhida.distancia_km;
    const aproximada = origem ? escola.aproximada || origem.aproximada : escolhida.localizacao_aproximada;
    const detalhes = [legendaDistancia(km), aproximada ? "Localização aproximada" : ""].filter(Boolean);
    el("escola-preferida-distancia").textContent = detalhes.join(" · ");
    el("escola-preferida-link").replaceChildren(linkMapa(escola));
  }

  function linha({escola,km}, indice) {
    const li = document.createElement("li");
    const ativo = escolhida?.escola_id === escola.id;
    li.dataset.selecionada = ativo;
    const info = document.createElement("div");
    const nome = document.createElement("strong");
    nome.textContent = escola.nome;
    const detalhes = document.createElement("small");
    const anotacoes = [escola.municipio + " (" + escola.uf + ")", legendaDistancia(km)];
    if (escola.aproximada || origem?.aproximada) anotacoes.push("Localização aproximada");
    if (origem && indice === 0) anotacoes.unshift("Mais próxima desta lista");
    detalhes.textContent = anotacoes.filter(Boolean).join(" · ");
    info.append(nome,detalhes,linkMapa(escola));
    const botao = document.createElement("button");
    botao.type = "button";
    botao.textContent = ativo ? "Selecionada" : "Escolher escola";
    botao.className = ativo ? "secundario" : "";
    botao.setAttribute("aria-label",(ativo ? "Escola selecionada " : "Escolher ") + escola.nome);
    botao.onclick = () => {
      const valor = {escola_id:escola.id,nome:escola.nome,municipio:escola.municipio,uf:escola.uf,
        distancia_km:km,localizacao_aproximada:escola.aproximada || Boolean(origem?.aproximada),
        origem_aproximada:Boolean(origem?.aproximada)};
      if (origem?.codigoMunicipio) valor.origem_municipio = origem.codigoMunicipio;
      else if (origem) Object.assign(valor,{latitude:origem.lat,longitude:origem.lon});
      contexto.selecionar(valor);
    };
    li.append(info,botao);
    return li;
  }

  function desenharPoligonos(ctx,geom,projetar) {
    const poligonos = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
    ctx.beginPath();
    for (const poligono of poligonos) {
      for (const anel of poligono) {
        for (const [i,[lon,lat]] of anel.entries()) {
          const [x,y] = projetar({lat,lon});
          if (i === 0) ctx.moveTo(x,y);
          else ctx.lineTo(x,y);
        }
        ctx.closePath();
      }
    }
    ctx.fill("evenodd");
    ctx.stroke();
  }

  function desenhar() {
    const preferida = escolhida && conjuntos.mapaPorId.get(escolhida.escola_id);
    const pinos = resultados.slice(0,Math.min(limite,12)).map(r=>r.escola);
    if (preferida && !pinos.length) {
      pinos.push(preferida);
    }
    const escolhidaNoMapa = preferida && pinos.find(e=>e.id === preferida.id);
    const quadro = el("mapa-escolas-quadro");
    quadro.hidden = !pinos.length;
    if (!pinos.length) return;
    const w = mapa.clientWidth, h = mapa.clientHeight;
    if (!w || !h) return;
    const escalaTela = Math.min(window.devicePixelRatio || 1,2);
    mapa.width = Math.round(w*escalaTela);
    mapa.height = Math.round(h*escalaTela);
    const ctx = mapa.getContext("2d");
    ctx.scale(escalaTela,escalaTela);
    ctx.fillStyle = "#f2ebf0";
    ctx.fillRect(0,0,w,h);
    const todos = origem ? [...pinos,origem] : pinos;
    const minLat = Math.min(...todos.map(e=>e.lat));
    const maxLat = Math.max(...todos.map(e=>e.lat));
    const minLon = Math.min(...todos.map(e=>e.lon));
    const maxLon = Math.max(...todos.map(e=>e.lon));
    const refLat = (minLat+maxLat)/2, refLon = (minLon+maxLon)/2;
    const fatorLon = Math.max(.1,Math.cos(refLat*fator));
    const zoom = Math.min((w-64)/Math.max(.016,(maxLon-minLon)*fatorLon),(h-64)/Math.max(.016,maxLat-minLat));
    const projetar = e => [w/2+(e.lon-refLon)*zoom*fatorLon,h/2-(e.lat-refLat)*zoom];
    ctx.fillStyle = "#f1e0ca";
    ctx.strokeStyle = "#a38c83";
    ctx.lineWidth = 1;
    for (const feature of conjuntos.malha) {
      if (feature.geometry) desenharPoligonos(ctx,feature.geometry,projetar);
    }

    function ponto(e,cor,raio,rotulo) {
      const [coordenadaX,y] = projetar(e);
      let x = coordenadaX;
      if (rotulo && rotulo !== "O" && origem) {
        const [ox,oy] = projetar(origem);
        if (Math.hypot(x-ox,y-oy) < 24) {
          x = ox + (x < ox ? -25 : 25);
          ctx.beginPath();
          ctx.moveTo(coordenadaX,y);
          ctx.lineTo(x,y);
          ctx.strokeStyle = cor;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
      ctx.beginPath();
      ctx.arc(x,y,raio,0,2*Math.PI);
      ctx.fillStyle = cor;
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
      if (rotulo) {
        ctx.fillStyle = "#fff";
        ctx.font = "bold 11px system-ui";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(rotulo,x,y);
      }
    }
    const proxima = origem ? resultados[0]?.escola : null;
    for (const e of pinos) ponto(e,e.aproximada ? "#7d6859" : "#6c4365",5);
    if (proxima && proxima.id !== escolhidaNoMapa?.id) ponto(proxima,"#573151",10,"1");
    if (escolhidaNoMapa) ponto(escolhidaNoMapa,"#a54431",10,"✓");
    if (origem) ponto(origem,"#235783",10,"O");
    const legenda = el("mapa-legenda");
    const itens = [];
    if (origem) itens.push("O Origem");
    if (proxima && proxima.id !== escolhidaNoMapa?.id) itens.push("1 Escola mais próxima");
    if (escolhidaNoMapa) itens.push("✓ Escola escolhida");
    itens.push("Pontos Escolas");
    legenda.textContent = itens.join(" · ") + " · ";
    const credito = document.createElement("a");
    credito.href = "https://www.openstreetmap.org/copyright";
    credito.textContent = "© OpenStreetMap";
    legenda.append(credito);
  }

  function renderizar() {
    if (!conjuntos || painel.hidden) return;
    const busca = normalizar(el("busca-escolas-proximas").value);
    const aproximadas = el("incluir-aproximadas").checked;
    resultados = origem ? ranking.filter(({escola,km})=>
      km <= contexto.distanciaMaxima && (aproximadas || !escola.aproximada) && escola.busca.includes(busca)) : [];
    el("lista-escolas-proximas").replaceChildren(...resultados.slice(0,limite).map(linha));
    el("mais-escolas").hidden = resultados.length <= limite;
    status("escolas-status",resultados.length ?
      formatar.format(Math.min(limite,resultados.length))+" de "+formatar.format(resultados.length)+" escolas" :
      origem ? "Nenhuma escola encontrada dentro da distância máxima do cadastro." : "Escolha de onde você vai sair.");
    const proxima = origem && resultados[0];
    el("escola-mais-proxima").hidden = !proxima;
    if (proxima) {
      el("escola-mais-proxima").textContent = "Mais próxima desta lista · " + proxima.escola.nome + " · " + legendaDistancia(proxima.km);
    }
    mostrarEscolha();
    desenhar();
  }

  async function abrir(novoContexto) {
    const origemMudou = contexto?.perfil !== novoContexto.perfil || contexto?.municipio !== novoContexto.municipio;
    if (origemMudou) {
      geracaoEndereco += 1;
      geracaoCep += 1;
      el("form-endereco").reset();
      el("endereco-resultados").replaceChildren();
      status("cep-status","");
      status("endereco-status","");
      geracaoLocal += 1;
      origem = null;
      el("origem-municipio").value = "";
      el("busca-escolas-proximas").value = "";
      el("incluir-aproximadas").checked = false;
      limite = passo;
      status("origem-status","");
    }
    contexto = novoContexto;
    painel.hidden = false;
    escolhida = contexto.escolha;
    const seletor = el("origem-municipio");
    const botao = el("usar-localizacao");
    seletor.disabled = botao.disabled = true;
    el("tentar-escolas").hidden = true;
    status("escolas-status","Carregando escolas...");
    try {
      await carregar();
      if (painel.hidden || contexto !== novoContexto) return;
      if (seletor.options.length === 1) {
        for (const municipio of contexto.municipios) {
          if (!conjuntos.centros[municipio.codigo_municipio]) continue;
          const option = document.createElement("option");
          option.value = municipio.codigo_municipio;
          option.textContent = municipio.rotulo;
          seletor.append(option);
        }
      }
      if (!origem && contexto.municipio && conjuntos.centros[contexto.municipio]) {
        seletor.value = contexto.municipio;
        selecionarMunicipio();
      }
      atualizarRanking();
      renderizar();
    } catch {
      status("escolas-status","Falha ao carregar as escolas.",true);
      el("tentar-escolas").hidden = false;
    } finally {
      seletor.disabled = botao.disabled = !conjuntos;
    }
  }

  el("origem-municipio").onchange = selecionarMunicipio;
  el("buscar-cep").onclick = buscarCep;
  el("form-endereco").onsubmit = localizarEndereco;
  el("form-endereco").addEventListener("input",invalidarEndereco);
  el("endereco-cep").addEventListener("input",evento=>{
    evento.target.value = evento.target.value.replace(/\D/g,"").slice(0,8).replace(/^(\d{5})(\d)/,"$1-$2");
  });
  el("endereco-cep").addEventListener("keydown",evento=>{
    if (evento.key === "Enter") { evento.preventDefault(); if (!el("buscar-cep").disabled) buscarCep(); }
  });
  el("usar-localizacao").onclick = localizar;
  for (const id of ["busca-escolas-proximas","incluir-aproximadas"]) {
    el(id).addEventListener(id.startsWith("busca") ? "input" : "change",()=>{ limite = passo; renderizar(); });
  }
  el("tentar-escolas").onclick = () => abrir(contexto);
  el("mais-escolas").onclick = () => { limite += passo; renderizar(); };
  new ResizeObserver(()=>{ if (conjuntos && !painel.hidden) desenhar(); }).observe(mapa);
  return {
    abrir, distanciaKm,
    buscar:async id=>(await carregar()).mapaPorId.get(id),
    listar:async municipio=>(await carregar()).escolas.filter(escola=>escola.codigoMunicipio === municipio),
  };
})();
