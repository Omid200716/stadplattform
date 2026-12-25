/* Full E2E: fresh DB, register->booking->feedback/payout, complaint refund,
   admin help, AI support, admin logout semantics. Run: node server/e2e-test.js */
const { spawn } = require('child_process'); const fs=require('fs'); const os=require('os'); const path=require('path');
const port=4317, base=`http://127.0.0.1:${port}`, db=path.join(os.tmpdir(),`dclean-e2e-${Date.now()}.sqlite`);
const env={...process.env,PORT:String(port),DB_PATH:db,ADMIN_USERNAME:'Admin2026',ADMIN_PASSWORD:'AdminPass123',JWT_SECRET:'e2e-secret',EMAIL_PROVIDER:'test',SMS_PROVIDER:'test',VOICE_PROVIDER:'test',BANKID_TEST_MODE:'1',SWISH_TEST_MODE:'1',EMAIL_CODE_RESEND_COOLDOWN_SECONDS:'0',PASSWORD_RESET_RESEND_COOLDOWN_SECONDS:'0',NODE_ENV:'test',DCLEAN_ALLOW_TIME_SIMULATION:'1'};
delete env.DATABASE_URL; delete env.SUPABASE_DB_PASSWORD;
const srv=spawn(process.execPath,[path.join(__dirname,'src/index.js')],{env,stdio:['ignore','pipe','pipe']});
let log=''; srv.stdout.on('data',d=>log+=d); srv.stderr.on('data',d=>log+=d);
const results=[]; const ok=(n,c,x='')=>{results.push([n,!!c,x]); console.log(`${c?'PASS':'FAIL'} ${n}${x?' — '+x:''}`); if(!c) throw new Error(n+' '+x);};
async function req(p,{m='GET',t,b,form}={}){const r=await fetch(base+p,{method:m,headers:{...(t?{Authorization:'Bearer '+t}:{}),...(b?{'Content-Type':'application/json'}:{})},body:form||(b?JSON.stringify(b):undefined)});const txt=await r.text();let j;try{j=JSON.parse(txt)}catch{j={raw:txt}}return{s:r.status,j};}
const png=Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000000020001e221bc330000000049454e44ae426082','hex');
function fd(fields,fileField,name,type,data){const f=new FormData();for(const[k,v]of Object.entries(fields))f.append(k,v);if(fileField)f.append(fileField,new Blob([data],{type}),name);return f;}
(async()=>{try{
 for(let i=0;i<60;i++){try{const r=await req('/api/health');if(r.s===200)break;}catch{} await new Promise(r=>setTimeout(r,250));}
 let r=await req('/api/auth/login',{m:'POST',b:{identifier:'Admin2026',password:'AdminPass123'}}); ok('admin login',r.s===200&&r.j.token); const admin=r.j.token;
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
  ok('early finish preview',!!finishBooking.job_flow.early_finish&&finishBooking.job_flow.early_finish.new_price<b.price&&finishBooking.job_flow.early_finish.billed_minutes===60,JSON.stringify(finishBooking.job_flow.early_finish));
  if(early){
   x=await req(`/api/bookings/${b.id}/complete`,{m:'POST',t:work.token,b:{}});ok('ordinary complete needs explicit confirm',x.s===409&&x.j.code==='EARLY_FINISH_CONFIRMATION_REQUIRED',JSON.stringify(x.j).slice(0,200));
   x=await req(`/api/bookings/${b.id}/time-requests`,{m:'POST',t:work.token,b:{type:'early_finish'}});ok('early finish request',x.s<300&&x.j.time_request?.type==='early_finish',JSON.stringify(x.j).slice(0,220));const trid=x.j.time_request.id;
   x=await req(`/api/bookings/${b.id}/time-requests/${trid}/approve`,{m:'POST',t:cust.token,b:{}});ok('customer confirms early price',x.s===200,JSON.stringify(x.j).slice(0,220));
   const done=await stepIs(8,'summary');ok('early price applied',done.status==='completed'&&done.price< b.price&&done.payment_status==='awaiting_confirmation',JSON.stringify({price:done.price,before:b.price,status:done.status}));
  }else{
   x=await req(`/api/bookings/${b.id}/complete`,{m:'POST',t:work.token,b:{confirm_ordinary_price:true}});ok('complete job ordinary confirmed',x.s===200,JSON.stringify(x.j).slice(0,180)); await stepIs(8,'summary');
  }};
 const b1=await book(future); await runJob(b1);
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
 r=await req(`/api/admin/payouts/${b1.id}/pay`,{m:'POST',t:admin,b:{}});ok('payout after auto release',r.s===200&&r.j.amount>0,JSON.stringify(r.j).slice(0,160));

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
 r=await req('/api/worker/income?tax_pct=30',{t:work.token});
 const inc=r.j, h1=inc.history?.find(h=>h.id===b1.id), bd=h1?.breakdown;
 ok('income breakdown sums',!!bd&&bd.sums_match&&bd.work_price+bd.material_amount===bd.customer_paid&&
  bd.service_fee+bd.worker_gross+bd.refund_amount===bd.customer_paid,JSON.stringify(bd));
 ok('income worker gross/tax/net clear',bd.worker_total_gross===bd.worker_gross+bd.tip_amount&&
  bd.estimated_tax===Math.round(bd.worker_total_gross*0.3)&&bd.estimated_net===bd.worker_total_gross-bd.estimated_tax&&
  bd.tax_is_estimate&&bd.tax_deducted===false,JSON.stringify(bd));
 ok('income totals/monthly',inc.total_paid_out>=bd.worker_total_gross&&inc.monthly_summary?.length>0&&
  inc.monthly_summary.reduce((a,m)=>a+m.worker_total_gross,0)===inc.history.reduce((a,h)=>a+h.breakdown.worker_total_gross,0)&&
  inc.estimated_tax_pct===30&&inc.visibility?.score>0,JSON.stringify(inc.monthly_summary).slice(0,240));
 r=await req('/api/worker/income?tax_pct=25',{t:work.token});
 ok('tax pct configurable',r.j.estimated_tax_pct===25&&r.j.history.find(h=>h.id===b1.id).breakdown.estimated_tax_pct===25);
 r=await req(`/api/admin/users/${work.user.id}/detail`,{t:admin});
 ok('admin visibility explained',r.s===200&&r.j.visibility?.factors?.length>=9&&r.j.earnings?.monthly_summary?.length>0);
 const b2=await book(future2); await runJob(b2);
 r=await req(`/api/bookings/${b2.id}/complaint`,{m:'POST',t:cust.token,form:fd({description:'Badrummet var inte ordentligt städat.'},'photo','k.png','image/png',png)});ok('complaint',r.s<300,JSON.stringify(r.j).slice(0,200));
 r=await req('/api/admin/payments/process-due',{m:'POST',t:admin,b:{simulate_now:new Date(Date.now()+49*3600e3).toISOString()}});
 let live2=(await req(`/api/bookings/${b2.id}/live`,{t:work.token})).j.booking;
 ok('complaint freezes auto release',r.s===200&&live2.payment_status==='disputed',JSON.stringify({released:r.j.released,status:live2.payment_status}));
 const comps=(await req('/api/admin/complaints',{t:admin})).j; const comp=(Array.isArray(comps)?comps:comps.complaints).find(c=>c.booking_id===b2.id);ok('admin sees complaint',!!comp);
 r=await req(`/api/admin/complaints/${comp.id}/refund-preview?refund_pct=40`,{t:admin});const sp=r.j.split||r.j;ok('refund preview split sums',r.s===200&&sp.refund_amount+sp.worker_amount+sp.platform_amount===sp.total_price,JSON.stringify(sp));ok('platform keeps full service fee',sp.platform_amount===b2.commission_amount&&sp.worker_share_amount===b2.worker_amount,JSON.stringify(sp));ok('refund % of worker share',sp.refund_amount===Math.round(b2.worker_amount*0.4)&&sp.worker_amount===b2.worker_amount-sp.refund_amount,JSON.stringify(sp));
 r=await req(`/api/admin/complaints/${comp.id}/decide`,{m:'POST',t:admin,b:{refund_pct:40,note:'Delvis återbetalning'}});ok('complaint refund 40%',r.s===200&&r.j.refund_amount===sp.refund_amount&&r.j.platform_commission_amount===b2.commission_amount,JSON.stringify(r.j).slice(0,220));
 const future3=new Date(Date.now()+864e5*7).toISOString().slice(0,10);
 const b3=await book(future3); await runJob(b3,true);
 r=await req(`/api/bookings/${b3.id}/confirm-satisfaction`,{m:'POST',t:cust.token,b:{}});ok('optional Allt bra early release',r.s===200,JSON.stringify(r.j).slice(0,160));
 // admin help + forgot
 r=await req(`/api/admin/users/${cust.user.id}/temporary-password`,{m:'POST',t:admin,b:{}});ok('admin temp password once',r.s===201&&!!r.j.temporary_password);const temp=r.j.temporary_password;
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'e2e.kund@example.se',password:temp}});ok('temp login must change',r.s===200&&r.j.must_change_password===true);
 r=await req('/api/auth/change-password',{m:'POST',t:r.j.token,b:{current_password:temp,new_password:'NewSecret123'}});ok('force change password',r.s===200);
 r=await req(`/api/admin/users/${cust.user.id}`,{m:'PUT',t:admin,b:{email:'e2e.kund2@example.se',phone:'0701234503'}});ok('admin change email/phone',r.s===200,JSON.stringify(r.j).slice(0,160));
 r=await req('/api/auth/forgot-password',{m:'POST',b:{email:'e2e.kund2@example.se'}});const code=r.j.password_reset?.test_code;ok('forgot code',!!code,JSON.stringify(r.j).slice(0,160));
 r=await req('/api/auth/reset-password',{m:'POST',b:{email:'e2e.kund2@example.se',code,new_password:'ResetSecret123'}});ok('reset password',r.s===200&&!!r.j.token);
 r=await req('/api/admin/audit-log?limit=100',{t:admin});ok('audit log',r.s===200&&r.j.entries?.length>3);
 // AI assistant + escalation both roles
 for(const u of[cust,work]){r=await req('/api/support/assistant',{m:'POST',t:u.token,b:{message:'Hur reklamerar jag och får pengar tillbaka?'}});ok('AI answer '+u.user.role,r.s<300&&!!r.j.answer);}
 r=await req('/api/support/assistant',{m:'POST',t:cust.token,b:{message:'Jag vill prata med en människa',escalate:true}});ok('AI escalate ticket',r.s<300&&!!r.j.ticket,JSON.stringify(r.j).slice(0,200));
 const tid=r.j.ticket.id; r=await req(`/api/admin/support/tickets/${tid}/reply`,{m:'POST',t:admin,b:{message:'Hej, admin hjälper dig här.'}});ok('admin support reply',r.s<300);
 // admin logout: client clears token; verify no server session dependency + relogin
 r=await req('/api/me',{t:admin});ok('admin session before logout',r.s===200);
 r=await req('/api/auth/login',{m:'POST',b:{identifier:'Admin2026',password:'AdminPass123'}});ok('admin relogin after logout',r.s===200);
 console.log(`\nE2E ${results.filter(x=>x[1]).length}/${results.length} PASS`);
}catch(e){console.error('E2E FAILED',e.message);console.error(log.slice(-3000));process.exitCode=1;}finally{srv.kill();try{fs.unlinkSync(db)}catch{}}})();
