import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {makeServer} from '../server.mjs';
test('admin, catalogue, cart, order, inventory, roles, hero, media and persistence',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'agv-'));const {server,store}=await makeServer({mode:'demo',dataDir:dir});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port+'/api/v1/';
 const request=async(route,method='GET',data,token,key)=>{const r=await fetch(base+route,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},body:data?JSON.stringify(data):undefined});return [r.status,await r.json()]};
 try{
  const [,a]=await request('demo-login','POST',{role:'admin'});const [,c]=await request('demo-login','POST',{role:'customer'});
  const admin=a.token,customer=c.token;
  assert.equal((await request('admin/dashboard'))[0],401);assert.equal((await request('admin/products','GET',null,customer))[0],403);
  const [,category]=await request('admin/categories','POST',{name:'Helmet',order:0},admin);assert.equal(category.slug,'helmet');
  const [code,product]=await request('admin/products','POST',{name:'Test helmet',type:'helmet',price:1250,stock:2,status:'published',sizes:['M','L']},admin);assert.equal(code,201);
  assert.equal((await request('products'))[1].length,1);
  assert.equal((await request('cart','POST',{productId:product.id,quantity:1,size:'XL'},customer))[0],400);
  assert.equal((await request('cart','POST',{productId:product.id,quantity:2,size:'M'},customer))[0],200);
  const address={name:'Test',phone:'9876543210',address:'Test address',city:'Ranchi',state:'Jharkhand',pincode:'834001',total:1};
  const [o1,o2]=await Promise.all([request('checkout','POST',address,customer,'retry-one'),request('checkout','POST',address,customer,'retry-one')]);assert.equal(o1[0],201);assert.equal(o1[1].id,o2[1].id);assert.equal(o1[1].total,2500);
  assert.equal((await request('products/'+product.id))[1].stock,0);
  assert.equal((await request('cart','POST',{productId:product.id,quantity:1,size:'M'},customer))[0],409);
  assert.equal((await request('orders','GET',null,customer))[1].length,1);
  const order=o1[1];assert.equal((await request('admin/orders/'+order.id,'PATCH',{status:'shipped'},admin))[0],409);
  assert.equal((await request('admin/orders/'+order.id,'PATCH',{status:'cancelled'},admin))[0],200);
  assert.equal((await request('admin/orders/'+order.id,'PATCH',{status:'cancelled'},admin))[0],200);
  assert.equal((await request('products/'+product.id))[1].stock,2);
  assert.equal((await request('admin/dashboard','GET',null,admin))[1].cancelled,1);
  assert.equal((await request('admin/categories/'+category.id,'DELETE',null,admin))[0],409);
  for(let i=0;i<6;i++)assert.equal((await request('admin/hero','POST',{image:'https://example.com/'+i+'.jpg'},admin))[0],201);
  assert.equal((await request('admin/hero','POST',{image:'https://example.com/7.jpg'},admin))[0],409);
  const slides=(await request('admin/hero','GET',null,admin))[1];await request('admin/hero/'+slides[0].id,'PATCH',{active:false},admin);assert.equal((await request('hero'))[1].length,5);
  const img=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aTfcAAAAASUVORK5CYII=','base64');
  const upload=await fetch(base+'admin/media',{method:'POST',headers:{Authorization:'Bearer '+admin},body:img});assert.equal(upload.status,201);const uploaded=await upload.json();const download=await fetch('http://127.0.0.1:'+server.address().port+uploaded.image);assert.equal(download.status,200);
  await request('admin/products/'+product.id,'DELETE',null,admin);assert.equal((await request('products'))[1].length,0);
  await request('admin/settings','PATCH',{access:'maintenance'},admin);assert.equal((await request('products'))[0],503);
 }finally{await new Promise(r=>server.close(r));store.close();await rm(dir,{recursive:true,force:true})}
});
