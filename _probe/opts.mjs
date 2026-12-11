import https from 'node:https';
function getOnce(url){return new Promise((res,rej)=>{const r=https.get(url,{headers:{'user-agent':'x'}},s=>{if(s.statusCode!==200){rej(new Error('HTTP '+s.statusCode+' '+url));s.resume();return;}const c=[];s.on('data',d=>c.push(d));s.on('end',()=>res(Buffer.concat(c).toString('utf8')));});r.on('error',rej);r.setTimeout(15000,()=>r.destroy(new Error('timeout')));});}
async function get(p){const us=['https://raw.githubusercontent.com/Genymobile/scrcpy/master/'+p,'https://cdn.jsdelivr.net/gh/Genymobile/scrcpy@master/'+p];let e;for(let i=0;i<3;i++){for(const u of us){try{return await getOnce(u);}catch(x){e=x;}}await new Promise(r=>setTimeout(r,600));}throw e;}
const t = await get('server/src/main/java/com/genymobile/scrcpy/Options.java');
for (const line of t.split('\n')) { const m = line.match(/case "([a-z_0-9]+)"/); if (m) console.log(m[1]); }
