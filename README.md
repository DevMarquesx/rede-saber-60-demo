# Rede Saber 60+ · demonstração online

[Abrir a Plataforma de Encontros](https://rede-saber-60-api-devmarquesx.onrender.com/)

Use **Criar cadastro** na tela de entrada e informe o nome, o CPF e uma senha. O nome identifica a pessoa na interface. Em outra visita, use **Entrar na minha conta** com o mesmo CPF e a mesma senha. O cadastro também pode ser iniciado pelo familiar. Nesse caso, a pessoa idosa entra para confirmar sua participação antes de escolher a escola.

O painel usa extrações abertas da região Norte. A Plataforma de Encontros usa uma API HTTP hospedada no Render, com identidades fictícias e cenários isolados por sessão.

A página de materiais inclui os seis entregáveis, o notebook executado e um ZIP reproduzível da versão Python do projeto, com bases de escolas limitadas às colunas necessárias.

Envie o cadastro primeiro. Depois do aceite da pessoa idosa, o mapa mostra escolas próximas dentro do raio cadastrado. Escolha o município de partida ou use a localização do aparelho. Escolas com posição aproximada podem ser incluídas no filtro. Toque em **Escolher escola** para revisar os dados e depois em **Confirmar escola** para salvar. A API recalcula a distância em linha reta e guarda a escola, a distância e o tipo de origem. As coordenadas do aparelho são usadas durante a requisição.

Publique um pedido para a escola escolhida e registre a certidão na triagem. Com a aprovação da coordenação e a autorização do responsável legal, o botão **Abrir tela de agendamento** leva ao formulário. Depois de selecionar data, horário de Brasília, local e supervisão, a tela mostra os detalhes e o código. A presença pode ser registrada a partir do horário marcado.

O painel usa os grupos de 60 a 64 e de 65 anos ou mais da [tabela 9514 do Censo 2022](https://sidra.ibge.gov.br/tabela/9514). O IDHM municipal de 2010 vem do Atlas Brasil via material de apoio. O indicador de internet mede infraestrutura entre as escolas públicas com resposta válida ao Censo Escolar 2025. O modelo de continuidade foi avaliado em pares sintéticos.

A vulnerabilidade educacional é medida pelo percentual de pessoas de 6 a 14 anos fora da escola, calculado como 100% menos a taxa de frequência escolar bruta do Censo 2022 ([IBGE, tabela SIDRA 10056](https://sidra.ibge.gov.br/tabela/10056)). A extração cobre os 450 municípios e pode ser atualizada com `python -m scripts.coletar_frequencia`. O indicador descreve acesso à escola. Pobreza monetária e outras dimensões exigem indicadores próprios.

## API Python na nuvem

[OpenAPI](https://rede-saber-60-api-devmarquesx.onrender.com/openapi.json) · [Status](https://rede-saber-60-api-devmarquesx.onrender.com/healthz)

O arquivo `render.yaml` configura um único serviço web no plano **Free**, com o código em `api/` e verificação em `/healthz`. O serviço também serve a interface que usa a API HTTP. Leia o contrato em `/openapi.json` no endereço atribuído pelo Render.

[Implantar a API no Render](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2FDevMarquesx%2Frede-saber-60-demo)

No Render, configure `SABER60_DATABASE_URL` com a conexão PostgreSQL do Neon e `SABER60_SEGREDO` com uma chave aleatória de pelo menos 32 caracteres. O comando de build do serviço é `pip install -r requirements.txt && python -m compileall -q saber60`. Mantenha a mesma chave entre publicações para que os CPFs cadastrados continuem localizáveis.

O banco guarda um identificador derivado do CPF, um hash da senha e o progresso do cadastro. Uma reinicialização encerra a sessão. A pessoa entra novamente para retomar o cadastro. Na execução local, os arquivos SQLite e a chave são gerados no diretório de execução.

## Validação

Na tela **Escolas próximas**, digite o CEP e toque em **Buscar CEP**. Confira a rua preenchida pelo ViaCEP, informe o número se houver e toque em **Localizar endereço**. Confirme o ponto com **Usar este endereço** para recalcular as distâncias e filtrar o raio do cadastro. É possível corrigir ou preencher o endereço manualmente, inclusive quando o CEP cobre uma região inteira. Se o número não estiver no mapa, a origem e as distâncias ficam identificadas como aproximadas. As distâncias são em linha reta, não trajetos de caminhada.

A API consulta o [ViaCEP](https://viacep.com.br/) e o [Nominatim/OpenStreetMap](https://operations.osmfoundation.org/policies/nominatim/) somente por ação explícita, sem autocompletar. As buscas exigem sessão e participação confirmada. O proxy identifica o aplicativo, limita consultas ao mapa a menos de uma por segundo nesta instância e mantém cache temporário de até 256 respostas por 24 horas. Não há endereço residencial nas contas ou nos logs HTTP, apenas no cache temporário da consulta. A escola salva mantém a distância calculada e a indicação de precisão. Em outra sessão, informe a origem novamente para uma nova busca. `SABER60_GEOCODER_URL` permite trocar o provedor compatível sem atualizar o código. A hospedagem deve continuar com uma instância, ou usar um limitador compartilhado antes de escalar.

Depois de alterar o contrato, as bases ou os arquivos comuns, rode `python -m scripts.publicacao` na raiz. O GitHub Actions verifica as cópias e executa os testes da API e do fluxo no Chrome.
