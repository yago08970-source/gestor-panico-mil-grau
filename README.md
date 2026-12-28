# Gestor — Adega Pânico Mil Grau

Gestor da Adega Pânico Mil Grau (Rua Thomaz Cardoso, 445 - Boituva/SP, @panico_mil_grau):
estoque com foto, vender no balcão, comandas, fiado, relatórios, fechamento de caixa e exportar CSV.

## Como roda
- Node >= 22, sem dependências (`node server.js`).
- Banco SQLite. No Railway, monte um volume persistente em `/data` e defina
  `DB_PATH=/data/gestor.db` (ou deixe `RAILWAY_VOLUME_MOUNT_PATH` apontar o volume).
  Sem volume, o banco fica no disco efêmero e some no redeploy.
- Primeiro acesso cria a senha da adega; depois só entra com ela. Sessão de 30 dias no celular.
- Seed dos 36 produtos (com fotos) e da venda migrada só roda com o banco vazio:
  redeploy nunca duplica nem apaga dados.
- Cardápio real (fotos de 2026-12-28, `menu-data.json`): 123 itens só com preço,
  sem controle de estoque (`track_stock=0`) — vender/comanda/fiado não bloqueia
  por estoque zero, não baixa estoque e não entra em alerta/valor em estoque.
  A migração v1 (`menu_cardapio_2026_12_28_v1` em settings) roda uma vez no boot,
  desativa os 36 genéricos do seed sem apagar histórico e preserva senha,
  vendas, comandas e fiado. A v2 (`menu_cardapio_2026_12_28_v2`) acrescenta
  Long Necks (8) e Cervejas (18: lata avulsa + fardo de 12 com a divisão por
  lata no nome), inserindo só o que ainda não existe. No cadastro do produto
  dá pra ligar o controle de estoque de um item específico depois.
- `GET /api/health` mostra produtos ativos, itens em estoque (só com controle),
  `menuItems`/`noStockControl` e se o banco está no volume (sem dados financeiros).

## Backup (proteção contra perda de dados)
Fiado, vendas e comandas ficam no banco SQLite do volume (`/data/gestor.db`).
Para não perder essa memória, há três camadas:

1. **Backup automático no servidor**: cópia consistente do banco inteiro
   (`VACUUM INTO`) em `/data/backups/gestor-backup-<data-hora>-<n>.db`
   (pasta `backups` ao lado do banco). Roda na inicialização, a cada 6 horas
   e depois de escrita importante (venda, fiado/pagamento, comanda,
   cadastro/edição), no máximo 1 a cada 10 minutos por esse gatilho.
   Mantém só as **30 cópias mais recentes** e apaga as antigas dessa pasta.
   Se o backup falhar, o servidor loga o erro e continua — nunca derruba
   uma venda.
2. **Baixar backup completo** (no app, logado): Mais → "Baixar backup
   completo" baixa um arquivo `.db` restaurável com tudo (produtos, vendas,
   comandas, fiado, clientes, senha). Guardar no celular/WhatsApp de vez em
   quando é o que protege se o volume ou o serviço do Railway for apagado —
   backup dentro do mesmo volume não protege contra isso.
3. **Exportar backup (CSV)**: Mais → Exportar backup (CSV) — estoque,
   vendas e fiado em planilha, para conferir no olho.

Em Mais aparece quando foi o último backup automático e quantas cópias
existem. O `/api/health` público mostra só `lastBackupAt` (data/hora),
sem dado financeiro.

### Como restaurar um backup (manual, sem botão no app)
Não há botão de restaurar de propósito: clique errado apagaria o dado atual.
Para voltar a um backup:
1. Baixe/guarde uma cópia do estado atual primeiro (Mais → Baixar backup
   completo), se o app ainda abrir.
2. No Railway, pare o serviço do gestor (ou faça redeploy depois da troca).
3. No volume `/data`, renomeie o `gestor.db` atual para
   `gestor-antes-da-restauracao.db` (não apague) e apague `gestor.db-wal` /
   `gestor.db-shm` se existirem.
4. Coloque o arquivo de backup escolhido no volume com o nome `gestor.db`
   (de `/data/backups/` ou do arquivo baixado no celular).
5. Suba o serviço de novo e confira `/api/health` e o fiado na tela.
   A senha volta a ser a da época do backup restaurado.

## Pedido online pelo WhatsApp (interligado com o gestor)
Página pública (sem senha) em `/pedido`
(produção: https://gestor-panico-mil-grau-production.up.railway.app/pedido):
abas grandes do jeito que o cliente pensa (Cervejas, Com álcool, Sem álcool,
Tabacaria, Utilitários), busca, bolinha flutuante do carrinho com contador e
animação ao adicionar, carrinho com foto/quantidade e finalização com nome,
entrega (rua, número, bairro) ou retirada, pagamento (Pix, dinheiro com
"precisa de troco?", cartão ou combinar) e observação.

Ao tocar em **"Enviar pedido no WhatsApp"**, duas coisas acontecem:
1. O pedido é **gravado no banco** (`online_orders`/`online_order_items`,
   status `novo`, preço e total sempre recalculados pelo servidor) e aparece
   na aba **Pedidos** do gestor, com badge de novos no menu e card no Painel.
2. Abre o WhatsApp do cliente com a mensagem pronta (com número do pedido,
   itens, total, endereço, pagamento e troco) para o número da adega
   (15) 99190-4165 (`wa.me/5515991904165`), e ele aperta enviar por lá.

Se o cliente desistir de apertar enviar lá no WhatsApp, o pedido fica
registrado como `novo` mesmo assim — por isso o dono confere no WhatsApp
antes de aceitar. Na aba Pedidos dá para **aceitar**, **cancelar** (não
lança nada) e **concluir**: concluir lança a venda no caixa **uma única
vez** (idempotente pelo status; concluir de novo não duplica), com os
preços do pedido. Se o pagamento era "combinar no WhatsApp", o gestor pede
a forma (Pix/dinheiro/cartão) ao concluir. Pedido concluído não cancela
pela aba Pedidos — desfaz cancelando a venda em Mais → Vendas recentes.

Segurança: `GET /api/pedido/catalogo` expõe só produtos ativos (nome,
categoria, aba, preço, foto); `POST /api/pedido/criar` valida itens,
quantidades e campos, ignora preço vindo do cliente e tem freio de
20 pedidos/10min por IP. Listar/aceitar/concluir/cancelar pedidos é só
logado. Fiado, vendas, clientes, comandas, caixa, senha e backup continuam
só com login. No gestor, o link para compartilhar fica em Mais → "Pedido
online pelo WhatsApp", com botão de copiar.

## Bipador (leitor de código de barras)
Na tela **Vender** (e dentro de comanda aberta) tem o campo em destaque
**"Bipe o código de barras"**, com foco automático. Leitor USB ou Bluetooth
em modo teclado (HID — o padrão de mercado) digita o código + Enter: o
produto entra no pedido (1 unidade por bipagem, somando se bipar de novo),
com feedback grande de nome/preço, bip sonoro e vibração no celular.

**Cadastrar bipando uma vez:** os itens do cardápio começam sem código. Na
primeira bipagem de um produto, abre "Código novo — qual produto é esse?":
busca pelo nome, escolhe, toca em **Salvar vínculo e adicionar** e o código
fica gravado naquele produto (e já entra no pedido). Daí em diante é só
bipar. Código já usado em outro produto é recusado (único entre ativos,
validado no servidor + índice único parcial). Na aba **Estoque** aparece
"X de 123 com código de barras" e etiqueta com/sem código em cada produto.

**Câmera:** botão "Bipar com a câmera" usa `getUserMedia` +
`BarcodeDetector` (Chrome Android lê EAN/UPC/Code128 etc.); ao ler, fecha e
processa igual ao leitor físico. Sem suporte ou sem permissão, mostra aviso
para usar o leitor físico ou digitar o código.

Servidor (só logado): `GET /api/products/by-barcode?barcode=...` e
`POST /api/products/link-barcode` `{barcode, product_id}`. Editar produto
com código duplicado também é recusado (409).
