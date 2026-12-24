/* ====== أدوات عامة ====== */
const $ = s => document.querySelector(s);
const store = {
  get(k){ try{return localStorage.getItem(k)}catch(e){return null} },
  set(k,v){ try{localStorage.setItem(k,v);return true}catch(e){return false} }
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => Math.round(n*100)/100 === 0 ? '0 ج.م' : (n<0?'−':'') + Math.abs(n).toLocaleString('en-US',{maximumFractionDigits:2}) + ' ج.م';
const money = n => `<span dir="rtl" class="${n<0?'neg':'pos'}">${fmt(n)}</span>`;
const sum = (a,f=x=>x.amount) => Math.round(a.reduce((t,x)=>t+Number(f(x)||0),0)*100)/100;
const uid = () => Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const today = () => iso(new Date());

const COLS = ['trucks','clients','trips','expenses','payments'];
const CATS = ['سولار','كارتات','صيانة','إطارات','تراخيص','عهدة سائق','مصروفات إدارية'];
const PAY = {cash:'نقدي (خزينة)', bank:'بنكي', credit:'آجل على العميل'};
const METHOD = {cash:'خزينة', bank:'بنك'};
const PAGES = [['dash','◈','الرئيسية'],['trips','🛣️','الرحلات'],['expenses','⛽','المصروفات'],['clients','👥','العملاء'],['trucks','🚚','الأسطول'],['cash','🏦','الخزينة'],['settings','⚙️','الإعدادات']];

/* ====== الحالة والحفظ المحلي ====== */
let state, corrupted=false;
function load(){
  const raw = store.get('masar.data');
  if(!raw){ state = demoState(); saveLocal(); return }
  try{ state = validate(JSON.parse(raw)) }
  catch(e){ store.set('masar.corrupt',raw); state = emptyState(); corrupted=true }
}
function saveLocal(){ if(!store.set('masar.data',JSON.stringify(state))) toast('⚠️ تعذر الحفظ على الجهاز، صدّر نسخة احتياطية') }

/* فحص أي بيانات مستوردة قبل قبولها */
function validate(d){
  if(!d || !COLS.every(c=>Array.isArray(d[c]))) throw Error('ملف غير صالح');
  for(const c of COLS) for(const x of d[c]){
    if(!x || typeof x.id!=='string' || !x.id || x.id.includes('/')) throw Error('سجل بدون معرف صحيح');
    if(['trips','expenses','payments'].includes(c)){
      x.amount=Number(x.amount);
      if(!(x.amount>0) || !/^\d{4}-\d{2}-\d{2}$/.test(x.date)) throw Error('مبلغ أو تاريخ غير صحيح');
    }
  }
  d.settings = Object.assign(emptyState().settings, d.settings);
  d.settings.openCash = Number(d.settings.openCash)||0;
  d.settings.openBank = Number(d.settings.openBank)||0;
  return d;
}

/* ====== المزامنة السحابية (Firestore) ====== */
let cloud=null, unsubs=[];
const cloudOn = () => !!firebaseConfig.apiKey;
const ref = (col,id) => cloud.fs.doc(cloud.db,'companies',cloud.user,col,id);
const fail = e => { console.error(e); toast('⚠️ فشلت المزامنة: '+(e.code||e.message)) };

async function initCloud(){
  const base=`https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-`;
  const [app,auth,fs] = await Promise.all(['app','auth','firestore'].map(m=>import(base+m+'.js')));
  const a = app.initializeApp(firebaseConfig);
  // الكاش الدائم: يحفظ العمليات أثناء انقطاع النت ويرسلها عند رجوعه
  const db = fs.initializeFirestore(a,{localCache:fs.persistentLocalCache({tabManager:fs.persistentMultipleTabManager()})});
  cloud = {auth,fs,db,au:auth.getAuth(a),user:null};
  auth.onAuthStateChanged(cloud.au, async u=>{
    unsubs.forEach(f=>f()); unsubs=[];
    if(!u){ cloud.user=null; showLock(); return }
    cloud.user=u.uid;
    try{ await startSync(); unlock() }catch(e){ fail(e) }
  });
}
async function startSync(){
  const {fs}=cloud, meta=ref('meta','settings');
  let snap;
  try{ snap = await fs.getDocFromServer(meta) }
  catch(e){ snap = await fs.getDoc(meta) }   // بدون إنترنت: من الكاش
  if(!snap.exists()){
    // أول تشغيل للسحابة: لا نرفع البيانات التجريبية إلا بموافقة
    if(state.settings.demo && !confirm('السحابة فارغة. هل ترفع البيانات التجريبية؟\n(إلغاء = البدء بنظام فارغ)')) state=emptyState();
    pushAll();
  } else if(store.get('masar.cloudUser')!==cloud.user){
    store.set('masar.preCloudBackup',JSON.stringify(state));
  }
  store.set('masar.cloudUser',cloud.user);
  // استماع لحظي: أي تغيير من أي جهاز يظهر فوراً
  COLS.forEach(c=>unsubs.push(fs.onSnapshot(fs.collection(cloud.db,'companies',cloud.user,c),
    {includeMetadataChanges:true}, q=>{
      if(q.metadata.fromCache && q.empty && state[c].length) return;
      state[c]=q.docs.map(d=>d.data()); saveLocal(); setSync(q.metadata); render();
    }, fail)));
  unsubs.push(fs.onSnapshot(meta, d=>{ if(d.exists()){ state.settings=d.data(); saveLocal(); render() } }, fail));
}
function commit(ops){ // ops: [[مرجع, بيانات أو null للحذف]]
  for(let i=0;i<ops.length;i+=400){
    const b=cloud.fs.writeBatch(cloud.db);
    ops.slice(i,i+400).forEach(([r,v])=> v ? b.set(r,v) : b.delete(r));
    b.commit().catch(fail);
  }
}
function pushAll(old){
  const ops=[];
  COLS.forEach(c=>{
    const keep=new Set(state[c].map(x=>x.id));
    (old?.[c]||[]).forEach(x=>{ if(!keep.has(x.id)) ops.push([ref(c,x.id),null]) });
    state[c].forEach(x=>ops.push([ref(c,x.id),x]));
  });
  ops.push([ref('meta','settings'),state.settings]);
  commit(ops);
}
function setSync(m){
  $('#sync').textContent = !cloudOn() ? '💾 محفوظ على الجهاز' : !navigator.onLine ? '📴 بدون نت' : m?.hasPendingWrites ? '⏳ جاري الرفع' : '☁️ متزامن';
}

/* ====== عمليات البيانات ====== */
function put(col,obj){
  const i=state[col].findIndex(x=>x.id===obj.id);
  i<0 ? state[col].push(obj) : state[col][i]=obj;
  saveLocal(); if(cloud?.user) commit([[ref(col,obj.id),obj]]); render();
}
function remove(col,id){
  if(col==='trucks' && [...state.trips,...state.expenses].some(x=>x.truckId===id)) return toast('لا يمكن حذف شاحنة لها رحلات أو مصروفات');
  if(col==='clients' && [...state.trips,...state.payments].some(x=>x.clientId===id)) return toast('لا يمكن حذف عميل له معاملات');
  const t = col==='trips' && state.trips.find(x=>x.id===id);
  if(t && t.pay==='credit' && clientStat(t.clientId).due < t.amount) return toast('العميل سدد من هذه الرحلة، احذف أو عدّل التحصيل أولاً');
  if(!confirm('تأكيد الحذف؟')) return;
  state[col]=state[col].filter(x=>x.id!==id);
  saveLocal(); if(cloud?.user) commit([[ref(col,id),null]]); render();
}
function replaceAll(next){
  const old=state; state=next; saveLocal();
  if(cloud?.user) pushAll(old); render();
}
function saveSettings(patch){
  Object.assign(state.settings,patch); saveLocal();
  if(cloud?.user) commit([[ref('meta','settings'),state.settings]]); render();
}

/* ====== الحسابات ====== */
const truckName = id => state.trucks.find(t=>t.id===id)?.code || (id?'—':'عام للشركة');
const clientName = id => state.clients.find(c=>c.id===id)?.name || '—';
function truckStat(id){
  const trips=state.trips.filter(t=>t.truckId===id), ex=state.expenses.filter(e=>e.truckId===id);
  const rev=sum(trips), cost=sum(ex);
  return {trips:trips.length,rev,cost,fuel:sum(ex.filter(e=>e.category==='سولار')),maint:sum(ex.filter(e=>e.category==='صيانة'||e.category==='إطارات')),net:rev-cost};
}
function clientStat(id){
  const trips=state.trips.filter(t=>t.clientId===id), total=sum(trips);
  const due=Math.round((sum(trips.filter(t=>t.pay==='credit'))-sum(state.payments.filter(p=>p.clientId===id)))*100)/100;
  return {trips:trips.length,total,due,paid:total-due};
}
/* حركة الخزينة والبنك مشتقة تلقائياً من الرحلات والمصروفات والتحصيلات */
function movements(){
  return [
    ...state.trips.filter(t=>t.pay!=='credit').map(t=>({date:t.date,acc:t.pay,in:t.amount,out:0,text:`نولون ${t.from} ← ${t.to} (${clientName(t.clientId)})`})),
    ...state.payments.map(p=>({date:p.date,acc:p.method,in:p.amount,out:0,text:`تحصيل من ${clientName(p.clientId)}`})),
    ...state.expenses.map(e=>({date:e.date,acc:e.method,in:0,out:e.amount,text:`${e.category} — ${truckName(e.truckId)}`}))
  ].sort((a,b)=>a.date.localeCompare(b.date));
}
function balance(acc){
  const m=movements().filter(x=>x.acc===acc);
  return Number(state.settings[acc==='cash'?'openCash':'openBank'])+sum(m,x=>x.in)-sum(m,x=>x.out);
}

/* ====== العرض ====== */
let page='dash', period='all', query='', charts=[], account='cash';
const byDate = a => [...a].sort((x,y)=>y.date.localeCompare(x.date));
const inPeriod = x => {
  if(period==='all') return true;
  const d=new Date(); d.setDate(1); d.setMonth(d.getMonth()-(period==='month'?0:2));
  return x.date>=iso(d);
};
const kpi=(label,val,color,note='')=>`<div class="card kpi" style="--c:var(--${color})"><span>${label}</span><strong>${fmt(val)}</strong><small>${note}</small></div>`;
const table=(heads,rows)=> rows.length ? `<div class="wrap"><table><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<div class="empty">لا توجد بيانات بعد</div>';
const acts=(col,id)=>`<button class="btn sm" data-act="edit" data-col="${col}" data-id="${esc(id)}">تعديل</button> <button class="btn sm danger" data-act="del" data-col="${col}" data-id="${esc(id)}">حذف</button>`;
const match = txt => !query || txt.toLowerCase().includes(query.toLowerCase());
const searchBar = (col,label) => `<div class="tools" style="margin-bottom:14px"><input class="search" id="search" placeholder="🔍 بحث..." value="${esc(query)}"><button class="btn gold" data-act="add" data-col="${col}">+ ${label}</button></div>`;

const views = {
 dash(){
  const trips=state.trips.filter(inPeriod), ex=state.expenses.filter(inPeriod);
  const rev=sum(trips), cost=sum(ex), net=rev-cost;
  const due=sum(state.clients,c=>clientStat(c.id).due);
  const losers=state.trucks.filter(t=>truckStat(t.id).net<0);
  return `<div class="tools" style="margin-bottom:14px"><select class="search" id="period">
    ${[['all','كل الفترات'],['quarter','آخر 3 شهور'],['month','هذا الشهر']].map(([v,l])=>`<option value="${v}" ${period===v?'selected':''}>${l}</option>`).join('')}</select>
    <button class="btn gold" data-act="add" data-col="trips">+ رحلة جديدة</button><button class="btn" data-act="add" data-col="expenses">+ مصروف</button></div>
  ${losers.length?`<div class="alert">⚠️ شاحنات خاسرة (منذ البداية): ${losers.map(t=>esc(t.code)).join('، ')} — راجع مصروفاتها من صفحة الأسطول</div>`:''}
  <div class="kpis">${kpi('إجمالي الإيرادات',rev,'gold2',trips.length+' رحلة')}${kpi('إجمالي المصروفات',cost,'red',ex.length+' حركة')}
    ${kpi('صافي الربح',net,net<0?'red':'green',rev?`هامش ${(net/rev*100).toFixed(1)}%`:'')}${kpi('المستحقات عند العملاء',due,'ink','الرصيد الحالي')}</div>
  <div class="grid2"><div class="card"><h3>الإيرادات مقابل المصروفات (6 شهور)</h3><div class="chart"><canvas id="c1"></canvas></div></div>
    <div class="card"><h3>توزيع المصروفات</h3><div class="chart"><canvas id="c2"></canvas></div></div></div>
  <div class="grid2"><div class="card"><h3>ربحية الشاحنات</h3><div class="chart"><canvas id="c3"></canvas></div></div>
    <div class="card"><h3>أرصدة اليوم</h3><div class="row"><span>💵 الخزينة</span>${money(balance('cash'))}</div><div class="row"><span>🏦 البنك</span>${money(balance('bank'))}</div>
    <h3 style="margin-top:20px">أعلى المديونيات</h3>${state.clients.map(c=>[c,clientStat(c.id).due]).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([c,d])=>`<div class="row"><span>${esc(c.name)}</span><b>${fmt(d)}</b></div>`).join('')||'<div class="empty">لا توجد مديونيات 🎉</div>'}</div></div>`;
 },
 trips(){
  const list=byDate(state.trips).filter(t=>match([t.date,truckName(t.truckId),clientName(t.clientId),t.from,t.to].join(' ')));
  return searchBar('trips','رحلة جديدة')+`<div class="card"><h3>سجل الرحلات <span class="tag">${list.length} رحلة • ${fmt(sum(list))}</span></h3>${table(['التاريخ','الشاحنة','العميل','خط السير','النولون','الدفع',''],
   list.map(t=>`<tr><td>${t.date}</td><td><b>${esc(truckName(t.truckId))}</b></td><td>${esc(clientName(t.clientId))}</td><td>${esc(t.from)} ← ${esc(t.to)}</td><td><b>${fmt(t.amount)}</b></td><td><span class="tag">${PAY[t.pay]||''}</span></td><td>${acts('trips',t.id)}</td></tr>`))}</div>`;
 },
 expenses(){
  const list=byDate(state.expenses).filter(e=>match([e.date,e.category,truckName(e.truckId),e.note].join(' ')));
  return searchBar('expenses','مصروف جديد')+`<div class="card"><h3>المصروفات والصيانة <span class="tag">${fmt(sum(list))}</span></h3>${table(['التاريخ','التصنيف','الشاحنة','المبلغ','من','ملاحظات',''],
   list.map(e=>`<tr><td>${e.date}</td><td><span class="tag">${esc(e.category)}</span></td><td>${esc(truckName(e.truckId))}</td><td class="neg">${fmt(e.amount)}</td><td>${METHOD[e.method]||''}</td><td>${esc(e.note)}</td><td>${acts('expenses',e.id)}</td></tr>`))}</div>`;
 },
 trucks(){
  return `<div class="tools" style="margin-bottom:14px"><button class="btn gold" data-act="add" data-col="trucks">+ شاحنة جديدة</button></div><div class="cards">${state.trucks.map(t=>{const s=truckStat(t.id);return `
   <div class="card truck ${s.net<0?'loss':''}"><h3>🚚 ${esc(t.code)} <span class="tag" style="color:var(--${s.net<0?'red':'green'})">${s.net<0?'خاسرة ⚠️':s.net>0?'رابحة':'بدون حركة'}</span></h3>
   <div class="row"><span>اللوحة</span><b>${esc(t.plate)}</b></div><div class="row"><span>السائق</span><b>${esc(t.driver)}</b></div>
   <div class="row"><span>إيراد ${s.trips} رحلة</span><b>${fmt(s.rev)}</b></div><div class="row"><span>سولار</span><b>${fmt(s.fuel)}</b></div>
   <div class="row"><span>صيانة وإطارات</span><b>${fmt(s.maint)}</b></div><div class="row"><span>مصروفات أخرى</span><b>${fmt(s.cost-s.fuel-s.maint)}</b></div>
   <div class="row total"><span>${s.net<0?'صافي الخسارة':'صافي الربح'}</span>${money(s.net)}</div><div class="acts">${acts('trucks',t.id)}</div></div>`}).join('')||'<div class="card empty">أضف أول شاحنة</div>'}</div>`;
 },
 clients(){
  return `<div class="tools" style="margin-bottom:14px"><button class="btn gold" data-act="add" data-col="clients">+ عميل جديد</button></div>
  <div class="card"><h3>العملاء والمستحقات</h3>${table(['العميل','الهاتف','الرحلات','إجمالي التعامل','المدفوع','المتبقي',''],
   state.clients.map(c=>{const s=clientStat(c.id);return `<tr><td><b>${esc(c.name)}</b></td><td dir="ltr">${esc(c.phone)}</td><td>${s.trips}</td><td>${fmt(s.total)}</td><td class="pos">${fmt(s.paid)}</td><td class="${s.due>0?'neg':''}">${fmt(s.due)}</td>
   <td>${s.due>0?`<button class="btn sm gold" data-act="pay" data-id="${esc(c.id)}">تسجيل تحصيل</button> `:''}${acts('clients',c.id)}</td></tr>`}))}</div>
  <div class="card" style="margin-top:16px"><h3>سجل التحصيلات</h3>${table(['التاريخ','العميل','المبلغ','إلى','ملاحظات',''],
   byDate(state.payments).map(p=>`<tr><td>${p.date}</td><td>${esc(clientName(p.clientId))}</td><td class="pos">${fmt(p.amount)}</td><td>${METHOD[p.method]||''}</td><td>${esc(p.note)}</td><td>${acts('payments',p.id)}</td></tr>`))}</div>`;
 },
 cash(){
  let run=Number(state.settings[account==='cash'?'openCash':'openBank']);
  const rows=movements().filter(m=>m.acc===account).map(m=>{run+=m.in-m.out;return `<tr><td>${m.date}</td><td>${esc(m.text)}</td><td class="pos">${m.in?fmt(m.in):''}</td><td class="neg">${m.out?fmt(m.out):''}</td><td>${money(run)}</td></tr>`}).reverse();
  return `<div class="kpis" style="grid-template-columns:1fr 1fr">${kpi('رصيد الخزينة النقدية',balance('cash'),balance('cash')<0?'red':'green')}${kpi('رصيد الحساب البنكي',balance('bank'),balance('bank')<0?'red':'green')}</div>
  <div class="tools" style="margin-bottom:14px"><button class="btn ${account==='cash'?'gold':''}" data-act="acc" data-id="cash">كشف الخزينة</button><button class="btn ${account==='bank'?'gold':''}" data-act="acc" data-id="bank">كشف البنك</button></div>
  <div class="card"><h3>كشف الحركة <span class="tag">رصيد أول المدة ${fmt(Number(state.settings[account==='cash'?'openCash':'openBank']))}</span></h3>${table(['التاريخ','البيان','وارد','منصرف','الرصيد'],rows)}</div>`;
 },
 settings(){
  return `<div class="cards">
  <div class="card"><h3>بيانات الشركة</h3><p class="empty" style="padding:6px">${esc(state.settings.company)}</p><button class="btn" data-act="company">تعديل الاسم والأرصدة الافتتاحية</button></div>
  <div class="card"><h3>النسخ الاحتياطي</h3><div class="acts"><button class="btn gold" data-act="json">تصدير JSON</button><button class="btn" data-act="excel">تصدير Excel</button><button class="btn" data-act="import">استيراد JSON</button></div><input type="file" id="file" accept=".json,application/json" class="hidden"></div>
  <div class="card"><h3>الأمان</h3><div class="acts">${cloudOn()?'<button class="btn" data-act="logout">تسجيل الخروج</button>':'<button class="btn" data-act="pin">تغيير الرقم السري</button>'}<button class="btn" data-act="install">📲 تثبيت التطبيق</button></div></div>
  <div class="card"><h3>إدارة البيانات</h3><div class="acts"><button class="btn danger" data-act="wipe">مسح البيانات التجريبية والبدء من جديد</button><button class="btn" data-act="demo">استرجاع البيانات التجريبية</button></div></div></div>`;
 }
};

function render(){
  if($('#app').classList.contains('hidden')) return;
  charts.forEach(c=>c.destroy()); charts=[];
  const p=PAGES.find(x=>x[0]===page);
  $('#title').textContent=p[2];
  $('#subtitle').textContent=state.settings.company+(state.settings.demo?' • بيانات تجريبية':'');
  const nav=list=>list.map(([id,i,l])=>`<button class="nav ${page===id?'on':''}" data-act="go" data-id="${id}"><i>${i}</i>${l}</button>`).join('');
  $('#sideNav').innerHTML=nav(PAGES);
  $('#bottomNav').innerHTML=nav(PAGES.slice(0,4))+`<button class="nav ${PAGES.slice(4).some(x=>x[0]===page)?'on':''}" data-act="more"><i>☰</i>المزيد</button>`;
  const focused=document.activeElement?.id==='search';
  $('#view').innerHTML=views[page]();
  if(focused){ const s=$('#search'); s.focus(); s.setSelectionRange(s.value.length,s.value.length) }
  if(page==='dash') drawCharts();
}
function drawCharts(){
  if(!window.Chart){ document.querySelectorAll('.chart').forEach(c=>c.innerHTML='<div class="empty">الرسوم تحتاج اتصالاً بالإنترنت أول مرة</div>'); return }
  const css=v=>getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  Chart.defaults.font.family='Cairo'; Chart.defaults.color=css('--muted'); Chart.defaults.borderColor=css('--line');
  const months=[...Array(6)].map((_,i)=>{const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-5+i);return d});
  const monthly=col=>months.map(d=>sum(state[col].filter(x=>x.date.startsWith(iso(d).slice(0,7)))));
  const opts=(extra={})=>({responsive:true,maintainAspectRatio:false,animation:{duration:500},plugins:{legend:{position:'bottom',rtl:true}},...extra});
  charts.push(new Chart($('#c1'),{type:'bar',data:{labels:months.map(d=>d.toLocaleDateString('ar-EG',{month:'long'})),datasets:[
    {label:'الإيرادات',data:monthly('trips'),backgroundColor:css('--gold'),borderRadius:7},
    {label:'المصروفات',data:monthly('expenses'),backgroundColor:css('--red'),borderRadius:7}]},options:opts()}));
  const ex=state.expenses.filter(inPeriod);
  charts.push(new Chart($('#c2'),{type:'doughnut',data:{labels:CATS,datasets:[{data:CATS.map(c=>sum(ex.filter(e=>e.category===c))),backgroundColor:['#C5A059','#415A77','#B23A48','#1E7F5C','#7B6D8D','#D98E5F','#8A93A6'],borderWidth:0}]},options:opts({cutout:'66%'})}));
  const nets=state.trucks.map(t=>({c:t.code,n:truckStat(t.id).net})).sort((a,b)=>b.n-a.n);
  charts.push(new Chart($('#c3'),{type:'bar',data:{labels:nets.map(x=>x.c),datasets:[{label:'صافي الربح',data:nets.map(x=>x.n),backgroundColor:nets.map(x=>x.n<0?css('--red'):css('--green')),borderRadius:7}]},options:opts({indexAxis:'y',plugins:{legend:{display:false}},scales:{x:{reverse:true},y:{position:'right'}}})}));
}

/* ====== النماذج ====== */
function modal(title,fields,onSave){
  const html=fields.map(f=>{
    const [name,label,type,value,options]=f, cls=type==='text-full'?'full':'';
    if(type==='select') return `<label>${label}<select name="${name}" required>${options.map(([v,l])=>`<option value="${esc(v)}" ${v===value?'selected':''}>${esc(l)}</option>`).join('')}</select></label>`;
    const extra = type==='number' ? `step="0.01" ${name.startsWith('open')?'':'min="0.01"'} inputmode="decimal" required` : type==='text-full'?'':'required';
    return `<label class="${cls}">${label}<input name="${name}" type="${type==='text-full'?'text':type}" value="${esc(value)}" ${extra}></label>`;
  }).join('');
  $('#modalRoot').innerHTML=`<div class="overlay"><form class="modal"><h3 style="margin-bottom:14px">${title}</h3><div class="form">${html}</div><div class="acts" style="margin-top:18px"><button class="btn gold">حفظ</button><button type="button" class="btn" data-act="close">إلغاء</button></div></form></div>`;
  $('#modalRoot form').onsubmit=e=>{
    e.preventDefault();
    const data=Object.fromEntries(new FormData(e.target));
    for(const k in data){ data[k]=data[k].trim(); if(['amount','openCash','openBank'].includes(k)) data[k]=Number(data[k]) }
    if(onSave(data)!==false) closeModal();
  };
}
const closeModal=()=>$('#modalRoot').innerHTML='';
const opt=(list,key)=>list.map(x=>[x.id,x[key]]);

function openForm(col,id){
  const x=state[col].find(i=>i.id===id)||{};
  if(col==='trips' && (!state.trucks.length||!state.clients.length)) return toast('أضف شاحنة وعميل أولاً');
  const forms={
    trips:['رحلة',[['date','التاريخ','date',x.date||today()],['truckId','الشاحنة','select',x.truckId,opt(state.trucks,'code')],['clientId','العميل','select',x.clientId,opt(state.clients,'name')],['amount','قيمة الرحلة (النولون)','number',x.amount],['from','من','text',x.from],['to','إلى','text',x.to],['pay','حالة الدفع','select',x.pay,Object.entries(PAY)]]],
    expenses:['مصروف',[['date','التاريخ','date',x.date||today()],['category','التصنيف','select',x.category,CATS.map(c=>[c,c])],['amount','المبلغ','number',x.amount],['truckId','الشاحنة','select',x.truckId,[['','مصروف عام للشركة'],...opt(state.trucks,'code')]],['method','الدفع من','select',x.method,Object.entries(METHOD)],['note','ملاحظات','text-full',x.note]]],
    trucks:['شاحنة',[['code','كود الشاحنة','text',x.code||'TRK-0'+(state.trucks.length+1)],['plate','رقم اللوحة','text',x.plate],['driver','السائق','text',x.driver]]],
    clients:['عميل',[['name','اسم العميل','text',x.name],['phone','الهاتف','text-full',x.phone]]],
    payments:['تحصيل',[['date','التاريخ','date',x.date],['amount','المبلغ','number',x.amount],['method','يضاف إلى','select',x.method,Object.entries(METHOD)],['note','ملاحظات','text-full',x.note]]]
  };
  const [name,fields]=forms[col];
  modal((id?'تعديل ':'إضافة ')+name,fields,data=>{
    const obj={...x,...data,id:x.id||uid()};
    // لا نسمح بأن يصبح رصيد العميل سالباً
    if(col==='payments' && obj.amount>clientStat(x.clientId).due+x.amount){ toast('المبلغ أكبر من المديونية'); return false }
    if(col==='trips' && x.pay==='credit'){
      const freed = obj.pay==='credit' && obj.clientId===x.clientId ? obj.amount : 0;
      if(clientStat(x.clientId).due - x.amount + freed < 0){ toast('التعديل يجعل تحصيلات العميل أكبر من مديونيته'); return false }
    }
    put(col,obj); toast('تم الحفظ ✓');
  });
}
function payForm(clientId){
  const due=clientStat(clientId).due;
  modal('تحصيل من '+esc(clientName(clientId)),[['date','التاريخ','date',today()],['amount',`المبلغ (المتبقي ${fmt(due)})`,'number',due],['method','يضاف إلى','select','cash',Object.entries(METHOD)],['note','ملاحظات','text-full','']],data=>{
    if(data.amount>due){ toast('المبلغ أكبر من المديونية'); return false }
    put('payments',{...data,clientId,id:uid()}); toast('تم تسجيل التحصيل ✓');
  });
}

/* ====== النسخ الاحتياطي ====== */
function download(name,blob){ const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000) }
const exportJSON=()=>download(`masar-backup-${today()}.json`,new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));
function exportExcel(){
  if(!window.XLSX) return toast('تصدير Excel يحتاج اتصالاً بالإنترنت أول مرة');
  const wb=XLSX.utils.book_new(); wb.Workbook={Views:[{RTL:true}]};
  const add=(name,rows)=>XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(rows),name);
  add('الرحلات',state.trips.map(t=>({'التاريخ':t.date,'الشاحنة':truckName(t.truckId),'العميل':clientName(t.clientId),'من':t.from,'إلى':t.to,'النولون':t.amount,'الدفع':PAY[t.pay]})));
  add('المصروفات',state.expenses.map(e=>({'التاريخ':e.date,'التصنيف':e.category,'الشاحنة':truckName(e.truckId),'المبلغ':e.amount,'من':METHOD[e.method],'ملاحظات':e.note})));
  add('التحصيلات',state.payments.map(p=>({'التاريخ':p.date,'العميل':clientName(p.clientId),'المبلغ':p.amount,'إلى':METHOD[p.method]})));
  add('الشاحنات',state.trucks.map(t=>{const s=truckStat(t.id);return {'الكود':t.code,'اللوحة':t.plate,'السائق':t.driver,'الإيراد':s.rev,'المصروف':s.cost,'الصافي':s.net}}));
  add('العملاء',state.clients.map(c=>{const s=clientStat(c.id);return {'العميل':c.name,'الهاتف':c.phone,'الإجمالي':s.total,'المدفوع':s.paid,'المتبقي':s.due}}));
  XLSX.writeFile(wb,`masar-${today()}.xlsx`);
}
async function importJSON(file){
  try{
    const data=validate(JSON.parse(await file.text()));
    if(!confirm('سيتم استبدال كل البيانات الحالية. متأكد؟')) return;
    store.set('masar.preImportBackup',JSON.stringify(state));
    replaceAll(data); toast('تم الاستيراد ✓');
  }catch(e){ toast('تعذر الاستيراد: '+e.message) }
}

/* ====== الدخول والقفل ====== */
async function hash(t){
  if(crypto.subtle) return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('masar:'+t)))].map(b=>b.toString(16).padStart(2,'0')).join('');
  return btoa('masar:'+t);
}
function showLock(){
  closeModal(); $('#app').classList.add('hidden'); $('#lock').classList.remove('hidden'); $('#pass').value='';
  $('#email').classList.toggle('hidden',!cloudOn()); $('#email').required=cloudOn();
  $('#lockHint').textContent = cloudOn() ? 'سجّل الدخول بحساب الشركة' : store.get('masar.pin') ? 'أدخل الرقم السري' : 'الرقم السري الافتراضي: 1234';
  if(cloudOn()) $('#pass').placeholder='كلمة المرور';
}
function unlock(){ $('#lock').classList.add('hidden'); $('#app').classList.remove('hidden'); setSync(); render(); if(corrupted){ corrupted=false; toast('⚠️ البيانات المحلية تالفة، استورد آخر نسخة احتياطية') } }
$('#lockForm').onsubmit=async e=>{
  e.preventDefault();
  if(cloudOn()){
    if(!cloud) return toast('تعذر الاتصال بـ Firebase، تأكد من الإنترنت وأعد الفتح');
    try{ await cloud.auth.signInWithEmailAndPassword(cloud.au,$('#email').value,$('#pass').value) }
    catch(err){ toast('بيانات الدخول غير صحيحة أو لا يوجد اتصال') }
    return;
  }
  const saved=store.get('masar.pin') || await hash('1234');
  await hash($('#pass').value)===saved ? unlock() : toast('الرقم السري غير صحيح');
};

/* ====== الأحداث ====== */
let toastTimer, installEvent;
function toast(m){ const t=$('#toast'); t.textContent=m; t.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.add('hidden'),3200) }
function setTheme(t){ document.documentElement.dataset.theme=t; store.set('masar.theme',t); $('#themeBtn').textContent=t==='dark'?'☀️':'🌙'; document.querySelector('meta[name=theme-color]').content=t==='dark'?'#0D131F':'#1B263B'; render() }

document.addEventListener('click',e=>{
  const b=e.target.closest('[data-act]'); if(!b) return;
  const {act,col,id}=b.dataset;
  ({
    go(){ page=id; query=''; closeModal(); render(); scrollTo(0,0) },
    more(){ $('#modalRoot').innerHTML=`<div class="overlay"><div class="modal">${PAGES.slice(4).map(([p,i,l])=>`<button class="btn" style="width:100%;margin-bottom:8px" data-act="go" data-id="${p}">${i} ${l}</button>`).join('')}<button class="btn" data-act="close">إغلاق</button></div></div>` },
    add(){ openForm(col) }, edit(){ openForm(col,id) }, del(){ remove(col,id) }, pay(){ payForm(id) }, close:closeModal,
    acc(){ account=id; render() },
    theme(){ setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark') },
    lock(){ cloudOn() ? toast('للخروج: الإعدادات ← تسجيل الخروج') : showLock() },
    logout(){ cloud?.auth.signOut(cloud.au) },
    json:exportJSON, excel:exportExcel, import(){ $('#file').click() },
    wipe(){ if(confirm('سيتم مسح كل البيانات (ستُنزّل نسخة احتياطية أولاً). متابعة؟')){ exportJSON(); replaceAll(emptyState()); toast('النظام جاهز لبياناتك ✓') } },
    demo(){ if(confirm('سيتم استبدال البيانات الحالية بالتجريبية (ستُنزّل نسخة احتياطية أولاً). متابعة؟')){ exportJSON(); replaceAll(demoState()) } },
    company(){ modal('بيانات الشركة',[['company','اسم الشركة','text',state.settings.company],['openCash','رصيد الخزينة الافتتاحي','number',state.settings.openCash],['openBank','رصيد البنك الافتتاحي','number',state.settings.openBank]],d=>saveSettings(d)) },
    pin(){ modal('تغيير الرقم السري',[['pin','الرقم الجديد (4 أرقام أو أكثر)','password','']],d=>{ if(!/^\d{4,}$/.test(d.pin)){ toast('أدخل 4 أرقام على الأقل'); return false } hash(d.pin).then(h=>{ store.set('masar.pin',h); toast('تم التغيير ✓') }) }) },
    async install(){ if(installEvent){ installEvent.prompt(); installEvent=null } else toast('من قائمة المتصفح اختر: إضافة إلى الشاشة الرئيسية') }
  })[act]?.();
});
document.addEventListener('input',e=>{ if(e.target.id==='search'){ query=e.target.value; render() } });
document.addEventListener('change',e=>{
  if(e.target.id==='period'){ period=e.target.value; render() }
  if(e.target.id==='file' && e.target.files[0]) importJSON(e.target.files[0]);
});
addEventListener('beforeinstallprompt',e=>{ e.preventDefault(); installEvent=e });
addEventListener('online',()=>setSync()); addEventListener('offline',()=>setSync());
// مزامنة بين أكثر من نافذة على نفس الجهاز (الوضع المحلي)
addEventListener('storage',e=>{ if(e.key==='masar.data' && !cloudOn()){ load(); render() } });

