// Demonstrates atomic seat allocation against a 5-seat course.
// Run after `npm run seed` and while the API is running.
const http=require('http');
function req(method,path,data,token){return new Promise((resolve,reject)=>{const body=data?JSON.stringify(data):'';const r=http.request({hostname:'localhost',port:4000,path,method,headers:{'Content-Type':'application/json','Authorization':token?'Bearer '+token:''}},res=>{let s='';res.on('data',c=>s+=c);res.on('end',()=>resolve({status:res.statusCode,data:s?JSON.parse(s):{}}))});r.on('error',reject);r.end(body)})}
(async()=>{try{
 const seed=await req('GET','/api/health');if(!seed.data.ok)throw Error('API not ready');
 const users=require('./data/users.json'),fees=require('./data/challans.json');
 const candidates=users.filter(u=>u.role==='student'&&u.semester===6&&fees.some(f=>f.rollNumber===u.rollNumber&&f.status==='paid')).slice(0,50);
 if(candidates.length<50)throw Error('Need 50 paid semester-6 demo accounts');
 // The load-test course is reset to five places before running. Reset with npm run seed.
 const logins=await Promise.all(candidates.map(u=>req('POST','/api/auth/login',{rollNumber:u.rollNumber,password:u.password})));
 const attempts=await Promise.all(logins.map((l)=>req('POST','/api/registrations',{courseCode:'LOAD501'},l.data.token)));
 const successes=attempts.filter(x=>x.status===201&&x.data.status==='registered').length;
 console.log(`Concurrent requests: ${attempts.length}`);
 console.log(`Successful registrations: ${successes}`);
 console.log(`Expected result: 5`);
 if(successes!==5)process.exitCode=1;
}catch(e){console.error(e.message);process.exitCode=1}})();