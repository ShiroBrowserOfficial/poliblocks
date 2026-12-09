/**
 * PoliBlocks game server  (Cloudflare Workers + Durable Objects)
 *
 *   wss://poliblocks.<account>.workers.dev/?room=<roomId>
 *
 *  - one Durable Object ("Room") per roomId = one independent game server
 *  - ServerScripts of the world run HERE in a sandboxed Lua VM (fengari, same engine and API as the client);
 *    LocalScripts never reach this server
 *  - event driven: world changes are sent only when a script changes something (batched every 50 ms)
 *  - clients never send scripts or world data: the world (map + scripts) is fetched from Supabase by world id
 *
 * Protocol (JSON text frames)
 *   client -> server  hello {world, name, token?}        join (token = Supabase access_token of a logged-in account)
 *                     pos {x,y,z}                       own feet position (~10 Hz is plenty)
 *                     hum {hp,max}                      own Humanoid health when it changes on the client
 *                     char {x,y,z,hp,max,ws,jp}         character built / respawned  -> CharacterAdded
 *                     chat {text}                       chat message                 -> Player.Chatted
 *                     ping {c}                          clock sync                   -> pong {c,s,u}
 *   server -> client  welcome {id,name,badge,serverTime,uptime,players,state}
 *                     join {id,name,badge} / leave {id}
 *                     diff {parts:[{k,p}], insts:[...]}  world changes. parts: {k:key, p:{Position:[x,y,z], Size:[w,h,d], Color:'#rrggbb', Transparency, CanCollide, Anchored, Name}}
 *                                                       insts: {op:'new',id,cls,nm,v,par:{k:'plr'|'inst'|'part'|'ws',id|key}} | {op:'set',id,v} | {op:'name',id,nm} | {op:'del',id}
 *                                                              {op:'part',k,cls,p} (a script created a part) | {op:'delpart',k}
 *                     (part keys: 'b<u>' / 'i<index>' = parts of the map, 'n<serial>' = created by scripts)
 *                     plr {op:'tp'|'hum'|'load', ...}          server-side actions on THIS player (teleport, Health/WalkSpeed/JumpPower/MaxHealth, LoadCharacter)
 *                     pong {c,s,u}, error {reason}
 */
import fengari from 'fengari';

/* PoliBlocks Lua engine (fengari = Lua 5.3 VM with 5.1-style shims). Sandboxed: no os/io/debug/package/load/dofile. */
(function(root){
root.PBLua=function(F,host){
const {lua,lauxlib,lualib,to_luastring:tl,to_jsstring:tj}=F;
const L=lauxlib.luaL_newstate(),REG=lua.LUA_REGISTRYINDEX,SLICE=120;
let alive=true,t0=performance.now(),killed=false,hk=0;const timers=new Set(),H=new Map(),rev=new WeakMap(),refs={};let nid=0;
for(const [n,f] of [['_G',lualib.luaopen_base],['coroutine',lualib.luaopen_coroutine],['table',lualib.luaopen_table],['string',lualib.luaopen_string],['math',lualib.luaopen_math],['utf8',lualib.luaopen_utf8],['debug',lualib.luaopen_debug]]){lauxlib.luaL_requiref(L,tl(n),f,1);lua.lua_pop(L,1)}
const out=(m,e)=>{try{host.out(m,e)}catch(_){}};
class Sig{constructor(){this.c=[]}connect(f){const c={f,on:true};this.c.push(c);return c}
  fire(...a){for(const c of this.c.slice())if(c.on)runFn(c.f,a)}get n(){return this.c.filter(c=>c.on).length}}
function wrap(o,s){let id=rev.get(o);if(id===undefined){id=++nid;rev.set(o,id)}H.set(id,{o,s});return {$h:id}}
function pushJS(S,v){
  if(v==null){lua.lua_pushnil(S);return}
  switch(typeof v){case 'boolean':lua.lua_pushboolean(S,v);return;
    case 'number':if(Number.isInteger(v)&&Math.abs(v)<9e15)lua.lua_pushinteger(S,v);else lua.lua_pushnumber(S,v);return;
    case 'string':lua.lua_pushstring(S,tl(v));return}
  if(v.$h){lua.lua_rawgeti(S,REG,refs.mkh);lua.lua_pushinteger(S,v.$h);lua.lua_call(S,1,1);return}
  if(v._t==='u2'){lua.lua_rawgeti(S,REG,refs.u2);lua.lua_pushnumber(S,v.xs);lua.lua_pushnumber(S,v.xo);lua.lua_pushnumber(S,v.ys);lua.lua_pushnumber(S,v.yo);lua.lua_call(S,4,1);return}
  if(v._t==='cf'){lua.lua_rawgeti(S,REG,refs.cf);lua.lua_pushnumber(S,v.x);lua.lua_pushnumber(S,v.y);lua.lua_pushnumber(S,v.z);lua.lua_call(S,3,1);return}
  if(v._t==='v3'||v._t==='c3'){lua.lua_rawgeti(S,REG,v._t==='v3'?refs.v3:refs.c3);if(v._t==='v3'){lua.lua_pushnumber(S,v.x);lua.lua_pushnumber(S,v.y);lua.lua_pushnumber(S,v.z)}else{lua.lua_pushnumber(S,v.r);lua.lua_pushnumber(S,v.g);lua.lua_pushnumber(S,v.b)}lua.lua_call(S,3,1);return}
  if(Array.isArray(v)){lua.lua_createtable(S,v.length,0);v.forEach((e,i)=>{pushJS(S,e);lua.lua_rawseti(S,-2,i+1)});return}
  lua.lua_pushnil(S)}
function raw(S,i,k){lua.lua_pushstring(S,tl(k));lua.lua_rawget(S,i);const t=lua.lua_type(S,-1);let r;
  if(t===lua.LUA_TNUMBER)r=lua.lua_tonumber(S,-1);else if(t===lua.LUA_TSTRING)r=tj(lua.lua_tostring(S,-1));else if(t===lua.LUA_TTABLE)r=toJS(S,-1);lua.lua_pop(S,1);return r}
function toJS(S,i){i=lua.lua_absindex(S,i);
  switch(lua.lua_type(S,i)){
    case lua.LUA_TBOOLEAN:return !!lua.lua_toboolean(S,i);case lua.LUA_TNUMBER:return lua.lua_tonumber(S,i);case lua.LUA_TSTRING:return tj(lua.lua_tostring(S,i));
    case lua.LUA_TFUNCTION:lua.lua_pushvalue(S,i);return {_fn:lauxlib.luaL_ref(S,REG)};
    case lua.LUA_TTABLE:{const h=raw(S,i,'__h');if(typeof h==='number'){const e=H.get(h);return e?e.o:undefined}
      const sub=k=>{lua.lua_pushstring(S,tl(k));lua.lua_rawget(S,i);let r=null;if(lua.lua_type(S,-1)===lua.LUA_TTABLE){const a=raw(S,lua.lua_gettop(S),'Scale'),b=raw(S,lua.lua_gettop(S),'Offset');if(typeof a==='number'&&typeof b==='number')r=[a,b]}lua.lua_pop(S,1);return r};
      const ux=sub('X'),uy=sub('Y');if(ux&&uy)return {_t:'u2',xs:ux[0],xo:ux[1],ys:uy[0],yo:uy[1]};
      const x=raw(S,i,'X'),y=raw(S,i,'Y'),z=raw(S,i,'Z');if(typeof x==='number'&&typeof y==='number'&&typeof z==='number')return {_t:'v3',x,y,z};
      const r=raw(S,i,'R'),g=raw(S,i,'G'),b=raw(S,i,'B');if(typeof r==='number'&&typeof g==='number'&&typeof b==='number')return {_t:'c3',r,g,b};
      const c=raw(S,i,'Color'),n=raw(S,i,'Name');if(c&&c._t==='c3')return {_t:'bc',name:n,c};return undefined}}
  return undefined}
const guard=fn=>S=>{try{return fn(S)}catch(e){lauxlib.luaL_error(S,tl(String(e&&e.message||e)))}};
const cget=guard(S=>{const h=H.get(lua.lua_tointeger(S,1)),key=tj(lua.lua_tostring(S,2)),V=k=>{lua.lua_pushstring(S,tl(k))};
  if(!h){V('v');lua.lua_pushnil(S);return 2}
  if(key==='__tostring'){V('v');pushJS(S,h.s.str?h.s.str(h.o):'Instance');return 2}
  const p=h.s.props&&h.s.props[key];if(p){V('v');pushJS(S,p.g(h.o));return 2}
  if(h.s.methods&&h.s.methods[key]){V('m');lua.lua_pushnil(S);return 2}
  const v=h.s.index?h.s.index(h.o,key):undefined;V('v');pushJS(S,v);return 2});
const cset=guard(S=>{const h=H.get(lua.lua_tointeger(S,1)),key=tj(lua.lua_tostring(S,2));const p=h&&h.s.props&&h.s.props[key];
  if(!p||!p.s)throw new Error('cannot set property "'+key+'"'+(h&&h.s&&h.s.str?' of '+h.s.str(h.o):''));p.s(h.o,toJS(S,3));return 0});
const ccall=guard(S=>{const h=H.get(lua.lua_tointeger(S,1)),key=tj(lua.lua_tostring(S,2)),n=lua.lua_gettop(S),a=[];for(let i=3;i<=n;i++)a.push(toJS(S,i));
  const m=h&&h.s.methods&&h.s.methods[key];if(!m)throw new Error('"'+key+'" is not a method');pushJS(S,m(h.o,...a));return 1});
const cnow=S=>{lua.lua_pushnumber(S,host.now?host.now(lua.lua_tointeger(S,1)):(lua.lua_tointeger(S,1)?performance.now()/1000:Date.now()/1000));return 1};
const cout=S=>{const n=lua.lua_gettop(S),a=[];for(let i=2;i<=n;i++)a.push(tj(lauxlib.luaL_tolstring(S,i))),lua.lua_pop(S,1);out(a.join('\t'),lua.lua_tointeger(S,1)===1);return 0};
const cnew=guard(S=>{pushJS(S,host.newInstance(toJS(S,1),toJS(S,2)));return 1});
const cspawn=S=>{const n=lua.lua_gettop(S),co=lua.lua_newthread(S);lua.lua_pop(S,1);lua.lua_xmove(S,co,n);defer(co,n-1,0);return 0};
function defer(co,nargs,ms){const id=setTimeout(()=>{timers.delete(id);step(co,nargs)},ms);timers.add(id)}
function step(co,nargs,el){if(!alive)return;t0=performance.now();killed=false;hk=0;
  if(el!==undefined){lua.lua_pushnumber(co,el);nargs=1}
  const st=lua.lua_resume(co,L,nargs);
  if(st===lua.LUA_YIELD){const top=lua.lua_gettop(co);
    if(killed||top===0){out('Script stopped: it ran too long without wait() (infinite loop?)',true);return}
    const s=Math.max(0.03,Math.min(3600,lua.lua_tonumber(co,top)||0));lua.lua_settop(co,0);
    const id=setTimeout(()=>{timers.delete(id);step(co,0,s)},s*1000);timers.add(id)}
  else if(st!==lua.LUA_OK){out(tj(lua.lua_tostring(co,-1)),true)}}
function runFn(f,args){const co=lua.lua_newthread(L);lua.lua_pop(L,1);
  lua.lua_rawgeti(L,REG,f._fn);args.forEach(a=>pushJS(L,a));lua.lua_xmove(L,co,1+args.length);defer(co,args.length,0)}
lua.lua_sethook(L,(S,ar)=>{if(host.budget?(++hk>host.budget):(performance.now()-t0>SLICE)){killed=true;lua.lua_yield(S,0)}},lua.LUA_MASKCOUNT,2000);
const PRELUDE=`
local pb=__pb;__pb=nil
local get,set,call,out,spawn,new,now=pb.get,pb.set,pb.call,pb.out,pb.spawn,pb.new,pb.now
local load,ts,fl,sr,ty=load,tostring,math.floor,string.rep,type
local fmt,all
local function unwrap(ok,...) if ok then return ... end local e=... if type(e)=='string' then e=e:gsub('^prelude:%d+: ','') end error(e,3) end
local cache=setmetatable({},{__mode='v'})
local MT={}
local AL={remove='Destroy',Remove='Destroy',children='GetChildren',getChildren='GetChildren'}
local function waitForChild(self,name,limit) limit=limit or 5 local waited=0 while true do local c=self:FindFirstChild(name) if c then return c end if waited>=limit then return nil end wait(0.05) waited=waited+0.05 end end
MT.__index=function(t,k) if k=='WaitForChild' then return waitForChild end local h=rawget(t,'__h') local kind,v=get(h,k) if kind=='m' then return function(_,...) return unwrap(pcall(call,h,k,...)) end end
  if v==nil and type(k)=='string' then local k2=AL[k] or (k:sub(1,1):upper()..k:sub(2)) if k2~=k then kind,v=get(h,k2) if kind=='m' then return function(_,...) return unwrap(pcall(call,h,k2,...)) end end end end
  return v end
MT.__newindex=function(t,k,v) unwrap(pcall(set,rawget(t,'__h'),k,v)) end
MT.__tostring=function(t) local _,v=get(rawget(t,'__h'),'__tostring') return v end
local function mkh(id) local t=cache[id] if not t then t=setmetatable({__h=id},MT) cache[id]=t end return t end
local V3={}
V3.__index=function(t,k) local m=rawget(V3,k) if m then return m end if k=='Magnitude' then return math.sqrt(t.X*t.X+t.Y*t.Y+t.Z*t.Z) end if k=='Unit' then local l=math.sqrt(t.X*t.X+t.Y*t.Y+t.Z*t.Z) if l==0 then return t end return V3.new(t.X/l,t.Y/l,t.Z/l) end end
function V3.new(x,y,z) return setmetatable({X=x or 0,Y=y or 0,Z=z or 0},V3) end
V3.__add=function(a,b) return V3.new(a.X+b.X,a.Y+b.Y,a.Z+b.Z) end
V3.__sub=function(a,b) return V3.new(a.X-b.X,a.Y-b.Y,a.Z-b.Z) end
V3.__mul=function(a,b) if type(a)=='number' then a,b=b,a end if type(b)=='number' then return V3.new(a.X*b,a.Y*b,a.Z*b) end return V3.new(a.X*b.X,a.Y*b.Y,a.Z*b.Z) end
V3.__div=function(a,b) if type(b)=='number' then return V3.new(a.X/b,a.Y/b,a.Z/b) end return V3.new(a.X/b.X,a.Y/b.Y,a.Z/b.Z) end
V3.__unm=function(a) return V3.new(-a.X,-a.Y,-a.Z) end
V3.__eq=function(a,b) return a.X==b.X and a.Y==b.Y and a.Z==b.Z end
V3.__tostring=function(a) return fmt(a.X)..', '..fmt(a.Y)..', '..fmt(a.Z) end
Vector3={new=V3.new,zero=V3.new(0,0,0),one=V3.new(1,1,1)}
local C3={} C3.__index=C3
function C3.new(r,g,b) return setmetatable({R=r or 0,G=g or 0,B=b or 0},C3) end
C3.__tostring=function(c) return fmt(c.R)..', '..fmt(c.G)..', '..fmt(c.B) end
Color3={new=C3.new,fromRGB=function(r,g,b) return C3.new((r or 0)/255,(g or 0)/255,(b or 0)/255) end}
UDim2={}
UDim2.__index=UDim2
UDim2.new=function(xs,xo,ys,yo) return setmetatable({X={Scale=xs or 0,Offset=xo or 0},Y={Scale=ys or 0,Offset=yo or 0}},UDim2) end
UDim2.fromOffset=function(x,y) return UDim2.new(0,x,0,y) end
UDim2.fromScale=function(x,y) return UDim2.new(x,0,y,0) end
UDim2.__tostring=function(u) return '{'..u.X.Scale..', '..u.X.Offset..'}, {'..u.Y.Scale..', '..u.Y.Offset..'}' end
local CF={}
CF.__index=function(t,k) local m=rawget(CF,k) if m then return m end if k=='Position' or k=='p' then return V3.new(t.X,t.Y,t.Z) end end
function CF.new(x,y,z) if type(x)=='table' then return setmetatable({X=x.X or 0,Y=x.Y or 0,Z=x.Z or 0},CF) end return setmetatable({X=x or 0,Y=y or 0,Z=z or 0},CF) end
CF.__mul=function(a,b) if getmetatable(b)==CF then return CF.new(a.X+b.X,a.Y+b.Y,a.Z+b.Z) end return V3.new(a.X+b.X,a.Y+b.Y,a.Z+b.Z) end
CF.__add=function(a,b) return CF.new(a.X+b.X,a.Y+b.Y,a.Z+b.Z) end
CF.__sub=function(a,b) return CF.new(a.X-b.X,a.Y-b.Y,a.Z-b.Z) end
CF.__eq=function(a,b) return a.X==b.X and a.Y==b.Y and a.Z==b.Z end
CF.__tostring=function(a) return fmt(a.X)..', '..fmt(a.Y)..', '..fmt(a.Z) end
CFrame={new=CF.new,Angles=function() return CF.new(0,0,0) end,identity=CF.new(0,0,0)}
local BC={['Bright red']={196,40,28},['Bright blue']={13,105,172},['Bright green']={75,151,75},['Bright yellow']={245,205,48},['White']={242,243,243},['Black']={27,42,53},['Medium stone grey']={163,162,165},['Really red']={255,0,0},['Really blue']={0,0,255},['Lime green']={0,255,0},['Hot pink']={255,102,204},['Bright orange']={218,133,65}}
BrickColor={new=function(n) local c=BC[n] or BC['Medium stone grey'] return {Name=BC[n] and n or 'Medium stone grey',Color=Color3.fromRGB(c[1],c[2],c[3])} end}
function fmt(v) if math.type(v)=='float' and v==fl(v) and math.abs(v)<1e15 then return string.format('%d',v) end return ts(v) end
function all(...) local a={} for i=1,select('#',...) do a[i]=fmt((select(i,...))) end return table.concat(a,'\\t') end
function print(...) out(0,all(...)) end
function warn(...) out(1,all(...)) end
tostring=fmt
function typeof(v) local t=ty(v) if t=='table' then if rawget(v,'__h') then return 'Instance' elseif getmetatable(v)==V3 then return 'Vector3' elseif getmetatable(v)==C3 then return 'Color3' end end return t end
function wait(t) return coroutine.yield(t or 0.03) end
local task={wait=wait,spawn=function(f,...) spawn(f,...) end,defer=function(f,...) spawn(f,...) end}
task.delay=function(t,f,...) local a=table.pack(...) spawn(function() wait(t) f(table.unpack(a,1,a.n)) end) end
_G.task=task _G.spawn=function(f,...) spawn(f,...) end _G.delay=task.delay
function tick() return now(0) end function time() return now(1) end
Instance={new=function(c,p) return unwrap(pcall(new,c,p)) end}
unpack=table.unpack table.getn=function(t) return #t end math.pow=function(a,b) return a^b end math.mod=math.fmod string.gfind=string.gmatch
table.maxn=function(t) local m=0 for k in pairs(t) do if type(k)=='number' and k>m then m=k end end return m end
local rep=string.rep string.rep=function(s,n,sep) if #s*(n>0 and n or 0)>1000000 then error('string.rep: result too large',2) end return rep(s,n,sep) end
function loadstring(s,n) if type(s)~='string' then return nil,'string expected' end return load(s,n or '=loadstring','t',_G) end
_G.Wait=wait _G.Spawn=_G.spawn _G.Delay=_G.delay
local dbg=debug
local function envIdx(f) local i=1 while true do local n=dbg.getupvalue(f,i) if n==nil then return nil end if n=='_ENV' then return i end i=i+1 end end
function setfenv(f,t) if type(f)~='function' then error('setfenv: only functions are supported',2) end local i=envIdx(f) if i then dbg.upvaluejoin(f,i,function() return t end,1) end return f end
function getfenv(f) if type(f)~='function' then return _G end local i=envIdx(f) if not i then return _G end local _,v=dbg.getupvalue(f,i) return v end
local sf=string.format
string.format=function(f,...) local a=table.pack(...) local n=0
  for sp in tostring(f):gmatch('%%[^%a%%]*([%a%%])') do if sp~='%' then n=n+1 if (sp=='d' or sp=='i' or sp=='o' or sp=='x' or sp=='X' or sp=='c') and math.type(a[n])=='float' then local x=a[n] a[n]=x>=0 and fl(x) or -fl(-x) end end end
  return sf(f,table.unpack(a,1,a.n)) end
debug=nil
return {mkh=mkh,v3=V3.new,c3=C3.new,cf=CF.new,u2=UDim2.new,env=function(s) return setmetatable({script=s},{__index=_G}) end}
`;
// host clock (os is not exposed to scripts)
lua.lua_createtable(L,0,6);for(const [k,f] of [['get',cget],['set',cset],['call',ccall],['out',cout],['spawn',cspawn],['new',cnew],['now',cnow]]){lua.lua_pushjsfunction(L,f);lua.lua_setfield(L,-2,tl(k))}lua.lua_setglobal(L,tl('__pb'));
if(lauxlib.luaL_loadbuffer(L,tl(PRELUDE),PRELUDE.length,tl('=prelude'))!==lua.LUA_OK||lua.lua_pcall(L,0,1,0)!==lua.LUA_OK)throw new Error('Lua prelude failed: '+tj(lua.lua_tostring(L,-1)));
for(const k of ['mkh','v3','c3','cf','u2','env']){lua.lua_getfield(L,-1,tl(k));refs[k]=lauxlib.luaL_ref(L,REG)}lua.lua_pop(L,1);
for(const k of ['dofile','loadfile','load','collectgarbage','os_clock','rawequal']){lua.lua_pushnil(L);lua.lua_setglobal(L,tl(k))}
return {Sig,wrap,
  setGlobal(n,v){pushJS(L,v);lua.lua_setglobal(L,tl(n))},
  run(code,name,scriptV){const co=lua.lua_newthread(L);lua.lua_pop(L,1);
    if(String(code).charCodeAt(0)===27){out(name+': precompiled chunks are not allowed',true);return}
    if(lauxlib.luaL_loadbufferx(co,tl(code),tl(code).length,tl('='+name),tl('t'))!==lua.LUA_OK){out(tj(lua.lua_tostring(co,-1)),true);return}
    lua.lua_rawgeti(L,REG,refs.env);pushJS(L,scriptV);lua.lua_call(L,1,1);lua.lua_xmove(L,co,1);lua.lua_setupvalue(co,-2,1);defer(co,0,0)},
  stop(){alive=false;timers.forEach(clearTimeout);timers.clear()},
  get alive(){return alive}};
};
})(typeof window!=='undefined'?window:globalThis);

const PBLua = globalThis.PBLua;

const LIM = { players: 20, parts: 1500, scripts: 50, code: 30000, totalCode: 200000, msg: 4096, budget: 3000, burst: 80, perSec: 40, name: 24 };
const PR = 0.9, PH = 5;                                   // player radius / height (same numbers as the client physics)
const WORLD_RE = /^(u:[0-9a-f-]{36}|[A-Za-z0-9_-]{1,40})$/i;
const ROOM_RE = /^[A-Za-z0-9_:.#-]{1,80}$/;

const num = (v, d = 0, lo = -1e6, hi = 1e6) => { v = +v; return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const str = (v, max, d = '') => (typeof v === 'string' ? v : d).replace(/[\u0000-\u001f<>]/g, '').slice(0, max);
const hex = (v, d = '#a3a2a5') => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d);
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });

function originOk(origin, env) {
  const list = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (list.includes('*')) return true;
  if (!origin || origin === 'null') return env.ALLOW_NULL_ORIGIN !== '0';     // desktop app (file://) / non-browser clients
  return list.includes(origin);
}

export default {
  async fetch(req, env) {
    if (req.headers.get('Upgrade') !== 'websocket') return json({ ok: true, service: 'poliblocks-server', protocol: 1 });
    if (!originOk(req.headers.get('Origin') || '', env)) return new Response('forbidden origin', { status: 403 });
    const room = (new URL(req.url).searchParams.get('room') || '').trim();
    if (!ROOM_RE.test(room)) return new Response('bad room', { status: 400 });
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(req);
  },
};

export class Room {
  constructor(state, env) {
    this.env = env;
    this.players = new Map(); this.nextPid = 0;
    this.reset();
  }
  reset() {
    this.world = null; this.loading = null; this.scripts = [];
    this.parts = new Map(); this.created = new Set(); this.deleted = new Set(); this.delta = new Map();
    this.insts = new Map(); this.iid = 0; this.pid = 0;
    this.pendParts = new Map(); this.pendInsts = []; this.flushT = null;
    this.engine = null; this.poll = null; this.hookPlayer = null; this.t0 = Date.now();
  }
  log(...a) { console.log('[room]', ...a); }

  // ------------------------------------------------------------------ sockets
  async fetch(req) {
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const P = { ws: server, id: 0, joined: false, joining: false, tokens: LIM.burst, last: Date.now(), pos: { x: 0, y: 5, z: 0 }, hum: { Health: 100, MaxHealth: 100, WalkSpeed: 16, JumpPower: 46 }, char: null, kids: [] };
    server.addEventListener('message', e => this.onMessage(P, e).catch(err => this.log('message error', err && (err.stack || err.message))));
    setTimeout(() => { if (!P.joined && !P.joining) { try { server.close(1008, 'no hello'); } catch (e) {} } }, 10000);
    server.addEventListener('close', () => this.leave(P));
    server.addEventListener('error', () => this.leave(P));
    return new Response(null, { status: 101, webSocket: client });
  }
  send(P, o) { try { P.ws.send(JSON.stringify(o)); } catch (e) { /* closed */ } }
  broadcast(o, except) { const s = JSON.stringify(o); for (const P of this.players.values()) if (P !== except) { try { P.ws.send(s); } catch (e) {} } }

  async onMessage(P, ev) {
    const raw = typeof ev.data === 'string' ? ev.data : '';
    if (!raw || raw.length > LIM.msg) { try { P.ws.close(1009, 'message too big'); } catch (e) {} return; }
    const now = Date.now(); P.tokens = Math.min(LIM.burst, P.tokens + (now - P.last) / 1000 * LIM.perSec); P.last = now;
    if (--P.tokens < 0) { try { P.ws.close(1008, 'rate limit'); } catch (e) {} return; }
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'hello') return this.hello(P, m);
    if (m.t === 'ping') return this.send(P, { t: 'pong', c: num(m.c), s: Date.now(), u: (Date.now() - this.t0) / 1000 });
    if (!P.joined) return;
    if (m.t === 'pos') { P.pos = { x: num(m.x, P.pos.x, -1e5, 1e5), y: num(m.y, P.pos.y, -1e5, 1e5), z: num(m.z, P.pos.z, -1e5, 1e5) }; return; }
    if (m.t === 'hum') return this.humFromClient(P, num(m.hp, P.hum.Health, 0, 1e6), num(m.max, P.hum.MaxHealth, 1, 1e6));
    if (m.t === 'char') return this.charAdded(P, m);
    if (m.t === 'chat') { const t = str(m.text, 200); if (t && this.engine) P.sigChat.fire(t); return; }
  }

  // ------------------------------------------------------------------ join / leave
  async hello(P, m) {
    if (P.joined || P.joining) return; P.joining = true;
    if (this.players.size >= LIM.players) { this.send(P, { t: 'error', reason: 'room_full' }); try { P.ws.close(1013, 'room full'); } catch (e) {} return; }
    const world = str(m.world, 80);
    if (!WORLD_RE.test(world)) { this.send(P, { t: 'error', reason: 'bad_world' }); try { P.ws.close(1008, 'bad world'); } catch (e) {} return; }
    if (this.world && this.world !== world) { this.send(P, { t: 'error', reason: 'room_world_mismatch' }); try { P.ws.close(1008, 'world mismatch'); } catch (e) {} return; }
    // identity: only a verified Supabase session gives an account name (scripts use names for admin checks, so they must not be spoofable)
    let name = null, badge = null;
    const who = await this.verify(m.token);
    if (who) { P.uid = who.uid; name = who.name; badge = who.badge; }
    if (!name) { const g = str(m.name, 16); name = /^Guest \d{4}$/.test(g) ? g : 'Guest ' + String(1000 + Math.floor(Math.random() * 9000)); }
    for (const Q of this.players.values()) {                                   // same account twice: the newer connection wins
      if (P.uid && Q.uid === P.uid) { this.leave(Q); try { Q.ws.close(1000, 'replaced'); } catch (e) {} }
      else if (Q.name === name) name = 'Guest ' + String(1000 + Math.floor(Math.random() * 9000));
    }
    P.name = name; P.badge = badge;
    try { await this.ensureWorld(world); } catch (e) { this.log('world load failed', e && e.message); }
    if (P.ws.readyState !== 1) return;
    if (this.world !== world) { this.send(P, { t: 'error', reason: 'room_world_mismatch' }); try { P.ws.close(1008, 'world mismatch'); } catch (e) {} return; }
    P.id = ++this.nextPid; P.joined = true; this.players.set(P.id, P);
    if (this.engine) this.hookPlayer(P);
    this.send(P, { t: 'welcome', id: P.id, name: P.name, badge: P.badge, verified: !!P.uid, serverTime: Date.now(), uptime: (Date.now() - this.t0) / 1000,
      players: [...this.players.values()].filter(Q => Q !== P).map(Q => ({ id: Q.id, name: Q.name, badge: Q.badge })), state: this.snapshot() });
    this.broadcast({ t: 'join', id: P.id, name: P.name, badge: P.badge }, P);
    const first = !this.engine;
    if (first) this.startEngine();
    setTimeout(() => { if (this.engine && this.players.get(P.id) === P) { P.announced = true; this.engine.sigs.added.fire(this.engine.playerH(P)); } }, first ? 80 : 0);
  }
  leave(P) {
    if (!P.joined) return; P.joined = false;
    try { if (this.engine) this.engine.sigs.removing.fire(this.engine.playerH(P)); } catch (e) {}
    this.players.delete(P.id); this.broadcast({ t: 'leave', id: P.id });
    if (this.players.size === 0) { this.stopEngine(); this.reset(); this.log('room empty -> reset'); }
  }
  async verify(token) {
    const e = this.env; if (typeof token !== 'string' || token.length < 20 || token.length > 4000 || !e.SUPABASE_URL) return null;
    try {
      const r = await this.sb('/auth/v1/user', { headers: { Authorization: 'Bearer ' + token } });
      if (!r.ok) return null; const u = await r.json(); if (!u || typeof u.id !== 'string') return null;
      const pr = await this.sb('/rest/v1/rpc/poliblocks_profiles', { method: 'POST', body: JSON.stringify({ p_ids: [u.id], p_no: null }) });
      const rows = pr.ok ? await pr.json() : [], row = Array.isArray(rows) ? rows[0] : null;
      if (!row || !row.nickname) return null;                                  // no profile row -> treated as a guest
      return { uid: u.id, name: str(row.nickname, LIM.name, 'Player'), badge: row.role === 'owner' || row.role === 'admin' ? row.role : row.verified ? 'verified' : null };
    } catch (err) { this.log('verify failed:', err && err.message); return null; }
  }
  async sb(path, init = {}) {
    const e = this.env, ac = new AbortController(), t = setTimeout(() => ac.abort(), 8000);
    try { return await fetch(e.SUPABASE_URL + path, { ...init, signal: ac.signal, headers: { apikey: e.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + e.SUPABASE_ANON_KEY, 'content-type': 'application/json', accept: 'application/json', ...(init.headers || {}) } }); }
    finally { clearTimeout(t); }
  }

  // ------------------------------------------------------------------ world
  ensureWorld(world) { if (!this.loading) { this.world = world; this.loading = this.loadWorld(world); } return this.loading; }
  async loadWorld(world) {
    let map = null, scripts = [];
    if (world.startsWith('u:') && this.env.SUPABASE_URL) {
      const id = world.slice(2);
      for (const col of ['data', 'map_data']) {
        try { const r = await this.sb('/rest/v1/worlds?id=eq.' + id + '&select=' + col); if (!r.ok) { this.log('worlds', col, 'HTTP', r.status); continue; } const a = await r.json();
          if (Array.isArray(a) && a[0] && a[0][col]) { map = typeof a[0][col] === 'string' ? JSON.parse(a[0][col]) : a[0][col]; break; } } catch (e) { this.log('worlds', col, 'failed:', e && e.message); }
      }
      try {
        // ServerScripts are only returned to this server (shared secret); the public function hands clients LocalScripts only
        const key = this.env.SERVER_KEY; if (!key) this.log('SERVER_KEY is not set: ServerScripts cannot be loaded (see wrangler.toml)');
        const r = await this.sb('/rest/v1/rpc/' + (key ? 'poliblocks_get_server_scripts' : 'poliblocks_get_scripts'), { method: 'POST', body: JSON.stringify(key ? { p_id: id, p_key: key } : { p_id: id }) });
        if (r.ok) scripts = await r.json(); else this.log('scripts rpc HTTP', r.status);
      } catch (e) { this.log('scripts rpc failed:', e && e.message); }
      if (!Array.isArray(scripts) || !scripts.length) scripts = map && Array.isArray(map.sc) ? map.sc : [];
    }
    this.parts = new Map();
    const src = map && Array.isArray(map.p) ? map.p.slice(0, LIM.parts) : [];
    src.forEach((q, i) => {
      if (!q || typeof q !== 'object') return;
      const key = q.u ? 'b' + (q.u | 0) : 'i' + i;
      this.parts.set(key, { key, cls: q.spawn ? 'SpawnLocation' : 'Part', nm: str(q.nm, 40, 'Part'), x: num(q.x), y: num(q.y), z: num(q.z), sw: num(q.sw, 4, .2, 2048), sh: num(q.sh, 1, .2, 2048), sd: num(q.sd, 2, .2, 2048),
        col: hex(q.col), tr: 0, anch: !(q.anch === 0 || q.anch === false), cc: !q.ghost, kids: [] });
    });
    let total = 0; this.scripts = [];
    for (const s of Array.isArray(scripts) ? scripts : []) {
      if (!s || typeof s !== 'object' || this.scripts.length >= LIM.scripts) continue;
      const code = typeof s.code === 'string' ? s.code.slice(0, LIM.code) : ''; total += code.length; if (total > LIM.totalCode) break;
      this.scripts.push({ n: str(s.n, 40, 'Script'), t: s.t === 'L' || s.t === 'M' ? s.t : 'S', code, par: /^[A-Za-z0-9_]{1,40}$/.test(s.par || '') ? s.par : 'ServerScriptService' });
    }
    this.log('world', world, 'parts', this.parts.size, 'scripts', this.scripts.length, '(server runs', this.scripts.filter(s => s.t === 'S').length + ')');
  }
  snapshot() {
    const created = []; for (const k of this.created) { const r = this.parts.get(k); if (r) created.push({ k, cls: r.cls, p: this.props(r) }); }
    const parts = {}; for (const [k, d] of this.delta) if (!this.created.has(k)) parts[k] = d;
    const insts = []; for (const i of this.insts.values()) if (i.par) insts.push({ op: 'new', id: i.id, cls: i.cls, nm: i.nm, v: i.val, par: this.ref(i.par) });
    return { created, deleted: [...this.deleted], parts, insts };
  }
  props(r) { return { Name: r.nm, Position: [r.x, r.y, r.z], Size: [r.sw, r.sh, r.sd], Color: r.col, Transparency: r.tr, Anchored: r.anch, CanCollide: r.cc }; }
  ref(p) { if (p === 'ws') return { k: 'ws' }; if (p && p.id && p.ws) return { k: 'plr', id: p.id }; if (p && p.key) return { k: 'part', key: p.key }; if (p && p.cls) return { k: 'inst', id: p.id }; return null; }

  // ------------------------------------------------------------------ batching of world changes
  markPart(r, props) {
    if (r.pend) return;
    if (!this.created.has(r.key)) this.delta.set(r.key, Object.assign(this.delta.get(r.key) || {}, props));
    this.pendParts.set(r.key, Object.assign(this.pendParts.get(r.key) || {}, props)); this.schedule();
  }
  markInst(o) { this.pendInsts.push(o); this.schedule(); }
  schedule() { if (!this.flushT) this.flushT = setTimeout(() => this.flush(), 50); }
  flush() {
    this.flushT = null;
    if (!this.pendParts.size && !this.pendInsts.length) return;
    const parts = [...this.pendParts].map(([k, p]) => ({ k, p })), insts = this.pendInsts;
    this.pendParts = new Map(); this.pendInsts = [];
    this.broadcast({ t: 'diff', parts, insts });
  }

  // ------------------------------------------------------------------ player state coming from clients
  humFromClient(P, hp, max) {
    const was = P.hum.Health; P.hum.MaxHealth = max; P.hum.Health = Math.min(hp, max);
    if (P.hum.Health !== was && this.engine) { P.sigHealth.fire(P.hum.Health); if (was > 0 && P.hum.Health <= 0) { P.sigDied.fire(); if (P.char) P.char.alive = false; } }
  }
  charAdded(P, m) {
    P.pos = { x: num(m.x, 0, -1e5, 1e5), y: num(m.y, 5, -1e5, 1e5), z: num(m.z, 0, -1e5, 1e5) };
    P.hum = { Health: num(m.hp, 100, 0, 1e6), MaxHealth: num(m.max, 100, 1, 1e6), WalkSpeed: num(m.ws, 16, 0, 1000), JumpPower: num(m.jp, 46, 0, 1000) };
    P.char = { alive: true, n: ++this.pid };
    if (this.engine) P.sigCharAdded.fire(this.engine.charH(P));
  }

  // ------------------------------------------------------------------ Lua
  stopEngine() { if (this.poll) { clearInterval(this.poll); this.poll = null; } if (this.engine) { this.engine.stop(); this.engine = null; } }
  startEngine() {
    const room = this, v3 = (x, y, z) => ({ _t: 'v3', x, y, z });
    const E = PBLua(fengari, { out: (m, e) => console.log('[lua' + (e ? ' ERR' : '') + ']', m), newInstance: (c, par) => newInstance(c, par),
      now: k => k ? (Date.now() - room.t0) / 1000 : Date.now() / 1000, budget: LIM.budget });
    const WSO = {}, PSO = {}, GAMEO = {}, SERV = {}, touch = new Set(), lastTouch = new Map();
    const sigs = { added: new E.Sig(), removing: new E.Sig() };
    const sigH = s => E.wrap(s, SIG), SIG = { methods: { Connect: (s, fn) => { if (!fn || fn._fn === undefined) throw new Error('Connect expects a function'); return E.wrap(s.connect(fn), CONN); } } },
      CONN = { props: { Connected: { g: c => c.on } }, methods: { Disconnect: c => { c.on = false; } } };
    const hc = h => { const n = parseInt(String(h).replace('#', ''), 16) || 0; return { _t: 'c3', r: (n >> 16 & 255) / 255, g: (n >> 8 & 255) / 255, b: (n & 255) / 255 }; };
    const ch = c => '#' + [c.r, c.g, c.b].map(x => Math.round(Math.max(0, Math.min(1, +x || 0)) * 255).toString(16).padStart(2, '0')).join('');
    const WSH = () => E.wrap(WSO, WSS), partH = r => E.wrap(r, PART), instH = i => E.wrap(i, INST), playerH = P => E.wrap(P, PLR), charH = P => E.wrap(P.cobj || (P.cobj = { P }), CHR), humH = P => E.wrap(P.hobj || (P.hobj = { P }), HUMS);
    const bodies = new Map(), bodyH = (P, n) => { const k = P.id + n; let b = bodies.get(k); if (!b) { b = { P, n }; bodies.set(k, b); } return E.wrap(b, BDY); };
    const byName = n => { for (const r of room.parts.values()) if (r.nm === n) return r; return null; };
    const bounds = r => ({ a: r.x - r.sw / 2, b: r.x + r.sw / 2, c: r.y - r.sh / 2, d: r.y + r.sh / 2, e: r.z - r.sd / 2, f: r.z + r.sd / 2 });
    const need = (v, t) => { if (!v || v._t !== t) throw new Error('expected a ' + (t === 'v3' ? 'Vector3' : 'Color3')); return v; };
    const tp = (P, x, y, z) => { P.pos = { x: num(x, 0, -1e5, 1e5), y: num(y, 0, -1e5, 1e5), z: num(z, 0, -1e5, 1e5) }; room.send(P, { t: 'plr', op: 'tp', x: P.pos.x, y: P.pos.y, z: P.pos.z }); };
    const setHum = (P, prop, v) => {
      const h = P.hum, was = h.Health;
      if (prop === 'Health') h.Health = Math.min(num(v, 0, 0, 1e6), h.MaxHealth);
      else if (prop === 'MaxHealth') { h.MaxHealth = num(v, 100, 1, 1e6); h.Health = Math.min(h.Health, h.MaxHealth); }
      else h[prop] = num(v, prop === 'WalkSpeed' ? 16 : 46, 0, 1000);
      room.send(P, { t: 'plr', op: 'hum', prop, value: h[prop] });
      if (prop === 'MaxHealth') room.send(P, { t: 'plr', op: 'hum', prop: 'Health', value: h.Health });
      if (h.Health !== was) { P.sigHealth.fire(h.Health); if (was > 0 && h.Health <= 0) { P.sigDied.fire(); if (P.char) P.char.alive = false; } }
    };
    // ---- parts
    const attach = r => {
      if (!r.pend) return; if (room.parts.size >= LIM.parts) throw new Error('Part limit (' + LIM.parts + ') reached');
      r.pend = false; r.key = 'n' + (++room.pid); room.parts.set(r.key, r); room.created.add(r.key);
      room.markInst({ op: 'part', k: r.key, cls: r.cls, p: room.props(r) }); room.pendParts.delete(r.key);
    };
    const destroy = r => { if (r.pend || !room.parts.has(r.key)) return; room.parts.delete(r.key); touch.delete(r); room.created.delete(r.key); room.delta.delete(r.key); room.deleted.add(r.key); room.pendParts.delete(r.key); room.markInst({ op: 'delpart', k: r.key }); r.pend = true; r.key = null; };
    const misc = ['Material', 'Reflectance', 'TopSurface', 'BottomSurface', 'LeftSurface', 'RightSurface', 'FrontSurface', 'BackSurface', 'CastShadow', 'Locked', 'Massless', 'CanTouch', 'Shape', 'Orientation', 'Rotation', 'Velocity', 'RotVelocity', 'AssemblyLinearVelocity', 'AssemblyAngularVelocity', 'Archivable', 'CanQuery'];
    const move = (r, v) => { need(v, 'v3'); r.x = num(v.x); r.y = num(v.y); r.z = num(v.z); room.markPart(r, { Position: [r.x, r.y, r.z] }); };
    const PART = { str: r => r.nm, props: {
      Name: { g: r => r.nm, s: (r, v) => { r.nm = str(String(v), 40, 'Part'); room.markPart(r, { Name: r.nm }); } }, ClassName: { g: r => r.cls },
      Position: { g: r => v3(r.x, r.y, r.z), s: move }, CFrame: { g: r => ({ _t: 'cf', x: r.x, y: r.y, z: r.z }), s: move },
      Size: { g: r => v3(r.sw, r.sh, r.sd), s: (r, v) => { need(v, 'v3'); r.sw = num(v.x, 1, .2, 2048); r.sh = num(v.y, 1, .2, 2048); r.sd = num(v.z, 1, .2, 2048); room.markPart(r, { Size: [r.sw, r.sh, r.sd] }); } },
      Color: { g: r => hc(r.col), s: (r, v) => { need(v, 'c3'); r.col = ch(v); room.markPart(r, { Color: r.col }); } },
      BrickColor: { g: () => undefined, s: (r, v) => { if (!v || v._t !== 'bc') throw new Error('expected a BrickColor'); r.col = ch(v.c); room.markPart(r, { Color: r.col, BrickColor: v.name }); } },
      Transparency: { g: r => r.tr, s: (r, v) => { r.tr = num(v, 0, 0, 1); room.markPart(r, { Transparency: r.tr }); } },
      Anchored: { g: r => r.anch, s: (r, v) => { r.anch = !!v; room.markPart(r, { Anchored: r.anch }); } },
      CanCollide: { g: r => r.cc, s: (r, v) => { r.cc = !!v; room.markPart(r, { CanCollide: r.cc }); } },
      Parent: { g: r => r.pend ? null : WSH(), s: (r, v) => { if (v === WSO) attach(r); else if (v == null) destroy(r); else throw new Error('Parent must be workspace or nil'); } },
      Touched: { g: r => { r.sig = r.sig || new E.Sig(); touch.add(r); return sigH(r.sig); } },
      ...Object.fromEntries(misc.map(k => [k, { g: r => (r.misc || {})[k], s: (r, v) => { (r.misc || (r.misc = {}))[k] = v; } }])) },
      methods: { Destroy: r => { destroy(r); }, GetChildren: r => r.kids.map(instH), FindFirstChild: (r, n) => { const c = r.kids.find(k => k.nm === n); return c ? instH(c) : null; } },
      index: (r, k) => { const c = r.kids.find(x => x.nm === k); return c ? instH(c) : undefined; } };
    const WSS = { str: () => 'Workspace', props: { Name: { g: () => 'Workspace' }, ClassName: { g: () => 'Workspace' }, DistributedGameTime: { g: () => (Date.now() - room.t0) / 1000 } },
      methods: { FindFirstChild: (o, n) => { const r = byName(n); return r ? partH(r) : null; }, GetChildren: () => [...room.parts.values()].slice(0, 500).map(partH), GetServerTimeNow: () => Date.now() / 1000 },
      index: (o, k) => { const r = byName(k); return r ? partH(r) : undefined; } };
    // ---- Instances (Folder / Model / values), attachable to workspace, players, parts and other instances
    const attachInst = (i, par) => {
      if (i.par) { const L = i.par === 'ws' ? [] : i.par.kids; const x = L.indexOf(i); if (x >= 0) L.splice(x, 1); }
      i.par = par === 'ws' || par === WSO ? 'ws' : par || null;
      if (i.par && i.par !== 'ws') { if (!i.par.kids) throw new Error('that object cannot hold children'); if (i.par.kids.length >= 200) throw new Error('too many children'); i.par.kids.push(i); }
      if (i.par) { room.insts.set(i.id, i); room.markInst({ op: 'new', id: i.id, cls: i.cls, nm: i.nm, v: i.val, par: room.ref(i.par) }); }
      else { room.insts.delete(i.id); room.markInst({ op: 'del', id: i.id }); }
    };
    const isHolder = o => o && (o === WSO || (o.kids && (o.ws || o.cls || o.key)));
    const INST = { str: i => i.nm, props: {
      Name: { g: i => i.nm, s: (i, v) => { i.nm = str(String(v), 40, i.cls); if (i.par) room.markInst({ op: 'name', id: i.id, nm: i.nm }); } }, ClassName: { g: i => i.cls },
      Value: { g: i => i.val, s: (i, v) => { if (i.val === undefined) throw new Error(i.cls + ' has no Value');
        i.val = i.cls === 'IntValue' ? Math.round(num(v)) : i.cls === 'NumberValue' ? num(v) : i.cls === 'BoolValue' ? !!v : str(String(v), 200); if (i.par) room.markInst({ op: 'set', id: i.id, v: i.val }); } },
      Parent: { g: i => i.par === 'ws' ? WSH() : i.par && i.par.ws ? playerH(i.par) : i.par && i.par.key ? partH(i.par) : i.par ? instH(i.par) : null, s: (i, v) => { if (v == null) attachInst(i, null); else if (isHolder(v)) attachInst(i, v); else throw new Error('invalid Parent'); } } },
      methods: { Destroy: i => { attachInst(i, null); }, GetChildren: i => i.kids.map(instH), FindFirstChild: (i, n) => { const c = i.kids.find(k => k.nm === n); return c ? instH(c) : null; } },
      index: (i, k) => { const c = i.kids.find(x => x.nm === k); return c ? instH(c) : undefined; } };
    const newInstance = (cls, par) => {
      if (cls === 'Part' || cls === 'SpawnLocation') {
        const sl = cls === 'SpawnLocation', r = { pend: true, key: null, cls, nm: cls, x: 0, y: 5, z: 0, sw: sl ? 6 : 4, sh: 1, sd: sl ? 6 : 2, col: '#a3a2a5', tr: 0, anch: sl, cc: true, kids: [] };
        if (par === WSO) attach(r); return partH(r);
      }
      if (['Folder', 'Model', 'IntValue', 'NumberValue', 'StringValue', 'BoolValue'].includes(cls)) {
        const i = { id: ++room.iid, cls, nm: cls, par: null, kids: [], val: cls === 'IntValue' || cls === 'NumberValue' ? 0 : cls === 'StringValue' ? '' : cls === 'BoolValue' ? false : undefined };
        if (par != null) { if (!isHolder(par)) throw new Error('invalid Parent'); attachInst(i, par); } return instH(i);
      }
      throw new Error('Instance.new: unsupported class "' + cls + '"');
    };
    // ---- players
    const kids = { FindFirstChild: (P, n) => { const c = P.kids.find(k => k.nm === n); return c ? instH(c) : null; }, GetChildren: P => P.kids.map(instH) };
    const PLR = { str: P => P.name, props: { Name: { g: P => P.name }, DisplayName: { g: P => P.name }, ClassName: { g: () => 'Player' }, UserId: { g: () => 0 },
      Character: { g: P => P.char && P.char.alive ? charH(P) : null }, CharacterAdded: { g: P => sigH(P.sigCharAdded) }, Chatted: { g: P => sigH(P.sigChat) } },
      methods: { ...kids, LoadCharacter: P => { room.send(P, { t: 'plr', op: 'load' }); }, Kick: (P, why) => { room.send(P, { t: 'error', reason: 'kicked', message: str(String(why || ''), 100) }); try { P.ws.close(1000, 'kicked'); } catch (e) {} } },
      index: (P, k) => { const c = P.kids.find(x => x.nm === k); return c ? instH(c) : undefined; } };
    const CP = ['HumanoidRootPart', 'Head', 'Torso'];
    const CHR = { str: o => o.P.name, props: { Name: { g: o => o.P.name }, ClassName: { g: () => 'Model' }, Humanoid: { g: o => humH(o.P) }, HumanoidRootPart: { g: o => bodyH(o.P, 'HumanoidRootPart') }, Head: { g: o => bodyH(o.P, 'Head') }, Torso: { g: o => bodyH(o.P, 'Torso') } },
      methods: { FindFirstChild: (o, n) => n === 'Humanoid' ? humH(o.P) : CP.includes(n) ? bodyH(o.P, n) : null, GetChildren: o => [humH(o.P), ...CP.map(n => bodyH(o.P, n))] } };
    const HUMS = { str: () => 'Humanoid', props: { Name: { g: () => 'Humanoid' }, ClassName: { g: () => 'Humanoid' }, Parent: { g: o => charH(o.P) }, HealthChanged: { g: o => sigH(o.P.sigHealth) }, Died: { g: o => sigH(o.P.sigDied) },
      ...Object.fromEntries(['WalkSpeed', 'JumpPower', 'Health', 'MaxHealth'].map(k => [k, { g: o => o.P.hum[k], s: (o, v) => setHum(o.P, k, v) }])) },
      methods: { TakeDamage: (o, n) => { setHum(o.P, 'Health', o.P.hum.Health - Math.max(0, num(n))); } } };
    const BDY = { str: b => b.n, props: { Name: { g: b => b.n }, ClassName: { g: () => 'Part' }, Parent: { g: b => charH(b.P) },
      Position: { g: b => v3(b.P.pos.x, b.P.pos.y + (b.n === 'Head' ? 4.5 : 3), b.P.pos.z), s: (b, v) => { need(v, 'v3'); tp(b.P, v.x, v.y - (b.n === 'Head' ? 4.5 : 3), v.z); } },
      CFrame: { g: b => ({ _t: 'cf', x: b.P.pos.x, y: b.P.pos.y + (b.n === 'Head' ? 4.5 : 3), z: b.P.pos.z }), s: (b, v) => { need(v, 'v3'); tp(b.P, v.x, v.y - (b.n === 'Head' ? 4.5 : 3), v.z); } } } };
    const PLS = { str: () => 'Players', props: { Name: { g: () => 'Players' }, ClassName: { g: () => 'Players' }, PlayerAdded: { g: () => sigH(sigs.added) }, PlayerRemoving: { g: () => sigH(sigs.removing) } },
      methods: { GetPlayers: () => [...room.players.values()].filter(P => P.announced).map(playerH), FindFirstChild: (o, n) => { for (const P of room.players.values()) if (P.announced && P.name === n) return playerH(P); return null; },
        GetPlayerFromCharacter: (o, c) => c && c.P && room.players.get(c.P.id) === c.P ? playerH(c.P) : null } };
    const GAME = { str: () => 'Game', props: { Name: { g: () => 'Game' }, Players: { g: () => E.wrap(PSO, PLS) }, Workspace: { g: WSH } }, methods: { GetService: (o, n) => n === 'Players' ? E.wrap(PSO, PLS) : n === 'Workspace' ? WSH() : null } };
    const SVC = { str: o => o.n, props: { Name: { g: o => o.n }, ClassName: { g: () => 'Service' } } };
    const parentOf = s => { const k = s.par || 'ServerScriptService'; if (k === 'Workspace') return WSH(); if (k[0] === 'b' || k[0] === 'i') { const r = room.parts.get(k); if (r) return partH(r); } return E.wrap(SERV[k] || (SERV[k] = { n: k }), SVC); };
    const SCRS = { str: s => s.n, props: { Name: { g: s => s.n }, ClassName: { g: () => 'Script' }, Parent: { g: parentOf } } };
    // per-player signals live on the player record
    const hookPlayer = P => { P.sigChat = new E.Sig(); P.sigCharAdded = new E.Sig(); P.sigHealth = new E.Sig(); P.sigDied = new E.Sig(); };
    for (const P of room.players.values()) hookPlayer(P);
    room.hookPlayer = hookPlayer;
    E.setGlobal('game', E.wrap(GAMEO, GAME)); E.setGlobal('workspace', WSH());
    for (const s of room.scripts) if (s.t === 'S') E.run(s.code, s.n, E.wrap(s, SCRS));
    // Part.Touched: players' positions against the parts that have connections
    room.poll = setInterval(() => {
      try {
        const now = Date.now();
        for (const r of touch) { if (r.pend || !r.sig || !r.sig.n) continue; const b = bounds(r);
          for (const P of room.players.values()) { if (!P.char || !P.char.alive) continue; const p = P.pos;
            if (p.x + PR > b.a - .05 && p.x - PR < b.b + .05 && p.z + PR > b.e - .05 && p.z - PR < b.f + .05 && p.y < b.d + .25 && p.y + PH > b.c - .05) {
              const k = r.key + ':' + P.id; if (now - (lastTouch.get(k) || 0) > 400) { lastTouch.set(k, now); r.sig.fire(bodyH(P, 'HumanoidRootPart')); } } } }
      } catch (e) { /* a broken script must not kill the room */ }
    }, 100);
    this.engine = { E, sigs, playerH, charH, stop: () => E.stop() };
  }
}
