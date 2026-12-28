const $=s=>document.querySelector(s);
const money=c=>'R$ '+(c/100).toFixed(2).replace('.',',').replace(/\B(?=(\d{3})+(?!\d))/g,'.');
const esc=s=>String(s??'').replace(/[&<>"]/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[m]));
const cents=v=>Math.round(parseFloat(String(v).replace(',','.'))*100)||0;
const reais=c=>(c/100).toFixed(2).replace('.',',');
let view='painel', products=[], customers=[], cart=[], catFilter='Todas', search='';
let focusScan=false, scanFeedback=null, linkCode='', linkTarget=null, linkSelected=0, linkSearch='';
let cameraStream=null, cameraTimer=null;
async function api(path,opts={}){
  const r=await fetch(path,{headers:{'Content-Type':'application/json'},...opts});
  const d=await r.json().catch(()=>({}));
  if(r.status===401 && !path.includes('/auth/')){ showLogin(); throw new Error(d.error||'Faça login'); }
  if(!r.ok) throw new Error(d.error||'Erro. Tente de novo.');
  return d;
}
const post=(p,b)=>api(p,{method:'POST',body:JSON.stringify(b||{})});
function toast(msg){ const t=$('#toast'); t.textContent=msg; t.classList.remove('hidden');
  setTimeout(()=>t.classList.add('hidden'),3200); }
function modal(html){ $('#sheet').innerHTML=html; $('#modal').classList.remove('hidden'); }
function closeModal(){ stopCamera(); $('#modal').classList.add('hidden'); }
function stopCamera(){
  if(cameraTimer){ clearInterval(cameraTimer); cameraTimer=null; }
  if(cameraStream){ cameraStream.getTracks().forEach(t=>t.stop()); cameraStream=null; }
}
$('#modal').addEventListener('click',e=>{ if(e.target.id==='modal') closeModal(); });
const ghostSrc='data:image/png;base64,'+(window.GHOST_B64||'');
['loginGhost','headGhost','headGhost2'].forEach(id=>{ const el=document.getElementById(id); if(el) el.src=ghostSrc; });

let passwordSet=false;
async function showLogin(){
  $('#app').classList.add('hidden'); $('#login').classList.remove('hidden');
  const st=await api('/api/auth/status'); passwordSet=st.passwordSet;
  $('#loginHint').textContent=passwordSet
    ? 'Digite a senha da adega para entrar no gestor.'
    : 'Primeiro acesso: crie a senha da adega. É ela que protege o estoque, as vendas e o fiado.';
  $('#loginBtn').textContent=passwordSet?'Entrar':'Criar senha e entrar';
  $('#loginPw2').classList.toggle('hidden',passwordSet);
  $('#loginErr').textContent='';
}
$('#loginBtn').onclick=async()=>{
  const pw=$('#loginPw').value;
  try{
    if(!passwordSet){
      if(pw.length<4) throw new Error('Crie uma senha com pelo menos 4 caracteres.');
      if(pw!==$('#loginPw2').value) throw new Error('As senhas não são iguais. Confira e tente de novo.');
      await post('/api/auth/setup',{password:pw});
      toast('Senha criada! Guarde bem essa senha.');
    } else await post('/api/auth/login',{password:pw});
    $('#loginPw').value=''; $('#loginPw2').value='';
    startApp();
  }catch(e){ $('#loginErr').textContent=e.message; }
};
$('#loginPw').addEventListener('keydown',e=>{ if(e.key==='Enter') $('#loginBtn').click(); });

async function startApp(){
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  await loadBase(); refreshPedidosBadge(); go('painel');
}
async function loadBase(){
  const [p,c]=await Promise.all([api('/api/products'),api('/api/customers')]);
  products=p.products; customers=c.customers;
}
function go(v){
  if(v==='vender' && view!=='vender') focusScan=true;
  view=v;
  document.querySelectorAll('#nav button').forEach(b=>b.classList.toggle('on',b.dataset.v===v));
  ({painel:renderPainel,vender:renderVender,pedidos:renderPedidos,estoque:renderEstoque,comandas:renderComandas,fiado:renderFiado,mais:renderMais}[v])();
  window.scrollTo(0,0);
}
function setPedidosBadge(n){
  const b=document.getElementById('pedidosBadge'); if(!b) return;
  b.textContent=n||''; b.classList.toggle('hidden',!n);
}
async function refreshPedidosBadge(){
  try{ const d=await api('/api/online-orders/count'); setPedidosBadge(d.newOrders); }catch{}
}
setInterval(()=>{ if(!$('#app').classList.contains('hidden')) refreshPedidosBadge(); },30000);
document.querySelectorAll('#nav button').forEach(b=>b.onclick=()=>go(b.dataset.v));

async function renderPainel(){
  const d=await api('/api/dashboard');
  setPedidosBadge(d.newOrders);
  $('#view').innerHTML=`
  <div class="hero"><img class="ghost" src="${ghostSrc}" alt="The Ghost">
    <div><h2 style="margin:0">Chama geral e vem pra Pânico</h2>
    <p>Rua Thomaz Cardoso, 445 - Boituva/SP • @panico_mil_grau<br>Sex e sáb até 03h</p></div></div>
  <div class="grid">
    <div class="card"><div class="label">Vendido hoje</div><div class="value yellow">${money(d.salesToday)}</div><div class="label">${d.salesTodayCount} venda(s)</div></div>
    <div class="card"><div class="label">Vendido no mês</div><div class="value">${money(d.salesMonth)}</div></div>
    <div class="card"><div class="label">Vendido total</div><div class="value pink">${money(d.salesTotal)}</div><div class="label">${d.unitsSold} itens vendidos</div></div>
    <div class="card"><div class="label">Valor em estoque</div><div class="value green">${money(d.stockValue)}</div><div class="label">${d.products} produtos${d.noStockControl?` • ${d.noStockControl} sem controle de estoque`:` • ${d.stockUnits} itens`}</div></div>
    <div class="card"><div class="label">Lucro estimado</div><div class="value green">${money(d.profit)}</div><div class="label">Margem ${d.margin}%</div></div>
    <div class="card"><div class="label">Ticket médio</div><div class="value">${money(d.ticket)}</div></div>
    <div class="card"><div class="label">Comandas abertas</div><div class="value yellow">${d.openComandas}</div></div>
    <button class="card" style="text-align:left;cursor:pointer;font:inherit" onclick="go('pedidos')">
      <div class="label">Pedidos online novos</div>
      <div class="value ${d.newOrders?'pink':''}">${d.newOrders||0}</div>
      <div class="label">${d.newOrders?'Toque para ver e aceitar':'Nenhum esperando'}</div></button>
    <div class="card"><div class="label">Fiado a receber</div><div class="value pink">${money(d.fiadoPending)}</div><div class="label">${d.debtors} cliente(s) devendo</div></div>
  </div>
  <button class="btn primary" onclick="go('vender')">Vender agora</button>
  ${d.top.length?`<h3>Mais vendidos</h3>${d.top.map(t=>`<div class="list-item"><div class="grow"><div class="t">${esc(t.name)}</div><div class="s">${t.qty} un</div></div><b>${money(t.total)}</b></div>`).join('')}`:''}
  <h3>Alertas de reposição</h3>
  ${d.lowStock.length?d.lowStock.map(p=>`<div class="list-item">${p.photo?`<img src="${p.photo}">`:''}<div class="grow"><div class="t">${esc(p.name)}</div><div class="s">Estoque ${p.stock} • mínimo ${p.min_stock}</div></div><span class="badge">Repor</span></div>`).join('')
    :'<p class="empty">Nenhum produto com controle de estoque no limite.</p>'}`;
}
const catOrder=['Combos','Cervejas','Long Neck','Doses','Copão Gin','Copão Whisky','Bebidas','Tabacaria','Utilitários'];
const catRank=c=>{ const i=catOrder.indexOf(c); return i<0?99:i; };
function filtered(){
  return products.filter(p=>(catFilter==='Todas'||p.category===catFilter) &&
    p.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a,b)=>catRank(a.category)-catRank(b.category)||a.name.localeCompare(b.name,'pt-BR'));
}
function chips(){
  const cats=['Todas',...[...new Set(products.map(p=>p.category))].sort((a,b)=>catRank(a)-catRank(b))];
  return `<div class="chips">${cats.map(c=>`<button class="chip ${c===catFilter?'on':''}" onclick="setCat('${esc(c)}')">${esc(c)}</button>`).join('')}</div>`;
}
window.setCat=c=>{catFilter=c; go(view);};
window.setSearch=v=>{search=v; const el=$('#search'); const pos=el.selectionStart; go(view);
  const n=$('#search'); n.focus(); n.setSelectionRange(pos,pos);};
const searchBox=`<input id="search" class="search" placeholder="Buscar produto..." value="" oninput="setSearch(this.value)">`;

// ===== Bipador (leitor de código de barras USB/Bluetooth + câmera) =====
function beep(ok=true){
  try{
    const ctx=beep._ctx||(beep._ctx=new (window.AudioContext||window.webkitAudioContext)());
    if(ctx.state==='suspended') ctx.resume();
    const o=ctx.createOscillator(), g=ctx.createGain();
    o.type='square'; o.frequency.value=ok?1560:220;
    g.gain.setValueAtTime(.12,ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+(ok?.12:.3));
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime+(ok?.13:.31));
  }catch{}
  try{ if(navigator.vibrate) navigator.vibrate(ok?60:[80,60,80]); }catch{}
}
const normCode=v=>String(v||'').trim().replace(/\s+/g,'');
function scanBox(target){
  const id=target&&target.comanda?'scanInputComanda':'scanInput';
  const arg=target&&target.comanda?`{comanda:${target.comanda}}`:'null';
  return `<div class="scan-box">
    <div class="scan-title">📷 Bipe o código de barras</div>
    <div class="scan-row">
      <input id="${id}" class="scan-input" inputmode="none" autocomplete="off" autocapitalize="off"
        placeholder="Bipe aqui ou digite o código" aria-label="Bipe o código de barras"
        onkeydown="if(event.key==='Enter'){event.preventDefault();scanSubmit(this.value,${arg});}">
      <button class="btn yellow scan-cam" onclick="openCamera(${arg})">Bipar com a câmera</button>
    </div>
    <div class="scan-hint">Leitor USB/Bluetooth: é só bipar, entra 1 unidade. Código novo? Ele pede pra escolher o produto uma vez só.</div>
    ${scanFeedback?`<div class="scan-feedback ${scanFeedback.ok?'ok':'err'}">${scanFeedback.html}</div>`:''}
  </div>`;
}
function focusScanInput(target){
  setTimeout(()=>{ const el=document.getElementById(target&&target.comanda?'scanInputComanda':'scanInput');
    if(el){ el.focus(); el.select&&el.select(); } },60);
}
window.scanSubmit=async(raw,target)=>{
  const code=normCode(raw);
  if(!code) return;
  let p=products.find(x=>normCode(x.barcode)===code);
  if(!p){
    try{ const d=await api('/api/products/by-barcode?barcode='+encodeURIComponent(code)); p=d.product;
      const local=products.find(x=>x.id===p.id); if(local) local.barcode=p.barcode;
    }catch(e){
      if(/não cadastrado/i.test(e.message)){ beep(false); openLinkBarcode(code,target); return; }
      scanFeedback={ok:false,html:'⚠️ '+esc(e.message)}; beep(false);
      if(target&&target.comanda){ await renderComandas(); openComanda(target.comanda); }
      else { focusScan=true; renderVender(); }
      return;
    }
  }
  await processScanned(p,target);
};
async function processScanned(p,target,justLinked){
  if(target&&target.comanda){
    try{
      await post('/api/comandas/item',{comanda_id:target.comanda,product_id:p.id,qty:1});
      scanFeedback={ok:true,html:`✅ <b>${esc(p.name)}</b> — ${money(p.price_cents)}<br><span>Entrou na comanda.${justLinked?' Código cadastrado!':''}</span>`};
      beep(true); await renderComandas(); openComanda(target.comanda); focusScanInput(target);
    }catch(e){ scanFeedback={ok:false,html:'⚠️ '+esc(e.message)}; beep(false);
      await renderComandas(); openComanda(target.comanda); focusScanInput(target); }
    return;
  }
  const ex=cart.find(x=>x.id===p.id);
  if(p.track_stock!==0 && (ex?ex.qty>=p.stock:p.stock<1)){
    scanFeedback={ok:false,html:`⚠️ <b>${esc(p.name)}</b> está sem estoque.`}; beep(false);
    focusScan=true; renderVender(); return;
  }
  if(ex) ex.qty++; else cart.push({id:p.id,name:p.name,price_cents:p.price_cents,qty:1});
  const qty=cart.find(x=>x.id===p.id).qty;
  scanFeedback={ok:true,html:`✅ <b>${esc(p.name)}</b> — ${money(p.price_cents)}<br><span>No pedido: ${qty} unidade(s) • total do item ${money(qty*p.price_cents)}${justLinked?' • código cadastrado!':''}</span>`};
  beep(true); focusScan=true; renderVender();
}
// Código desconhecido: vínculo rápido (bipa uma vez, cadastra, depois é só bipar)
function openLinkBarcode(code,target){
  linkCode=code; linkTarget=target||null; linkSelected=0; linkSearch='';
  renderLinkBarcode();
}
function renderLinkBarcode(){
  const list=products.filter(p=>p.name.toLowerCase().includes(linkSearch.toLowerCase()))
    .sort((a,b)=>catRank(a.category)-catRank(b.category)||a.name.localeCompare(b.name,'pt-BR'));
  const sel=products.find(p=>p.id===linkSelected);
  modal(`<h2>Código novo: ${esc(linkCode)}</h2>
  <p class="hint" style="margin:0">Qual produto é esse? Escolha abaixo e salve o vínculo.
  Da próxima vez é só bipar que entra direto.</p>
  <input id="linkSearch" class="search" style="margin-top:12px" placeholder="Buscar produto pelo nome..."
    value="${esc(linkSearch)}" oninput="setLinkSearch(this.value)">
  <div class="link-list">${list.map(p=>`
    <button class="list-item ${p.id===linkSelected?'link-selected':''}" onclick="selectLinkProduct(${p.id})">
      ${p.photo?`<img src="${p.photo}" alt="">`:''}
      <div class="grow"><div class="t">${esc(p.name)}</div>
      <div class="s">${esc(p.category)}${normCode(p.barcode)?' • já tem código '+esc(p.barcode):' • sem código ainda'}</div></div>
      <b style="color:var(--price)">${money(p.price_cents)}</b></button>`).join('')
    ||'<p class="empty">Nenhum produto encontrado.</p>'}</div>
  ${sel&&normCode(sel.barcode)&&normCode(sel.barcode)!==linkCode
    ?`<p class="err">Atenção: ${esc(sel.name)} já tem o código ${esc(sel.barcode)}. Salvar troca pelo código novo.</p>`:''}
  <p class="err" id="linkErr"></p>
  <button class="btn primary" ${linkSelected?'':'disabled'} onclick="saveLinkBarcode()">Salvar vínculo e adicionar</button>
  <button class="btn" onclick="cancelLinkBarcode()">Cancelar</button>`);
}
window.setLinkSearch=v=>{ linkSearch=v; const el=$('#linkSearch'); const pos=el.selectionStart;
  renderLinkBarcode(); const n=$('#linkSearch'); n.focus(); n.setSelectionRange(pos,pos); };
window.selectLinkProduct=id=>{ linkSelected=id; renderLinkBarcode(); };
window.cancelLinkBarcode=()=>{ closeModal();
  if(linkTarget&&linkTarget.comanda) focusScanInput(linkTarget);
  else { focusScan=true; renderVender(); } };
window.saveLinkBarcode=async()=>{
  try{
    const d=await post('/api/products/link-barcode',{barcode:linkCode,product_id:linkSelected});
    const local=products.find(x=>x.id===d.product.id); if(local) local.barcode=d.product.barcode;
    const target=linkTarget; closeModal();
    await processScanned(local||d.product,target,true);
  }catch(e){ const el=document.getElementById('linkErr'); if(el) el.textContent=e.message; beep(false); }
};
// Câmera do celular (BarcodeDetector — Chrome Android)
window.openCamera=async target=>{
  if(!('BarcodeDetector' in window) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    modal(`<h2>Bipar com a câmera</h2>
    <p class="hint" style="margin:0">Este navegador não suporta leitura de código de barras pela câmera.
    Use o leitor físico (USB/Bluetooth) no campo de bipagem, ou digite o código na mão.
    No Chrome do Android a câmera costuma funcionar.</p>
    <button class="btn primary" onclick="closeModal();${target&&target.comanda?`focusScanInput({comanda:${target.comanda}})`:'focusScan=true;renderVender()'}">Entendi</button>`);
    return;
  }
  modal(`<h2>Bipar com a câmera</h2>
  <p class="hint" style="margin:0 0 10px">Aponte a câmera pro código de barras do produto.</p>
  <video id="camVideo" class="cam-video" autoplay playsinline muted></video>
  <p class="err" id="camErr"></p>
  <button class="btn" onclick="closeModal();${target&&target.comanda?`focusScanInput({comanda:${target.comanda}})`:'focusScan=true;renderVender()'}">Cancelar</button>`);
  try{
    cameraStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false});
    const video=document.getElementById('camVideo');
    if(!video){ stopCamera(); return; }
    video.srcObject=cameraStream; await video.play().catch(()=>{});
    let formats=['ean_13','ean_8','upc_a','upc_e','code_128','code_39','itf','qr_code'];
    try{ const sup=await BarcodeDetector.getSupportedFormats();
      formats=formats.filter(f=>sup.includes(f)); }catch{}
    const detector=new BarcodeDetector(formats.length?{formats}:undefined);
    let busy=false;
    cameraTimer=setInterval(async()=>{
      if(busy||!cameraStream) return; busy=true;
      try{
        const codes=await detector.detect(video);
        if(codes&&codes.length&&codes[0].rawValue){
          const code=codes[0].rawValue; stopCamera(); closeModal();
          scanSubmit(code,target);
        }
      }catch{}
      busy=false;
    },250);
  }catch(e){
    const el=document.getElementById('camErr');
    if(el) el.textContent='Não consegui abrir a câmera (permissão negada ou sem câmera). Use o leitor físico ou digite o código.';
  }
};

function renderVender(){
  const total=cart.reduce((a,i)=>a+i.qty*i.price_cents,0);
  $('#view').innerHTML=`<h2>Vender no balcão</h2>${scanBox(null)}${searchBox.replace('value=""',`value="${esc(search)}"`)}${chips()}
  <div class="prod-grid">${filtered().map(p=>`
    <button class="prod" onclick="addCart(${p.id})">
      ${p.photo?`<img src="${p.photo}" alt="">`:''}
      <div class="nome">${esc(p.name)}</div><div class="preco">${money(p.price_cents)}</div>
      <div class="est">${p.track_stock===0?'Sem controle de estoque':'Estoque: '+p.stock}</div></button>`).join('')||'<p class="empty">Nenhum produto encontrado.</p>'}</div>
  ${cart.length?`<div class="cartbar"><b>Pedido: ${money(total)}</b>
    ${cart.map((i,x)=>`<div class="row" style="margin-top:8px"><span style="flex:2">${esc(i.name)} x${i.qty}</span>
      <button class="btn small" onclick="cartQty(${x},-1)">−</button>
      <button class="btn small" onclick="cartQty(${x},1)">+</button>
      <b>${money(i.qty*i.price_cents)}</b></div>`).join('')}
    <button class="btn yellow" onclick="checkout()">Fechar venda • ${money(total)}</button></div>`:''}`;
  if(focusScan){ focusScan=false; focusScanInput(null); }
}
window.addCart=id=>{
  const p=products.find(x=>x.id===id);
  const ex=cart.find(x=>x.id===id);
  if(ex){ if(p.track_stock!==0 && ex.qty>=p.stock) return toast('Sem estoque suficiente de '+p.name); ex.qty++; }
  else { if(p.track_stock!==0 && p.stock<1) return toast(p.name+' está sem estoque'); cart.push({id:p.id,name:p.name,price_cents:p.price_cents,qty:1}); }
  renderVender();
};
window.cartQty=(x,d)=>{ const p=products.find(y=>y.id===cart[x].id);
  if(d>0 && p && p.track_stock!==0 && cart[x].qty>=p.stock) return toast('Sem estoque suficiente de '+p.name);
  cart[x].qty+=d; if(cart[x].qty<1) cart.splice(x,1); renderVender(); };
window.checkout=()=>{
  const total=cart.reduce((a,i)=>a+i.qty*i.price_cents,0);
  modal(`<h2>Fechar venda • ${money(total)}</h2>
  <label>Como o cliente vai pagar?
    <select id="pay" onchange="document.getElementById('fiadoBox').classList.toggle('hidden',this.value!=='fiado')">
      <option value="dinheiro">Dinheiro</option><option value="pix">Pix</option>
      <option value="cartao">Cartão</option><option value="fiado">Fiado</option></select></label>
  <div id="fiadoBox" class="hidden"><label>Cliente do fiado
    <select id="cust">${customers.map(c=>`<option value="${c.id}">${esc(c.name)} (deve ${money(c.balance)})</option>`).join('')}</select></label>
    ${customers.length?'':'<p class="err">Cadastre o cliente na aba Fiado primeiro.</p>'}</div>
  <button class="btn primary" onclick="confirmSale()">Confirmar venda</button>
  <button class="btn" onclick="closeModal()">Voltar</button>`);
};
window.confirmSale=async()=>{
  const payment=$('#pay').value;
  try{
    const r=await post('/api/sales',{items:cart.map(i=>({product_id:i.id,qty:i.qty})),payment,
      customer_id:payment==='fiado'?+$('#cust').value:null});
    cart=[]; closeModal(); await loadBase();
    toast('Venda de '+money(r.total)+' registrada!'); go('painel');
  }catch(e){ toast(e.message); }
};

// ===== Pedidos online (interligados com a página /pedido) =====
let orderFilter='abertos';
const orderStatusName={novo:'Novo',aceito:'Aceito',concluido:'Concluído',cancelado:'Cancelado'};
const orderPayName={pix:'Pix',dinheiro:'Dinheiro',cartao:'Cartão',combinar:'Combinar no WhatsApp'};
async function renderPedidos(){
  const d=await api('/api/online-orders');
  setPedidosBadge(d.counts.novo||0);
  window._orders=d.orders;
  const filters=[['abertos','Abertos'],['novo','Novos'],['aceito','Aceitos'],
    ['concluido','Concluídos'],['cancelado','Cancelados'],['todos','Todos']];
  const list=d.orders.filter(o=>orderFilter==='todos' ? true
    : orderFilter==='abertos' ? (o.status==='novo'||o.status==='aceito')
    : o.status===orderFilter);
  $('#view').innerHTML=`<h2>Pedidos online</h2>
  <p class="hint" style="margin:0 0 12px">Pedido feito na página de pedidos cai aqui e no WhatsApp da adega.
  Confira no WhatsApp, aceite, e ao entregar toque em <b>Concluir</b> para lançar no caixa.</p>
  <div class="chips">${filters.map(([id,label])=>
    `<button class="chip ${orderFilter===id?'on':''}" onclick="setOrderFilter('${id}')">${label}</button>`).join('')}</div>
  ${list.map(o=>orderCard(o)).join('')
    ||'<p class="empty">Nenhum pedido aqui. Compartilhe o link de pedidos (em Mais) pros clientes.</p>'}`;
}
window.setOrderFilter=f=>{orderFilter=f; renderPedidos();};
function orderCard(o){
  const when=new Date(o.created_at).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  const troco=o.payment==='dinheiro'&&o.change_for_cents
    ? ` • troco para ${money(o.change_for_cents)} (troco de ${money(o.change_for_cents-o.total_cents)})`:'';
  return `<div class="order-card ${o.status}">
    <div class="order-head"><b>Pedido #${o.id}</b>
      <span class="badge st-${o.status}">${orderStatusName[o.status]||o.status}</span>
      <span class="when">${when}</span></div>
    <div class="order-meta" style="margin-top:8px">
      <b style="color:var(--text)">${esc(o.customer_name)}</b><br>
      ${o.fulfillment==='entrega'?'Entrega: '+esc(o.address):'Retirada na adega'}<br>
      Pagamento: ${orderPayName[o.payment]||esc(o.payment)}${troco}
      ${o.notes?'<br>Obs.: '+esc(o.notes):''}
    </div>
    <div class="order-items">${o.items.map(i=>
      `<div><span>${i.qty}x ${esc(i.name)}</span><b>${money(i.qty*i.price_cents)}</b></div>`).join('')}
      <div style="border-top:1px solid var(--border);margin-top:6px;padding-top:8px">
        <span><b>Total</b></span><b style="color:var(--price)">${money(o.total_cents)}</b></div>
    </div>
    ${o.status==='novo'||o.status==='aceito'?`<div class="order-actions">
      ${o.status==='novo'?`<button class="btn yellow" onclick="orderAction(${o.id},'aceitar')">Aceitar pedido</button>`:''}
      <button class="btn primary ${o.status==='aceito'?'full':''}" onclick="concludeOrder(${o.id})">Concluir e lançar no caixa</button>
      <button class="btn danger full" onclick="orderAction(${o.id},'cancelar')">Cancelar pedido</button>
    </div>`:''}
  </div>`;
}
window.orderAction=async(id,action)=>{
  if(action==='cancelar' && !confirm('Cancelar o pedido #'+id+'? Ele não entra no caixa.')) return;
  try{ await post('/api/online-orders/status',{id,action});
    toast(action==='aceitar'?'Pedido #'+id+' aceito!':'Pedido #'+id+' cancelado.');
    renderPedidos(); }catch(e){ toast(e.message); }
};
window.concludeOrder=id=>{
  const o=(window._orders||[]).find(x=>x.id===id);
  if(o && o.payment==='combinar'){
    modal(`<h2>Pedido #${id} • ${money(o.total_cents)}</h2>
    <p class="hint" style="margin:0">O cliente combinou o pagamento no WhatsApp. Como ele pagou?</p>
    <label>Forma de pagamento<select id="ord_pay">
      <option value="pix">Pix</option><option value="dinheiro">Dinheiro</option>
      <option value="cartao">Cartão</option></select></label>
    <button class="btn primary" onclick="confirmConcludeOrder(${id})">Concluir e lançar no caixa</button>
    <button class="btn" onclick="closeModal()">Voltar</button>`);
    return;
  }
  if(!confirm('Concluir o pedido #'+id+' e lançar '+money(o?o.total_cents:0)+' no caixa?')) return;
  confirmConcludeOrder(id);
};
window.confirmConcludeOrder=async id=>{
  const payEl=document.getElementById('ord_pay');
  try{ const r=await post('/api/online-orders/status',
      {id,action:'concluir',payment:payEl?payEl.value:undefined});
    closeModal(); await loadBase();
    toast(r.already?'Pedido #'+id+' já estava concluído (não duplicou).'
      :'Pedido #'+id+' concluído e lançado no caixa!');
    renderPedidos(); }catch(e){ toast(e.message); }
};

function renderEstoque(){
  const comCodigo=products.filter(p=>normCode(p.barcode)).length;
  $('#view').innerHTML=`<h2>Estoque</h2>
  <div class="scan-counter">📷 <b>${comCodigo} de ${products.length}</b> produtos com código de barras cadastrado
    <span>${comCodigo<products.length?'— bipe cada produto uma vez na tela Vender para cadastrar o resto.':'— tudo bipável!'}</span></div>
  ${searchBox.replace('value=""',`value="${esc(search)}"`)}${chips()}
  <button class="btn primary" style="margin-bottom:12px" onclick="editProduct()">+ Cadastrar produto</button>
  ${filtered().map(p=>`<button class="list-item" onclick="editProduct(${p.id})">
    ${p.photo?`<img src="${p.photo}" alt="">`:''}
    <div class="grow"><div class="t">${esc(p.name)} ${normCode(p.barcode)
      ?'<span class="badge code-badge">com código</span>':'<span class="badge code-badge off">sem código</span>'}</div>
    <div class="s">${esc(p.category)} • custo ${money(p.cost_cents)}${normCode(p.barcode)?' • '+esc(p.barcode):''}</div></div>
    <div style="text-align:right"><b style="color:var(--price)">${money(p.price_cents)}</b>
    <div class="s">${p.track_stock===0?'Sem controle de estoque':'Estoque '+p.stock}</div></div></button>`).join('')||'<p class="empty">Nenhum produto encontrado.</p>'}
  <button class="btn" onclick="showMovements()">Histórico de movimentações</button>`;
}
let photoData='';
window.editProduct=id=>{
  const p=products.find(x=>x.id===id)||{name:'',category:'Combos',price_cents:0,cost_cents:0,stock:0,min_stock:5,unit:'un',barcode:'',photo:'',track_stock:0};
  photoData='';
  modal(`<h2>${id?'Editar produto':'Novo produto'}</h2>
  ${p.photo?`<img src="${p.photo}" style="width:120px;height:120px;object-fit:contain;background:#e9e4da;border-radius:14px">`:''}
  <label>Foto do produto<input type="file" accept="image/*" onchange="pickPhoto(this)"></label>
  <label>Nome<input id="f_name" value="${esc(p.name)}"></label>
  <div class="row"><label>Categoria<input id="f_cat" value="${esc(p.category)}"></label>
  <label>Unidade<input id="f_unit" value="${esc(p.unit)}"></label></div>
  <div class="row"><label>Preço de venda (R$)<input id="f_price" inputmode="decimal" value="${reais(p.price_cents)}"></label>
  <label>Custo (R$)<input id="f_cost" inputmode="decimal" value="${reais(p.cost_cents)}"></label></div>
  <label class="check"><input id="f_track" type="checkbox" ${p.track_stock===0?'':'checked'}
    onchange="document.getElementById('stockRow').classList.toggle('hidden',!this.checked)">
    <span>Controlar estoque deste produto</span></label>
  <p class="hint" style="margin:4px 0 0;font-size:13px">Desmarcado: vende só pelo preço, sem contar estoque (igual ao cardápio).</p>
  <div class="row ${p.track_stock===0?'hidden':''}" id="stockRow"><label>Estoque<input id="f_stock" type="number" value="${p.stock}"></label>
  <label>Estoque mínimo<input id="f_min" type="number" value="${p.min_stock}"></label></div>
  <label>Código de barras (bipe aqui com o leitor, ou digite)<input id="f_bar" value="${esc(p.barcode)}" autocomplete="off"></label>
  <button class="btn primary" onclick="saveProduct(${id||0})">Salvar produto</button>
  ${id && p.track_stock!==0?`<h3>Ajustar estoque</h3><div class="row">
    <button class="btn small" onclick="adjustStock(${id},'entrada')">+ Entrada</button>
    <button class="btn small" onclick="adjustStock(${id},'saida')">− Saída</button>
    <button class="btn small" onclick="adjustStock(${id},'contagem')">Contagem</button></div>`:''}
  ${id?`<button class="btn danger" onclick="deleteProduct(${id})">Remover produto</button>`:''}
  <button class="btn" onclick="closeModal()">Voltar</button>`);
};
window.pickPhoto=input=>{
  const file=input.files[0]; if(!file) return;
  const img=new Image();
  img.onload=()=>{
    const c=document.createElement('canvas'); const s=Math.min(1,480/Math.max(img.width,img.height));
    c.width=img.width*s; c.height=img.height*s;
    c.getContext('2d').drawImage(img,0,0,c.width,c.height);
    photoData=c.toDataURL('image/jpeg',0.75); toast('Foto pronta. Toque em Salvar.');
  };
  img.src=URL.createObjectURL(file);
};
window.saveProduct=async id=>{
  try{
    await post('/api/products',{id:id||undefined,name:$('#f_name').value.trim(),category:$('#f_cat').value.trim(),
      unit:$('#f_unit').value.trim(),price_cents:cents($('#f_price').value),cost_cents:cents($('#f_cost').value),
      stock:+$('#f_stock').value||0,min_stock:+$('#f_min').value||0,barcode:$('#f_bar').value.trim(),photo:photoData,
      track_stock:$('#f_track').checked?1:0});
    closeModal(); await loadBase(); toast('Produto salvo!'); renderEstoque();
  }catch(e){ toast(e.message); }
};
window.adjustStock=async(id,type)=>{
  const label={entrada:'Quantas unidades entraram?',saida:'Quantas unidades saíram?',contagem:'Quantos tem de verdade na prateleira?'}[type];
  const v=prompt(label); if(v===null) return;
  try{ await post('/api/stock/adjust',{id,type,qty:+v||0}); closeModal(); await loadBase();
    toast('Estoque ajustado!'); renderEstoque(); }catch(e){ toast(e.message); }
};
window.deleteProduct=async id=>{
  if(!confirm('Remover este produto do estoque?')) return;
  await post('/api/products/delete',{id}); closeModal(); await loadBase(); renderEstoque();
};
window.showMovements=async()=>{
  const d=await api('/api/movements');
  modal(`<h2>Movimentações de estoque</h2>${d.movements.map(m=>`
    <div class="list-item"><div class="grow"><div class="t">${esc(m.name||'Produto')}</div>
    <div class="s">${esc(m.type)} • ${m.qty>0?'+':''}${m.qty} • ficou ${m.stock_after} • ${esc(m.notes||'')}</div></div></div>`).join('')
    ||'<p class="empty">Sem movimentações.</p>'}
  <button class="btn" onclick="closeModal()">Voltar</button>`);
};

async function renderComandas(){
  const d=await api('/api/comandas');
  $('#view').innerHTML=`<h2>Comandas</h2>
  <button class="btn primary" style="margin-bottom:12px" onclick="newComanda()">+ Abrir comanda</button>
  ${d.comandas.map(c=>`<button class="list-item" onclick="openComanda(${c.id})">
    <div class="grow"><div class="t">${esc(c.name)} ${c.status==='aberta'?'<span class="badge yellow">Aberta</span>':'<span class="badge">'+esc(c.status)+'</span>'}</div>
    <div class="s">${c.items.length} item(ns)${c.customer_name?' • '+esc(c.customer_name):''}</div></div>
    <b style="color:var(--price)">${money(c.total)}</b></button>`).join('')
    ||'<p class="empty">Nenhuma comanda ainda. Toque em Abrir comanda.</p>'}`;
  window._comandas=d.comandas;
}
window.newComanda=()=>{
  modal(`<h2>Abrir comanda</h2>
  <label>Nome (cliente ou mesa)<input id="c_name" placeholder="Ex.: Mesa 3 ou João"></label>
  <label>Cliente do fiado (opcional)<select id="c_cust"><option value="">Nenhum</option>
    ${customers.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
  <button class="btn primary" onclick="createComanda()">Abrir</button>
  <button class="btn" onclick="closeModal()">Voltar</button>`);
};
window.createComanda=async()=>{
  try{ await post('/api/comandas',{name:$('#c_name').value.trim(),
    customer_id:$('#c_cust').value?+$('#c_cust').value:null});
    closeModal(); renderComandas(); }catch(e){ toast(e.message); }
};
window.openComanda=id=>{
  const c=window._comandas.find(x=>x.id===id);
  const aberta=c.status==='aberta';
  modal(`<h2>Comanda: ${esc(c.name)}</h2>
  ${c.items.map(i=>`<div class="list-item"><div class="grow"><div class="t">${esc(i.name)} x${i.qty}</div></div>
    <b>${money(i.qty*i.price_cents)}</b>
    ${aberta?`<button class="btn small danger" onclick="removeComandaItem(${i.id},${id})">Tirar</button>`:''}</div>`).join('')
    ||'<p class="empty">Sem itens ainda.</p>'}
  <h3>Total: ${money(c.total)}</h3>
  ${aberta?`${scanBox({comanda:id})}
    <label>Adicionar produto<select id="ci_prod">
      ${products.map(p=>`<option value="${p.id}">${esc(p.name)} — ${money(p.price_cents)}${p.track_stock===0?'':' (estoque '+p.stock+')'}</option>`).join('')}</select></label>
    <button class="btn yellow" onclick="addComandaItem(${id})">Adicionar na comanda</button>
    <label>Fechar cobrando como?<select id="ci_pay">
      <option value="dinheiro">Dinheiro</option><option value="pix">Pix</option>
      <option value="cartao">Cartão</option><option value="fiado">Fiado</option></select></label>
    <button class="btn primary" onclick="closeComanda(${id})">Fechar comanda • ${money(c.total)}</button>
    <button class="btn danger" onclick="cancelComanda(${id})">Cancelar comanda</button>`:''}
  <button class="btn" onclick="closeModal()">Voltar</button>`);
};
window.addComandaItem=async id=>{
  try{ await post('/api/comandas/item',{comanda_id:id,product_id:+$('#ci_prod').value,qty:1});
    await renderComandas(); openComanda(id); }catch(e){ toast(e.message); }
};
window.removeComandaItem=async(itemId,comandaId)=>{
  await post('/api/comandas/item-remove',{id:itemId});
  await renderComandas(); openComanda(comandaId);
};
window.closeComanda=async id=>{
  try{ const r=await post('/api/comandas/close',{id,payment:$('#ci_pay').value});
    closeModal(); await loadBase(); toast('Comanda fechada: '+money(r.total)); renderComandas();
  }catch(e){ toast(e.message); }
};
window.cancelComanda=async id=>{
  if(!confirm('Cancelar esta comanda?')) return;
  await post('/api/comandas/cancel',{id}); closeModal(); renderComandas();
};

async function renderFiado(){
  await loadBase();
  $('#view').innerHTML=`<h2>Fiado</h2>
  <button class="btn primary" style="margin-bottom:12px" onclick="editCustomer()">+ Cadastrar cliente</button>
  ${customers.map(c=>`<button class="list-item" onclick="customerDetail(${c.id})">
    <div class="grow"><div class="t">${esc(c.name)}</div><div class="s">${esc(c.phone||'Sem telefone')}</div></div>
    <b style="color:${c.balance>0?'var(--pink)':'var(--green)'}">${c.balance>0?'Deve '+money(c.balance):'Em dia'}</b>
    </button>`).join('')||'<p class="empty">Nenhum cliente cadastrado ainda.</p>'}`;
}
window.editCustomer=id=>{
  const c=customers.find(x=>x.id===id)||{name:'',phone:'',notes:''};
  modal(`<h2>${id?'Editar cliente':'Novo cliente'}</h2>
  <label>Nome<input id="cu_name" value="${esc(c.name)}"></label>
  <label>Telefone / WhatsApp<input id="cu_phone" value="${esc(c.phone||'')}" inputmode="tel"></label>
  <label>Observação<input id="cu_notes" value="${esc(c.notes||'')}"></label>
  <button class="btn primary" onclick="saveCustomer(${id||0})">Salvar cliente</button>
  <button class="btn" onclick="closeModal()">Voltar</button>`);
};
window.saveCustomer=async id=>{
  try{ await post('/api/customers',{id:id||undefined,name:$('#cu_name').value.trim(),
    phone:$('#cu_phone').value.trim(),notes:$('#cu_notes').value.trim()});
    closeModal(); renderFiado(); }catch(e){ toast(e.message); }
};
window.customerDetail=async id=>{
  const d=await api('/api/customers/detail?id='+id);
  const c=d.customer;
  modal(`<h2>${esc(c.name)}</h2>
  <p class="hint" style="margin:0">${esc(c.phone||'')}</p>
  <div class="card" style="margin-top:12px"><div class="label">Saldo devedor</div>
    <div class="value pink">${money(c.balance)}</div></div>
  <label>Registrar pagamento (R$)<input id="pay_val" inputmode="decimal" placeholder="Ex.: 50,00"></label>
  <button class="btn primary" onclick="fiadoPayment(${id})">Registrar pagamento</button>
  <button class="btn" onclick="editCustomer(${id})">Editar cliente</button>
  <h3>Compras no fiado</h3>
  ${d.sales.map(s=>`<div class="list-item"><div class="grow">
    <div class="t">${s.items.map(i=>esc(i.name)+' x'+i.qty).join(', ')}</div>
    <div class="s">${new Date(s.created_at).toLocaleString('pt-BR')}</div></div>
    <b>${money(s.total_cents)}</b></div>`).join('')||'<p class="empty">Nenhuma compra no fiado.</p>'}
  <h3>Pagamentos</h3>
  ${d.payments.map(p=>`<div class="list-item"><div class="grow">
    <div class="t">${money(p.amount_cents)}</div>
    <div class="s">${new Date(p.created_at).toLocaleString('pt-BR')} ${esc(p.notes||'')}</div></div></div>`).join('')
    ||'<p class="empty">Nenhum pagamento ainda.</p>'}
  <button class="btn" onclick="closeModal()">Voltar</button>`);
};
window.fiadoPayment=async id=>{
  try{ const r=await post('/api/fiado/payment',{customer_id:id,amount_cents:cents($('#pay_val').value)});
    toast('Pagamento registrado. Saldo: '+money(r.balance));
    await loadBase(); customerDetail(id); }catch(e){ toast(e.message); }
};

function renderMais(){
  $('#view').innerHTML=`<h2>Mais</h2>
  <button class="btn" onclick="showReport(7)">Relatórios</button>
  <button class="btn" onclick="showCash()">Fechamento de caixa</button>
  <button class="btn" onclick="showSales()">Vendas recentes</button>
  <div class="card" style="margin-top:14px">
    <div class="label">Proteção dos dados (fiado, vendas e comandas)</div>
    <div id="backupStatus" class="label" style="margin-top:6px;font-size:14px">Backup automático: conferindo…</div>
    <button class="btn primary" onclick="downloadFullBackup()">Baixar backup completo</button>
    <p class="hint" style="margin-top:8px">Guarda tudo num arquivo só. Baixe de vez em quando e guarde no celular ou mande pra você no WhatsApp — assim, mesmo se o servidor der problema, o fiado não se perde.</p>
  </div>
  <div class="card" style="margin-top:14px">
    <div class="label">Pedido online pelo WhatsApp</div>
    <p class="hint" style="margin-top:6px">Manda esse link pros clientes: eles montam o pedido, cai no WhatsApp da adega (15) 99190-4165 e também na aba <b>Pedidos</b> aqui do gestor. Ao concluir o pedido, ele lança no caixa.</p>
    <div class="link-box" id="pedidoLink">https://gestor-panico-mil-grau-production.up.railway.app/pedido</div>
    <button class="btn primary" onclick="copyPedidoLink()">Copiar link do pedido</button>
    <button class="btn" onclick="window.open('https://gestor-panico-mil-grau-production.up.railway.app/pedido','_blank')">Abrir página de pedidos</button>
  </div>
  <button class="btn" onclick="exportMenu()">Exportar backup (CSV)</button>
  <button class="btn" onclick="showSettings()">Configurações da loja</button>
  <button class="btn" onclick="changePassword()">Trocar a senha</button>
  <button class="btn danger" onclick="logout()">Sair</button>
  <p class="addr" style="text-align:center">Adega Pânico Mil Grau<br>Rua Thomaz Cardoso, 445 - Boituva/SP • @panico_mil_grau</p>`;
  loadBackupStatus();
}
async function loadBackupStatus(){
  const el=document.getElementById('backupStatus'); if(!el) return;
  try{
    const s=await api('/api/backup/status');
    if(!document.getElementById('backupStatus')) return;
    el.textContent=s.lastBackupAt
      ? `Backup automático no servidor: último em ${new Date(s.lastBackupAt).toLocaleString('pt-BR')} • ${s.count} cópia(s) guardada(s)`
      : 'Backup automático ainda não rodou — baixe o backup completo aqui embaixo.';
    if(s.lastError) el.textContent+=' (última tentativa falhou no servidor; o download abaixo continua funcionando)';
  }catch(e){ el.textContent='Não consegui conferir o backup automático agora.'; }
}
window.downloadFullBackup=async()=>{
  try{
    toast('Preparando o backup completo…');
    const r=await fetch('/api/backup/download');
    if(r.status===401){ showLogin(); throw new Error('Faça login de novo para baixar o backup.'); }
    if(!r.ok) throw new Error('Não consegui gerar o backup. Tente de novo.');
    const blob=await r.blob();
    const name=(/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition')||'')||[])[1]
      ||'gestor-panico-backup-completo.db';
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob); a.download=name; a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),4000);
    toast('Backup completo baixado! Guarda esse arquivo.');
    loadBackupStatus();
  }catch(e){ toast(e.message); }
};
window.copyPedidoLink=async()=>{
  const link='https://gestor-panico-mil-grau-production.up.railway.app/pedido';
  try{ await navigator.clipboard.writeText(link); toast('Link do pedido copiado! Cola no WhatsApp pros clientes.'); }
  catch{
    const ta=document.createElement('textarea'); ta.value=link; document.body.appendChild(ta);
    ta.select(); try{ document.execCommand('copy'); toast('Link do pedido copiado!'); }
    catch{ toast('Não consegui copiar — segura o dedo no link pra copiar.'); }
    ta.remove();
  }
};
window.logout=async()=>{ await post('/api/auth/logout'); showLogin(); };
window.changePassword=()=>{
  modal(`<h2>Trocar a senha</h2>
  <label>Senha atual<input id="pw_cur" type="password"></label>
  <label>Nova senha<input id="pw_new" type="password"></label>
  <label>Repita a nova senha<input id="pw_new2" type="password"></label>
  <button class="btn primary" onclick="savePassword()">Trocar senha</button>
  <button class="btn" onclick="closeModal()">Voltar</button>`);
};
window.savePassword=async()=>{
  if($('#pw_new').value!==$('#pw_new2').value) return toast('As senhas novas não são iguais.');
  try{ await post('/api/auth/change-password',{current:$('#pw_cur').value,password:$('#pw_new').value});
    closeModal(); toast('Senha trocada!'); }catch(e){ toast(e.message); }
};
window.showSettings=async()=>{
  const s=await api('/api/settings');
  modal(`<h2>Configurações da loja</h2>
  <label>Nome da adega<input id="s_name" value="${esc(s.storeName)}"></label>
  <label>Endereço<input id="s_addr" value="${esc(s.address)}"></label>
  <label>Telefone<input id="s_phone" value="${esc(s.phone)}"></label>
  <label>Responsável<input id="s_owner" value="${esc(s.ownerName)}"></label>
  <label>Instagram<input id="s_insta" value="${esc(s.instagram)}"></label>
  <button class="btn primary" onclick="saveSettings()">Salvar</button>
  <button class="btn" onclick="closeModal()">Voltar</button>`);
};
window.saveSettings=async()=>{
  await post('/api/settings',{storeName:$('#s_name').value,address:$('#s_addr').value,
    phone:$('#s_phone').value,ownerName:$('#s_owner').value,instagram:$('#s_insta').value});
  closeModal(); toast('Configurações salvas!');
};
window.showReport=async days=>{
  const r=await api('/api/report?days='+days);
  const max=Math.max(1,...Object.values(r.byDay));
  const payName={dinheiro:'Dinheiro',pix:'Pix',cartao:'Cartão',fiado:'Fiado'};
  $('#view').innerHTML=`<h2>Relatórios</h2>
  <div class="row"><button class="btn ${days===7?'yellow':''}" onclick="showReport(7)">7 dias</button>
  <button class="btn ${days===30?'yellow':''}" onclick="showReport(30)">30 dias</button></div>
  <div class="grid" style="margin-top:12px">
    <div class="card"><div class="label">Vendas no período</div><div class="value yellow">${money(r.total)}</div><div class="label">${r.count} venda(s)</div></div>
    <div class="card"><div class="label">Lucro estimado</div><div class="value green">${money(r.profit)}</div><div class="label">Margem ${r.margin}% • ticket ${money(r.ticket)}</div></div>
  </div>
  <h3>Vendas por dia</h3>
  ${Object.entries(r.byDay).map(([d,v])=>`<div class="bar-row"><span class="d">${d.slice(8)}/${d.slice(5,7)}</span>
    <div class="bar" style="width:${Math.round(v/max*55)}%"></div><b>${money(v)}</b></div>`).join('')}
  <h3>Por forma de pagamento</h3>
  ${Object.entries(r.byPay).map(([k,v])=>`<div class="list-item"><div class="grow"><div class="t">${payName[k]||k}</div></div><b>${money(v)}</b></div>`).join('')||'<p class="empty">Sem vendas no período.</p>'}
  <h3>Por categoria</h3>
  ${r.byCat.map(c=>`<div class="list-item"><div class="grow"><div class="t">${esc(c.category)}</div><div class="s">${c.qty} itens</div></div><b>${money(c.total)}</b></div>`).join('')||'<p class="empty">Sem vendas no período.</p>'}
  <h3>Mais lucrativos</h3>
  ${r.topProfit.map(c=>`<div class="list-item"><div class="grow"><div class="t">${esc(c.name)}</div><div class="s">${c.qty} un • vendeu ${money(c.total)}</div></div><b style="color:var(--green)">${money(c.profit)}</b></div>`).join('')||'<p class="empty">Sem vendas no período.</p>'}
  <button class="btn" onclick="go('mais')">Voltar</button>`;
};
window.showCash=async()=>{
  const [cs,cl]=await Promise.all([api('/api/cash'),api('/api/cash/closings')]);
  const payName={dinheiro:'Dinheiro',pix:'Pix',cartao:'Cartão',fiado:'Fiado (a receber)'};
  $('#view').innerHTML=`<h2>Fechamento de caixa</h2>
  <div class="card"><div class="label">Esperado no caixa desde o último fechamento</div>
  <div class="value yellow">${money(cs.expected)}</div>
  <div class="label">Pagamentos de fiado recebidos: ${money(cs.fiadoPaid)}</div></div>
  ${Object.entries(cs.byPay).map(([k,v])=>`<div class="list-item"><div class="grow"><div class="t">${payName[k]||k}</div></div><b>${money(v)}</b></div>`).join('')}
  <label>Quanto você contou de verdade? (R$)<input id="cash_counted" inputmode="decimal" placeholder="Ex.: 350,00"></label>
  <button class="btn primary" onclick="closeCash()">Fechar o caixa</button>
  <h3>Fechamentos anteriores</h3>
  ${cl.closings.map(c=>`<div class="list-item"><div class="grow">
    <div class="t">${new Date(c.created_at).toLocaleString('pt-BR')}</div>
    <div class="s">Esperado ${money(c.expected_cents)} • contado ${money(c.counted_cents)}</div></div>
    <b style="color:${c.diff_cents===0?'var(--green)':'var(--red)'}">${c.diff_cents>0?'+':''}${money(c.diff_cents)}</b></div>`).join('')
    ||'<p class="empty">Nenhum fechamento ainda.</p>'}
  <button class="btn" onclick="go('mais')">Voltar</button>`;
};
window.closeCash=async()=>{
  try{ const r=await post('/api/cash/close',{counted_cents:cents($('#cash_counted').value)});
    toast('Caixa fechado. Diferença: '+money(r.diff)); showCash(); }catch(e){ toast(e.message); }
};
window.showSales=async()=>{
  const d=await api('/api/sales');
  const payName={dinheiro:'Dinheiro',pix:'Pix',cartao:'Cartão',fiado:'Fiado'};
  $('#view').innerHTML=`<h2>Vendas recentes</h2>
  ${d.sales.map(s=>`<div class="list-item"><div class="grow">
    <div class="t">${s.items.map(i=>esc(i.name)+' x'+i.qty).join(', ')}</div>
    <div class="s">${new Date(s.created_at).toLocaleString('pt-BR')} • ${payName[s.payment]||s.payment}${s.customer_name?' • '+esc(s.customer_name):''}</div></div>
    <div style="text-align:right"><b>${money(s.total_cents)}</b><br>
    <button class="btn small danger" onclick="deleteSale(${s.id})">Cancelar</button></div></div>`).join('')
    ||'<p class="empty">Nenhuma venda ainda.</p>'}
  <button class="btn" onclick="go('mais')">Voltar</button>`;
};
window.deleteSale=async id=>{
  if(!confirm('Cancelar esta venda? Itens com controle de estoque voltam pro estoque.')) return;
  await post('/api/sales/delete',{id}); await loadBase(); showSales();
};
function downloadCsv(name,rows){
  const csv=rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';')).join('\n');
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
  a.download=name; a.click(); URL.revokeObjectURL(a.href);
}
window.exportMenu=async()=>{
  const d=await api('/api/export');
  window._export=d;
  modal(`<h2>Exportar backup (CSV)</h2>
  <p class="hint">Baixe e guarde esses arquivos. Se um dia precisar, dá pra recuperar os dados por eles.</p>
  <button class="btn yellow" onclick="exportCsv('estoque')">Estoque (${d.products.length} produtos)</button>
  <button class="btn yellow" onclick="exportCsv('vendas')">Vendas (${d.sales.length})</button>
  <button class="btn yellow" onclick="exportCsv('fiado')">Fiado (${d.customers.length} clientes)</button>
  <button class="btn" onclick="closeModal()">Voltar</button>`);
};
window.exportCsv=kind=>{
  const d=window._export;
  if(kind==='estoque') downloadCsv('estoque-panico.csv',
    [['produto','categoria','preco','custo','estoque','estoque_minimo','controla_estoque'],
     ...d.products.map(p=>[p.name,p.category,reais(p.price_cents),reais(p.cost_cents),p.stock,p.min_stock,p.track_stock===0?'nao':'sim'])]);
  if(kind==='vendas') downloadCsv('vendas-panico.csv',
    [['data','pagamento','total','itens'],
     ...d.sales.map(s=>[s.created_at,s.payment,reais(s.total_cents),s.items.map(i=>i.name+' x'+i.qty).join(', ')])]);
  if(kind==='fiado') downloadCsv('fiado-panico.csv',
    [['cliente','telefone','saldo_devedor'],
     ...d.customers.map(c=>[c.name,c.phone,reais(c.balance)])]);
  toast('Arquivo baixado!');
};

(async()=>{
  const st=await api('/api/auth/status');
  if(st.authed) startApp(); else showLogin();
})();
