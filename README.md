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
- `GET /api/health` mostra contagem de produtos/itens e se o banco está no volume (sem dados financeiros).

## Backup
No app: Mais → Exportar backup (CSV) — estoque, vendas e fiado.
