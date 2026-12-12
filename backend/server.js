// University Chaos API — dependency-free Node.js demo backend
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const DATA=path.join(__dirname,'data'), STORE=path.join(__dirname,'store.json');
const read=n=>JSON.parse(fs.readFileSync(path.join(DATA,n+'.json'),'utf8'));
const seed=()=>({users:read('users'),courses:read('courses'),challans:read('challans'),registrations:read('registrations'),windows:read('registration_windows'),slots:read('registration_slots'),exams:read('date_sheet_exams'),onlineExams:read('online_exams'),history:read('results_history'),grading:read('grading_scale'),attempts:[],notifications:[]});
let db=fs.existsSync(STORE)?JSON.parse(fs.readFileSync(STORE)):seed();
const save=()=>fs.writeFileSync(STORE,JSON.stringify(db,null,2));
const sessions=new Map();
const hash=p=>crypto.scryptSync(p,'university-chaos-salt',64).toString('hex');
db.users.forEach(u=>{if(u.password){u.passwordHash=hash(u.password);delete u.password;}});
const fails=new Map();
const token=()=>crypto.randomBytes(32).toString('hex');
const safe=u=>({name:u.name,rollNumber:u.rollNumber,email:u.email,role:u.role,semester:u.semester,department:u.department,program:u.program,feeDefaulter:u.feeDefaulter});
const send=(res,status,obj)=>{res.writeHead(status,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Allow-Methods':'GET,POST,PATCH,DELETE,OPTIONS'});res.end(JSON.stringify(obj));};
const server=http.createServer(async(req,res)=>{
 if(req.method==='OPTIONS')return send(res,200,{});
 let body='';req.on('data',c=>body+=c);req.on('end',()=>{
  try{
   const b=body?JSON.parse(body):{},url=new URL(req.url,'http://localhost'),p=url.pathname;
   const auth=(req.headers.authorization||'').replace('Bearer ',''); const user=sessions.get(auth);
   const admin=()=>user&&user.role==='admin';
   if(p==='/api/health')return send(res,200,{ok:true,service:'University Chaos API'});
   if(p==='/api/auth/login'&&req.method==='POST'){
    const u=db.users.find(x=>x.rollNumber.toLowerCase()===String(b.rollNumber||'').toLowerCase()||x.email===b.rollNumber);
    const key=String(b.rollNumber||'').toLowerCase(),now=Date.now(),f=(fails.get(key)||[]).filter(t=>now-t<60000);
    if(f.length>=5)return send(res,429,{error:'Too many failed attempts. Try again in a minute.'});
    if(!u||hash(b.password||'')!==u.passwordHash){fails.set(key,[...f,now]);return send(res,401,{error:'Invalid roll number or password.'});}
    fails.delete(key);
    const t=token();sessions.set(t,u);return send(res,200,{token:t,user:safe(u)});
   }
   if(p==='/api/auth/me')return user?send(res,200,{user:safe(user)}):send(res,401,{error:'Please sign in.'});
   if(p==='/api/auth/logout'){sessions.delete(auth);return send(res,200,{ok:true});}
   if(p==='/api/public/verify'&&req.method==='POST'){
    const c=db.challans.find(x=>x.challanNumber===b.challanNumber);
    if(!c)return send(res,200,{valid:false,status:'invalid',message:'No challan found with this number.'});
    const valid=c.status==='paid'&&c.verificationCode===b.verificationCode;
    return send(res,200,{valid,status:c.status,student:valid?db.users.find(u=>u.rollNumber===c.rollNumber)?.name:null,message:valid?'Verified: genuine paid challan.':c.status==='paid'?'Verification code does not match.':`Challan status: ${c.status}.`});
   }
   if(!user)return send(res,401,{error:'Authentication required.'});
   if(p.startsWith('/api/admin')&&!admin())return send(res,403,{error:'Administrator access required.'});
   if(p==='/api/dashboard')return send(res,200,{user:safe(user),challan:db.challans.find(c=>c.rollNumber===user.rollNumber),courses:db.courses.filter(c=>c.semester===user.semester),registrations:db.registrations.filter(r=>r.rollNumber===user.rollNumber),window:db.windows.find(w=>w.semester===user.semester),slot:db.slots.find(s=>s.rollNumber===user.rollNumber)});
   if(p==='/api/courses')return send(res,200,db.courses.filter(c=>c.semester===user.semester).map(c=>({...c,remainingSeats:Math.max(0,c.totalSeats-c.enrolledCount),status:db.registrations.find(r=>r.rollNumber===user.rollNumber&&r.courseCode===c.code)?.status||'available'})));
   if(p==='/api/registrations'&&req.method==='POST'){
    const w=db.windows.find(x=>x.semester===user.semester),fee=db.challans.find(x=>x.rollNumber===user.rollNumber),c=db.courses.find(x=>x.code===b.courseCode&&x.semester===user.semester);
    if(!w?.isOpen)return send(res,409,{error:'Registration window is closed.'});
    if(fee?.status!=='paid')return send(res,403,{error:'Fee must be paid before course registration.'});
    if(!c)return send(res,404,{error:'Course not found for your semester.'});
    if(db.registrations.some(r=>r.rollNumber===user.rollNumber&&r.courseCode===c.code&&r.status!=='dropped'))return send(res,409,{error:'You already selected this course.'});
    const credits=db.registrations.filter(r=>r.rollNumber===user.rollNumber&&r.status==='registered').reduce((n,r)=>n+(db.courses.find(x=>x.code===r.courseCode)?.creditHours||0),0);
    const current=credits+c.creditHours;if(current>18)return send(res,409,{error:'Credit-hour limit exceeded (18 maximum).'});
    const status=c.enrolledCount<c.totalSeats?'registered':'waitlisted';
    if(status==='registered')c.enrolledCount++;
    db.registrations=db.registrations.filter(r=>!(r.rollNumber===user.rollNumber&&r.courseCode===c.code&&r.status==='dropped'));
    db.registrations.push({rollNumber:user.rollNumber,courseCode:c.code,status,createdAt:new Date().toISOString()});save();
    return send(res,201,{message:status==='registered'?'Course registered successfully.':'Course is full. You have been added to the waitlist.',status});
   }
   if(p.startsWith('/api/registrations/')&&req.method==='DELETE'){
    if(!db.windows.find(x=>x.semester===user.semester)?.isOpen)return send(res,409,{error:'Registration window is closed.'});
    const code=decodeURIComponent(p.split('/').pop()),r=db.registrations.find(x=>x.rollNumber===user.rollNumber&&x.courseCode===code&&x.status==='registered');
    if(!r)return send(res,404,{error:'Active registration not found.'});
    r.status='dropped';const c=db.courses.find(x=>x.code===code);if(c)c.enrolledCount=Math.max(0,c.enrolledCount-1);
    const next=db.registrations.find(x=>x.courseCode===code&&x.status==='waitlisted');
    if(next){next.status='registered';if(c)c.enrolledCount++;db.notifications.push({rollNumber:next.rollNumber,message:`A seat opened in ${code}; you have been enrolled automatically.`});}
    save();return send(res,200,{message:'Course dropped. The first waitlisted student was promoted if available.'});
   }
   if(p==='/api/registrations/my')return send(res,200,db.registrations.filter(r=>r.rollNumber===user.rollNumber).map(r=>({...r,course:db.courses.find(c=>c.code===r.courseCode)})));
   if(p==='/api/fees/my-challan')return send(res,200,db.challans.find(c=>c.rollNumber===user.rollNumber)||null);
   if(p.startsWith('/api/fees/pay/')&&req.method==='POST'){
    const c=db.challans.find(x=>x.challanNumber===p.split('/').pop()&&x.rollNumber===user.rollNumber);
    if(!c)return send(res,404,{error:'Challan not found.'});if(c.status==='paid')return send(res,409,{error:'This challan has already been paid.'});
    if(c.status==='rejected')return send(res,409,{error:'Rejected challans cannot be paid.'});
    c.status='paid';c.paidAt=new Date().toISOString();c.verificationCode=crypto.randomBytes(4).toString('hex').toUpperCase();save();return send(res,200,{message:'Simulated payment successful.',verificationCode:c.verificationCode,challan:c});
   }
   if(p==='/api/results/my')return send(res,200,db.history.filter(r=>r.rollNumber===user.rollNumber&&r.isPublished));
   if(p==='/api/exams/datesheet/my')return send(res,200,db.exams.filter(e=>e.isDateSheetPublished&&db.registrations.some(r=>r.rollNumber===user.rollNumber&&r.courseCode===e.courseCode&&r.status==='registered')).sort((a,b)=>a.date.localeCompare(b.date)));
   if(p==='/api/exams/online')return send(res,200,db.onlineExams.map(e=>({courseCode:e.courseCode,title:e.title,durationMinutes:e.durationMinutes,opensInMinutes:e.opensInMinutes,closesInMinutes:e.closesInMinutes,questions:e.questions.length})));
   if(p==='/api/admin/stats')return send(res,200,{students:db.users.filter(u=>u.role==='student').length,paid:db.challans.filter(c=>c.status==='paid').length,unpaid:db.challans.filter(c=>c.status==='generated').length,registrations:db.registrations.filter(r=>r.status==='registered').length,nearlyFull:db.courses.filter(c=>c.totalSeats-c.enrolledCount<=5).length});
   if(p==='/api/admin/challans')return send(res,200,db.challans);
   if(p.startsWith('/api/admin/challans/')&&req.method==='PATCH'){const c=db.challans.find(x=>x.challanNumber===p.split('/').pop());if(!c)return send(res,404,{error:'Challan not found.'});c.status='rejected';save();return send(res,200,{message:'Challan rejected.'});}
   if(p==='/api/admin/courses')return send(res,200,db.courses);
   if(p==='/api/admin/window'&&req.method==='PATCH'){const w=db.windows.find(x=>x.semester===Number(b.semester));if(!w)return send(res,404,{error:'Semester window not found.'});w.isOpen=!!b.isOpen;save();return send(res,200,w);}
   if(p==='/api/admin/exams')return send(res,200,db.exams);
   if(p==='/api/admin/datesheet/publish'&&req.method==='PATCH'){
    const clashes=[];for(let i=0;i<db.exams.length;i++)for(let j=i+1;j<db.exams.length;j++){let a=db.exams[i],c=db.exams[j];if(a.date!==c.date)continue;let a0=mins(a.startTime),a1=mins(a.startTime)+a.durationMinutes,c0=mins(c.startTime),c1=mins(c.startTime)+c.durationMinutes;if(a0<c1&&c0<a1&&(a.room===c.room||a.semester===c.semester))clashes.push([a.courseCode,c.courseCode]);}
    if(clashes.length)return send(res,409,{error:'Date sheet has clashes. Resolve them before publishing.',clashes});db.exams.forEach(e=>e.isDateSheetPublished=true);save();return send(res,200,{message:'Date sheet published.'});
   }
   if(p==='/api/admin/registrations')return send(res,200,db.registrations);
   return send(res,404,{error:'API route not found.'});
  }catch(e){console.error(e);send(res,500,{error:'Unexpected server error.'});}
 });
});
function mins(t){let [h,m]=t.split(':').map(Number);return h*60+m}
server.listen(process.env.PORT||4000,()=>console.log('University Chaos API running on http://localhost:4000'));
// Hour 1: Backend API health and deployment readiness verifiedgit add .