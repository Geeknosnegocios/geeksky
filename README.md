<p align="center"><img src="assets/icon.png" width="96" alt=""></p>

# Geeksky

Controle o Windows por voz ou texto com o **Gemini da sua conta Google**. Você pede, ele olha a tela, clica, digita e confere o resultado. Grátis, em português e de código aberto.

> **Versão de teste (0.4).** Feito e testado só no Windows 11 de 64 bits. Comece com tarefas simples e fique de olho no que ele faz.

<p align="center"><img src="docs/1-inicio.png" width="420" alt="Tela inicial do Geeksky"> <img src="docs/2-ia.png" width="420" alt="Escolha da IA"></p>

## Instalar

1. Baixe o `Geeksky-…-win-x64-Setup.exe` em [Releases](https://github.com/Geeknosnegocios/geeksky/releases/latest) e abra. O instalador ainda não é assinado, então o Windows pode mostrar um aviso.
2. Na configuração, escolha **Google** e entre pelo navegador.

O reconhecimento de voz já vem dentro. A voz do Geeksky (400 MB) baixa sozinha em segundo plano; até lá, fala a voz do Windows. O **Antigravity CLI**, programa oficial do Google que guarda o seu login, é instalado sozinho nessa etapa se faltar, sob os termos do Google.

Funciona com conta Google pessoal, dentro dos limites do seu plano no Antigravity. Na mesma tela, ou depois em **Configurações → Sua IA**, você pode escolher:

- **ChatGPT**, entrando com a sua conta. Usa o seu plano.
- **IA do Geeksky**, que roda no seu PC com um modelo de 1,9 GB. Grátis e sem mandar nada para fora, bom para perguntas e passos simples. Pede 8 GB de memória.
- **Chave de API**: OpenAI, Google, OpenRouter e outros. Para usar o Claude, vá por aqui, com o OpenRouter.
- **Ollama**, com um modelo seu que veja imagens, como `ollama pull qwen3-vl:4b`. Para ser rápido, pede uma boa placa de vídeo.
- **OpenCode**, com a IA que você conectou nele. O Geeksky bloqueia o terminal, os arquivos e a web do OpenCode: ele só recebe a ferramenta de tela.
- **Seu próprio servidor**, como LM Studio ou vLLM.

## Usar

- **Ctrl + Espaço** abre a barra. Digite o pedido ou clique no microfone e fale.
- **Converse enquanto ele trabalha.** O que você disser no meio da tarefa entra no próximo passo, e ele responde falando. Em **Configurações → Voz** você escolhe entre 10 vozes ou desliga a fala.
- **Esc** para tudo na hora. Dizer “pare” também funciona com o microfone ligado.
- Pode continuar usando o PC. Se você estiver digitando, ele espera uma pausa, olha a tela de novo e continua. Se vocês dois agirem ao mesmo tempo, ele olha de novo e segue. O teclado é um só: quando ele precisa digitar, traz a janela dele para a frente. `Esc` para tudo.
- Antes de enviar, publicar, pagar ou apagar, ele pergunta. Em **Configurações → Perguntar antes** você pode exigir aprovação de cada clique.

**Na hora, sem IA:** “abre o Edge”, “abre o YouTube”, “abre o gerenciador de anúncios”, “nova aba”, “volta”, “atualiza a página”, “desce”.

Para a IA: “abre a calculadora”, “onde eu ligo as legendas?”, “preenche este formulário com os dados da outra janela”.

## Para onde vão seus dados

| O quê | Para onde |
| --- | --- |
| Sua voz | Fica no seu computador. O Whisper, incluído, transforma em texto. Se o PC já tiver placa NVIDIA, `faster-whisper` e o modelo large-v3-turbo, ele usa esses |
| Seus pedidos e os prints da tela | A IA que você escolheu (Google, OpenAI ou outra), enquanto ele trabalha. No modelo local, ficam no seu PC |
| A fala do Geeksky | É gerada no seu computador, sem internet |
| Seu login do Google | Fica no Antigravity. O Geeksky não lê nem guarda |

O print pega o **monitor inteiro**. Feche senha, conta de banco e dado de cliente antes de pedir algo. Ele pode errar, inclusive na hora de perguntar.

O Antigravity guarda conversas e prints na pasta `.gemini` do seu usuário.

## Se algo der errado

O arquivo `%APPDATA%\Geeksky\geeksky.log` guarda só as etapas e os tempos, sem textos, imagens ou nomes de janelas. Mande ele junto quando abrir uma [issue](https://github.com/Geeknosnegocios/geeksky/issues). O PC precisa de uns 2 GB de memória livre para a voz e o Whisper.

## Rodar pelo código

Precisa de Node.js 24 e Git.

```powershell
npm ci
npm start
```

A voz local precisa dos arquivos em `vendor/whisper` (`npm run whisper` compila, com CMake e Visual Studio Build Tools). Sem eles, use por texto. Testes: `npm test`. Instalador: `npm run installer` (use uma pasta de caminho curto).

A ligação com o Claude Code (`app/claude.js`) vem desligada, porque a Anthropic não permite que apps de terceiros ofereçam login do Claude.ai. A ligação com o Google está em [`app/antigravity.js`](app/antigravity.js): o Geeksky abre o Antigravity oficial, sem modificar, pela interface ACP dele e oferece uma única ferramenta, a de controlar a tela.

## Créditos

O Geeksky é uma adaptação do [Opensky](https://github.com/saadkamal/opensky), de Saad Kamal e colaboradores, sob licença MIT. Interface, controle da tela e proteções vêm de lá. Feito pela Geek nos Negócios; sem vínculo com Google, OpenAI ou com o projeto Opensky.

A voz é a [Supertonic 3](https://huggingface.co/Supertone/supertonic-3), da Supertone, sob licença OpenRAIL-M. Ela é uma voz gerada por computador, e quem usa precisa respeitar as restrições da licença, como não se passar por outra pessoa nem espalhar informação falsa.

A fonte é a [Inter](https://github.com/rsms/inter), sob licença SIL OFL 1.1.

Licença do código: [MIT](LICENSE).
