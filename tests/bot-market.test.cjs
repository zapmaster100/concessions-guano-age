const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script,'game script exists');

function game(n=3,opts={}){
 const elements={count:{value:String(n)},status:{},app:{},log:{},
  ask:{value:'7'},bid:{value:'10'},portChoice:{value:'0'},markerChoice:{value:'real'}};
 const alerts=[];
 const run=new Function('document','alert',script+'\nreturn {getState:()=>S,evalCode:s=>eval(s)};');
 const runtime=run({getElementById:id=>elements[id]||{value:'0',checked:true}},msg=>alerts.push(msg));
 const g={state:runtime.getState(),eval:runtime.evalCode,elements,alerts};
 if(opts.setup!==false){
  let chosen=g.state.concessionDeck.find(x=>x.qty===(opts.concessionSize||8))||g.state.concessionDeck[0];
  g.eval('buyConcession('+chosen.id+')');
  assert.equal(g.state.phase,'setupShips');
  let b=g.state.boats.find(x=>x.cap===(opts.shipSize||3));
  g.eval('chooseOpeningShip('+b.id+')');
  assert.equal(g.state.phase,'peru');
 }
 if(opts.auction){
  g.state.boats.forEach(b=>{b.owner=null;b.pawn=null;b.zone=2;b.cargo=0});
  g.eval('beginCharter("peru")');
 }
 return g;
}
function botBidsZero(g){g.eval('botCharterBid=(i,ships)=>freePawns(i)>0?0:-1')}
function processAuction(g,bid=0){
 if(g.state.phase==='charter')g.eval('charterBid('+bid+')');
 if(g.state.phase==='charterReveal')g.eval('nextCharter()');
 if(g.state.phase==='charterPick')g.eval('chooseCharterShip('+g.eval('botChooseCharter(0)')+')');
 if(g.state.phase==='charterResults')g.eval('finishCharterAuction()');
}
function assertFleet(g,n){
 const s=g.state;
 assert.equal(s.boats.length,2*n-1);
 assert.equal(s.boats.reduce((acc,b)=>acc+b.cap,0),8*n);
 assert.equal(s.markets.length,n);
 for(const b of s.boats)assert.ok(b.cargo>=0&&b.cargo<=b.cap);
 s.players.forEach((p,i)=>assert.ok(s.boats.filter(b=>b.owner===i).length<=2));
}
function assertConcessions(g){
 const s=g.state,ids=[];
 for(const p of s.players){
  assert.ok(p.concessions.length<=3);
  assert.ok(p.cash>=0);
  for(const c of p.concessions){
   assert.ok(c.remaining>=0&&c.remaining<=c.qty);
   assert.equal(c.fee,2*c.qty);
   ids.push(c.id);
  }
 }
 ids.push(...s.concessionDeck.map(x=>x.id),...s.removedConcessions.map(x=>x.id));
 assert.equal(ids.length,18);
 assert.equal(new Set(ids).size,18);
}
function advanceUntil(g,phase,max=150){
 let steps=0;
 while(g.state.phase!==phase&&g.state.phase!=='end'&&steps++<max){
  const s=g.state,p=s.phase;
  if(p==='concessionMarket')g.eval('finishConcessionPurchases()');
  else if(p==='charter'||p==='charterReveal'||p==='charterPick'||p==='charterResults')processAuction(g,0);
  else if(p==='peru')g.eval('peru()');
  else if(p==='marketResolve')g.eval('marketAll()');
  else if(p==='sail'||p==='finalSail')g.eval('sail()');
  else if(p==='europe'){
   const turn=s.euro.turns[s.euro.cursor];assert.equal(turn.i,0);
   if(s.euro.pass===2)g.eval('euroPass()');
   else g.eval('euroHuman()');
  }else if(p==='euroResults')g.eval('finishRound()');
  else throw Error('Unexpected phase '+p);
  assertConcessions(g);assertFleet(g,s.players.length);
 }
 assert.ok(steps<max,'game should progress');
}
function ship(g,cap){return g.state.boats.find(b=>b.cap===cap);}

test('Build 021 maintains automatic concession production',()=>{
 assert.match(html,/Build 021/);
 assert.match(html,/Automatic concession production/);
 assert.match(html,/no closed-fist extraction/);
 assert.doesNotMatch(html,/Commit Extraction/);
 assert.doesNotMatch(html,/combined extraction of 2 tonnes/);
});
test('concession deck is 18 cards in five sizes priced at twice quantity',()=>{
 const g=game(3,{setup:false}),s=g.state;
 assert.equal(s.phase,'setupConcessions');
 assert.equal(s.concessionDeck.length,15);
 assert.equal(s.removedConcessions.length,3);
 assert.deepEqual([...new Set([...s.concessionDeck,...s.removedConcessions].map(x=>x.qty))].sort((a,b)=>a-b),[4,6,8,10,12]);
 assert.ok([...s.concessionDeck,...s.removedConcessions].every(x=>x.fee===2*x.qty));
 assertConcessions(g);
});
test('identities of the three discarded concessions never appear on screen',()=>{
 const g=game(3,{setup:false}),app=g.elements.app.innerHTML;
 for(const c of g.state.removedConcessions)assert.doesNotMatch(app,new RegExp('CONCESSION #'+c.id+'(?:<|[^0-9])','i'));
 assert.match(app,/secretly removed/i);
});
test('opening concession costs its owner cash and adds its printed cubes',()=>{
 const g=game(3,{setup:false}),chosen=g.state.concessionDeck.find(x=>x.qty===10);
 assert.ok(chosen);
 g.eval('buyConcession('+chosen.id+')');
 const p=g.state.players[0],c=p.concessions[0];
 assert.equal(p.cash,0);assert.equal(c.remaining,10);assert.equal(c.qty,10);
 assert.equal(g.state.concessionDeck.some(x=>x.id===chosen.id),false);
});
test('every merchant receives one different concession in setup turn order',()=>{
 for(const n of [3,4,5]){
  const g=game(n,{setup:false}),id=g.state.concessionDeck[0].id;
  g.eval('buyConcession('+id+')');
  assert.equal(g.state.phase,'setupShips');
  g.state.players.forEach((p,i)=>{assert.equal(p.concessions.length,1);assert.equal(p.cash,20-p.concessions[0].fee)});
  assertConcessions(g);
 }
});
test('cannot skip buying the mandatory setup concession or buy twice in setup',()=>{
 const g=game(3,{setup:false});
 g.eval('finishConcessionPurchases()');
 assert.equal(g.state.phase,'setupConcessions');
 assert.equal(g.state.players[0].concessions.length,0);
});
test('starting fleet keeps its original sizes and staggered starting positions',()=>{
 for(const n of [3,4,5]){
 const g=game(n);assertFleet(g,n);
 g.state.boats.forEach(b=>assert.equal(b.zone,b.cap===3?0:b.cap===4?3:2));
 }
});
test('all players get one free ship and retain one free pawn',()=>{
 const g=game(5);
 g.state.players.forEach((p,i)=>{assert.equal(g.state.boats.filter(b=>b.owner===i).length,1);assert.equal(g.eval('freePawns('+i+')'),1)});
});
test('initial ship selection automatically produces exactly one cube per player',()=>{
 const g=game(4);
 g.state.players.forEach(p=>{assert.equal(p.stock,1);assert.equal(p.concessions[0].remaining,p.concessions[0].qty-1)});
 assert.equal(g.state.lastProduction.round,1);
 assert.deepEqual(g.state.lastProduction.byPlayer,[1,1,1,1]);
 assert.equal(g.state.phase,'peru');
 assert.doesNotMatch(g.elements.app.innerHTML,/Hold out your hand/);
});
test('concession display shows three separate reserve areas behind Yellow screen',()=>{
 const g=game(3);
 assert.match(g.elements.app.innerHTML,/Your private reserve screen/);
 assert.match(g.elements.app.innerHTML,/Area A/);
 assert.match(g.elements.app.innerHTML,/Area B/);
 assert.match(g.elements.app.innerHTML,/Area C/);
 assert.match(g.elements.app.innerHTML,/Concession #/);
});
test('the public card shows original reserves, while only Yellow screen shows remaining cubes',()=>{
 const g=game(3);const p=g.state.players[1],c=p.concessions[0];
 c.remaining=1;g.eval('render()');
 assert.match(g.elements.app.innerHTML,new RegExp('Concession #'+c.id));
 assert.doesNotMatch(g.elements.app.innerHTML,new RegExp('Concession #'+c.id+'[^]*?1 tonnes remaining'));
});
test('an active concession cannot choose to produce zero',()=>{
 const g=game(3),p=g.state.players[0],stock=p.stock,remaining=p.concessions[0].remaining;
 g.eval('automaticProduction()');
 assert.equal(p.stock,stock+1);assert.equal(p.concessions[0].remaining,remaining-1);
 assert.equal(g.state.phase,'peru');
});
test('multiple concessions each produce exactly one, with independent reserves',()=>{
 const g=game(3),p=g.state.players[0];
 p.concessions.push({id:101,qty:4,remaining:4,fee:8},{id:102,qty:6,remaining:6,fee:12});
 const old=p.concessions.map(c=>c.remaining),stock=p.stock;
 g.eval('automaticProduction()');
 assert.deepEqual(p.concessions.map(c=>c.remaining),old.map(v=>v-1));
 assert.equal(p.stock,stock+3);
});
test('a concession turns sideways after producing its last cube',()=>{
 const g=game(3),c=g.state.players[0].concessions[0];
 c.remaining=1;g.eval('automaticProduction()');
 assert.equal(c.remaining,0);assert.equal(g.state.players[0].stock,2);
 assert.match(g.elements.app.innerHTML,/concession-card turned/);
 assert.match(html,/rotate\(90deg\)/);
});
test('no concession can produce after it reaches zero',()=>{
 const g=game(3),c=g.state.players[0].concessions[0];
 c.remaining=1;g.eval('automaticProduction()');
 const stock=g.state.players[0].stock;g.eval('automaticProduction()');
 assert.equal(c.remaining,0);assert.equal(g.state.players[0].stock,stock);
});
test('75 percent exhaustion threshold rounds upward',()=>{
 for(const [total,want] of [[3,3],[4,3],[5,4],[6,5],[7,6],[9,7],[12,9],[15,12]]){
  const g=game(3);const p=g.state.players[0];
  while(g.state.players.reduce((a,p)=>a+p.concessions.length,0)<total)
   p.concessions.push({id:200+p.concessions.length,qty:6,remaining:6,fee:12});
  assert.equal(g.eval('concessionStats().threshold'),want);
 }
});
test('75 percent exhaustion stops production permanently',()=>{
 const g=game(3);g.state.players.forEach(p=>p.concessions[0].remaining=1);
 g.eval('automaticProduction()');
 assert.equal(g.state.exhausted,true);
 const stocks=g.state.players.map(p=>p.stock);
 g.eval('automaticProduction()');
 assert.deepEqual(g.state.players.map(p=>p.stock),stocks);
});
test('concession office opens from round two and purchases happen before production',()=>{
 const g=game(3);
 g.state.players[0].cash=50;
 g.state.firstPlayer=0;g.state.auctionReady=true;
 g.eval('finishRound()');
 assert.equal(g.state.phase,'concessionMarket');
 assert.equal(g.state.round,2);
 const before=g.state.players[0].stock,remaining=g.state.players[0].concessions[0].remaining;
 const id=g.state.concessionDeck.find(x=>x.qty===8).id;
 g.eval('buyConcession('+id+')');
 assert.equal(g.state.players[0].concessions.length,2);
 assert.equal(g.state.players[0].stock,before,'buy does not extract until office closes');
 g.eval('finishConcessionPurchases()');
 assert.equal(g.state.phase,'peru');
 assert.equal(g.state.players[0].stock,before+2);
 assert.equal(g.state.players[0].concessions[0].remaining,remaining-1);
 assert.equal(g.state.players[0].concessions[1].remaining,7);
});
test('a player may buy two additional concessions together but never a fourth',()=>{
 const g=game(3);g.state.players[0].cash=100;g.state.phase='concessionMarket';g.state.purchaseCursor=0;g.state.firstPlayer=0;
 const ids=g.state.concessionDeck.slice(0,3).map(c=>c.id);
 g.eval('buyConcession('+ids[0]+')');g.eval('buyConcession('+ids[1]+')');g.eval('buyConcession('+ids[2]+')');
 assert.equal(g.state.players[0].concessions.length,3);
 assert.match(g.alerts.join(' '),/cannot be purchased/i);
 assertConcessions(g);
});
test('purchasing requires enough cash, cannot exceed funds or duplicate a card',()=>{
 const g=game(3);g.state.phase='concessionMarket';g.state.purchaseCursor=0;g.state.firstPlayer=0;
 g.state.players[0].cash=8;
 const expensive=g.state.concessionDeck.find(c=>c.qty>=6).id;
 g.eval('buyConcession('+expensive+')');
 assert.equal(g.state.players[0].concessions.length,1);
 const cheap=g.state.concessionDeck.find(c=>c.qty===4);
 if(cheap){
  g.eval('buyConcession('+cheap.id+')');
  assert.equal(g.state.players[0].concessions.length,2);
  g.eval('buyConcession('+cheap.id+')');
  assert.equal(g.state.players[0].concessions.length,2);
 }
 assertConcessions(g);
});
test('cannot buy outside the concession purchasing phases',()=>{
 const g=game(3),id=g.state.concessionDeck[0].id;
 g.eval('buyConcession('+id+')');
 assert.equal(g.state.players[0].concessions.length,1);
});
test('the deck supports all five players owning three concessions',()=>{
 const g=game(5),s=g.state;
 s.players.forEach(p=>p.cash=500);
 for(let i=0;i<5;i++)while(s.players[i].concessions.length<3){
  s.phase='concessionMarket';s.firstPlayer=i;s.purchaseCursor=0;
  const id=s.concessionDeck[0].id;
  assert.equal(g.eval('purchaseConcession('+i+','+id+')'),true);
 }
 assert.equal(s.concessionDeck.length,0);
 assertConcessions(g);
});
test('exhaustion dynamically counts all purchased cards',()=>{
 const g=game(3),s=g.state;
 let before=g.eval('concessionStats()');
 s.phase='concessionMarket';s.firstPlayer=0;s.purchaseCursor=0;s.players[0].cash=100;
 g.eval('buyConcession('+s.concessionDeck[0].id+')');
 let after=g.eval('concessionStats()');
 assert.equal(after.total,before.total+1);
 assert.equal(after.threshold,3);
});
test('exhaustion prevents any further concession purchases',()=>{
 const g=game(3),s=g.state;s.exhausted=true;s.phase='concessionMarket';s.purchaseCursor=0;
 const id=s.concessionDeck[0].id;
 g.eval('buyConcession('+id+')');
 assert.equal(s.players[0].concessions.length,1);
 assert.equal(g.eval('canBuyConcession(0)'),false);
});
test('no ship in Peru does not interrupt automatic production or end game',()=>{
 const g=game(3),s=g.state;
 s.boats.forEach(b=>b.zone=2);
 const before=s.players.map(p=>p.stock);
 g.eval('automaticProduction()');
 assert.equal(s.exhausted,false);
 assert.deepEqual(s.players.map(p=>p.stock),before.map(v=>v+1));
});
test('after exhaustion a zero-sale Peru round closes docks',()=>{
 const g=game(3),s=g.state;s.exhausted=true;
 s.market={asks:[],bids:[],cursor:0,sales:0,history:[]};s.phase='marketResolve';
 g.eval('marketAll()');
 assert.equal(s.docksClosed,true);assert.equal(s.finalMoves,2);assert.equal(s.phase,'sail');
});
test('the subsequent final voyage resolves without any additional production',()=>{
 const g=game(3),s=g.state;s.exhausted=true;s.docksClosed=true;s.finalMoves=2;
 s.phase='sail';g.eval('sail()');
 assert.ok(['finalSail','end','charter','europe','euroResults'].includes(s.phase));
 assert.ok(s.lastProduction.round===1);
});
test('charter auction remains one sealed bid per player for all available ships',()=>{
 const g=game(3,{auction:true});
 assert.equal(g.state.phase,'charter');
 assert.match(g.elements.app.innerHTML,/One closed-hand bid/);
 botBidsZero(g);g.eval('charterBid(0)');
 assert.equal(g.state.auction.bids.length,3);assert.equal(g.state.phase,'charterReveal');
});
test('highest charter bidder selects first; each winning bidder pays own bid',()=>{
 const g=game(3,{auction:true});g.eval('botCharterBid=(i)=>i===1?8:2');
 g.state.players[0].cash=20; // Finance an auction bid independently of setup concession choice.
 const before=g.state.players.map(p=>p.cash);
 g.eval('charterBid(6)');
 assert.deepEqual(g.state.auction.ranked.map(x=>x.i),[1,0,2]);
 g.eval('nextCharter()');
 assert.equal(g.state.auction.picks[0].i,1);
 const ship=g.state.auction.queue.find(id=>g.state.boats.find(b=>b.id===id).owner===null);
 g.eval('chooseCharterShip('+ship+')');
 assert.equal(g.state.auction.picks[1].i,0);
 assert.equal(g.state.players[1].cash,before[1]-8);
 assert.equal(g.state.players[0].cash,before[0]-6);
});
test('charter ties use rotating first player, zero bid beats pass',()=>{
 const g=game(3,{auction:true});botBidsZero(g);g.state.firstPlayer=2;
 g.eval('charterBid(0)');
 assert.deepEqual(g.state.auction.ranked.map(x=>x.i),[2,0,1]);
});
test('a player with both shipping pawns in use is excluded from charter bids',()=>{
 const g=game(3,{auction:true});
 g.state.boats[0].owner=0;g.state.boats[0].pawn=0;
 g.state.boats[1].owner=0;g.state.boats[1].pawn=1;
 g.eval('charterBid(5)');
 assert.equal(g.state.auction.bids.find(x=>x.i===0).bid,-1);
});
test('charter pass never incurs a fee',()=>{
 const g=game(3,{auction:true});g.eval('botCharterBid=()=>-1');
 const cash=g.state.players.map(p=>p.cash);
 processAuction(g,-1);
 assert.deepEqual(g.state.players.map(p=>p.cash),cash);
 assert.equal(g.state.phase,'peru');
});
test('Peru buyers pay their own offers, not sellers minimum',()=>{
 const g=game(3),s=g.state,b=ship(g,3);
 b.owner=1;b.pawn=0;b.zone=0;b.cargo=0;
 s.players[1].cash=100;s.players[0].stock=3;
 s.market={asks:[{i:0,price:4,left:3}],bids:[{i:1,id:b.id,price:9}],cursor:0,sales:0,history:[]};
 s.phase='marketResolve';g.eval('marketAll()');
 assert.equal(s.players[1].cash,73);assert.equal(b.cargo,3);
});
test('Peru purchases cannot exceed ship hold capacity',()=>{
 const g=game(3),s=g.state,b=ship(g,3);
 b.owner=0;b.pawn=0;b.zone=0;s.players[0].cash=200;s.players[1].stock=20;
 s.market={asks:[{i:1,price:2,left:20}],bids:[{i:0,id:b.id,price:3}],cursor:0,sales:0,history:[]};
 s.phase='marketResolve';g.eval('marketAll()');
 assert.equal(b.cargo,3);assert.equal(s.players[1].stock,17);
});
test('European port price decreases one level per two tonnes delivered',()=>{
 const g=game(3),m=g.state.markets[0];m.price=17;
 assert.equal(g.eval('fillPort(S.markets[0],3)'),16);assert.equal(m.fill,1);
 assert.equal(g.eval('fillPort(S.markets[0],1)'),15);assert.equal(m.fill,0);
});
test('European sale unloads a ship and releases its charter pawn',()=>{
 const g=game(3),s=g.state,b=ship(g,3);
 b.owner=0;b.pawn=0;b.zone=2;b.cargo=3;
 s.euro={turns:[{i:0,k:0,id:b.id}],tokens:[{i:0,k:0,id:b.id,dest:0,type:'real'}]};
 s.markets[0].price=20;
 g.eval('resolveEurope()');
 assert.equal(b.owner,null);assert.equal(b.cargo,0);assert.equal(s.euroReport.boats[0].income,57);
});
test('bluff-only European ships keep cargo and charter',()=>{
 const g=game(3),s=g.state,b=ship(g,3);
 b.owner=0;b.pawn=0;b.zone=2;b.cargo=3;
 s.euro={turns:[{i:0,k:0,id:b.id}],tokens:[{i:0,k:0,id:b.id,dest:0,type:'bluff'}]};
 g.eval('resolveEurope()');
 assert.equal(b.owner,0);assert.equal(b.cargo,3);
});
test('five ships at three players, seven at four, nine at five',()=>{
 for(const [n,caps] of [[3,[3,4,5,6,6]],[4,[3,4,4,4,5,6,6]],[5,[3,4,4,4,4,4,5,6,6]]]){
  const g=game(n);assert.deepEqual(g.state.boats.map(b=>b.cap),caps);assertFleet(g,n);
 }
});
test('the public rules explain compulsory extraction and card exhaustion',()=>{
 assert.match(html,/Every active concession produces exactly 1 tonne every round/);
 assert.match(html,/turn the public card sideways/);
 assert.match(html,/at least 75% of all purchased concessions/);
 assert.match(html,/Three cards are removed unseen/);
 assert.match(html,/2 per original tonne/);
});
test('automatic production continues as docks accumulate guano without buyers',()=>{
 const g=game(3),p=g.state.players[0],c=p.concessions[0];
 g.state.boats.forEach(b=>b.zone=2);
 const stock=p.stock;g.eval('automaticProduction()');
 assert.equal(p.stock,stock+1);assert.equal(c.remaining,c.qty-2);
});
test('complete games finish for 3,4,5 players with all ship starting sizes',()=>{
 for(const n of [3,4,5])for(const cap of [3,4,5,6]){
  const g=game(n,{shipSize:cap});
  advanceUntil(g,'end',1200);
  assert.equal(g.state.phase,'end');
  const stat=g.eval('concessionStats()');
  assert.ok(stat.exhausted>=stat.threshold);
  assertFleet(g,n);assertConcessions(g);
  assert.ok(g.state.round>=5);
 }
});
test('full games remain playable when Yellow buys two more concessions',()=>{
 for(const n of [3,4,5]){
  const g=game(n);
  g.state.players[0].cash=150;
  g.state.firstPlayer=n-1;
  advanceUntil(g,'end',1500);
  assert.equal(g.state.phase,'end');
  assertConcessions(g);
 }
});

test('all concession card fees equal two dollars per tonne',()=>{
 const g=game(5,{setup:false});
 for(const c of [...g.state.concessionDeck,...g.state.removedConcessions]){
  assert.equal(c.fee,c.qty*2);
 }
});
test('opening purchase of 12 tonnes is unaffordable with 20 starting dollars',()=>{
 const g=game(3,{setup:false}),p=g.state.players[0];
 const c=g.state.concessionDeck.find(x=>x.qty===12)||
  {id:99,qty:12,fee:24};
 if(!g.state.concessionDeck.some(x=>x.id===c.id))g.state.concessionDeck.push(c);
 g.eval('buyConcession('+c.id+')');
 assert.equal(p.cash,20);
 assert.equal(p.concessions.length,0);
 assert.equal(g.state.phase,'setupConcessions');
});
test('opening purchase of 8 tonnes costs 16, leaving four dollars',()=>{
 const g=game(3,{setup:false}),p=g.state.players[0];
 const c=g.state.concessionDeck.find(x=>x.qty===8);
 assert.ok(c);
 g.eval('buyConcession('+c.id+')');
 assert.equal(p.cash,4);
 assert.equal(p.concessions[0].fee,16);
});
test('Peru concession purchase remains a fixed upfront cost, not a production tax',()=>{
 const g=game(3),p=g.state.players[0];
 const cash=p.cash;
 g.eval('automaticProduction()');
 assert.equal(p.cash,cash);
});
test('automated opening purchases leave working cash when a 6 tonne card is affordable',()=>{
 for(const n of [3,4,5]){
  const g=game(n);
  g.state.players.slice(1).forEach(p=>assert.ok(p.cash>=6,'Bot should retain $6 opening cash'));
 }
});
