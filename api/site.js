import { createHmac, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { get, put, head, BlobNotFoundError, BlobPreconditionFailedError } from '@vercel/blob';

const catalog=JSON.parse(readFileSync(new URL('../data/catalog.json',import.meta.url),'utf8'));
const ids=new Set(catalog.products.map(p=>p.id)),scrypt=promisify(scryptCallback),attempts=new Map();
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const dev=()=>!process.env.VERCEL&&process.env.SITE_STORAGE_DIR;
const adminEmail=()=>String(process.env.ADMIN_EMAIL||'moacirgualberto@gmail.com').trim().toLowerCase();
const secret=()=>process.env.ADMIN_SESSION_SECRET||process.env.BLOB_READ_WRITE_TOKEN;
const configured=()=>!!(process.env.ADMIN_PASSWORD_HASH&&secret()&&(dev()||process.env.BLOB_READ_WRITE_TOKEN));
const initial=()=>({revision:'initial',products:Object.fromEntries([...ids].map(id=>[id,null])),names:{},removedProducts:[],descriptions:{},customProducts:[],videos:catalog.videos,updatedAt:null});
const version=data=>({revision:data.revision,products:data.products,names:data.names||{},removedProducts:data.removedProducts||[],descriptions:data.descriptions||{},customProducts:data.customProducts||[],videos:data.videos,updatedAt:data.updatedAt});
const managed=data=>({catalog,...version(data),hasPrevious:!!data.previous,previousUpdatedAt:data.previous?.updatedAt||null});
const fail=(status,message)=>{const e=new Error(message);e.status=status;throw e};
const imageType=bytes=>bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'?'image/webp':bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':null;
const equal=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)};
const sign=text=>createHmac('sha256',secret()).update('casa-admin:'+text).digest('base64url');
function session(req){
  if(!secret())return false;
  try{const value=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('casa_session='))?.slice(13)||'';
    if(value.length>1024)return false;const [payload,mac]=value.split('.');
    if(!payload||!mac||!equal(sign(payload),mac))return false;
    const parsed=JSON.parse(Buffer.from(payload,'base64url').toString());return parsed.exp>Date.now()&&parsed.email===(adminEmail());
  }catch{return false}
}
function cookie(req,value,maxAge){return `casa_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${process.env.VERCEL||req.headers['x-forwarded-proto']==='https'?'; Secure':''}`}
async function body(req){
  const type=req.headers['content-type']||'';if(!type.startsWith('application/json'))fail(415,'Envie os dados em JSON.');
  if(req.body!==undefined){const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);if(Buffer.byteLength(raw)>3000000)fail(413,'A foto ficou muito grande. Escolha outra imagem.');return typeof req.body==='string'?JSON.parse(raw):req.body}
  const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>3000000)fail(413,'A foto ficou muito grande.');chunks.push(chunk)}
  try{return JSON.parse(Buffer.concat(chunks).toString())}catch{fail(400,'Dados inválidos.')}
}
function origin(req){const expected=`${process.env.VERCEL?'https':req.headers['x-forwarded-proto']||'http'}://${req.headers.host}`;if(req.headers.origin!==expected)fail(403,'Origem não permitida.')}
async function load(){
  if(dev()){try{const data=JSON.parse(await readFile(path.join(dev(),'content.json'),'utf8'));return{data,etag:data.revision}}catch(e){if(e.code==='ENOENT')return{data:initial(),etag:null};throw e}}
  if(!process.env.BLOB_READ_WRITE_TOKEN)return{data:initial(),etag:null};
  const result=await get('site/content.json',{access:'private',useCache:false});
  if(!result)return{data:initial(),etag:null};
  return{data:JSON.parse(await new Response(result.stream).text()),etag:result.blob.etag};
}
async function loadForWrite(){
  if(dev())return load();
  for(let attempt=0;attempt<3;attempt++){
    let before;try{before=await head('site/content.json')}catch(error){if(error instanceof BlobNotFoundError)return{data:initial(),etag:null};throw error}
    const current=await load(),after=await head('site/content.json');
    if(before.etag&&before.etag===after.etag)return{data:current.data,etag:after.etag};
  }
  fail(409,'O site foi alterado em outra janela. Atualize o painel antes de salvar.');
}
async function write(data,etag){
  if(dev()){await mkdir(dev(),{recursive:true});const temp=path.join(dev(),randomUUID()+'.tmp');await writeFile(temp,JSON.stringify(data));await rename(temp,path.join(dev(),'content.json'));return}
  await put('site/content.json',JSON.stringify(data),{access:'private',addRandomSuffix:false,allowOverwrite:!!etag,contentType:'application/json',...(etag?{ifMatch:etag}:{})});
}
function youtube(value){
  if(typeof value!=='string'||value.length>500)return null;
  try{const u=new URL(value),host=u.hostname.toLowerCase().replace(/^www\./,'');if(!['youtube.com','m.youtube.com','youtu.be'].includes(host)||u.protocol!=='https:')return null;
    const id=host==='youtu.be'?u.pathname.split('/')[1]:u.searchParams.get('v')||(/^(?:\/shorts\/|\/embed\/|\/live\/)([\w-]+)/.exec(u.pathname)?.[1]);return /^[\w-]{11}$/.test(id||'')?id:null;
  }catch{return null}
}
function publicData(data){const products={},descriptions={},names={},removedProducts=[];for(const p of catalog.products)for(const id of p.targets){if(data.products[p.id])products[id]=`/api/site?action=image&id=${data.products[p.id]}`;if(Object.hasOwn(data.descriptions||{},p.id))descriptions[id]=data.descriptions[p.id];if(Object.hasOwn(data.names||{},p.id))names[id]=data.names[p.id];if((data.removedProducts||[]).includes(p.id))removedProducts.push(id)}
  return{revision:data.revision,products,descriptions,names,removedProducts,customProducts:data.customProducts||[],videos:data.videos}}
let queue=Promise.resolve();
const locked=async callback=>{const previous=queue;let release;queue=new Promise(r=>release=r);await previous;try{return await callback()}finally{release()}};

export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Vary','Cookie');
  const json=(status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(data))};
  const url=new URL(req.url,'http://localhost'),action=url.searchParams.get('action')||'content';
  let stage='request';
  try{
    if(req.method==='GET'){
      if(action==='session')return json(200,{configured:configured(),authenticated:session(req)});
      if(action==='content')return json(200,publicData((await load()).data));
      if(action==='manage'){if(!session(req))fail(401,'Entre novamente para continuar.');return json(200,managed((await load()).data))}
      if(action==='previous'){if(!session(req))fail(401,'Entre novamente para continuar.');const current=(await load()).data;if(!current.previous)fail(404,'A versão anterior ficará disponível após o próximo salvamento.');return json(200,{current:managed(current),previous:version(current.previous)})}
      if(action==='image'){
        const id=url.searchParams.get('id');if(!UUID.test(id||''))fail(404,'Foto não encontrada.');
        let bytes;if(dev()){try{bytes=await readFile(path.join(dev(),'images',id+'.image'))}catch{fail(404,'Foto não encontrada.')}}else{const result=await get('photos/'+id+'.image',{access:'private'});if(!result)fail(404,'Foto não encontrada.');bytes=Buffer.from(await new Response(result.stream).arrayBuffer())}
        res.setHeader('Content-Type',imageType(bytes)||'application/octet-stream');res.setHeader('Cache-Control','public, max-age=31536000, immutable');res.removeHeader('Vary');res.statusCode=200;return res.end(bytes);
      }
      fail(404,'Endereço não encontrado.');
    }
    if(req.method!=='POST'){res.setHeader('Allow','GET, POST');fail(405,'Método não permitido.')}
    origin(req);
    if(action==='logout'){res.setHeader('Set-Cookie',cookie(req,'',0));return json(200,{ok:true})}
    if(!configured())fail(503,'O armazenamento e o acesso do painel ainda precisam ser configurados na hospedagem.');
    if(action==='login'){
      const ip=String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0],now=Date.now();
      for(const [key,v]of attempts)if(now-v.time>600000)attempts.delete(key);
      const recent=attempts.get(ip)||{count:0,time:now};if(recent.count>=8)fail(429,'Muitas tentativas. Aguarde alguns minutos e tente novamente.');
      const data=await body(req);if(typeof data.password!=='string'||data.password.length>200)fail(401,'E-mail ou senha incorretos.');
      const [kind,cost,salt,hash]=process.env.ADMIN_PASSWORD_HASH.split('$');if(kind!=='scrypt'||!salt||!hash)fail(503,'O acesso do painel precisa ser configurado.');
      const candidate=await scrypt(data.password,salt,64,{N:Number(cost),maxmem:128*1024*1024});
      if(String(data.email||'').trim().toLowerCase()!==(adminEmail())||!equal(candidate.toString('base64url'),hash)){recent.count++;attempts.set(ip,recent);fail(401,'E-mail ou senha incorretos.')}
      attempts.delete(ip);const payload=Buffer.from(JSON.stringify({email:adminEmail(),exp:now+28800000,nonce:randomUUID()})).toString('base64url');
      res.setHeader('Set-Cookie',cookie(req,payload+'.'+sign(payload),28800));return json(200,{ok:true});
    }
    if(!session(req))fail(401,'Entre novamente para continuar.');
    if(action==='upload'){
      const data=await body(req);if((!ids.has(data.product)&&!/^custom-[a-f0-9-]{36}$/.test(data.product||''))||typeof data.image!=='string'||data.image.length>2800000||!/^[A-Za-z0-9+/]+={0,2}$/.test(data.image))fail(400,'Foto inválida.');
      const bytes=Buffer.from(data.image,'base64'),type=imageType(bytes);if(bytes.length>2000000||!type)fail(400,'Escolha uma foto válida em JPG, PNG, WebP, GIF ou AVIF.');
      const id=randomUUID();if(dev()){await mkdir(path.join(dev(),'images'),{recursive:true});await writeFile(path.join(dev(),'images',id+'.image'),bytes)}else await put('photos/'+id+'.image',bytes,{access:'private',addRandomSuffix:false,contentType:type});
      return json(200,{id,url:`/api/site?action=image&id=${id}`});
    }
    if(action==='save'){
      const input=await body(req);if(!input.products||typeof input.products!=='object'||!Array.isArray(input.videos)||input.videos.length>3)fail(400,'Confira as fotos e os links de vídeo.');
      const products={};for(const id of ids){const value=input.products[id];if(value!==null&&!UUID.test(value||''))fail(400,'Uma das fotos é inválida.');products[id]=value}
      const videos=[0,1,2].map(i=>input.videos[i]==null||input.videos[i]===''?null:youtube(input.videos[i]));if(input.videos.some((v,i)=>v!=null&&v!==''&&!videos[i]))fail(400,'Cole um link válido do YouTube ou deixe o campo vazio.');
      const descriptions={};for(const p of catalog.products){const value=input.descriptions?.[p.id];if(value!==undefined){if(typeof value!=='string'||[...value].length>35)fail(400,'As descrições devem ter até 35 caracteres.');descriptions[p.id]=value.trim()}}
      const names={};for(const p of catalog.products){const value=input.names?.[p.id];if(value!==undefined){if(typeof value!=='string'||!value.trim()||[...value.trim()].length>35)fail(400,'Os nomes devem ter de 1 a 35 caracteres.');names[p.id]=value.trim()}}
      if(!Array.isArray(input.removedProducts||[])||(input.removedProducts||[]).some(id=>!ids.has(id)))fail(400,'Produto inválido para exclusão.');const removedProducts=[...new Set(input.removedProducts||[])];
      if(!Array.isArray(input.customProducts||[])||(input.customProducts||[]).length>50)fail(400,'Você pode adicionar até 50 produtos.');
      const customIds=new Set(),customProducts=(input.customProducts||[]).map(p=>{if(!p||!/^custom-[a-f0-9-]{36}$/.test(p.id||'')||customIds.has(p.id)||typeof p.name!=='string'||!p.name.trim()||[...p.name.trim()].length>35||typeof p.description!=='string'||[...p.description].length>35||!UUID.test(p.image||''))fail(400,'Confira nome, foto e descrição dos novos produtos.');customIds.add(p.id);return{id:p.id,name:p.name.trim(),description:p.description.trim(),image:p.image}});
      return await locked(async()=>{stage='load-content';const current=await loadForWrite();if(input.revision!==current.data.revision)fail(409,'O site foi alterado em outra janela. Atualize o painel antes de salvar.');
        stage='check-photos';for(const value of [...Object.values(products),...customProducts.map(p=>p.image)].filter(Boolean)){if(dev()){try{await readFile(path.join(dev(),'images',value+'.image'))}catch{fail(400,'Uma foto enviada não foi encontrada. Tente enviá-la novamente.')}}else {try{await head('photos/'+value+'.image')}catch(error){if(error instanceof BlobNotFoundError)fail(400,'Uma foto enviada não foi encontrada. Tente enviá-la novamente.');throw error}}}
        stage='write-content';if(input.verifyOnly===true){await write(current.data,current.etag);return json(200,{verified:true})}
        const data={revision:randomUUID(),products,names,removedProducts,descriptions,customProducts,videos,updatedAt:new Date().toISOString(),previous:version(current.data)};await write(data,current.etag);return json(200,managed(data))});
    }
    fail(404,'Endereço não encontrado.');
  }catch(error){
    if(!error.status){let detail=String(error.message||'');for(const value of [process.env.BLOB_READ_WRITE_TOKEN,process.env.ADMIN_PASSWORD_HASH,process.env.ADMIN_SESSION_SECRET].filter(Boolean))detail=detail.split(value).join('[redacted]');console.error('[site-api]',JSON.stringify({action,stage,name:error.name,detail:detail.slice(0,600)}))}
    if(error instanceof BlobPreconditionFailedError||error.name==='BlobPreconditionFailedError'||error.name==='BlobAlreadyExistsError')return json(409,{error:'O site foi alterado em outra janela. Atualize o painel antes de salvar.'});
    return json(error.status||503,{error:error.status?error.message:'Não foi possível concluir agora. Tente novamente em alguns instantes.'});
  }
}
