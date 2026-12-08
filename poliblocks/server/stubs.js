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
