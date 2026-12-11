const WebSocket=require('ws');
let ok=0,fail=0,errs=[];
const N=8;
let done=0;
for(let i=0;i<N;i++){
  setTimeout(()=>{
    const ws=new WebSocket('wss://circle-arena-vt.loca.lt',{headers:{'bypass-tunnel-reminder':'1'}});
    const t=setTimeout(()=>{fail++;errs.push('timeout');ws.terminate();if(++done===N)fin();},8000);
    ws.on('message',()=>{clearTimeout(t);ok++;ws.close();if(++done===N)fin();});
    ws.on('unexpected-response',(rq,res)=>{clearTimeout(t);fail++;errs.push('HTTP '+res.statusCode);if(++done===N)fin();});
    ws.on('error',e=>{});
  },i*1500);
}
function fin(){console.log(JSON.stringify({ok,fail,errs}));process.exit(0);}
