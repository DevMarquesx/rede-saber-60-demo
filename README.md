# Rede Saber 60+ · demonstração online

[Abrir a Plataforma de Encontros](https://rede-saber-60-api-devmarquesx.onrender.com/)

Selecione o papel para abrir as operações. O campo de CPF aparece vazio no cadastro. O navegador verifica os dígitos e envia somente o identificador fictício ao servidor.

O painel usa extrações abertas da região Norte. A Plataforma de Encontros usa uma API HTTP hospedada no Render, com identidades fictícias e cenários isolados por sessão.

A página de materiais inclui os seis entregáveis, o notebook executado e um ZIP reproduzível da versão Python do projeto, com bases de escolas limitadas às colunas necessárias.

Envie o cadastro primeiro. Depois do aceite da pessoa idosa, o mapa mostra escolas próximas dentro do raio cadastrado. Escolha o município de partida ou use a localização do aparelho. Escolas com posição aproximada podem ser incluídas no filtro. Toque em **Escolher escola** para revisar os dados e depois em **Confirmar escola** para salvar. A API recalcula a distância em linha reta e guarda a escola, a distância e o tipo de origem. As coordenadas do aparelho são usadas durante a requisição.

Publique um pedido para a escola escolhida e registre a certidão na triagem. Com a aprovação da coordenação e a autorização do responsável legal, o botão **Abrir tela de agendamento** leva ao formulário. Depois de selecionar data, horário de Brasília, local e supervisão, a tela mostra os detalhes e o código. A presença pode ser registrada a partir do horário marcado.

O painel usa os grupos de 60 a 64 e de 65 anos ou mais da [tabela 9514 do Censo 2022](https://sidra.ibge.gov.br/tabela/9514). O IDHM municipal de 2010 vem do Atlas Brasil via material de apoio. O indicador de internet mede infraestrutura entre as escolas públicas com resposta válida ao Censo Escolar 2025. O modelo de continuidade foi avaliado em pares sintéticos.

## API Python na nuvem

[OpenAPI](https://rede-saber-60-api-devmarquesx.onrender.com/openapi.json) · [Status](https://rede-saber-60-api-devmarquesx.onrender.com/healthz)

O arquivo `render.yaml` configura um único serviço web no plano **Free**, com o código em `api/` e verificação em `/healthz`. O serviço também serve a interface que usa a API HTTP. Leia o contrato em `/openapi.json` no endereço atribuído pelo Render.

[Implantar a API no Render](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2FDevMarquesx%2Frede-saber-60-demo)

Os registros do exercício são fictícios, isolados por sessão e mantidos em memória. Reinicializações do serviço reiniciam os cenários.

## Validação

Depois de alterar o contrato, as bases ou os arquivos comuns, rode `python -m scripts.publicacao` na raiz. O GitHub Actions verifica as cópias e executa os testes da API e do fluxo no Chrome.
