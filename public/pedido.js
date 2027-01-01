// Pedido online da Adega Pânico Mil Grau, interligado com o gestor:
// ao tocar em "Enviar pedido no WhatsApp", o pedido é gravado no servidor
// (aparece na aba Pedidos do gestor, status "novo") e o WhatsApp do cliente
// abre com a mensagem pronta para a adega. Preço/total vêm do banco.
const $ = s => document.querySelector(s);
const money = c => 'R$ ' + (c / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const esc = s => String(s ?? '').replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
const cents = v => Math.round(parseFloat(String(v).replace(/\./g, '').replace(',', '.')) * 100) || 0;
const ghostSrc = 'data:image/png;base64,' + (window.GHOST_B64 || '');
['headGhost', 'headGhost2', 'heroGhost'].forEach(id => { const el = document.getElementById(id); if (el) el.src = ghostSrc; });

// Abas do jeito que o cliente pensa. O servidor manda a aba de cada produto
// (campo tab); categoria desconhecida cai em "Outros" para nada sumir.
const ABAS = [
  { id: 'todas', label: 'Todas' },
  { id: 'cervejas', label: 'Cervejas' },
  { id: 'com-alcool', label: 'Com álcool' },
  { id: 'sem-alcool', label: 'Sem álcool' },
  { id: 'tabacaria', label: 'Tabacaria' },
  { id: 'utilitarios', label: 'Utilitários' },
  { id: 'outros', label: 'Outros' },
];
const PAY_LABEL = { pix: 'Pix', dinheiro: 'Dinheiro', cartao: 'Cartão', combinar: 'Combinar no WhatsApp' };

let products = [], whatsapp = '5515991904165';
let aba = 'todas', subcat = 'Todas', busca = '';
let tipo = 'entrega', pagamento = 'pix';
const cart = new Map(); // id -> qty

async function loadCatalogo() {
  try {
    const r = await fetch('/api/pedido/catalogo');
    if (!r.ok) throw new Error('erro');
    const d = await r.json();
    products = d.products || [];
    if (d.whatsapp) whatsapp = String(d.whatsapp).replace(/\D/g, '');
    renderAbas(); renderSubchips(); renderCatalogo(); renderCart();
  } catch {
    $('#catalogo').innerHTML = '<p class="empty">Não consegui carregar os produtos agora. Confira sua internet e recarregue a página.</p>';
  }
}
function abaCount(id) {
  return id === 'todas' ? products.length : products.filter(p => p.tab === id).length;
}
function renderAbas() {
  $('#abas').innerHTML = ABAS.filter(a => a.id === 'todas' || abaCount(a.id) > 0).map(a =>
    `<button type="button" role="tab" class="aba ${a.id === aba ? 'on' : ''}" data-aba="${a.id}">
       ${esc(a.label)}<span class="aba-count">${abaCount(a.id)}</span></button>`).join('');
  document.querySelectorAll('#abas .aba').forEach(b => b.onclick = () => {
    aba = b.dataset.aba; subcat = 'Todas'; renderAbas(); renderSubchips(); renderCatalogo();
  });
}
function subcategorias() {
  const inAba = products.filter(p => aba === 'todas' || p.tab === aba);
  return [...new Set(inAba.map(p => p.category))];
}
function renderSubchips() {
  const subs = subcategorias();
  $('#subchips').innerHTML = subs.length > 1
    ? ['Todas', ...subs].map(c =>
      `<button type="button" class="chip ${c === subcat ? 'on' : ''}" data-sub="${esc(c)}">${esc(c)}</button>`).join('')
    : '';
  document.querySelectorAll('#subchips .chip').forEach(b => b.onclick = () => {
    subcat = b.dataset.sub; renderSubchips(); renderCatalogo();
  });
}
function qtyOf(id) { return cart.get(id) || 0; }
function visibleProducts() {
  const q = busca.trim().toLowerCase();
  if (q) return products.filter(p => p.name.toLowerCase().includes(q) ||
    p.category.toLowerCase().includes(q));
  return products.filter(p =>
    (aba === 'todas' || p.tab === aba) &&
    (subcat === 'Todas' || p.category === subcat));
}
function renderCatalogo() {
  const list = visibleProducts();
  if (!list.length) { $('#catalogo').innerHTML = '<p class="empty">Nenhum produto encontrado.</p>'; return; }
  // Agrupa por categoria com título, para a aba "Com álcool" não virar bagunça.
  const groups = new Map();
  for (const p of list) {
    if (!groups.has(p.category)) groups.set(p.category, []);
    groups.get(p.category).push(p);
  }
  $('#catalogo').innerHTML = [...groups.entries()].map(([cat, items]) => `
    ${groups.size > 1 ? `<h3 class="cat-title">${esc(cat)}</h3>` : ''}
    <div class="prod-grid">${items.map(p => {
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
    }).join('')}</div>`).join('');
  document.querySelectorAll('[data-inc]').forEach(b => b.onclick = () => changeQty(+b.dataset.inc, 1));
  document.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => changeQty(+b.dataset.dec, -1));
}
function changeQty(id, delta) {
  const qty = Math.max(0, qtyOf(id) + delta);
  if (qty) cart.set(id, qty); else cart.delete(id);
  renderCatalogo(); renderCart();
  if (delta > 0) bumpBall();
}
function bumpBall() {
  const ball = $('#cartBall');
  ball.classList.remove('bump');
  void ball.offsetWidth; // reinicia a animação
  ball.classList.add('bump');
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
  const count = lines.reduce((a, l) => a + l.qty, 0);
  // Bolinha do carrinho SEMPRE visível, mesmo vazia (pedido do Yago 2027-01-01)
  $('#cartBall').classList.remove('hidden');
  $('#cartBallCount').textContent = count;
  const ballTotal = $('#cartBallTotal');
  ballTotal.textContent = count ? money(total) : '';
  ballTotal.classList.toggle('hidden', !count);
  $('#cartItems').innerHTML = lines.length
    ? lines.map(({ p, qty }) => `<div class="pedido-line">
        ${p.photo ? `<img class="line-photo" src="${p.photo}" alt="">` : ''}
        <div class="grow"><div class="t">${esc(p.name)}</div>
        <div class="s">${money(p.price_cents)} cada</div></div>
        <div class="qty-row small">
          <button type="button" class="qty-btn" data-cdec="${p.id}" aria-label="Tirar um">−</button>
          <b>${qty}</b>
          <button type="button" class="qty-btn" data-cinc="${p.id}" aria-label="Adicionar mais um">+</button>
        </div>
        <div class="line-side"><b>${money(p.price_cents * qty)}</b>
          <button type="button" class="line-remove" data-crem="${p.id}">remover</button></div>
      </div>`).join('')
    : '<p class="empty">Seu carrinho está vazio, toque em Adicionar nos produtos.</p>';
  $('#cartTotal').textContent = money(total);
  $('#formTotal').textContent = money(total);
  $('#goCheckout').disabled = !lines.length;
  document.querySelectorAll('[data-cinc]').forEach(b => b.onclick = () => changeQty(+b.dataset.cinc, 1));
  document.querySelectorAll('[data-cdec]').forEach(b => b.onclick = () => changeQty(+b.dataset.cdec, -1));
  document.querySelectorAll('[data-crem]').forEach(b => b.onclick = () => {
    cart.delete(+b.dataset.crem); renderCatalogo(); renderCart();
  });
}

// ===== Sheet do carrinho / finalização =====
function showStep(step) {
  $('#stepCart').classList.toggle('hidden', step !== 'cart');
  $('#stepForm').classList.toggle('hidden', step !== 'form');
  $('#stepDone').classList.toggle('hidden', step !== 'done');
  $('#sheetTitle').textContent =
    step === 'cart' ? 'Seu carrinho' : step === 'form' ? 'Finalizar pedido' : 'Pedido enviado';
  $('#sheet').scrollTop = 0;
}
function openSheet(step = 'cart') { renderCart(); showStep(step); $('#sheetWrap').classList.remove('hidden'); }
function closeSheet() { $('#sheetWrap').classList.add('hidden'); }
$('#cartBall').onclick = () => openSheet('cart');
$('#sheetClose').onclick = closeSheet;
$('#keepShopping').onclick = closeSheet;
$('#sheetWrap').addEventListener('click', e => { if (e.target.id === 'sheetWrap') closeSheet(); });
$('#goCheckout').onclick = () => { if (cartLines().length) showStep('form'); };
$('#backCart').onclick = () => showStep('cart');
$('#doneClose').onclick = closeSheet;
$('#busca').addEventListener('input', e => { busca = e.target.value; renderCatalogo(); });

document.querySelectorAll('#tipoSeg .seg-btn').forEach(b => b.onclick = () => {
  tipo = b.dataset.tipo;
  document.querySelectorAll('#tipoSeg .seg-btn').forEach(x => x.classList.toggle('on', x === b));
  $('#enderecoBox').classList.toggle('hidden', tipo !== 'entrega');
});
document.querySelectorAll('#payGrid .pay-btn').forEach(b => b.onclick = () => {
  pagamento = b.dataset.pay;
  document.querySelectorAll('#payGrid .pay-btn').forEach(x => x.classList.toggle('on', x === b));
  $('#trocoBox').classList.toggle('hidden', pagamento !== 'dinheiro');
});
$('#precisaTroco').addEventListener('change', e => {
  $('#trocoValorWrap').classList.toggle('hidden', !e.target.checked);
  if (e.target.checked) $('#cliTroco').focus();
});

// Monta o texto do pedido e o link wa.me (função pura, fácil de conferir).
function buildWhatsAppLink({ orderId, lines, totalCents, nome, tipo, rua, numero, bairro,
  pagamento, trocoCents, observacao, numeroWhats }) {
  const msg = [
    `Olá, Adega Pânico Mil Grau! Quero fazer um pedido${orderId ? ` (pedido #${orderId} pelo site)` : ''}:`,
    '',
    ...lines.map(({ p, qty }) => `${qty}x ${p.name} — ${money(p.price_cents * qty)}`),
    '',
    `Total: ${money(totalCents)}`,
    '',
    `Nome: ${nome}`,
    tipo === 'entrega' ? `Entrega: ${rua}, ${numero} - ${bairro}` : 'Retirada na adega',
    `Pagamento: ${PAY_LABEL[pagamento] || pagamento}`,
  ];
  if (pagamento === 'dinheiro' && trocoCents)
    msg.push(`Troco para: ${money(trocoCents)} (troco de ${money(trocoCents - totalCents)})`);
  if (observacao) msg.push(`Observação: ${observacao}`);
  return `https://wa.me/${numeroWhats}?text=${encodeURIComponent(msg.join('\n'))}`;
}
window.buildWhatsAppLink = buildWhatsAppLink;

$('#enviarWhats').onclick = async () => {
  const err = $('#pedidoErr'); err.textContent = '';
  const lines = cartLines();
  const nome = $('#cliNome').value.trim();
  const rua = $('#cliRua').value.trim(), numero = $('#cliNumero').value.trim(),
    bairro = $('#cliBairro').value.trim();
  const trocoCents = (pagamento === 'dinheiro' && $('#precisaTroco').checked)
    ? cents($('#cliTroco').value) : null;
  if (!lines.length) { err.textContent = 'Adicione pelo menos um produto ao pedido.'; showStep('cart'); return; }
  if (!nome) { err.textContent = 'Preencha seu nome.'; $('#cliNome').focus(); return; }
  if (tipo === 'entrega' && !rua) { err.textContent = 'Preencha o nome da rua.'; $('#cliRua').focus(); return; }
  if (tipo === 'entrega' && !numero) { err.textContent = 'Preencha o número da casa.'; $('#cliNumero').focus(); return; }
  if (tipo === 'entrega' && !bairro) { err.textContent = 'Preencha o bairro.'; $('#cliBairro').focus(); return; }
  if (pagamento === 'dinheiro' && $('#precisaTroco').checked && trocoCents <= cartTotalCents()) {
    err.textContent = 'O valor do troco precisa ser maior que o total do pedido.';
    $('#cliTroco').focus(); return;
  }
  const btn = $('#enviarWhats');
  btn.disabled = true; btn.textContent = 'Registrando pedido…';
  // Abre a aba já no clique (evita bloqueio de pop-up depois do await).
  const win = window.open('', '_blank');
  try {
    const r = await fetch('/api/pedido/criar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: nome, fulfillment: tipo, street: rua, number: numero,
        neighborhood: bairro, payment: pagamento, change_for_cents: trocoCents,
        notes: $('#cliObs').value.trim(),
        items: lines.map(({ p, qty }) => ({ product_id: p.id, qty })),
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Não consegui registrar o pedido. Tente de novo.');
    const link = buildWhatsAppLink({
      orderId: d.order_id, lines, totalCents: d.total_cents, nome, tipo, rua, numero, bairro,
      pagamento, trocoCents, observacao: $('#cliObs').value.trim(), numeroWhats: whatsapp,
    });
    if (win) win.location = link; else window.location = link;
    cart.clear(); renderCatalogo(); renderCart();
    $('#doneTitle').textContent = `Pedido #${d.order_id} registrado!`;
    $('#doneText').textContent =
      'Ele já caiu no gestor da adega. Agora é só apertar enviar lá no WhatsApp para confirmar com a gente.';
    showStep('done');
  } catch (e) {
    if (win) win.close();
    err.textContent = e.message;
  } finally {
    btn.disabled = false; btn.textContent = 'Enviar pedido no WhatsApp';
  }
};
loadCatalogo();
