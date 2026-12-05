'use strict';
// Sistem Sewa Bilik - pelayan tanpa kebergantungan luar (Node.js 18+).
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),os=require('os');
const ROOT=__dirname,DATA=process.env.SEWA_DATA_DIR||ROOT,CFG=path.join(DATA,'config','config.json'); // DATA = folder data (config, database, attachments) boleh dialihkan
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.pdf':'application/pdf','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png'};
let cfg,dbFile,attDir,db,dDbFile,dAttDir,dDb; // d* = pangkalan data dan lampiran MOD DEMO (berasingan daripada data sebenar)
const abs=p=>path.isAbsolute(p)?p:path.resolve(DATA,p);
const readCfg=()=>{cfg=JSON.parse(fs.readFileSync(CFG,'utf8'))};
function init(){ // titik ke pangkalan data dan folder lampiran mengikut config.json
  dbFile=abs(cfg.database.path);attDir=abs(cfg.attachments.path);
  fs.mkdirSync(path.dirname(dbFile),{recursive:true});fs.mkdirSync(attDir,{recursive:true});
  if(!fs.existsSync(dbFile))fs.writeFileSync(dbFile,JSON.stringify({rev:0,data:null}));
  db=JSON.parse(fs.readFileSync(dbFile,'utf8'));
  const dc=Object.assign({databasePath:'./database/demo/rental-demo.json',attachmentsPath:'./attachments/demo'},cfg.demo||{});
  dDbFile=abs(dc.databasePath);dAttDir=abs(dc.attachmentsPath);
  if(dDbFile===dbFile)throw new Error('demo.databasePath mesti berbeza daripada database.path');
  fs.mkdirSync(path.dirname(dDbFile),{recursive:true});fs.mkdirSync(dAttDir,{recursive:true});
  if(!fs.existsSync(dDbFile))fs.writeFileSync(dDbFile,JSON.stringify({rev:0,data:null}));
  dDb=JSON.parse(fs.readFileSync(dDbFile,'utf8'));
}
function saveDb(demo){
  const file=demo?dDbFile:dbFile,obj=demo?dDb:db;
  const dir=path.join(path.dirname(file),'backup'),day=new Date().toISOString().slice(0,10),bk=path.join(dir,(demo?'demo-':'db-')+day+'.json');
  fs.mkdirSync(dir,{recursive:true});
  if(fs.existsSync(file)&&!fs.existsSync(bk))fs.copyFileSync(file,bk); // sandaran harian
  try{const re=new RegExp('^'+(demo?'demo':'db')+'-\\d{4}-\\d{2}-\\d{2}\\.json$'),fl=fs.readdirSync(dir).filter(n=>re.test(n)).sort();while(fl.length>60)fs.unlinkSync(path.join(dir,fl.shift()))}catch(e){} // simpan 60 versi harian
  const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(obj));fs.renameSync(tmp,file);
}
function authed(req){
  const pw=cfg.server.accessPassword;if(!pw)return true;
  const p=Buffer.from((req.headers.authorization||'').split(' ')[1]||'','base64').toString().split(':').slice(1).join(':');
  const h=s=>crypto.createHash('sha256').update(s).digest();return crypto.timingSafeEqual(h(p),h(pw));
}
const body=(req,max)=>new Promise((ok,no)=>{const c=[];let n=0;req.on('data',d=>{n+=d.length;if(n>max){no(new Error('Fail terlalu besar'));req.destroy()}else c.push(d)});req.on('end',()=>ok(Buffer.concat(c)));req.on('error',no)});
const send=(res,code,o)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(o))};
function serve(res,base,rel){
  const root=path.resolve(base),f=path.resolve(root,rel);
  if(!f.startsWith(root+path.sep)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){res.writeHead(404);return res.end('Tiada')}
  res.writeHead(200,{'Content-Type':MIME[path.extname(f).toLowerCase()]||'application/octet-stream','X-Content-Type-Options':'nosniff'});fs.createReadStream(f).pipe(res);
}
readCfg();init();
const handler=async(req,res)=>{try{
  if(!authed(req)){res.writeHead(401,{'WWW-Authenticate':'Basic realm="Sistem Sewa Bilik"'});return res.end('Kata laluan diperlukan')}
  const u=new URL(req.url,'http://x'),p=decodeURIComponent(u.pathname),m=req.method,demo=u.searchParams.get('demo')=='1';
  if(p=='/api/state'&&m=='GET'){const D=demo?dDb:db;return send(res,200,{rev:D.rev,data:D.data,demo})}
  if(p=='/api/state'&&m=='PUT'){
    const j=JSON.parse((await body(req,20e6)).toString()),D=demo?dDb:db;
    if(j.rev!==D.rev)return send(res,409,{error:'Data telah dikemas kini oleh pengguna lain',rev:D.rev});
    const nd={rev:D.rev+1,data:j.data};if(demo)dDb=nd;else db=nd;saveDb(demo);return send(res,200,{rev:nd.rev});
  }
  if(p=='/api/upload'&&m=='POST'){
    const folder=u.searchParams.get('folder')||'lain',name=decodeURIComponent(req.headers['x-filename']||'fail'),ext=path.extname(name).toLowerCase();
    if(!/^[a-z]+$/.test(folder))return send(res,400,{error:'Folder tidak sah'});
    if(!cfg.attachments.allowed.includes(ext))return send(res,400,{error:'Jenis fail tidak dibenarkan ('+cfg.attachments.allowed.join(', ')+')'});
    const buf=await body(req,cfg.attachments.maxFileSizeMB*1048576);
    const okType=ext=='.pdf'?buf.slice(0,4).toString()=='%PDF':(ext=='.jpg'||ext=='.jpeg')?(buf[0]==0xFF&&buf[1]==0xD8):true;
    if(!okType)return send(res,400,{error:'Kandungan fail tidak sepadan dengan jenisnya'});
    const ym=new Date().toISOString().slice(0,7),base=demo?dAttDir:attDir,dir=path.join(base,folder,ym);fs.mkdirSync(dir,{recursive:true});
    const safe=crypto.randomBytes(4).toString('hex')+'-'+path.basename(name,ext).replace(/[^\w.-]+/g,'_').slice(0,60)+ext;
    fs.writeFileSync(path.join(dir,safe),buf);return send(res,200,{n:name,u:`/files/${demo?'demo/':''}${folder}/${ym}/${safe}`});
  }
  if(p=='/api/lan'&&m=='GET'){const ips=Object.values(os.networkInterfaces()).flat().filter(i=>i.family=='IPv4'&&!i.internal).map(i=>i.address);return send(res,200,{port:req.socket.localPort,ips})}
  if(p=='/api/config'&&m=='GET')return send(res,200,{dbPath:cfg.database.path,attachPath:cfg.attachments.path,dbResolved:dbFile,attachResolved:attDir,demoDbResolved:dDbFile,demoAttachResolved:dAttDir,rev:db.rev,dbSize:fs.statSync(dbFile).size,port:cfg.server.port,secured:!!cfg.server.accessPassword});
  if(p=='/api/config'&&m=='POST'){
    const j=JSON.parse((await body(req,1e5)).toString()),old=cfg;cfg=JSON.parse(JSON.stringify(cfg));
    if(j.dbPath)cfg.database.path=String(j.dbPath);if(j.attachPath)cfg.attachments.path=String(j.attachPath);
    try{init()}catch(e){cfg=old;init();return send(res,400,{error:'Laluan tidak sah: '+e.message})}
    fs.writeFileSync(CFG,JSON.stringify(cfg,null,2));return send(res,200,{ok:true});
  }
  if(p=='/api/backups'||p=='/api/backups/now'||p=='/api/backups/restore'||p=='/api/backups/file'){ // sandaran: senarai, manual, pulih, muat turun
    const file=demo?dDbFile:dbFile,dir=path.join(path.dirname(file),'backup'),pre=demo?'demo':'db',okName=n=>new RegExp('^(pre-restore-)?'+pre+'-[0-9A-Za-z-]+\\.json$').test(String(n||''))&&!String(n).includes('..');
    fs.mkdirSync(dir,{recursive:true});const stamp=()=>new Date().toISOString().replace(/[-:]/g,'').replace('T','-').slice(0,15);
    if(p=='/api/backups'&&m=='GET'){const list=fs.readdirSync(dir).filter(okName).map(n=>{const st=fs.statSync(path.join(dir,n));return{name:n,size:st.size,mt:st.mtime.toISOString()}}).sort((a,b)=>b.mt.localeCompare(a.mt));return send(res,200,{list,keep:60,dir})}
    if(p=='/api/backups/now'&&m=='POST'){fs.copyFileSync(file,path.join(dir,pre+'-manual-'+stamp()+'.json'));return send(res,200,{ok:true})}
    if(p=='/api/backups/file'&&m=='GET'){const n=u.searchParams.get('name');if(!okName(n)||!fs.existsSync(path.join(dir,n)))return send(res,404,{error:'Tiada'});res.writeHead(200,{'Content-Type':'application/json','Content-Disposition':'attachment; filename="'+n+'"'});return fs.createReadStream(path.join(dir,n)).pipe(res)}
    if(p=='/api/backups/restore'&&m=='POST'){const j=JSON.parse((await body(req,1e5)).toString()),n=j.name;if(!okName(n)||!fs.existsSync(path.join(dir,n)))return send(res,400,{error:'Versi tidak sah'});const bk=JSON.parse(fs.readFileSync(path.join(dir,n),'utf8'));if(!bk||!bk.data)return send(res,400,{error:'Fail sandaran tiada data'});fs.copyFileSync(file,path.join(dir,'pre-restore-'+pre+'-'+stamp()+'.json'));const D=demo?dDb:db,nd={rev:D.rev+1,data:bk.data};if(demo)dDb=nd;else db=nd;saveDb(demo);return send(res,200,{ok:true,rev:nd.rev})}
    return send(res,405,{error:'Kaedah tidak dibenarkan'});
  }
  if(p.startsWith('/files/demo/'))return serve(res,dAttDir,p.slice(12));
  if(p.startsWith('/files/'))return serve(res,attDir,p.slice(7));
  return serve(res,path.join(ROOT,'public'),p=='/'?'index.html':p.slice(1));
}catch(e){send(res,500,{error:e.message})}};
function start(){return new Promise((ok,no)=>{
  let port=cfg.server.port,tries=0;const s=http.createServer(handler);
  s.on('error',e=>{if(e.code=='EADDRINUSE'&&tries++<10){port++;s.listen(port,cfg.server.host)}else no(e)});
  s.on('listening',()=>{log(port);ok({server:s,port})});s.listen(port,cfg.server.host);
})}
function log(port){
  console.log('Sistem Sewa Bilik berjalan.\n  Pangkalan data: '+dbFile+'\n  Lampiran      : '+attDir+'\n  Demo (berasingan): '+dDbFile);
  Object.values(os.networkInterfaces()).flat().filter(i=>i.family=='IPv4'&&!i.internal).forEach(i=>console.log('  Buka di iPhone/Mac: http://'+i.address+':'+port));
  console.log('  Buka di komputer ini: http://localhost:'+port);
  if(cfg.server.accessPassword=='tukar-kata-laluan-ini')console.log('\n  AMARAN: tukar server.accessPassword dalam config/config.json!');
}
module.exports={handler,start,getCfg:()=>cfg};
if(require.main===module)start();
