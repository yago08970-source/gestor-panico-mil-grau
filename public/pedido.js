// Pedido online da Adega Pânico Mil Grau: catálogo público + carrinho que
// monta a mensagem e abre o WhatsApp do cliente (wa.me). Nada do cliente é
// gravado no servidor — o pedido vai só pela mensagem do WhatsApp dele.
const $ = s => document.querySelector(s);
const money = c => 'R$ ' + (c / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const esc = s => String(s ?? '').replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
const CAT_ORDER = ['Combos', 'Cervejas', 'Long Neck', 'Doses', 'Copão Gin', 'Copão Whisky', 'Bebidas', 'Tabacaria', 'Utilitários'];
const ghostSrc = 'data:image/png;base64,' + (window.GHOST_B64 || '');
['headGhost', 'headGhost2', 'heroGhost'].forEach(id => { const el = document.getElementById(id); if (el) el.src = ghostSrc; });

let products = [], whatsapp = '5515991904165', catFilter = 'Todas', busca = '';
const cart = new Map(); // id -> qty

async function loadCatalogo() {
  try {
    const r = await fetch('/api/pedido/catalogo');
    if (!r.ok) throw new Error('erro');
    const d = await r.json();
    products = d.products || [];
    if (d.whatsapp) whatsapp = String(d.whatsapp).replace(/\D/g, '');
    renderChips(); renderCatalogo(); renderCart();
  } catch {
    $('#catalogo').innerHTML = '<p class="empty">Não consegui carregar os produtos agora. Confira sua internet e recarregue a página.</p>';
  }
}
function categorias() {
  const present = [...new Set(products.map(p => p.category))];
  return ['Todas', ...CAT_ORDER.filter(c => present.includes(c)),
    ...present.filter(c => !CAT_ORDER.includes(c)).sort()];
}
function renderChips() {
  $('#chips').innerHTML = categorias().map(c =>
    `<button type="button" class="chip ${c === catFilter ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
  document.querySelectorAll('#chips .chip').forEach(b => b.onclick = () => {
    catFilter = b.dataset.cat; renderChips(); renderCatalogo();
  });
}
function qtyOf(id) { return cart.get(id) || 0; }
function renderCatalogo() {
  const q = busca.trim().toLowerCase();
  const list = products.filter(p =>
    (catFilter === 'Todas' || p.category === catFilter) &&
    (!q || p.name.toLowerCase().includes(q)));
  if (!list.length) { $('#catalogo').innerHTML = '<p class="empty">Nenhum produto encontrado.</p>'; return; }
  $('#catalogo').innerHTML = '<div class="prod-grid">' + list.map(p => {
    const qty = qtyOf(p.id);
    return `<div class="prod pedido-prod">
      ${p.photo ? `<img src="${p.photo}" alt="${esc(p.name)}" loading="lazy">` : ''}
      <div class="nome">${esc(p.name)}</div>
      <div class="preco">${money(p.price_cents)}</div>
      ${qty
        ? `<div class="qty-row">
             <button type="button" class="qty-btn" data-dec="${p.id}" aria-label="Tirar um">−</button>
             <b>${qty}</b>
             <button type="button" class="qty-btn" data-inc="${p.id}" aria-label="Adicionar mais um">+</button>
           </div>`
        : `<button type="button" class="btn primary pedido-add" data-inc="${p.id}">Adicionar</button>`}
    </div>`;
  }).join('') + '</div>';
  document.querySelectorAll('[data-inc]').forEach(b => b.onclick = () => changeQty(+b.dataset.inc, 1));
  document.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => changeQty(+b.dataset.dec, -1));
}
function changeQty(id, delta) {
  const qty = Math.max(0, qtyOf(id) + delta);
  if (qty) cart.set(id, qty); else cart.delete(id);
  renderCatalogo(); renderCart();
}
function cartLines() {
  return [...cart.entries()]
    .map(([id, qty]) => ({ p: products.find(x => x.id === id), qty }))
    .filter(l => l.p && l.qty > 0)
    .sort((a, b) => a.p.name.localeCompare(b.p.name, 'pt-BR'));
}
function cartTotalCents() { return cartLines().reduce((a, l) => a + l.p.price_cents * l.qty, 0); }
function renderCart() {
  const lines = cartLines(), total = cartTotalCents();
  $('#cartItems').innerHTML = lines.length
    ? lines.map(({ p, qty }) => `<div class="pedido-line">
        <div class="grow"><div class="t">${esc(p.name)}</div>
        <div class="s">${qty} × ${money(p.price_cents)}</div></div>
        <div class="qty-row small">
          <button type="button" class="qty-btn" data-cdec="${p.id}" aria-label="Tirar um">−</button>
          <b>${qty}</b>
          <button type="button" class="qty-btn" data-cinc="${p.id}" aria-label="Adicionar mais um">+</button>
        </div>
        <b>${money(p.price_cents * qty)}</b>
      </div>`).join('')
    : '<p class="empty">Nenhum item ainda. Toque em “Adicionar” nos produtos acima.</p>';
  $('#cartTotal').textContent = money(total);
  document.querySelectorAll('[data-cinc]').forEach(b => b.onclick = () => changeQty(+b.dataset.cinc, 1));
  document.querySelectorAll('[data-cdec]').forEach(b => b.onclick = () => changeQty(+b.dataset.cdec, -1));
  const count = lines.reduce((a, l) => a + l.qty, 0);
  $('#cartBar').classList.toggle('hidden', !count);
  $('#cartBarText').textContent = count ? `${count} item(ns) • ${money(total)}` : '';
}
$('#cartBarBtn').onclick = () => $('#carrinho').scrollIntoView({ behavior: 'smooth' });
$('#busca').addEventListener('input', e => { busca = e.target.value; renderCatalogo(); });
$('#cliTipo').addEventListener('change', e => {
  $('#enderecoWrap').classList.toggle('hidden', e.target.value !== 'entrega');
});

// Monta o texto do pedido e o link wa.me (função pura, fácil de conferir).
function buildWhatsAppLink({ lines, totalCents, nome, tipo, endereco, pagamento, observacao, numero }) {
  const msg = [
    'Olá, Adega Pânico Mil Grau! Quero fazer um pedido:',
    '',
    ...lines.map(({ p, qty }) => `${qty}x ${p.name} — ${money(p.price_cents * qty)}`),
    '',
    `Total: ${money(totalCents)}`,
    '',
    `Nome: ${nome}`,
    tipo === 'entrega' ? `Entrega: ${endereco}` : 'Retirada na adega',
    `Pagamento: ${pagamento}`,
  ];
  if (observacao) msg.push(`Observação: ${observacao}`);
  return `https://wa.me/${numero}?text=${encodeURIComponent(msg.join('\n'))}`;
}
window.buildWhatsAppLink = buildWhatsAppLink;

$('#enviarWhats').onclick = () => {
  const err = $('#pedidoErr'); err.textContent = '';
  const lines = cartLines();
  const nome = $('#cliNome').value.trim();
  const tipo = $('#cliTipo').value;
  const endereco = $('#cliEndereco').value.trim();
  if (!lines.length) { err.textContent = 'Adicione pelo menos um produto ao pedido.'; window.scrollTo(0, 0); return; }
  if (!nome) { err.textContent = 'Preencha seu nome.'; $('#cliNome').focus(); return; }
  if (tipo === 'entrega' && !endereco) { err.textContent = 'Preencha o endereço de entrega (ou escolha retirada).'; $('#cliEndereco').focus(); return; }
  const link = buildWhatsAppLink({
    lines, totalCents: cartTotalCents(), nome, tipo, endereco,
    pagamento: $('#cliPagamento').value,
    observacao: $('#cliObs').value.trim(),
    numero: whatsapp,
  });
  window.open(link, '_blank');
};
loadCatalogo();
