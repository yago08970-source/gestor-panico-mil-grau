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

## Backup
No app: Mais → Exportar backup (CSV) — estoque, vendas e fiado.
