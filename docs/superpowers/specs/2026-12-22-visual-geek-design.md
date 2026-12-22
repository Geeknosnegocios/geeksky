# Visual próprio do Geeksky (0.4.0)

**Por quê:** o app não deve parecer o Opensky. Usa a marca Geek (azul #0052ff, noite #0a0c18, laranja) e um personagem: os óculos.

**Como ficou**
- Os óculos (`app/face.js`) mostram o estado: olham o cursor, barras ao ouvir, arcos ao terminar, aros laranja ao perguntar.
- Laranja só quando algo depende da pessoa: resposta, falha ou item desligado.
- Configuração em duas colunas e três passos: microfone, IA, teste. O atalho aparece na tela final. A voz baixa em segundo plano.
- A barra é uma cápsula de 272 × 52. Configurações, avisos e a pergunta de confirmação usam as mesmas cores.
- Fonte Inter incluída no app (licença em `app/fonts/LICENSE`), porque as janelas não carregam nada da internet.

**Não mudou:** o que clica, o que digita e as regras de quando perguntar.

**Caminhos vistos:** só trocar cores (continuaria parecido), refazer tudo do zero (risco nas proteções) e trocar a camada visual sobre a mesma lógica (escolhido).

`design/prototype.html` e as imagens dele ainda mostram as telas do Opensky; servem só para quem desenvolve.
