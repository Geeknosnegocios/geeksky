<p align="center"><img src="assets/icon.png" width="96" alt=""></p>

# Geeksky

Controle o Windows por voz ou texto com o **Gemini da sua conta Google**. Você pede, ele olha a tela, clica, digita e confere o resultado. Grátis, em português e de código aberto.

> **Versão de teste (0.1).** Feito e testado só no Windows 11 de 64 bits. Comece com tarefas simples e fique de olho no que ele faz.

<p align="center"><img src="docs/1-inicio.png" width="420" alt="Tela inicial do Geeksky"> <img src="docs/2-ia.png" width="420" alt="Escolha da IA"></p>

## Instalar

1. Instale o **Antigravity CLI**, o programa oficial do Google que guarda o seu login. No PowerShell:

   ```powershell
   winget install --id Google.AntigravityCLI
   ```

2. Baixe o `Geeksky-…-win-x64-Setup.exe` em [Releases](https://github.com/Geeknosnegocios/geeksky/releases/latest) e abra. O instalador ainda não é assinado, então o Windows pode mostrar um aviso.
3. Na configuração, escolha **Usar sua conta Google** e entre pelo navegador.

Funciona com conta Google pessoal, dentro dos limites do seu plano no Antigravity. Dá para usar também ChatGPT, chave de API ou servidor próprio.

## Usar

- **Ctrl + Espaço** abre a barra. Digite o pedido ou clique no microfone e fale.
- **Esc** para tudo na hora. Dizer “pare” também funciona com o microfone ligado.
- Mexeu no mouse, ele para e devolve o controle.
- Antes de enviar, publicar, pagar ou apagar, ele pergunta. Em **Configurações → Perguntar antes** você pode exigir aprovação de cada clique.

Exemplos: “abre a calculadora”, “onde eu ligo as legendas?”, “preenche este formulário com os dados da outra janela”.

## Para onde vão seus dados

| O quê | Para onde |
| --- | --- |
| Sua voz | Fica no seu computador. O Whisper, incluído, transforma em texto |
| Seus pedidos e os prints da tela | Google, pelo Antigravity, enquanto ele trabalha |
| Seu login do Google | Fica no Antigravity. O Geeksky não lê nem guarda |

O print pega o **monitor inteiro**. Feche senha, conta de banco e dado de cliente antes de pedir algo. Ele pode errar, inclusive na hora de perguntar.

O Antigravity guarda conversas e prints na pasta `.gemini` do seu usuário.

## Rodar pelo código

Precisa de Node.js 24 e Git.

```powershell
npm ci
npm start
```

A voz local precisa dos arquivos em `vendor/whisper` (`npm run whisper` compila, com CMake e Visual Studio Build Tools). Sem eles, use por texto. Testes: `npm test`. Instalador: `npm run installer` (use uma pasta de caminho curto).

A ligação com o Google está em [`app/antigravity.js`](app/antigravity.js): o Geeksky abre o Antigravity oficial, sem modificar, pela interface ACP dele e oferece uma única ferramenta, a de controlar a tela.

## Créditos

O Geeksky é uma adaptação do [Opensky](https://github.com/saadkamal/opensky), de Saad Kamal e colaboradores, sob licença MIT. Interface, controle da tela e proteções vêm de lá. Feito pela Geek nos Negócios; sem vínculo com Google, OpenAI ou com o projeto Opensky.

Licença [MIT](LICENSE).
