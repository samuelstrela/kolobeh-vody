import {get,put,BlobPreconditionFailedError} from '@vercel/blob';
import QRCode from 'qrcode';
import {randomUUID} from 'node:crypto';
import {quiz} from '../lib/questions.js';

export default async function handler(req,res) {
 const action=new URL(req.url,'https://localhost').pathname.split('/').pop();
 const id=req.query.room, token=req.headers['x-token'], body=req.body||{};
 const now=Date.now(), post=req.method==='POST';
 const fail=(status,message)=>res.status(status).json({message});
 res.setHeader('Cache-Control','private, no-store');
 if(action==='create' && post){
  const id=randomUUID().slice(0,8),host=randomUUID();
  await put('rooms/'+id+'.json',JSON.stringify({host,q:-1,deadline:0,players:{}}),{access:'private',addRandomSuffix:false});
  return res.json({id,token:host});
 }
 if(typeof id!=='string'|| !/^[a-f0-9]{8}$/.test(id))return fail(404,'Hra neexistuje.');
 if(action==='qr'){
  const url=new URL('/','https://'+req.headers.host);
  url.searchParams.set('room',id);
  res.setHeader('Content-Type','image/svg+xml');
  return res.send(await QRCode.toString(url.href,{type:'svg',margin:4}));
 }
 const path='rooms/'+id+'.json';
 for(let attempt=0;attempt<24;attempt++){
  const result=await get(path,{access:'private',useCache:false});
  if(!result?.stream)return fail(404,'Hra neexistuje.');
  const room=await new Response(result.stream).json();
  const host=room.host===token,player=Object.hasOwn(room.players,token)?room.players[token]:null;
  const players=Object.values(room.players),q=room.q,item=quiz[q];
  let reply={};
  if(action==='join' && post){
   const name=String(body.name||'').trim().slice(0,24);
   if(q!==-1||!name||players.some(p=>p.name===name))return fail(409,'Hra už začala alebo je prezývka obsadená.');
   const key=randomUUID();
   room.players[key]={name,answers:{},score:0};reply={token:key};
  }else if(!host&&!player)return fail(403,'Najskôr sa pripoj.');
  else if(action==='state' && !post){
   const expired=Date.now()>=room.deadline, answer=player?.answers[q];
   return res.json({q,now:Date.now(),deadline:room.deadline,people:players.map(p=>p.name),question:item?.[0],options:item?.[1],choice:answer?.choice,correct:expired?item?.[2]:undefined,reason:expired?item?.[3]:undefined,points:expired?(answer?.points||0):undefined,ranks:q===quiz.length?players.map(p=>[p.name,p.score]).sort((a,b)=>b[1]-a[1]):undefined});
  }else if(action==='next'&&post&&host&&q===body.q&&q<quiz.length&&now>=room.deadline){
   room.q++;room.deadline=Date.now()+10000;
  }else if(action==='answer'&&post&&player&&item&&q===body.q&&now<room.deadline&&Number.isInteger(body.choice)&&body.choice>=0&&body.choice<item[1].length){
   if(player.answers[q])return res.json({});
   const points=body.choice===item[2]?500+Math.round(Math.min(10000,room.deadline-now)/20):0;
   player.answers[q]={choice:body.choice,points};player.score+=points;
  }else return fail(409,'Čas vypršal alebo sa otázka zmenila.');
  try{
   await put(path,JSON.stringify(room),{access:'private',addRandomSuffix:false,allowOverwrite:true,ifMatch:result.blob.etag});
   return res.json(reply);
  }catch(error){if(!(error instanceof BlobPreconditionFailedError))throw error;}
 }
 return fail(503,'Hra je zaneprázdnená. Skús to znova.');
}
