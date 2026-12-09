// Isolated fixture with independent source records; never reads application PostgreSQL.
import {createServer} from 'node:http';
let sales=[], unavailable=false;
createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname==='/__fixture'&&req.method==='POST'){
    let body='';for await(const chunk of req)body+=chunk;
    const value=JSON.parse(body);sales=value.sales??[];unavailable=value.unavailable===true;res.end('{}');return;
  }
  if(unavailable){res.statusCode=503;res.end('{}');return;}
  const from=url.searchParams.get('from'),to=url.searchParams.get('to');
  const rows=sales.filter(s=>{const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(new Date(s.validatedAt));return day>=from&&day<=to;});
  if(url.pathname==='/summary'){res.end(JSON.stringify({range:{from,to},submitted:999,validated:rows.length}));return;}
  if(url.pathname==='/recent-sales'){res.end(JSON.stringify({sales:rows}));return;}
  res.end(JSON.stringify({closers:['HERO-MAN','HERO-ADE'].map(userCode=>({userCode,name:userCode==='HERO-MAN'?'Mansoor Arshad':'Adeel Afzal',submitted:999,validated:rows.filter(s=>s.closer.userCode===userCode).length}))}));
}).listen(54340,'127.0.0.1');
