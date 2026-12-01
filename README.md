# Rede Saber 60+ · demonstração online

[Abrir a demonstração](https://devmarquesx.github.io/rede-saber-60-demo/)

Selecione o papel para abrir as operações. O campo de CPF aparece vazio no cadastro. O navegador verifica os dígitos e envia somente o identificador fictício ao servidor.

Publicação estática do trabalho acadêmico da região Norte. O painel usa extrações abertas e o fluxo de Encontros usa identidades fictícias, com estado na aba do navegador. O site não precisa de serviços externos para abrir e executar o cenário.

A página de materiais inclui os seis entregáveis, o notebook executado e um ZIP reproduzível da versão Python do projeto, com bases de escolas limitadas às colunas necessárias.

Em **Pessoa idosa**, selecione **Escolher escola**. A busca usa o município de partida ou a localização autorizada no aparelho. O mapa e as distâncias em linha reta são calculados no navegador a partir das coordenadas públicas. Escolas estimadas pelo centro municipal podem ser incluídas no filtro. A preferência é guardada na sessão e o servidor a vincula ao perfil quando o endpoint de escolha está disponível.

## API Python na nuvem

[Plataforma com API](https://devmarquesx.github.io/rede-saber-60-demo/?modo=api) · [OpenAPI](https://rede-saber-60-api-devmarquesx.onrender.com/openapi.json) · [Status](https://rede-saber-60-api-devmarquesx.onrender.com/healthz)

O arquivo `render.yaml` configura um único serviço web no plano **Free**, com o código em `api/` e verificação em `/healthz`. O serviço também serve a interface que usa a API HTTP. Leia o contrato em `/openapi.json` no endereço atribuído pelo Render.

[Implantar a API no Render](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2FDevMarquesx%2Frede-saber-60-demo)

Os registros do exercício são fictícios, isolados por sessão e mantidos em memória. Reinicializações do serviço reiniciam os cenários.
