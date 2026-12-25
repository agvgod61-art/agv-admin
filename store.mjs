import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export async function createStore(mode, file) {
  if (mode === 'production') {
    const {initializeApp,cert,applicationDefault}=await import('firebase-admin/app');
    const {getFirestore,Timestamp}=await import('firebase-admin/firestore');
    const {getAuth}=await import('firebase-admin/auth');
    const app=initializeApp({credential:process.env.FIREBASE_SERVICE_ACCOUNT_JSON ? cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)) : applicationDefault()});
    const db=getFirestore(app);
    const clean=v=>v && typeof v.toDate==='function'?v.toDate().toISOString():Array.isArray(v)?v.map(clean):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,clean(x)])):v;
    const encode=(v,k='')=>typeof v==='string'&&(/At$/.test(k)||['created_at','updated_at','timestamp'].includes(k))&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v))?Timestamp.fromDate(new Date(v)):Array.isArray(v)?v.map(x=>encode(x)):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([key,x])=>[key,encode(x,key)])):v;
    const read=(snap)=>snap.exists?{...clean(snap.data()),id:snap.id}:null;
    const collection=(c)=>db.collection(c);
    const methods=(tx,writes)=>({
      get:async(c,id)=>read(await(tx?tx.get(collection(c).doc(id)):collection(c).doc(id).get())),
      list:async(c)=> (await(tx?tx.get(collection(c)):collection(c).get())).docs.map(read),
      put:async(c,id,v)=>{const {id:_,...data}=v; if(tx) writes.push(()=>tx.set(collection(c).doc(id),encode(data)));else await collection(c).doc(id).set(encode(data));},
      del:async(c,id)=>{if(tx)writes.push(()=>tx.delete(collection(c).doc(id)));else await collection(c).doc(id).delete();}
    });
    return {...methods(),auth:getAuth(app),transaction:fn=>db.runTransaction(async tx=>{const writes=[];const result=await fn(methods(tx,writes));writes.forEach(f=>f());return result;})};
  }
  mkdirSync(dirname(file),{recursive:true});
  const db=new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS records (collection TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY(collection,id));');
  const q={get:db.prepare('SELECT data FROM records WHERE collection=? AND id=?'),list:db.prepare('SELECT id,data FROM records WHERE collection=?'),put:db.prepare('INSERT INTO records VALUES (?,?,?) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data'),del:db.prepare('DELETE FROM records WHERE collection=? AND id=?')};
  const m={get:async(c,id)=>{const r=q.get.get(c,id);return r?{...JSON.parse(r.data),id}:null},list:async c=>q.list.all(c).map(r=>({...JSON.parse(r.data),id:r.id})),put:async(c,id,v)=>q.put.run(c,id,JSON.stringify(v)),del:async(c,id)=>q.del.run(c,id)};
  let pending=Promise.resolve();
  const transaction=fn=>{const p=pending.then(async()=>{db.exec('BEGIN IMMEDIATE');try{const r=await fn(m);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}});pending=p.catch(()=>{});return p;};
  return {transaction,...Object.fromEntries(Object.keys(m).map(k=>[k,(...a)=>transaction(s=>s[k](...a))])),close:()=>db.close()};
}
