/* ====== البيانات التجريبية ====== */
function emptyState(){ return {trucks:[],clients:[],trips:[],expenses:[],payments:[],settings:{company:'شركتي للنقل',openCash:0,openBank:0,demo:false}} }
function demoState(){
  const s = emptyState();
  s.settings = {company:'شركة النيل للنقل واللوجستيات',openCash:60000,openBank:150000,demo:true};
  s.trucks = [['TRK-01','ق ط ر 4821','محمود السيد'],['TRK-02','س م ن 7314','أحمد عبد الرحمن'],['TRK-03','ن ق ل 2596','خالد حسن'],['TRK-04','ر ح ل 9047','مصطفى علي']]
    .map((t,i)=>({id:'t'+(i+1),code:t[0],plate:t[1],driver:t[2]}));
  s.clients = [['مصنع العاشر للأغذية','01000000001'],['شركة الدلتا للأسمدة','01000000002'],['مؤسسة الفجر التجارية','01000000003'],['مصانع السويس للحديد','01000000004'],['شركة الإسكندرية للتوريدات','01000000005']]
    .map((c,i)=>({id:'c'+(i+1),name:c[0],phone:c[1]}));
  const ago = n => { const d=new Date(); d.setDate(d.getDate()-n); return iso(d) };
  const routes=[['العاشر من رمضان','الإسكندرية'],['السويس','القاهرة'],['دمياط','6 أكتوبر'],['العين السخنة','المنصورة'],['بورسعيد','أسيوط'],['القاهرة','سوهاج']];
  // رحلات موزعة على آخر 6 شهور
  for(let i=0;i<32;i++){
    const truck = i%4, r=routes[(i*5)%6], days = Math.round((31-i)*5.4);
    const base=[18500,22000,16500,9500][truck];
    s.trips.push({id:'tr'+i,date:ago(days),truckId:'t'+(truck+1),clientId:'c'+((i*3)%5+1),from:r[0],to:r[1],
      amount: base+((i*7)%9)*750, pay: days<45 && i%2===0 ? 'credit' : ['cash','bank','credit','bank','cash'][i%5]});
  }
  let n=0;
  const exp=(days,truck,category,amount,method,note)=>s.expenses.push({id:'ex'+(n++),date:ago(days),truckId:truck,category,amount,method,note});
  s.trips.forEach((t,i)=>{
    const d=Math.round((31-i)*5.4);
    exp(d,t.truckId,'سولار',4200+(i%5)*350,i%3?'cash':'bank','تموين الرحلة');
    if(i%2===0) exp(d,t.truckId,'كارتات',650+(i%4)*100,'cash','كارتة الطريق');
    if(i%3===0) exp(d,t.truckId,'عهدة سائق',1500,'cash','مصاريف طريق');
  });
  exp(150,'t1','إطارات',14000,'bank','طقم كاوتش أمامي');
  exp(110,'t2','تراخيص',6800,'bank','تجديد رخصة');
  exp(75,'t3','صيانة',5200,'cash','زيت وفلاتر وتيل');
  exp(52,'t4','صيانة',48000,'bank','عمرة موتور');
  exp(20,'t4','إطارات',26000,'bank','تغيير 6 فردة');
  exp(9,'t4','صيانة',9500,'cash','إصلاح الفتيس');
  [160,130,100,70,40,10].forEach(d=>exp(d,'','مصروفات إدارية',7500,'bank','إيجار المكتب والمرتبات'));
  [[1,12000,'bank',25],[2,8000,'cash',14],[4,15000,'bank',6]].forEach(([c,a,m,d],i)=>{
    const due = sum(s.trips.filter(t=>t.clientId==='c'+c&&t.pay==='credit'));
    if(due>0) s.payments.push({id:'p'+i,date:ago(d),clientId:'c'+c,amount:Math.min(a,due),method:m,note:'دفعة تحت الحساب'});
  });
  return s;
}

