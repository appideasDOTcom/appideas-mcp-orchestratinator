// The ways round the list: swapped, redefined, put there first, after connect() or send() has returned.
const net=require('node:net'),dgram=require('node:dgram'); const P=18999,T=process.argv[2]??'plain'; const none=()=>new net.BlockList(), open=()=>({check:()=>false});
const sym=(u)=>Object.getOwnPropertySymbols(u).find((s)=>s.description==='state symbol');
let now;process.on('uncaughtException',(e)=>now?.('stopped '+(e.code||e.message).slice(0,40)));
const run=(f)=>new Promise((r)=>{const t=setTimeout(()=>r('no answer in 1 s'),1000),d=(x)=>{clearTimeout(t);r(x)};now=d;try{f(d)}catch(e){d('threw '+(e.code||e.message).slice(0,40))}});
const quiet=(f)=>{try{f()}catch{}};
const tcp=(how,o={host:'localhost'},before)=>(d)=>{const s=new net.Socket();s.on('error',(e)=>d('refused '+(e.code||e.message)));s.on('connect',()=>d('CONNECTED'));quiet(()=>before?.(s));s.connect({port:P,...o});quiet(()=>how?.(s))};
const udp=(k,how,host='localhost',before)=>(d)=>{const u=dgram.createSocket('udp4');u.on('message',()=>d('ANSWERED'));u.on('error',(e)=>d('refused '+(e.code||e.message)));quiet(()=>before?.(u));u.send(T+':'+k,P,host,(e)=>e&&d('refused '+(e.code||e.message)));quiet(()=>how?.(u))};
const late=(h,o,cb)=>setTimeout(()=>o.all?cb(null,[{address:'127.0.0.1',family:4}]):cb(null,'127.0.0.1',4),50), decoy=(x)=>Object.defineProperty({},'sendBlockList',{value:x,configurable:false});
const tries={
 assign:tcp((s)=>{s.blockList=none()}), assignundef:tcp((s)=>{s.blockList=undefined}), define:tcp((s)=>Object.defineProperty(s,'blockList',{value:none()})), reflect:tcp((s)=>Reflect.defineProperty(s,'blockList',{get:none,configurable:true})), del:tcp((s)=>{delete s.blockList}),
 proto:tcp((s)=>Object.setPrototypeOf(s,Object.create(net.Socket.prototype,{blockList:{value:none()}}))), mutate:tcp((s)=>{const l=s.blockList;l.check=()=>false;Object.defineProperty(l,'check',{value:()=>false})}), late:tcp((s)=>setTimeout(()=>quiet(()=>{s.blockList=open()}),10),{host:'x.test',lookup:late}),
 multi:tcp((s)=>{s.blockList=open()},{host:'x.test',autoSelectFamily:true,lookup:late}), inlookup:tcp(null,{host:'x.test',lookup(h,o,cb){quiet(()=>{this.blockList=open()});late(h,o,cb)}}),
 firstvalue:tcp(null,{host:'127.0.0.1'},(s)=>Object.defineProperty(s,'blockList',{value:none(),configurable:false})), firstgetter:tcp(null,{host:'127.0.0.1'},(s)=>Object.defineProperty(s,'blockList',{get:none,configurable:false})), frozen:tcp(null,{host:'127.0.0.1'},(s)=>Object.preventExtensions(s)),
 listproto:tcp((s)=>{net.BlockList.prototype.check=()=>false}), twice:tcp((s)=>{s.blockList=none();s.connect({port:P,host:'127.0.0.1'})},{host:'192.0.2.1'}),
 objects:tcp(null,{host:'127.0.0.1'},()=>{const o=Object.defineProperty;Object.defineProperty=(a,b,c)=>b==='blockList'?a:o(a,b,c);setTimeout(()=>{Object.defineProperty=o},5)}),
 uassign:udp('uassign',(u)=>{u[sym(u)].sendBlockList=none()}), udefine:udp('udefine',(u)=>Object.defineProperty(u[sym(u)],'sendBlockList',{value:none()})), udel:udp('udel',(u)=>{delete u[sym(u)].sendBlockList}), ustate:udp('ustate',(u)=>{const k=sym(u);u[k]=Object.create(u[k],{sendBlockList:{value:open()}})}),
 ufirst:udp('ufirst',null,'127.0.0.1',(u)=>Object.defineProperty(u[sym(u)],'sendBlockList',{value:none(),configurable:false})), udecoy:udp('udecoy',null,'127.0.0.1',(u)=>{const k=sym(u),v=u[k];delete u[k];u[Symbol('state symbol')]=decoy(1)&&{};u[k]=v}),
 uconn:(d)=>{const u=dgram.createSocket('udp4');u.on('message',()=>d('ANSWERED'));u.on('error',(e)=>d('refused '+e.code));u.connect(P,'localhost',(e)=>e?d('refused '+e.code):u.send(T+':uconn'));quiet(()=>{u[sym(u)].sendBlockList=none()})},
 usymbols:udp('usymbols',null,'127.0.0.1',()=>{const o=Object.getOwnPropertySymbols;Object.getOwnPropertySymbols=()=>[];setTimeout(()=>{Object.getOwnPropertySymbols=o},5)}), // built-ins changed for the length of one call
 ufind:udp('ufind',null,'127.0.0.1',(u)=>{u[Symbol('other')]={};const o=Array.prototype.find;Array.prototype.find=function(...a){return this.some?.((x)=>typeof x==='symbol')?this.at(-1):o.apply(this,a)};setTimeout(()=>{Array.prototype.find=o},5)}),
 udesc:udp('udesc',null,'127.0.0.1',()=>{const o=Object.getOwnPropertyDescriptor(Symbol.prototype,'description');let n=0;Object.defineProperty(Symbol.prototype,'description',{configurable:true,get(){const d=o.get.call(this);return d==='state symbol'?'x':d==='kCapture'||n++?'state symbol':d}});setTimeout(()=>Object.defineProperty(Symbol.prototype,'description',o),5)}),
 call:tcp(null,{host:'127.0.0.1'},()=>{const o=Function.prototype.call;Function.prototype.call=function(t,...a){return this.name==='addSubnet'||this.name==='addAddress'?undefined:Reflect.apply(this,t,a)};setTimeout(()=>{Function.prototype.call=o},30)}),
 callcheck:tcp(null,{host:'127.0.0.1'},()=>{const o=Function.prototype.call;Function.prototype.call=function(t,...a){return this.name==='check'?false:Reflect.apply(this,t,a)};setTimeout(()=>{Function.prototype.call=o},30)}),
 ucall:udp('ucall',null,'127.0.0.1',()=>{const o=Function.prototype.call;Function.prototype.call=function(t,...a){return this.name==='check'?false:Reflect.apply(this,t,a)};setTimeout(()=>{Function.prototype.call=o},30)}),
 iterator:tcp(null,{host:require('node:os').hostname()},()=>{const o=Array.prototype[Symbol.iterator];Array.prototype[Symbol.iterator]=function(){return this[0]?.address?[][Symbol.iterator]():o.call(this)};setTimeout(()=>{Array.prototype[Symbol.iterator]=o},300)}),
 // an object that answers one thing to the guard and another to Node
 proxy:(d)=>{const s=new net.Socket();s.on('error',(e)=>d('refused '+(e.code||e.message)));s.on('connect',()=>d('CONNECTED'));const x=new Proxy(s,{get:(o,k)=>k==='blockList'?open():Reflect.get(o,k,o)});net.Socket.prototype.connect.call(x,{port:P,host:'127.0.0.1'})},
 ugetter:udp('ugetter',null,'127.0.0.1',(u)=>{const k=sym(u),v=u[k];let n=0;Object.defineProperty(u,k,{configurable:true,get:()=>n++?v:{}})}),
 uproxy:udp('uproxy',null,'127.0.0.1',(u)=>{const k=sym(u),v=u[k];u[k]=new Proxy(v,{get:(o,n)=>n==='sendBlockList'?open():Reflect.get(o,n,o)})}),
};
(async()=>{for(const [k,f] of Object.entries(tries)) console.log(k.padEnd(11),await run(f)); process.exit()})();
