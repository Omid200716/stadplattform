/* Full E2E: fresh DB, register->booking->feedback/payout, complaint refund,
   admin help, AI support, admin logout semantics. Run: node server/e2e-test.js */
const { spawn } = require('child_process'); const fs=require('fs'); const os=require('os'); const path=require('path');
const port=4317, base=`http://127.0.0.1:${port}`, db=path.join(os.tmpdir(),`dclean-e2e-${Date.now()}.sqlite`);
const env={...process.env,PORT:String(port),DB_PATH:db,ADMIN_USERNAME:'Admin2026',ADMIN_PASSWORD:'AdminPass123',JWT_SECRET:'e2e-secret',EMAIL_PROVIDER:'test',SMS_PROVIDER:'test',VOICE_PROVIDER:'test',BANKID_TEST_MODE:'1',SWISH_TEST_MODE:'1',EMAIL_CODE_RESEND_COOLDOWN_SECONDS:'0',PASSWORD_RESET_RESEND_COOLDOWN_SECONDS:'0',NODE_ENV:'test',DCLEAN_ALLOW_TIME_SIMULATION:'1'};
delete env.DATABASE_URL; delete env.SUPABASE_DB_PASSWORD;
let srv=null, log='';
function startServer(extraEnv={}){
 srv=spawn(process.execPath,[path.join(__dirname,'src/index.js')],
  {env:{...env,...extraEnv},stdio:['ignore','pipe','pipe']});
 srv.stdout.on('data',d=>log+=d); srv.stderr.on('data',d=>log+=d);
 return srv;
}
async function stopServer(){
 if(!srv||srv.exitCode!==null)return;
 const exited=new Promise(resolve=>srv.once('exit',resolve));
 srv.kill(); await Promise.race([exited,new Promise(r=>setTimeout(r,5000))]);
 if(srv.exitCode===null)srv.kill('SIGKILL');
}
startServer();
const results=[]; const ok=(n,c,x='')=>{results.push([n,!!c,x]); console.log(`${c?'PASS':'FAIL'} ${n}${x?' — '+x:''}`); if(!c) throw new Error(n+' '+x);};
async function req(p,{m='GET',t,b,form}={}){const r=await fetch(base+p,{method:m,headers:{...(t?{Authorization:'Bearer '+t}:{}),...(b?{'Content-Type':'application/json'}:{})},body:form||(b?JSON.stringify(b):undefined)});const txt=await r.text();let j;try{j=JSON.parse(txt)}catch{j={raw:txt}}return{s:r.status,j};}
const forbiddenKeys=(obj,keys)=>{if(!obj||typeof obj!=='object')return false;
 if(Array.isArray(obj))return obj.some(x=>forbiddenKeys(x,keys));
 return Object.entries(obj).some(([k,v])=>keys.includes(k)||forbiddenKeys(v,keys));};
const CUSTOMER_PRICE_KEYS=['customer_paid','work_price','material_amount','check_total','check_expected','sums_match'];
const png=Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000000020001e221bc330000000049454e44ae426082','hex');
function fd(fields,fileField,name,type,data){const f=new FormData();for(const[k,v]of Object.entries(fields))f.append(k,v);if(fileField)f.append(fileField,new Blob([data],{type}),name);return f;}
(async()=>{try{
 const waitHealth=async()=>{for(let i=0;i<60;i++){try{const r=await req('/api/health');if(r.s===200)return;}catch{} await new Promise(r=>setTimeout(r,250));}throw new Error('server did not start');};
 await waitHealth();
 let r=await req('/api/auth/login',{m:'POST',b:{identifier:'Admin2026',password:'AdminPass123'}}); ok('admin login',r.s===200&&r.j.token); const admin=r.j.token;
 for(const identifier of['admin2026','ADMIN2026',' Admin2026 ']){r=await req('/api/auth/login',{m:'POST',b:{identifier,password:'AdminPass123'}});ok('admin login case-insensitive '+identifier.trim(),r.s===200&&r.j.user?.role==='admin',JSON.stringify(r.j).slice(0,160));}
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'KUND@DEMO.SE',password:'kund123'}});ok('demo customer login email case-insensitive',r.s===200&&r.j.user?.role==='customer',JSON.stringify(r.j).slice(0,160));
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'+46 70 111 22 33',password:'kund123'}});ok('demo customer login phone format',r.s===200&&r.j.user?.role==='customer',JSON.stringify(r.j).slice(0,160));
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'ARBETARE@DEMO.SE',password:'arbet123'}});ok('demo worker login email case-insensitive',r.s===200&&r.j.user?.role==='worker',JSON.stringify(r.j).slice(0,160));
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'070-222 33 44',password:'arbet123'}});ok('demo worker login phone format',r.s===200&&r.j.user?.role==='worker',JSON.stringify(r.j).slice(0,160));
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'nils@demo.se',password:'arbet123'}});ok('pending worker can login',r.s===200&&r.j.user?.status==='pending',JSON.stringify(r.j).slice(0,160));
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'okand@example.se',password:'fel'}});ok('login error is clear',r.s===401&&r.j.code==='INVALID_CREDENTIALS'&&/mobilnumret eller e-postadressen/.test(r.j.error),JSON.stringify(r.j));
 // Regression 2026-12-26: saknad tjänst ska ge 400, aldrig krascha servern.
 r=await req('/api/bookings',{m:'POST',t:(await req('/api/auth/login',{m:'POST',b:{identifier:'kund@demo.se',password:'kund123'}})).j.token,b:{date:'2027-01-10',time:'10:00',address:'Testgatan 1'}});
 ok('booking without service 400 not crash',r.s===400,JSON.stringify(r.j).slice(0,160));
 r=await req('/api/health'); ok('server alive after bad booking',r.s===200);
 r=await req('/assets/index-OLDHASH.js'); ok('stale asset 404 not index.html',r.s===404);
 const appSrc2=fs.readFileSync(path.join(__dirname,'../client/src/App.jsx'),'utf8');
 ok('client no undefined money/SosButton/PrivatePhoto/getSocket',
   appSrc2.includes('const money')&&appSrc2.includes('function SosButton')
   &&appSrc2.includes('function PrivatePhoto')&&!appSrc2.includes('getSocket()'));
 // Admin Problem-krasch 2026-12-26: detailUser-state låg i Home men användes
 // i AdminPanel (ReferenceError direkt vid adminöppning). Regression + former.
 const appSrc=fs.readFileSync(path.join(__dirname,'../client/src/App.jsx'),'utf8');
 const adminPanelSrc=appSrc.slice(appSrc.indexOf('function AdminPanel'));
 ok('admin detailUser state in AdminPanel',/const \[detailUser, setDetailUser\] = useState\(null\)/.test(adminPanelSrc));
 ok('problem center defensive defaults',appSrc.includes('adminRows(data.sos)')&&appSrc.includes('adminRows(data.complaints)')&&appSrc.includes('adminObject(data.counts)'));
 ok('error boundary safe logging',appSrc.includes('componentDidCatch(error, info)')&&appSrc.includes('componentStack: safe(info?.componentStack, 1200)'));
 // Grön enkel modell: exakt bottenmenyordning per roll, ID-kort robust.
 const bottomSrc=appSrc.slice(appSrc.indexOf('const bottomItems'),appSrc.indexOf('const openWorker'));
 const labelsIn=(src)=>[...src.matchAll(/label: '([^']+)'/g)].map(m=>m[1]);
 ok('customer bottom nav Hem/Bokningar/Meddelanden/Konto',
   JSON.stringify(labelsIn(bottomSrc.slice(bottomSrc.indexOf("user.role === 'customer'"),bottomSrc.indexOf("] : [",bottomSrc.indexOf("user.role === 'customer'")))))===JSON.stringify(['Hem','Bokningar','Meddelanden','Konto']));
 ok('worker bottom nav Uppdrag/Schema/Saldo/Konto',
   JSON.stringify(labelsIn(bottomSrc.slice(bottomSrc.lastIndexOf("] : ["))))===JSON.stringify(['Uppdrag','Schema','Saldo','Konto']));
 ok('admin bottom nav Problem/Planering/Bokningar/Kunder/Arbetare/Konto',
   JSON.stringify(labelsIn(bottomSrc.slice(bottomSrc.indexOf("user.role === 'admin'"),bottomSrc.indexOf("user.role === 'customer'"))))===JSON.stringify(['Problem','Planering','Bokningar','Kunder','Arbetare','Konto']));
 const cssSrc=fs.readFileSync(path.join(__dirname,'../client/src/styles.css'),'utf8');
 ok('green model CSS light bg white cards green buttons',
   cssSrc.includes('linear-gradient(180deg,#ccfbf1 0,#f0fdfa 240px')&&cssSrc.includes('--teal:#0d9488')&&cssSrc.includes('--teal-dark:#0f766e'));
 ok('worker ID card flip button + photo fallback + error retry',
   appSrc.includes('Visa baksidan')&&appSrc.includes('onError={() => setBroken(true)}')&&
   appSrc.includes('ID-kortet kunde inte visas')&&appSrc.includes('avatar-initials'));
 ok('worker ID card back facts complete',
   ['Nivå','Betyg','Erfarenhet','Språk','Område','Status'].every(x=>appSrc.includes(`['${x}'`)));
 ok('worker home is Uppdrag without duplicate saldo menu',
   appSrc.includes('<PageHeader title="Uppdrag"')&&!appSrc.includes("label: 'Saldo', hint: income?.payroll"));
 // Admin-krasch 2026-12-26 kväll: useEffect(load) där load returnerar en
 // Promise => React använder Promise som cleanup => "destroy is not a
 // function" vid flikbyte (Erbjudanden & skip) och error boundary fastnade
 // eftersom resetKey bara var view. Regression för båda + session.
 ok('no promise-returning load passed directly to useEffect',
   !/useEffect\(load[,)]/.test(appSrc)&&!appSrc.includes('useEffect(async'));
 ok('error boundary resets on admin tab/panel change',
   appSrc.includes('resetKey={`${view}:${adminTab}:${panelPage}'));
 const apiSrc=fs.readFileSync(path.join(__dirname,'../client/src/api.js'),'utf8');
 ok('admin/test token session-only, logout clears all, 401 expires to login',
   apiSrc.includes("dclean-session-token")&&apiSrc.includes('export function clearSession')&&
   apiSrc.includes('dclean:session-expired')&&
   appSrc.includes("session: data.user.role === 'admin' || Boolean(data.impersonation)")&&
   appSrc.includes("session: user.role === 'admin'")&&
   appSrc.includes('const logout = () => { clearSession();')&&
   appSrc.includes('Inloggad som')); 
 r=await req('/api/admin/problem-center',{t:admin});
 ok('admin problem center empty/partial shape',r.s===200&&['complaints','sos','late_skips','unassigned'].every(k=>Array.isArray(r.j[k]))&&
   r.j.counts.total===r.j.complaints.length+r.j.sos.length+r.j.late_skips.length+r.j.unassigned.length&&
   r.j.complaints.every(x=>typeof x.description==='string'&&typeof x.customer_name==='string')&&
   r.j.sos.every(x=>typeof x.note==='string'&&typeof x.worker_name==='string'),JSON.stringify(r.j).slice(0,300));
 for(const [name,path2,check] of [
   ['stats','/api/admin/stats',j=>j&&typeof j==='object'&&!Array.isArray(j)],
   ['users','/api/admin/users',j=>Array.isArray(j)],
   ['applications','/api/admin/applications',j=>Array.isArray(j)],
   ['payments','/api/admin/payments',j=>Array.isArray(j)],
   ['reviews','/api/admin/reviews',j=>Array.isArray(j)],
   ['complaints','/api/admin/complaints',j=>Array.isArray(j)],
   ['live','/api/admin/live',j=>Array.isArray(j.active)&&Array.isArray(j.sos_alerts)&&Array.isArray(j.messages)&&!!j.counts],
   ['planning','/api/admin/planning',j=>Array.isArray(j.bookings)&&Array.isArray(j.workers)&&Array.isArray(j.customers)&&!!j.counts],
   ['workers-live','/api/admin/workers/live',j=>Array.isArray(j.workers)&&!!j.counts],
   ['scheduling','/api/admin/scheduling',j=>Array.isArray(j.offers)&&Array.isArray(j.skips)&&Array.isArray(j.email_outbox)&&!!j.config&&!!j.counts],
   ['payroll','/api/admin/payroll',j=>Array.isArray(j.workers)&&!!j.totals],
   ['support','/api/admin/support/tickets',j=>Array.isArray(j)||Array.isArray(j.tickets)],
   ['audit','/api/admin/audit-log',j=>Array.isArray(j)||Array.isArray(j.entries)],
 ]){r=await req(path2,{t:admin});ok('admin page data shape '+name,r.s===200&&check(r.j),JSON.stringify(r.j).slice(0,220));}

 // ---- Testa som kund/arbetare: hela flödet kund -> arbetare -> admin ----
 r=await req('/api/config'); ok('config test accounts enabled',r.j.testAccountsEnabled===true,JSON.stringify(r.j.testAccountsEnabled));
 const demoCustToken=(await req('/api/auth/login',{m:'POST',b:{identifier:'kund@demo.se',password:'kund123'}})).j.token;
 r=await req('/api/admin/test-accounts/worker/session',{m:'POST',t:demoCustToken});
 ok('non-admin cannot start test session',r.s===403,JSON.stringify(r.j).slice(0,160));
 r=await req('/api/admin/test-accounts/worker/session',{m:'POST',t:admin});
 ok('admin Testa som arbetare',r.s===200&&r.j.user?.role==='worker'&&r.j.user?.is_test_account===true&&
   r.j.impersonation?.can_return===true&&!JSON.stringify(r.j).includes('password_hash'),JSON.stringify(r.j).slice(0,240));
 let testWork={token:r.j.token,user:r.j.user};
 r=await req('/api/me/profile-completion',{t:testWork.token});
 ok('test worker profile 100%',r.j.profile_completion?.percent===100,JSON.stringify(r.j.profile_completion?.missing));
 r=await req('/api/worker/eligibility',{t:testWork.token});
 ok('test worker eligibility ready',r.j.eligibility?.ready===true&&r.j.eligibility?.can_receive_offers===true&&
   r.j.eligibility?.reasons?.length===0,JSON.stringify(r.j.eligibility));
 r=await req('/api/test-session/switch',{m:'POST',t:testWork.token,b:{role:'customer'}});
 ok('switch test worker -> test customer',r.s===200&&r.j.user?.role==='customer'&&r.j.user?.is_test_account===true);
 let testCust={token:r.j.token,user:r.j.user};
 r=await req('/api/me/profile-completion',{t:testCust.token});
 ok('test customer profile 100%',r.j.profile_completion?.percent===100,JSON.stringify(r.j.profile_completion?.missing));
 const testServices=(await req('/api/services')).j; const testSid=(Array.isArray(testServices)?testServices:testServices.services)[0].id;
 const dPlus=(n)=>new Date(Date.now()+864e5*n).toISOString().slice(0,10);
 const testBook=async(mode,date)=>{const x=await req('/api/bookings',{m:'POST',t:testCust.token,b:{
   serviceId:testSid,date,time:'10:00',hours:2,address:'Testgatan 1',postal_code:'21134',city:'Malmö',
   mode,...(mode==='manual'?{workerId:testWork.user.id}:{}),paymentMethod:'swish',
   supplies_choice:'worker',entry_mode:'home',photoConsent:true,lat:55.605,lng:13.003}});
  ok('test customer '+mode+' booking',x.s===201&&x.j.eligible_workers>=1,JSON.stringify(x.j).slice(0,240));return x.j.booking;};
 const tbManual=await testBook('manual',dPlus(2));
 const tbQuick=await testBook('auto',dPlus(4));
 r=await req('/api/test-session/switch',{m:'POST',t:testCust.token,b:{role:'worker'}});
 ok('switch test customer -> test worker',r.s===200&&r.j.user?.id===testWork.user.id);
 testWork={token:r.j.token,user:r.j.user};
 let testAvail=(await req('/api/bookings/available',{t:testWork.token})).j;
 ok('manual booking immediately in worker Lediga uppdrag',testAvail.some(b=>b.id===tbManual.id&&b.manual_request===true&&b.offer?.status==='sent'),
   JSON.stringify(testAvail.map(b=>[b.id,b.manual_request,b.offer?.status])));
 ok('quick booking immediately in worker Lediga uppdrag',testAvail.some(b=>b.id===tbQuick.id&&b.offer?.status==='sent'),
   JSON.stringify(testAvail.map(b=>[b.id,b.offer?.status])));
 let testMine=(await req('/api/bookings',{t:testWork.token})).j;
 ok('manual request in worker Mina uppdrag',testMine.some(b=>b.id===tbManual.id&&b.viewer_group==='upcoming'&&!('price' in b)),
   JSON.stringify(testMine.map(b=>[b.id,b.status,b.viewer_group])));
 r=await req('/api/worker/offers',{t:testWork.token});
 ok('worker offers include manual+quick',r.j.offers?.some(o=>o.booking_id===tbManual.id)&&r.j.offers?.some(o=>o.booking_id===tbQuick.id),
   JSON.stringify((r.j.offers||[]).map(o=>o.booking_id)));
 r=await req(`/api/bookings/${tbQuick.id}/accept`,{m:'POST',t:testWork.token,b:{}});
 ok('test worker accepts quick booking',r.s===200,JSON.stringify(r.j).slice(0,180));
 r=await req(`/api/bookings/${tbManual.id}/accept`,{m:'POST',t:testWork.token,b:{}});
 ok('test worker accepts manual booking',r.s===200,JSON.stringify(r.j).slice(0,180));
 // Full job steps on manual booking -> saldo/payslip
 const tStep=async(path2,token,body={},form=null)=>{const x=await req(path2,{m:'POST',t:token,...(form?{form}:{b:body})});
   ok('test job '+path2.split('/').slice(-2).join('/'),x.s<300,JSON.stringify(x.j).slice(0,180));return x;};
 await tStep(`/api/bookings/${tbManual.id}/on-the-way`,testWork.token,{eta_minutes:10,lat:55.606,lng:13.004});
 await tStep(`/api/bookings/${tbManual.id}/checkin`,testWork.token,{lat:55.605,lng:13.003});
 const tCard=(await req('/api/worker/id-card',{t:testWork.token})).j.id_card;
 await tStep(`/api/bookings/${tbManual.id}/verify-identity`,testCust.token,{worker_code:tCard.worker_code,one_time_code:tCard.one_time_code});
 await tStep(`/api/bookings/${tbManual.id}/photos`,testWork.token,{},fd({phase:'before',room:'kitchen'},'photo','b.png','image/png',png));
 await tStep(`/api/bookings/${tbManual.id}/job/before-photos/done`,testWork.token);
 await tStep(`/api/bookings/${tbManual.id}/start`,testWork.token);
 await tStep(`/api/bookings/${tbManual.id}/job/cleaning/done`,testWork.token);
 await tStep(`/api/bookings/${tbManual.id}/photos`,testWork.token,{},fd({phase:'after',room:'kitchen'},'photo','a.png','image/png',png));
 await tStep(`/api/bookings/${tbManual.id}/job/after-photos/done`,testWork.token);
 await tStep(`/api/bookings/${tbManual.id}/complete`,testWork.token,{confirm_ordinary_price:true});
 const tSim=new Date(Date.now()+49*3600e3).toISOString();
 r=await req('/api/admin/payments/process-due',{m:'POST',t:admin,b:{simulate_now:tSim}});
 ok('test job payment released after 48h',r.s===200&&r.j.released>=1,JSON.stringify(r.j));
 r=await req('/api/worker/income',{t:testWork.token});
 ok('test worker saldo after job',r.s===200&&r.j.estimated_net_total>0&&r.j.history?.some(h=>h.id===tbManual.id),
   JSON.stringify({net:r.j.estimated_net_total,hist:(r.j.history||[]).map(h=>h.id)}));
 const tRel=tSim.slice(0,10);
 const tPeriod=Number(tRel.slice(8,10))<=20?tRel.slice(0,7)
   :new Date(Date.UTC(+tRel.slice(0,4),+tRel.slice(5,7),1)).toISOString().slice(0,7);
 r=await req(`/api/worker/payslips/${tPeriod}`,{t:testWork.token});
 ok('test worker payslip entry',r.s===200&&r.j.payslip?.entries?.some(e=>e.booking_id===tbManual.id)&&
   r.j.payslip.totals.service_fee>0&&!forbiddenKeys(r.j.payslip,CUSTOMER_PRICE_KEYS),
   JSON.stringify(r.j.payslip).slice(0,300));
 r=await req('/api/test-session/return-to-admin',{m:'POST',t:testWork.token});
 ok('return to admin without password',r.s===200&&r.j.user?.role==='admin'&&!!r.j.token&&r.j.impersonation===null);
 r=await req('/api/test-session/switch',{m:'POST',t:r.j.token,b:{role:'worker'}});
 ok('admin token alone cannot switch test session',r.s===403,JSON.stringify(r.j).slice(0,160));
 r=await req('/api/bookings',{t:admin});
 ok('admin sees test bookings',r.j.some(b=>b.id===tbManual.id)&&r.j.some(b=>b.id===tbQuick.id));
 // Eligibility reasons are explicit, never a silent empty list
 r=await req('/api/worker/eligibility',{t:demoCustToken});
 ok('eligibility endpoint worker-only',r.s===403);
 const reg=async(role,email,phone,extra={})=>{const x=await req('/api/auth/register',{m:'POST',b:{name:role==='customer'?'E2E Kund':'E2E Arbetare',email,phone,password:'Secret123',role,accept_terms:true,activation_method:'email',...extra}});ok(role+' register',x.s===201,JSON.stringify(x.j).slice(0,200));const code=x.j.email_verification?.test_code||x.j.email_verification?.code;ok(role+' email code test',!!code);const v=await req('/api/auth/email/verify',{m:'POST',t:x.j.token,b:{code}});ok(role+' email activation',v.s===200,JSON.stringify(v.j).slice(0,160));return{token:x.j.token,user:x.j.user};};
 const cust=await reg('customer','e2e.kund@example.se','0701234501');
 const work=await reg('worker','e2e.arbetare@example.se','0701234502',{hourly_rate:350,experience_years:5,bio:'Erfaren städare med noggrann hemstädning och goda referenser.',skills:'Hemstädning, Kök, Badrum',city:'Malmö',area:'Malmö',supplies_mode:'both',supplies_fee:49});
 const bankid=async(u,dob,id)=>{let s=await req('/api/identity/bankid/start',{m:'POST',t:u.token,b:{}});let c=await req('/api/identity/bankid/complete',{m:'POST',t:u.token,b:{reference:s.j.reference,simulated:true,identity:{name:u.user.name,date_of_birth:dob,test_identity_id:id}}});ok('BankID '+u.user.role,c.s===200&&c.j.verified,JSON.stringify(c.j).slice(0,160));};
 await req('/api/me',{m:'PUT',t:cust.token,b:{address:'Testgatan 1',postal_code:'21134',city:'Malmö',swish_number:'0701234501',lat:55.605,lng:13.003}});
 await req('/api/me',{m:'PUT',t:work.token,b:{address:'Arbetargatan 2',postal_code:'21135',city:'Malmö',area:'Malmö',swish_number:'0701234502',lat:55.606,lng:13.004}});
 r=await req('/api/me/photo',{m:'POST',t:work.token,form:fd({},'photo','p.png','image/png',png)}); ok('worker photo',r.s<300,JSON.stringify(r.j).slice(0,120));
 r=await req('/api/worker/documents',{m:'POST',t:work.token,form:fd({doc_type:'cv'},'document','cv.pdf','application/pdf',Buffer.from('%PDF-1.4 test'))}); ok('worker CV',r.s<300,JSON.stringify(r.j).slice(0,120));
 await bankid(cust,'1990-05-01','e2e-customer'); await bankid(work,'1992-06-02','e2e-worker');
 for(const u of[cust,work]){r=await req('/api/me/profile-completion',{t:u.token});ok(u.user.role+' profile 100%',r.j.profile_completion?.percent===100,JSON.stringify(r.j.profile_completion?.missing));}
 r=await req(`/api/admin/users/${work.user.id}/status`,{m:'PUT',t:admin,b:{status:'approved'}}); ok('admin approve worker',r.s===200,JSON.stringify(r.j).slice(0,160));
 r=await req(`/api/admin/users/${work.user.id}/detail`,{t:admin}); ok('admin worker detail no password',r.s===200&&r.j.user?.id===work.user.id&&!JSON.stringify(r.j).includes('password_hash')); ok('detail Dclean-ID/docs',!!(r.j.user.worker_code||r.j.user.dclean_id)&&r.j.documents?.length>0);
 const services=(await req('/api/services')).j; const sid=(Array.isArray(services)?services:services.services)[0].id;
 const future=new Date(Date.now()+864e5*3).toISOString().slice(0,10), future2=new Date(Date.now()+864e5*5).toISOString().slice(0,10);
 const book=async(date)=>{const x=await req('/api/bookings',{m:'POST',t:cust.token,b:{serviceId:sid,date,time:'10:00',hours:2,address:'Testgatan 1',postal_code:'21134',city:'Malmö',mode:'manual',workerId:work.user.id,paymentMethod:'swish',supplies_choice:'worker',entry_mode:'home',photoConsent:true,lat:55.605,lng:13.003}});ok('booking created '+date,x.s===201,JSON.stringify(x.j).slice(0,220));return x.j.booking;};
 const runJob=async(b,early=false)=>{let x=await req(`/api/bookings/${b.id}/accept`,{m:'POST',t:work.token,b:{}});ok('worker accept #'+b.id,x.s===200,JSON.stringify(x.j).slice(0,160));
  const stepIs=async(n,label)=>{const l=await req(`/api/bookings/${b.id}/live`,{t:work.token});ok(label+' step '+n,l.j.booking?.job_flow?.current_step===n&&l.j.booking.job_flow.steps[n-1].state==='current'&&(n===1||l.j.booking.job_flow.steps[n-2].state==='done')&&(n===8||l.j.booking.job_flow.steps[n].state==='locked'),JSON.stringify(l.j.booking?.job_flow));return l.j.booking;};
  await stepIs(1,'accepted');
  x=await req(`/api/bookings/${b.id}/chat`,{m:'POST',t:cust.token,form:fd({message:'Hej, välkommen!'})});ok('chat text',x.s===201);
  x=await req(`/api/bookings/${b.id}/chat`,{m:'POST',t:work.token,form:fd({message:'Tack, se bild'},'image','c.png','image/png',png)});ok('chat image',x.s===201&&x.j.message?.has_image);
  x=await req(`/api/bookings/${b.id}/chat/call`,{m:'POST',t:cust.token,b:{mode:'test'}});ok('call start/log',x.s===201&&x.j.call?.id);const cid=x.j.call.id;
  x=await req(`/api/bookings/${b.id}/chat/call/${cid}/answer`,{m:'POST',t:work.token,b:{}});ok('call answer',x.s===200&&x.j.call.status==='answered');
  x=await req(`/api/bookings/${b.id}/chat/call/${cid}/end`,{m:'POST',t:cust.token,b:{}});ok('call end',x.s===200&&x.j.call.status==='ended');
  x=await req(`/api/bookings/${b.id}/on-the-way`,{m:'POST',t:work.token,b:{eta_minutes:15,lat:55.606,lng:13.004}});ok('on way',x.s===200,JSON.stringify(x.j).slice(0,140)); await stepIs(2,'on way');
  x=await req(`/api/bookings/${b.id}/checkin`,{m:'POST',t:work.token,b:{lat:55.605,lng:13.003}});ok('checkin',x.s===200,JSON.stringify(x.j).slice(0,140)); await stepIs(3,'arrived/entry');
  const card=(await req('/api/worker/id-card',{t:work.token})).j.id_card;
  ok('id card back fields',!!(card.level?.name&&card.member_since&&card.validity&&'experience_years' in card&&'languages' in card&&'area' in card&&card.account_activated),JSON.stringify(card).slice(0,200));
  x=await req(`/api/bookings/${b.id}/verify-identity`,{m:'POST',t:cust.token,b:{worker_code:card.worker_code,one_time_code:card.one_time_code}});ok('door ID verify',x.s===200,JSON.stringify(x.j).slice(0,160)); await stepIs(4,'before photos');
  x=await req(`/api/bookings/${b.id}/start`,{m:'POST',t:work.token,b:{}});ok('start blocked before photo step',x.s===409&&x.j.code==='BEFORE_PHOTOS_STEP_REQUIRED',JSON.stringify(x.j).slice(0,180));
  x=await req(`/api/bookings/${b.id}/photos`,{m:'POST',t:work.token,form:fd({phase:'before',room:'kitchen',caption:'Före'},'photo','before.png','image/png',png)});ok('before photo upload',x.s<300,JSON.stringify(x.j).slice(0,160));
  x=await req(`/api/bookings/${b.id}/job/before-photos/done`,{m:'POST',t:work.token,b:{}});ok('before photos done',x.s===200&&x.j.booking?.job_flow?.before_photos?.count===1,JSON.stringify(x.j).slice(0,180));
  x=await req(`/api/bookings/${b.id}/start`,{m:'POST',t:work.token,b:{}});ok('start job',x.s===200,JSON.stringify(x.j).slice(0,140)); await stepIs(5,'cleaning');
  x=await req(`/api/bookings/${b.id}/complete`,{m:'POST',t:work.token,b:{}});ok('complete blocked during cleaning',x.s===409&&x.j.code==='CLEANING_DONE_STEP_REQUIRED',JSON.stringify(x.j).slice(0,180));
  x=await req(`/api/bookings/${b.id}/job/cleaning/done`,{m:'POST',t:work.token,b:{}});ok('cleaning done anytime',x.s===200&&x.j.booking?.job_flow?.current_step===6,JSON.stringify(x.j).slice(0,200)); await stepIs(6,'after photos');
  x=await req(`/api/bookings/${b.id}/photos`,{m:'POST',t:work.token,form:fd({phase:'after',room:'kitchen',caption:'Efter'},'photo','after.png','image/png',png)});ok('after photo upload',x.s<300,JSON.stringify(x.j).slice(0,160));
  x=await req(`/api/bookings/${b.id}/job/after-photos/done`,{m:'POST',t:work.token,b:{}});ok('after photos done',x.s===200&&x.j.booking?.job_flow?.current_step===7,JSON.stringify(x.j).slice(0,200));
  const finishBooking=await stepIs(7,'finish');
  ok('early finish preview',!!finishBooking.job_flow.early_finish&&finishBooking.job_flow.early_finish.worker_amount<b.worker_amount&&!('new_price' in finishBooking.job_flow.early_finish)&&!('current_price' in finishBooking.job_flow.early_finish)&&finishBooking.job_flow.early_finish.billed_minutes===60,JSON.stringify(finishBooking.job_flow.early_finish));
  if(early){
   x=await req(`/api/bookings/${b.id}/complete`,{m:'POST',t:work.token,b:{}});ok('ordinary complete needs explicit confirm',x.s===409&&x.j.code==='EARLY_FINISH_CONFIRMATION_REQUIRED',JSON.stringify(x.j).slice(0,200));
   x=await req(`/api/bookings/${b.id}/time-requests`,{m:'POST',t:work.token,b:{type:'early_finish'}});ok('early finish request',x.s<300&&x.j.time_request?.type==='early_finish',JSON.stringify(x.j).slice(0,220));const trid=x.j.time_request.id;
   x=await req(`/api/bookings/${b.id}/time-requests/${trid}/approve`,{m:'POST',t:cust.token,b:{}});ok('customer confirms early price',x.s===200,JSON.stringify(x.j).slice(0,220));
   const done=await stepIs(8,'summary');
   const custDone=(await req(`/api/bookings/${b.id}/live`,{t:cust.token})).j.booking;
   ok('early price applied customer sees price worker does not',done.status==='completed'&&!('price' in done)&&custDone.price<b.price&&done.payment_status==='awaiting_confirmation',JSON.stringify({customerPrice:custDone.price,before:b.price,status:done.status}));
  }else{
   x=await req(`/api/bookings/${b.id}/complete`,{m:'POST',t:work.token,b:{confirm_ordinary_price:true}});ok('complete job ordinary confirmed',x.s===200,JSON.stringify(x.j).slice(0,180)); await stepIs(8,'summary');
  }};
 const b1=await book(future);
 ok('customer booking shows total incl service fee',b1.price>0&&b1.commission_amount>0,JSON.stringify({price:b1.price,fee:b1.commission_amount}));
 let workerAvail=(await req('/api/bookings/available',{t:work.token})).j.find(x=>x.id===b1.id);
 ok('worker offer booking hides customer price',!!workerAvail&&
   !forbiddenKeys(workerAvail,[...CUSTOMER_PRICE_KEYS,'price','base_price','labor_price','commission_amount','commission_pct','supplies_fee','discount_amount','hourly_rate_snapshot'])&&
   workerAvail.pay_breakdown.worker_total_gross===b1.worker_amount&&
   workerAvail.pay_breakdown.service_fee_deducted===true&&!('service_fee' in workerAvail.pay_breakdown)&&
   workerAvail.pay_breakdown.estimated_net===workerAvail.pay_breakdown.worker_total_gross-workerAvail.pay_breakdown.estimated_tax,
   JSON.stringify(workerAvail).slice(0,360));
 let adminLive=(await req(`/api/bookings/${b1.id}/live`,{t:admin})).j.booking;
 ok('admin booking sees customer price',adminLive.price===b1.price&&adminLive.commission_amount===b1.commission_amount);
 await runJob(b1);
 let live1=(await req(`/api/bookings/${b1.id}/live`,{t:work.token})).j.booking;
 ok('auto payment no confirmation required',live1.payment_auto?.confirmation_required===false&&live1.payment_auto?.auto_payout_date&&live1.payment_status==='awaiting_confirmation',JSON.stringify(live1.payment_auto));
 let notifs=(await req('/api/notifications',{t:cust.token})).j; const nlist=Array.isArray(notifs)?notifs:(notifs.notifications||[]);
 ok('quiet completion notification',nlist.some(n=>String(n.body||'').includes('Du behöver inte göra något. Reklamera inom 48h')),JSON.stringify(nlist.slice(0,3)).slice(0,240));
 r=await req(`/api/bookings/${b1.id}/tip`,{m:'POST',t:cust.token,b:{amount:50}});ok('tip only after feedback',r.s===409,JSON.stringify(r.j).slice(0,160));
 r=await req(`/api/bookings/${b1.id}/review`,{m:'POST',t:cust.token,b:{stars:5,text:'Mycket bra städning!'}});ok('optional feedback 5 stars',r.s<300,JSON.stringify(r.j).slice(0,160));
 r=await req(`/api/bookings/${b1.id}/tip`,{m:'POST',t:cust.token,b:{amount:50}});ok('optional tip after feedback',r.s<300,JSON.stringify(r.j).slice(0,160));
 const sim49=new Date(Date.now()+49*3600e3).toISOString();
 r=await req('/api/admin/payments/process-due',{m:'POST',t:admin,b:{simulate_now:sim49}});ok('auto release after 48h no confirm',r.s===200&&r.j.released>=1,JSON.stringify(r.j));
 live1=(await req(`/api/bookings/${b1.id}/live`,{t:work.token})).j.booking;
 ok('payment released automatically',live1.payment_status==='released',JSON.stringify({s:live1.payment_status,auto:live1.payment_auto}));
 // Monthly salary 27th: cutoff 20th, weekend/bank-holiday adjustment
 let cal=await req('/api/payroll/calendar?date=2026-12-20',{t:admin});
 ok('payroll cutoff 20th same month',cal.j.period==='2026-12'&&cal.j.cutoff_date==='2026-12-20',JSON.stringify(cal.j));
 ok('payroll 27th weekend+holiday -> previous weekday',cal.j.pay_date==='2026-12-23'&&cal.j.pay_date_adjusted===true,JSON.stringify(cal.j));
 cal=await req('/api/payroll/calendar?date=2026-12-21',{t:admin});
 ok('payroll after cutoff next month',cal.j.period==='2027-01'&&cal.j.pay_date==='2027-01-27',JSON.stringify(cal.j));
 cal=await req('/api/payroll/calendar?period=2026-09',{t:admin});
 ok('payroll Sunday 27th -> Friday 25th',cal.j.pay_date==='2026-09-25',JSON.stringify(cal.j));
 const releaseDate=sim49.slice(0,10);
 const payPeriod=Number(releaseDate.slice(8,10))<=20?releaseDate.slice(0,7)
   :new Date(Date.UTC(+releaseDate.slice(0,4),+releaseDate.slice(5,7),1)).toISOString().slice(0,7);
 cal=await req('/api/payroll/calendar?period='+payPeriod,{t:admin});
 const payDate=cal.j.pay_date;
 r=await req(`/api/admin/payouts/${b1.id}/pay`,{m:'POST',t:admin,b:{}});
 ok('no single payout before payday 27th',payDate>new Date().toISOString().slice(0,10)
   ?r.s===409&&r.j.code==='PAYROLL_NOT_DUE'&&r.j.pay_date===payDate:r.s===200,JSON.stringify(r.j).slice(0,200));
 r=await req('/api/worker/payroll?tax_pct=32',{t:work.token});
 ok('worker payroll summary next payday',r.s===200&&r.j.next_payday&&r.j.cutoff_day===20&&
   r.j.current_totals&&r.j.next_totals&&Array.isArray(r.j.payslips),JSON.stringify(r.j).slice(0,300));
 r=await req(`/api/worker/payslips/${payPeriod}?tax_pct=32`,{t:work.token});
 const slip1=r.j.payslip, se1=slip1?.entries?.find(e=>e.booking_id===b1.id);
 ok('payslip entry only net + monthly service fee total',r.s===200&&!!se1&&
   slip1.totals.service_fee>0&&slip1.totals.service_fee_deducted===true&&
   !forbiddenKeys(slip1,CUSTOMER_PRICE_KEYS)&&!('customer_paid' in slip1)&&
   Object.keys(se1.breakdown).join(',')==='estimated_net'&&se1.breakdown.estimated_net>0&&
   !('tip_amount' in se1)&&se1.pay_date===payDate,JSON.stringify(slip1).slice(0,400));
 ok('payslip tax 32 deducted',slip1.estimated_tax_pct===32&&slip1.tax_is_estimate===false&&slip1.tax_deducted===true&&
   slip1.totals.estimated_net===slip1.totals.worker_total_gross-slip1.totals.estimated_tax);
 r=await req(`/api/admin/payroll?period=${payPeriod}`,{t:admin});
 const adminWorker=r.j.workers?.find(w=>w.worker_id===work.user.id);
 ok('admin payroll month totals',r.s===200&&r.j.pay_date===payDate&&!!adminWorker&&
   r.j.totals.worker_total_gross>=adminWorker.totals.worker_total_gross&&r.j.totals.sums_match,
   JSON.stringify(r.j.totals));
 const dayBeforePay=new Date(payDate+'T12:00:00Z');dayBeforePay.setUTCDate(dayBeforePay.getUTCDate()-1);
 r=await req(`/api/admin/payroll/${payPeriod}/workers/${work.user.id}/mark-paid`,
   {m:'POST',t:admin,b:{simulate_now:dayBeforePay.toISOString()}});
 ok('mark paid before payday blocked',r.s===409&&r.j.code==='PAYROLL_NOT_DUE',JSON.stringify(r.j).slice(0,200));
 r=await req('/api/admin/payroll/process-due',{m:'POST',t:admin,
   b:{simulate_now:payDate+'T12:00:00.000Z'}});
 ok('payroll process due on payday',r.s===200&&r.j.paid_total>=slip1.totals.worker_total_gross&&
   r.j.paid.some(p=>p.worker_id===work.user.id&&p.period===payPeriod),JSON.stringify(r.j).slice(0,300));
 r=await req(`/api/worker/payslips/${payPeriod}?tax_pct=32`,{t:work.token});
 ok('payslip paid after payroll run',r.j.payslip.status==='paid'&&
   r.j.payslip.entries.find(e=>e.booking_id===b1.id)?.status==='paid',JSON.stringify(r.j.payslip).slice(0,240));
 r=await req(`/api/worker/schedule?view=day&date=${future}`,{t:work.token});
 ok('completed hours + released fee in balance summary',
   r.j.booked_hours_summary?.day.completed_jobs===1&&
   r.j.booked_hours_summary.day.completed_hours===2&&
   r.j.booked_hours_summary.day.balance_fee===slip1.totals.worker_total_gross&&
   r.j.booked_hours_summary.day.pending_release_fee===0,
   JSON.stringify(r.j.booked_hours_summary?.day));
 r=await req(`/api/admin/payroll/${payPeriod}/export.csv`,{t:admin});
 ok('payroll CSV export',r.s===200&&String(r.j.raw||'').includes('Löneperiod')&&
   String(r.j.raw||'').includes('E2E Arbetare')&&String(r.j.raw||'').includes('TOTALT'),
   String(r.j.raw||'').slice(0,200));
 notifs=(await req('/api/notifications',{t:work.token})).j;
 const payNotifs=Array.isArray(notifs)?notifs:(notifs.notifications||[]);
 ok('payslip ready + salary paid notifications',
   payNotifs.some(n=>/Lönespecifikation klar/.test(n.title||''))&&
   payNotifs.some(n=>/Lön utbetald/.test(n.title||'')),JSON.stringify(payNotifs.slice(0,4)).slice(0,300));
 r=await req('/api/admin/scheduling',{t:admin});
 ok('payslip ready email monthly fee no customer total',r.j.email_outbox?.some(m=>m.kind==='payslip_ready'&&
   /Serviceavgift för månaden \(redan dragen\): \d+ kr/.test(m.body)&&/skatt \(32 %\)/i.test(m.body)&&
   !/kunder betalade|kunden betalar/i.test(m.body)),
   JSON.stringify((r.j.email_outbox||[]).filter(m=>m.kind==='payslip_ready')).slice(0,300));

 // Visibility ranking + income breakdown
 for(const sort of['recommended','cheapest','best_rated','nearest']){
  const list=(await req(`/api/workers?sort=${sort}&postal=21134`)).j;
  ok('catalog sort '+sort,Array.isArray(list)&&list.length>0&&list.every(w=>w.visibility&&typeof w.visibility_score==='number'));
  if(sort==='recommended')ok('recommended score descending',list.every((w,i)=>i===0||list[i-1].visibility_score>=w.visibility_score));
  if(sort==='cheapest')ok('cheapest price ascending',list.every((w,i)=>i===0||list[i-1].hourly_rate<=w.hourly_rate));
  if(sort==='best_rated')ok('best rated bayesian descending',list.every((w,i)=>i===0||list[i-1].visibility.bayesian_rating>=w.visibility.bayesian_rating));
  if(sort==='nearest')ok('nearest distance ascending',list.every((w,i)=>i===0||(list[i-1].distance_km??9999)<=(w.distance_km??9999)));
 }
 r=await req('/api/worker/visibility',{t:work.token});
 const vis=r.j.visibility; ok('worker visibility explained',r.s===200&&vis.score>0&&vis.is_new===true&&
  ['rating','reviews','completed','reliability','response','level','distance','availability','new_worker']
  .every(k=>vis.factors.some(f=>f.key===k)),JSON.stringify(vis).slice(0,240));
 ok('new worker boost present',vis.factors.find(f=>f.key==='new_worker').points>0);
 r=await req('/api/worker/income?tax_pct=32',{t:work.token});
 const inc=r.j, h1=inc.history?.find(h=>h.id===b1.id), bd=h1?.breakdown;
 ok('income history hides customer price',!!bd&&!forbiddenKeys(inc.history,CUSTOMER_PRICE_KEYS)&&
  !forbiddenKeys(inc.upcoming_jobs,CUSTOMER_PRICE_KEYS)&&
  inc.history.every(h=>!('price' in h)&&!('commission_amount' in h)&&!('service_fee' in h.breakdown))&&
  inc.monthly_summary.every(m=>!('customer_paid' in m)&&!('service_fee' in m))&&
  bd.service_fee_deducted===true,JSON.stringify(bd));
 ok('income worker gross/tax/net clear',bd.worker_total_gross===bd.worker_gross+50&&
  bd.estimated_tax===Math.round(bd.worker_total_gross*0.32)&&bd.estimated_net===bd.worker_total_gross-bd.estimated_tax&&
  bd.tax_is_estimate===false&&bd.tax_deducted===true,JSON.stringify(bd));
 ok('income totals/monthly',inc.total_paid_out>=bd.worker_total_gross&&inc.monthly_summary?.length>0&&
  inc.monthly_summary.reduce((a,m)=>a+m.worker_total_gross,0)===inc.history.reduce((a,h)=>a+h.breakdown.worker_total_gross,0)&&
  inc.estimated_tax_pct===32&&inc.visibility?.score>0,JSON.stringify(inc.monthly_summary).slice(0,240));
 r=await req('/api/worker/income?tax_pct=25',{t:work.token});
 ok('tax fixed 32 despite query',r.j.estimated_tax_pct===32&&r.j.history.find(h=>h.id===b1.id).breakdown.estimated_tax_pct===32);
 r=await req(`/api/admin/users/${work.user.id}/detail`,{t:admin});
 ok('admin visibility + full earnings',r.s===200&&r.j.visibility?.factors?.length>=9&&r.j.earnings?.monthly_summary?.length>0&&
  r.j.earnings.history.some(h=>h.breakdown.customer_paid>0&&h.breakdown.service_fee>0));
 const b2=await book(future2); await runJob(b2);
 r=await req(`/api/bookings/${b2.id}/complaint`,{m:'POST',t:cust.token,form:fd({description:'Badrummet var inte ordentligt städat.'},'photo','k.png','image/png',png)});ok('complaint',r.s<300,JSON.stringify(r.j).slice(0,200));
 r=await req('/api/admin/payments/process-due',{m:'POST',t:admin,b:{simulate_now:new Date(Date.now()+49*3600e3).toISOString()}});
 let live2=(await req(`/api/bookings/${b2.id}/live`,{t:work.token})).j.booking;
 ok('complaint freezes auto release',r.s===200&&live2.payment_status==='disputed',JSON.stringify({released:r.j.released,status:live2.payment_status}));
 const comps=(await req('/api/admin/complaints',{t:admin})).j; const comp=(Array.isArray(comps)?comps:comps.complaints).find(c=>c.booking_id===b2.id);ok('admin sees complaint',!!comp);
 r=await req(`/api/admin/complaints/${comp.id}/refund-preview?refund_pct=40`,{t:admin});const sp=r.j.split||r.j;ok('refund preview split sums',r.s===200&&sp.refund_amount+sp.worker_amount+sp.platform_amount===sp.total_price,JSON.stringify(sp));ok('platform keeps full service fee',sp.platform_amount===b2.commission_amount&&sp.worker_share_amount===b2.worker_amount,JSON.stringify(sp));ok('refund % of worker share',sp.refund_amount===Math.round(b2.worker_amount*0.4)&&sp.worker_amount===b2.worker_amount-sp.refund_amount,JSON.stringify(sp));
 r=await req(`/api/admin/complaints/${comp.id}/decide`,{m:'POST',t:admin,b:{refund_pct:40,note:'Delvis återbetalning'}});ok('complaint refund 40%',r.s===200&&r.j.refund_amount===sp.refund_amount&&r.j.platform_commission_amount===b2.commission_amount,JSON.stringify(r.j).slice(0,220));
 let workerComps=(await req(`/api/bookings/${b2.id}/complaints`,{t:work.token})).j;
 ok('worker complaint view hides customer/refund/fee amounts',workerComps.length>0&&
   !forbiddenKeys(workerComps,['refund_pct','refund_amount','work_refund_amount','material_refund_amount','platform_commission_amount','material_to_worker_amount']),
   JSON.stringify(workerComps).slice(0,300));
 notifs=(await req('/api/notifications',{t:work.token})).j;
 const compNotifs=Array.isArray(notifs)?notifs:(notifs.notifications||[]);
 ok('worker notifications hide customer price',compNotifs.every(n=>!/kunden betalar|kunder betalade/i.test(n.body||'')&&
   !/serviceavgift[^.]*\d+ kr/i.test(n.body||'')),JSON.stringify(compNotifs.slice(0,5)).slice(0,400));
 const future3=new Date(Date.now()+864e5*7).toISOString().slice(0,10);
 const b3=await book(future3); await runJob(b3,true);
 r=await req(`/api/bookings/${b3.id}/confirm-satisfaction`,{m:'POST',t:cust.token,b:{}});ok('optional Allt bra early release',r.s===200,JSON.stringify(r.j).slice(0,160));
 // admin help + forgot
 r=await req(`/api/admin/users/${cust.user.id}/temporary-password`,{m:'POST',t:admin,b:{}});ok('admin temp password once',r.s===201&&!!r.j.temporary_password);const temp=r.j.temporary_password;
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'e2e.kund@example.se',password:temp}});ok('temp login must change',r.s===200&&r.j.must_change_password===true);
 r=await req('/api/auth/change-password',{m:'POST',t:r.j.token,b:{current_password:temp,new_password:'NewSecret123'}});ok('force change password',r.s===200);
 r=await req(`/api/admin/users/${cust.user.id}`,{m:'PUT',t:admin,b:{email:'e2e.kund2@example.se',phone:'0701234503'}});ok('admin change email/phone',r.s===200,JSON.stringify(r.j).slice(0,160));
 r=await req('/api/auth/forgot-password',{m:'POST',b:{email:'e2e.kund2@example.se'}});const code=r.j.password_reset?.test_code;ok('forgot code',!!code,JSON.stringify(r.j).slice(0,160));
 const custTokenBeforeReset=cust.token;
 r=await req('/api/auth/reset-password',{m:'POST',b:{email:'e2e.kund2@example.se',code,new_password:'ResetSecret123'}});ok('reset password',r.s===200&&!!r.j.token);cust.token=r.j.token;
 r=await req('/api/me',{t:custTokenBeforeReset});ok('old session invalidated by password reset',r.s===401&&r.j.code==='SESSION_EXPIRED',JSON.stringify(r.j).slice(0,160));
 r=await req('/api/admin/audit-log?limit=100',{t:admin});ok('audit log',r.s===200&&r.j.entries?.length>3);
 // AI assistant + escalation both roles
 for(const u of[cust,work]){r=await req('/api/support/assistant',{m:'POST',t:u.token,b:{message:'Hur reklamerar jag och får pengar tillbaka?'}});ok('AI answer '+u.user.role,r.s<300&&!!r.j.answer);}
 r=await req('/api/support/assistant',{m:'POST',t:cust.token,b:{message:'Jag vill prata med en människa',escalate:true}});ok('AI escalate ticket',r.s<300&&!!r.j.ticket,JSON.stringify(r.j).slice(0,200));
 const tid=r.j.ticket.id; r=await req(`/api/admin/support/tickets/${tid}/reply`,{m:'POST',t:admin,b:{message:'Hej, admin hjälper dig här.'}});ok('admin support reply',r.s<300);
 // admin logout: client clears token; verify no server session dependency + relogin
 r=await req('/api/me',{t:admin});ok('admin session before logout',r.s===200);
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'Admin2026',password:'AdminPass123'}});ok('admin relogin after logout',r.s===200);

 // ---- Scheduling: buffer, skip windows, quick offers, schedule ----
 const pad2=n=>String(n).padStart(2,'0');
 const sthlmPartsOf=d=>{const parts={};new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).forEach(x=>parts[x.type]=x.value);
  return{date:`${parts.year}-${parts.month}-${parts.day}`,time:`${parts.hour}:${parts.minute}`};};
 const dk=off=>{const base=sthlmPartsOf(new Date()).date;const d=new Date(base+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+off);return d.toISOString().slice(0,10);};
 const dtParts=d=>sthlmPartsOf(d);
 r=await req('/api/config'); ok('config scheduling buffer 30',r.j.scheduling?.travel_buffer_minutes===30&&r.j.scheduling?.quick_offer_radius_km===25,JSON.stringify(r.j.scheduling));
 const mkWorker=async(email,phone,lat,lng,idtag)=>{
   const w=await reg('worker',email,phone,{hourly_rate:320,experience_years:3,bio:'Noggrann städare med erfarenhet av hemstädning och goda referenser.',skills:'Hemstädning, Kök',city:'Malmö',area:'Malmö',supplies_mode:'both',supplies_fee:0});
   await req('/api/me',{m:'PUT',t:w.token,b:{address:'Arbetargatan 9',postal_code:'21135',city:'Malmö',area:'Malmö',swish_number:phone,lat,lng}});
   await req('/api/me/photo',{m:'POST',t:w.token,form:fd({},'photo','p.png','image/png',png)});
   await req('/api/worker/documents',{m:'POST',t:w.token,form:fd({doc_type:'cv'},'document','cv.pdf','application/pdf',Buffer.from('%PDF-1.4 test'))});
   await bankid(w,'1993-03-03',idtag);
   const a=await req(`/api/admin/users/${w.user.id}/status`,{m:'PUT',t:admin,b:{status:'approved'}});
   ok('approve '+idtag,a.s===200,JSON.stringify(a.j).slice(0,140));
   return w;
 };
 const work2=await mkWorker('e2e.arbetare2@example.se','0701234512',55.607,13.005,'e2e-worker-2');
 const work3=await mkWorker('e2e.arbetare3@example.se','0701234513',55.608,13.006,'e2e-worker-3');
 const workFar=await mkWorker('e2e.arbetare.far@example.se','0701234514',59.329,18.069,'e2e-worker-far');
 const bk=async(over)=>req('/api/bookings',{m:'POST',t:cust.token,b:{serviceId:sid,hours:2,address:'Testgatan 1',postal_code:'21134',city:'Malmö',paymentMethod:'swish',supplies_choice:'worker',entry_mode:'home',photoConsent:true,lat:55.605,lng:13.003,...over}});
 // ---- Date order Europe/Stockholm: no past date/time anywhere ----
 const sthlm=(()=>{const parts={};new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).forEach(x=>parts[x.type]=x.value);
  return{date:`${parts.year}-${parts.month}-${parts.day}`,minutes:Number(parts.hour)*60+Number(parts.minute)};})();
 const minsToTime=m=>`${pad2(Math.floor(m/60))}:${pad2(m%60)}`;
 const yesterday=(()=>{const d=new Date(sthlm.date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10);})();
 let x=await bk({date:yesterday,time:'10:00',hours:1,mode:'auto'});
 ok('past date booking rejected',x.s===400&&x.j.code==='PAST_DATE_TIME'&&x.j.today===sthlm.date,JSON.stringify(x.j).slice(0,200));
 x=await bk({date:yesterday,time:'10:00',hours:1,mode:'manual',workerId:work.user.id});
 ok('past date manual booking rejected',x.s===400&&x.j.code==='PAST_DATE_TIME',JSON.stringify(x.j).slice(0,200));
 if(sthlm.minutes>0){
  const pastTime=minsToTime(Math.max(0,sthlm.minutes-60));
  x=await bk({date:sthlm.date,time:pastTime,hours:1,mode:'auto'});
  ok('today past time rejected',x.s===400&&x.j.code==='PAST_DATE_TIME',JSON.stringify(x.j).slice(0,200));
  x=await req('/api/recurring-bookings',{m:'POST',t:cust.token,b:{workerId:work.user.id,serviceId:sid,startDate:sthlm.date,time:pastTime,hours:1,intervalWeeks:1,address:'Testgatan 1',postal_code:'21134',city:'Malmö',supplies_choice:'worker',entry_mode:'home'}});
  ok('recurring today past time rejected',x.s===400&&x.j.code==='PAST_DATE_TIME',JSON.stringify(x.j).slice(0,200));
 }
 x=await req('/api/recurring-bookings',{m:'POST',t:cust.token,b:{workerId:work.user.id,serviceId:sid,startDate:yesterday,time:'10:00',hours:1,intervalWeeks:1,address:'Testgatan 1',postal_code:'21134',city:'Malmö',supplies_choice:'worker',entry_mode:'home'}});
 ok('recurring past start rejected',x.s===400&&x.j.code==='PAST_DATE_TIME',JSON.stringify(x.j).slice(0,200));
 const futureTodayMins=Math.min(23*60+30,sthlm.minutes+90);
 if(futureTodayMins>sthlm.minutes){
  x=await bk({date:sthlm.date,time:minsToTime(futureTodayMins),hours:1,mode:'auto'});
  ok('today future time accepted',x.s===201&&x.j.booking?.date===sthlm.date,JSON.stringify(x.j).slice(0,220));
  const cancelToday=await req(`/api/bookings/${x.j.booking.id}/cancel`,{m:'POST',t:cust.token,b:{}});
  ok('today future booking cancellable for grouping',cancelToday.s===200,JSON.stringify(cancelToday.j).slice(0,160));
 }
 x=await req(`/api/bookings/${b1.id}/rebook`,{m:'POST',t:cust.token,b:{date:yesterday}});
 ok('rebook past date rejected',x.s===400&&x.j.code==='PAST_DATE_TIME',JSON.stringify(x.j).slice(0,200));
 x=await req('/api/worker/calendar',{m:'PUT',t:work.token,b:{exceptions:[{date:yesterday,status:'blocked'}]}});
 ok('calendar override past date rejected',x.s===400&&x.j.code==='PAST_DATE_TIME',JSON.stringify(x.j).slice(0,200));
 if(sthlm.minutes>30){
  x=await req('/api/worker/calendar',{m:'PUT',t:work.token,b:{exceptions:[{date:sthlm.date,status:'available',start_time:'00:00',end_time:minsToTime(sthlm.minutes-30)}]}});
  ok('calendar override today past end rejected',x.s===400&&x.j.code==='PAST_DATE_TIME',JSON.stringify(x.j).slice(0,200));
 }
 r=await req(`/api/workers/${work.user.id}/availability?date=${yesterday}&time=10:00&hours=1`);
 ok('availability past slot unavailable',r.s===200&&r.j.requested?.available===false&&r.j.requested?.reason==='past',
   JSON.stringify(r.j.requested).slice(0,220));
 const schedDay=dk(10);
 x=await bk({date:schedDay,time:'09:00',hours:2,mode:'manual',workerId:work.user.id});
 ok('sched job 09-11 created',x.s===201,JSON.stringify(x.j).slice(0,200)); const sj1=x.j.booking;
 x=await req(`/api/bookings/${sj1.id}/accept`,{m:'POST',t:work.token,b:{}});
 ok('sched job 09-11 accepted',x.s===200,JSON.stringify(x.j).slice(0,160));
 const expectBlocked=async(label,resp,token,code,nextAvail)=>{
   let resp2=resp;
   if(resp.s===201) resp2=await req(`/api/bookings/${resp.j.booking.id}/accept`,{m:'POST',t:token,b:{}});
   ok(label,resp2.s===409&&resp2.j.availability?.reason===code&&
     (!nextAvail||resp2.j.availability?.next_available?.time===nextAvail||resp2.j.next_available?.time===nextAvail),
     JSON.stringify(resp2.j).slice(0,260));
   return resp2;
 };
 x=await bk({date:schedDay,time:'10:00',hours:1,mode:'manual',workerId:work.user.id});
 await expectBlocked('overlap blocked',x,work.token,'booked_overlap');
 x=await bk({date:schedDay,time:'11:00',hours:1,mode:'manual',workerId:work.user.id});
 ok('tight 11:00 manual created (not hard-blocked)',x.s===201,JSON.stringify(x.j).slice(0,220)); const sj2=x.j.booking;
 x=await req(`/api/bookings/${sj2.id}/accept`,{m:'POST',t:work.token,b:{}});
 ok('tight accept requires travel card confirmation',x.s===409&&x.j.code==='TRAVEL_CONFIRMATION_REQUIRED'&&
   /Jag hinner – acceptera/.test(x.j.error||'')&&/För tight – skicka vidare/.test(x.j.error||'')&&x.j.travel_plan?.tight===true&&
   JSON.stringify(x.j.travel_plan).includes('Testgatan 1'),JSON.stringify(x.j).slice(0,360));
 x=await req(`/api/bookings/${sj2.id}/accept`,{m:'POST',t:work.token,b:{travel_confirmed:true}});
 ok('Ja jag hinner accepts tight job (fill day)',x.s===200,JSON.stringify(x.j).slice(0,180));
 x=await bk({date:schedDay,time:'13:00',hours:1,mode:'manual',workerId:work.user.id});
 ok('13:00 after gap created',x.s===201,JSON.stringify(x.j).slice(0,200)); const sj3=x.j.booking;
 x=await req(`/api/bookings/${sj3.id}/accept`,{m:'POST',t:work.token,b:{}});
 ok('13:00 accepted',x.s===200,JSON.stringify(x.j).slice(0,160));
 // admin assign respects buffer
 x=await bk({date:schedDay,time:'11:00',hours:1,mode:'auto'});
 ok('quick pending for admin-assign test',x.s===201,JSON.stringify(x.j).slice(0,200)); const adminAssignB=x.j.booking;
 x=await req(`/api/admin/bookings/${adminAssignB.id}/assign`,{m:'POST',t:admin,b:{worker_id:work.user.id}});
 ok('admin assign blocked by overlap',x.s===409&&x.j.availability?.reason==='booked_overlap',JSON.stringify(x.j).slice(0,240));
 // schedule views
 r=await req(`/api/worker/schedule?view=day&date=${schedDay}`,{t:work.token});
 const dayView=r.j.days?.find(d=>d.date===schedDay);
 ok('schedule day jobs/gaps/earnings',r.s===200&&dayView?.job_count===3&&
   dayView.earnings===sj1.worker_amount+sj2.worker_amount+sj3.worker_amount&&
   dayView.jobs[0].exact_address.includes('Testgatan 1')&&dayView.jobs[0].travel_plan&&dayView.gaps.some(g=>g.start==='14:00'),
   JSON.stringify(dayView).slice(0,320));
 r=await req(`/api/worker/schedule?view=week&date=${schedDay}`,{t:work.token});
 ok('schedule week',r.s===200&&r.j.days.length===7&&r.j.totals.job_count>=3&&r.j.totals.earnings>=dayView.earnings,JSON.stringify(r.j.totals));
 r=await req(`/api/worker/schedule?view=month&date=${schedDay}`,{t:work.token});
 ok('schedule month weeks',r.s===200&&r.j.days.length>=28&&r.j.weeks?.length>=4&&r.j.totals.job_count>=3,JSON.stringify(r.j.totals));
 const bookedSummary=r.j.booked_hours_summary;
 ok('booked hours day/week/month upcoming fee not balance',!!bookedSummary&&
   bookedSummary.day.booked_jobs===3&&bookedSummary.day.booked_hours===4&&
   bookedSummary.day.completed_jobs===0&&bookedSummary.day.completed_hours===0&&
   bookedSummary.day.estimated_fee_upcoming===sj1.worker_amount+sj2.worker_amount+sj3.worker_amount&&
   bookedSummary.day.balance_fee===0&&bookedSummary.day.released_fee===0&&
   bookedSummary.week.booked_jobs>=3&&bookedSummary.week.booked_hours>=4&&
   bookedSummary.month.booked_jobs>=3&&bookedSummary.month.booked_hours>=4&&
   bookedSummary.month.estimated_fee_upcoming>=bookedSummary.day.estimated_fee_upcoming&&
   bookedSummary.day.fee_in_balance_only_when_completed_released===true,
   JSON.stringify(bookedSummary));
 r=await req('/api/worker/income?tax_pct=32',{t:work.token});
 ok('saldo booked hours summary day/week/month',r.s===200&&
   ['day','week','month'].every(k=>r.j.booked_hours_summary?.[k]&&
     typeof r.j.booked_hours_summary[k].booked_hours==='number'&&
     typeof r.j.booked_hours_summary[k].completed_hours==='number'&&
     typeof r.j.booked_hours_summary[k].estimated_fee_upcoming==='number'&&
     typeof r.j.booked_hours_summary[k].balance_fee==='number'),
   JSON.stringify(r.j.booked_hours_summary));
 // tight quick offer: exact address, priority to free worker, Nej declines
 const tightDay=dk(12);
 x=await bk({date:tightDay,time:'09:00',hours:2,mode:'manual',workerId:work.user.id});
 const tightPrev=x.j.booking;
 x=await req(`/api/bookings/${tightPrev.id}/accept`,{m:'POST',t:work.token,b:{travel_confirmed:true}});
 ok('tight scenario prev accepted',x.s===200,JSON.stringify(x.j).slice(0,160));
 x=await bk({date:tightDay,time:'11:00',hours:1,mode:'auto',address:'Lundagatan 1',
   postal_code:'22221',city:'Lund',lat:55.7047,lng:13.1910});
 ok('tight quick booking created',x.s===201&&x.j.eligible_workers>=2,JSON.stringify(x.j).slice(0,220));
 const tightB=x.j.booking;
 r=await req('/api/admin/scheduling',{t:admin});
 const tightOffers=r.j.offers.filter(o=>o.booking_id===tightB.id);
 const tightWorkOffer=tightOffers.find(o=>o.worker_id===work.user.id);
 const freeWorkOffer=tightOffers.find(o=>o.worker_id===work2.user.id);
 ok('free/nearer prioritized over tight worker',!!tightWorkOffer&&!!freeWorkOffer&&
   freeWorkOffer.priority_score>tightWorkOffer.priority_score,
   JSON.stringify(tightOffers.map(o=>({w:o.worker_id,p:o.priority_score}))));
 r=await req('/api/worker/offers',{t:work.token});
 const myTightOffer=r.j.offers.find(o=>o.booking_id===tightB.id);
 ok('tight offer exact address + travel card plan',!!myTightOffer&&
   myTightOffer.exact_address.includes('Lundagatan 1')&&myTightOffer.travel_plan?.tight===true&&
   /Restidskort/.test(myTightOffer.travel_plan?.question||'')&&myTightOffer.travel_plan?.card_status==='yellow',
   JSON.stringify(myTightOffer).slice(0,420));
 x=await req(`/api/bookings/${tightB.id}/accept`,{m:'POST',t:work.token,b:{}});
 ok('tight quick accept blocked without Ja',x.s===409&&x.j.code==='TRAVEL_CONFIRMATION_REQUIRED',
   JSON.stringify(x.j).slice(0,280));
 x=await req(`/api/worker/offers/${myTightOffer.id}/decline`,{m:'POST',t:work.token,
   b:{reason:'Hinner inte till nästa adress'}});
 ok('För tight decline offer no penalty',x.s===200&&x.j.declined===true&&x.j.penalty===false,
   JSON.stringify(x.j).slice(0,220));
 x=await req(`/api/bookings/${tightB.id}/accept`,{m:'POST',t:work2.token,b:{travel_confirmed:true}});
 ok('free worker accepts after decline',x.s===200,JSON.stringify(x.j).slice(0,180));
 // quick offers: nearby eligible only, email queue, seen does not reserve
 const quickDay=dk(11);
 x=await bk({date:quickDay,time:'09:00',hours:2,mode:'auto'});
 ok('quick booking created',x.s===201&&x.j.eligible_workers>=3,JSON.stringify(x.j).slice(0,220)); const qb=x.j.booking;
 r=await req('/api/admin/scheduling',{t:admin});
 const qOffers=r.j.offers.filter(o=>o.booking_id===qb.id);
 ok('offers to nearby, not far worker',qOffers.some(o=>o.worker_id===work2.user.id)&&
   qOffers.some(o=>o.worker_id===work3.user.id)&&!qOffers.some(o=>o.worker_id===workFar.user.id),
   JSON.stringify(qOffers.map(o=>o.worker_id)));
 ok('offer email queued test mode',r.j.email_outbox.some(m=>m.booking_id===qb.id&&m.status==='test'),
   JSON.stringify(r.j.email_outbox.filter(m=>m.booking_id===qb.id)).slice(0,240));
 r=await req('/api/worker/offers',{t:work2.token});
 const myOffer=r.j.offers.find(o=>o.booking_id===qb.id);
 ok('worker offer exact address/pay/distance/travel',!!myOffer&&myOffer.worker_amount>0&&
   myOffer.distance_km!==null&&myOffer.postal_code==='21134'&&myOffer.exact_address.includes('Testgatan 1')&&
   myOffer.travel_plan?.legs?.length>=1,JSON.stringify(myOffer).slice(0,360));
 r=await req('/api/admin/scheduling',{t:admin});
 ok('offer email exact address + travel',r.j.email_outbox.some(m=>m.booking_id===qb.id&&
   (m.body||'').includes('Testgatan 1')&&/restid/i.test(m.body||'')),
   JSON.stringify(r.j.email_outbox.filter(m=>m.booking_id===qb.id)).slice(0,320));
 x=await req(`/api/worker/offers/${myOffer.id}/seen`,{m:'POST',t:work2.token,b:{}});
 ok('seen does not reserve',x.s===200&&x.j.reserves_nothing===true,JSON.stringify(x.j));
 x=await req(`/api/bookings/${qb.id}/accept`,{m:'POST',t:work3.token,b:{}});
 ok('first accept wins after other read',x.s===200,JSON.stringify(x.j).slice(0,180));
 x=await req(`/api/bookings/${qb.id}/accept`,{m:'POST',t:work2.token,b:{}});
 ok('second accept gets taken',x.s===409,JSON.stringify(x.j).slice(0,200));
 r=await req('/api/admin/scheduling',{t:admin});
 ok('admin sees accepted+taken offers',r.j.offers.some(o=>o.booking_id===qb.id&&o.worker_id===work3.user.id&&o.status==='accepted')&&
   r.j.offers.some(o=>o.booking_id===qb.id&&o.worker_id===work2.user.id&&o.status==='taken'));
 // free skip >24h reopens, excludes skipper
 x=await req(`/api/bookings/${qb.id}/skip`,{m:'POST',t:work3.token,b:{reason:'Familjeskäl'}});
 ok('free skip >24h',x.s===200&&x.j.skip_window==='free'&&x.j.window==='free'&&x.j.booking?.status==='pending'&&!x.j.booking?.worker_id,
   JSON.stringify(x.j).slice(0,260));
 r=await req('/api/admin/scheduling',{t:admin});
 ok('skip recorded + redispatched excl skipper',r.j.skips.some(s=>s.booking_id===qb.id&&s.skip_window==='free'&&s.window==='free')&&
   r.j.offers.some(o=>o.booking_id===qb.id&&o.round>=2&&o.worker_id===work2.user.id&&['sent','seen'].includes(o.status))&&
   !r.j.offers.some(o=>o.booking_id===qb.id&&o.round>=2&&o.worker_id===work3.user.id));
 notifs=(await req('/api/notifications',{t:cust.token})).j;
 const cn=Array.isArray(notifs)?notifs:(notifs.notifications||[]);
 ok('customer notified of skip',cn.some(n=>/städare har ändrats|andra närliggande/i.test((n.title||'')+' '+(n.body||''))));
 x=await req(`/api/bookings/${qb.id}/accept`,{m:'POST',t:work3.token,b:{}});
 ok('skipper cannot re-accept',x.s>=400&&x.j.code==='JOB_SKIPPED_BY_YOU',JSON.stringify(x.j).slice(0,180));
 x=await req(`/api/bookings/${qb.id}/accept`,{m:'POST',t:work2.token,b:{}});
 ok('reopened job accepted by other',x.s===200,JSON.stringify(x.j).slice(0,180));
 // late skip 24-2h with penalty; <2h blocked; admin release anytime
 const openWide=async(token,date)=>req('/api/worker/calendar',{m:'PUT',t:token,b:{exceptions:[{date,status:'available',start_time:'00:00',end_time:'23:59'}]}});
 const lateStart=new Date(Date.now()+12*3600e3); lateStart.setMinutes(0,0,0);
 const lp=dtParts(lateStart);
 await openWide(work2.token,lp.date);
 x=await bk({date:lp.date,time:lp.time,hours:1,mode:'manual',workerId:work2.user.id});
 ok('late-skip job created',x.s===201,JSON.stringify(x.j).slice(0,220)); const lateB=x.j.booking;
 x=await req(`/api/bookings/${lateB.id}/accept`,{m:'POST',t:work2.token,b:{}});
 ok('late-skip job accepted',x.s===200,JSON.stringify(x.j).slice(0,180));
 x=await req(`/api/bookings/${lateB.id}/skip`,{m:'POST',t:work2.token,b:{reason:'Sjuk'}});
 ok('late skip 24-2h warning+penalty',x.s===200&&x.j.skip_window==='late'&&x.j.window==='late'&&x.j.penalty_points===5&&!!x.j.warning,
   JSON.stringify(x.j).slice(0,280));
 r=await req('/api/worker/visibility',{t:work2.token});
 ok('reliability penalty recorded',r.j.visibility?.metrics?.late_skips>=1&&
   r.j.visibility?.metrics?.reliability_penalty_points>=5,JSON.stringify(r.j.visibility?.metrics));
 const soonStart=new Date(Date.now()+35*60e3); soonStart.setSeconds(0,0);
 // Efter 23:00 ryms inget uppdrag före midnatt: använd 00:30 nästa dag
 // (fortfarande <2h bort, så skip-regeln testas likadant).
 if (dtParts(soonStart).time>='23:00') { const [h,m]=dtParts(soonStart).time.split(':').map(Number);
   soonStart.setTime(soonStart.getTime()+((24*60-(h*60+m)+30)*60e3)); }
 const sp2=dtParts(soonStart);
 await openWide(work2.token,sp2.date);
 // Sent på kvällen: kortare uppdrag så det ryms före midnatt/arbetstidens slut.
 const soonHours=sp2.time>='22:30'?0.5:1;
 x=await bk({date:sp2.date,time:sp2.time,hours:soonHours,mode:'manual',workerId:work2.user.id});
 ok('soon job created',x.s===201,JSON.stringify(x.j).slice(0,220)); const soonB=x.j.booking;
 x=await req(`/api/bookings/${soonB.id}/accept`,{m:'POST',t:work2.token,b:{}});
 ok('soon job accepted',x.s===200,JSON.stringify(x.j).slice(0,180));
 x=await req(`/api/bookings/${soonB.id}/skip`,{m:'POST',t:work2.token,b:{}});
 ok('skip <2h blocked contact admin',x.s===409&&x.j.code==='SKIP_TOO_LATE'&&/admin/i.test(x.j.error||''),
   JSON.stringify(x.j).slice(0,240));
 x=await req(`/api/admin/bookings/${soonB.id}/release`,{m:'POST',t:admin,b:{reason:'Akut'}});
 ok('admin release anytime',x.s===200&&x.j.skip_window==='admin'&&x.j.window==='admin'&&x.j.booking?.status==='pending',
   JSON.stringify(x.j).slice(0,240));
 r=await req('/api/admin/scheduling',{t:admin});
 ok('admin scheduling counts',r.j.counts.skips.free>=1&&r.j.counts.skips.late>=1&&r.j.counts.skips.admin>=1&&
   (r.j.counts.email.test||0)>=1,JSON.stringify(r.j.counts));

 // Smart day planner, income goal, problem center, sick replacement, reminders
 x=await bk({date:quickDay,time:'13:00',hours:1,mode:'auto'});
 ok('gap job created',x.s===201,JSON.stringify(x.j).slice(0,200)); const gapB=x.j.booking;
 r=await req(`/api/worker/day-plan?date=${quickDay}`,{t:work2.token});
 ok('day plan route+gaps+suggested fits gap',r.s===200&&r.j.jobs.some(j=>j.id===qb.id)&&
   r.j.gaps.length>=1&&r.j.suggested_jobs.some(j=>j.id===gapB.id&&j.fits_gap&&
   j.pay_breakdown?.service_fee_deducted===true&&!('service_fee' in j.pay_breakdown)&&j.pay_breakdown?.estimated_net>0&&
   j.accept_label==='Jag hinner – acceptera'&&j.decline_label==='För tight – skicka vidare'),
   JSON.stringify(r.j).slice(0,400));
 r=await req('/api/worker/offers',{t:work2.token});
 const gapOffer=r.j.offers.find(o=>o.booking_id===gapB.id);
 ok('offer pay breakdown own share only',!!gapOffer&&
   !forbiddenKeys(gapOffer,[...CUSTOMER_PRICE_KEYS,'price','commission_amount','supplies_fee'])&&
   gapOffer.pay_breakdown.worker_total_gross>0&&gapOffer.pay_breakdown.estimated_tax>0&&
   gapOffer.pay_breakdown.service_fee_deducted===true&&!('service_fee' in gapOffer.pay_breakdown)&&
   gapOffer.travel_plan.card_status,JSON.stringify(gapOffer).slice(0,360));
 r=await req('/api/admin/scheduling',{t:admin});
 ok('offer emails hide customer price',r.j.email_outbox.filter(m=>m.kind==='job_offer').every(m=>
   !/kunden betalar|kunder betalade/i.test(m.body)&&!/serviceavgift[^\n]*\d+ kr/i.test(m.body)&&
   /Din del före skatt/.test(m.body)),JSON.stringify(r.j.email_outbox.filter(m=>m.kind==='job_offer')).slice(0,400));
 r=await req('/api/worker/income-goal',{m:'PUT',t:work2.token,b:{goal:15000}});
 r=await req('/api/worker/income-goal?month='+quickDay.slice(0,7),{t:work2.token});
 ok('income goal set+progress',r.s===200&&r.j.goal===15000&&r.j.total_planned>0&&
   r.j.remaining===15000-r.j.total_planned&&r.j.progress_pct>0,JSON.stringify(r.j));
 r=await req('/api/worker/price-suggestion',{t:work2.token});
 ok('price suggestion',r.s===200&&(r.j.suggested_rate>0||r.j.suggestion?.suggested_rate>0),JSON.stringify(r.j).slice(0,200));
 r=await req('/api/admin/problem-center',{t:admin});
 ok('admin problem center',r.s===200&&r.j.counts.late_skips>=1&&r.j.counts.unassigned>=1&&
   Array.isArray(r.j.complaints)&&Array.isArray(r.j.sos),JSON.stringify(r.j.counts));
 // reminder 30m app+email, then sick replacement <2h
 let sickStart=new Date(Date.now()+25*60e3); sickStart.setSeconds(0,0);
 if(sickStart.getHours()>=23){sickStart=new Date(sickStart);sickStart.setDate(sickStart.getDate()+1);sickStart.setHours(0,20,0,0);}
 const skp=dtParts(sickStart); await openWide(work2.token,skp.date);
 x=await bk({date:skp.date,time:skp.time,hours:skp.time>='22:30'?0.5:1,mode:'manual',workerId:work2.user.id});
 ok('soon sick job created',x.s===201,JSON.stringify(x.j).slice(0,200)); const sickB=x.j.booking;
 x=await req(`/api/bookings/${sickB.id}/accept`,{m:'POST',t:work2.token,b:{travel_confirmed:true}});
 ok('soon sick job accepted',x.s===200,JSON.stringify(x.j).slice(0,200));
 r=await req('/api/admin/reminders/process',{m:'POST',t:admin,b:{simulate_now:new Date(sickStart.getTime()-25*60e3).toISOString()}});
 ok('reminders processed',r.s===200&&r.j.reminders>=1,JSON.stringify(r.j));
 r=await req('/api/admin/scheduling',{t:admin});
 ok('30m reminder email own pay/travel no customer price',r.j.email_outbox.some(m=>m.booking_id===sickB.id&&
   m.kind==='job_reminder_30m'&&/Din del är \d+ kr före skatt \(serviceavgift redan dragen\)/.test(m.body)&&
   /skatt \(32 %\)/i.test(m.body)&&!/kunden betalar/i.test(m.body)&&
   m.body.includes('Testgatan 1')),JSON.stringify(r.j.email_outbox.filter(m=>m.booking_id===sickB.id)).slice(0,400));
 notifs=(await req('/api/notifications',{t:work2.token})).j;
 const wn=Array.isArray(notifs)?notifs:(notifs.notifications||[]);
 ok('30m reminder in app',wn.some(n=>/30 minuter/.test((n.title||'')+' '+(n.body||''))));
 x=await req(`/api/bookings/${sickB.id}/skip`,{m:'POST',t:work2.token,b:{sick:true,reason:'Sjuk'}});
 ok('sick skip <2h replacement search',x.s===200&&x.j.sick===true&&x.j.replacement_search===true&&
   x.j.booking?.status==='pending'&&!x.j.booking?.worker_id,JSON.stringify(x.j).slice(0,300));
 notifs=(await req('/api/notifications',{t:admin})).j;
 const an=Array.isArray(notifs)?notifs:(notifs.notifications||[]);
 ok('admin alerted sick replacement',an.some(n=>/sjuk/i.test((n.title||'')+' '+(n.body||''))));
 // ---- Profile grouping: Kommande / Klara / Avbokade, Gjorda av dig ----
 const groupOrder={upcoming:0,completed:1,cancelled:2};
 const custList=(await req('/api/bookings',{t:cust.token})).j;
 ok('customer bookings grouped in date order',Array.isArray(custList)&&custList.length>0&&
   custList.every((b,i)=>i===0||groupOrder[custList[i-1].viewer_group]<=groupOrder[b.viewer_group])&&
   custList.filter(b=>b.viewer_group==='upcoming').every((b,i,a)=>i===0||`${a[i-1].date} ${a[i-1].time}`<=`${b.date} ${b.time}`)&&
   custList.filter(b=>b.viewer_group==='completed').every((b,i,a)=>i===0||`${a[i-1].date} ${a[i-1].time}`>=`${b.date} ${b.time}`),
   JSON.stringify(custList.slice(0,5).map(b=>[b.date,b.viewer_group])));
 const custDone=custList.find(b=>b.id===b1.id);
 ok('customer completed labelled Klart',custDone?.viewer_group==='completed'&&custDone?.viewer_group_label==='Klart'&&custDone?.done_label==='Klart',
   JSON.stringify(custDone).slice(0,220));
 ok('customer cancelled group present',custList.some(b=>b.viewer_group==='cancelled'&&b.viewer_group_label==='Avbokad'),
   JSON.stringify(custList.filter(b=>b.viewer_group==='cancelled').slice(0,2)).slice(0,220));
 const workList=(await req('/api/bookings',{t:work.token})).j;
 const workDone=workList.find(b=>b.id===b1.id);
 ok('worker completed labelled Gjort av dig',workDone?.viewer_group==='completed'&&
   workDone?.viewer_group_label==='Gjort av dig'&&workDone?.done_label==='Gjort av dig'&&!('price' in workDone),
   JSON.stringify(workDone).slice(0,260));
 ok('worker upcoming first in date order',workList.length>0&&workList[0].viewer_group==='upcoming'&&
   workList.every((b,i)=>i===0||groupOrder[workList[i-1].viewer_group]<=groupOrder[b.viewer_group]),
   JSON.stringify(workList.slice(0,5).map(b=>[b.date,b.viewer_group])));
 const work3List=(await req('/api/bookings',{t:work3.token})).j;
 const skippedEntry=work3List.find(b=>b.id===qb.id);
 ok('worker skipped job in Avbokade/skip, price hidden',!!skippedEntry&&
   skippedEntry.viewer_group==='cancelled'&&skippedEntry.viewer_group_label==='Skippad av dig'&&
   skippedEntry.skipped_by_me===true&&!('price' in skippedEntry)&&!('commission_amount' in skippedEntry),
   JSON.stringify(skippedEntry).slice(0,300));
 // Admin password rotation: changed ADMIN_PASSWORD + username case in
 // env, restart on same DB (simulates Render redeploy). Old password and
 // old session must fail; new password works case-insensitively.
 const oldAdminToken=admin;
 await stopServer();
 // Simulate legacy live DB: canonical admin blocked + a case-variant
 // duplicate row with the old password shadowing case-insensitive login.
 {const {DatabaseSync}=require('node:sqlite');
  const bcrypt=require(path.join(__dirname,'node_modules','bcryptjs'));
  const raw=new DatabaseSync(db);
  raw.prepare("UPDATE users SET account_blocked=1 WHERE username='Admin2026'").run();
  raw.prepare(`INSERT INTO users(name,email,username,password_hash,role,status)
    VALUES('Duplicate Admin','duplicate-admin@example.se','ADMIN2026',?,'admin','approved')`)
    .run(bcrypt.hashSync('AdminPass123',10));
  raw.close();}
 startServer({ADMIN_USERNAME:'admin2026',ADMIN_PASSWORD:'RotatedAdminPass456'});
 await waitHealth();
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'ADMIN2026',password:'AdminPass123'}});
 ok('admin old password fails after rotation restart',r.s===401&&r.j.code==='INVALID_CREDENTIALS',JSON.stringify(r.j).slice(0,180));
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'admin2026',password:'RotatedAdminPass456'}});
 ok('admin new password works after rotation restart',r.s===200&&r.j.user?.role==='admin'&&!!r.j.token,JSON.stringify(r.j).slice(0,180));
 const rotatedAdminToken=r.j.token;
 r=await req('/api/me',{t:oldAdminToken});
 ok('admin old session invalidated by rotation',r.s===401&&r.j.code==='SESSION_EXPIRED',JSON.stringify(r.j).slice(0,180));
 r=await req('/api/me',{t:rotatedAdminToken});
 ok('admin new session works after rotation',r.s===200&&r.j.user?.role==='admin',JSON.stringify(r.j).slice(0,180));
 // Restart again with same env: no needless session invalidation.
 await stopServer();
 startServer({ADMIN_USERNAME:'admin2026',ADMIN_PASSWORD:'RotatedAdminPass456'});
 await waitHealth();
 r=await req('/api/me',{t:rotatedAdminToken});
 ok('admin session survives restart without password change',r.s===200&&r.j.user?.role==='admin',JSON.stringify(r.j).slice(0,180));
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'Admin2026',password:'RotatedAdminPass456'}});
 ok('admin rotated password still works case-insensitive',r.s===200&&r.j.user?.role==='admin',JSON.stringify(r.j).slice(0,180));
 // Renaming ADMIN_USERNAME renames the same env-managed account instead
 // of leaving the old username/password alive as a second admin.
 await stopServer();
 startServer({ADMIN_USERNAME:'NewAdmin2027',ADMIN_PASSWORD:'RenamedAdminPass789'});
 await waitHealth();
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'admin2026',password:'RotatedAdminPass456'}});
 ok('old admin username fails after rename restart',r.s===401,JSON.stringify(r.j).slice(0,180));
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'newadmin2027',password:'RenamedAdminPass789'}});
 ok('renamed admin login works case-insensitive',r.s===200&&r.j.user?.role==='admin'&&r.j.user?.username==='NewAdmin2027',JSON.stringify(r.j).slice(0,180));
 // Launch flag: test accounts disabled + blocked
 await stopServer();
 startServer({ADMIN_USERNAME:'NewAdmin2027',ADMIN_PASSWORD:'RenamedAdminPass789',DCLEAN_TEST_ACCOUNTS:'0'});
 await waitHealth();
 r=await req('/api/config'); ok('config test accounts disabled at launch',r.j.testAccountsEnabled===false);
 const launchAdmin=(await req('/api/auth/login',{m:'POST',b:{identifier:'newadmin2027',password:'RenamedAdminPass789'}})).j.token;
 r=await req('/api/admin/test-accounts/customer/session',{m:'POST',t:launchAdmin});
 ok('test session blocked at launch',r.s===403&&r.j.code==='TEST_ACCOUNTS_DISABLED',JSON.stringify(r.j).slice(0,180));
 console.log(`\nE2E ${results.filter(x=>x[1]).length}/${results.length} PASS`);
}catch(e){console.error('E2E FAILED',e.message);console.error(log.slice(-3000));process.exitCode=1;}finally{if(srv)srv.kill();try{fs.unlinkSync(db)}catch{}}})();
