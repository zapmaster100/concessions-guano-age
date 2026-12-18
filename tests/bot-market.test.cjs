const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script,'game script exists');

function game(n=5,opts={}){
 const elements={count:{value:String(n)},status:{},app:{},log:{},
  ask:{value:'7'},bid:{value:'10'},portChoice:{value:'0'},markerChoice:{value:'real'}};
 const alerts=[];
 const run=new Function('document','alert',script+'\nreturn {getState:()=>S,evalCode:s=>eval(s)};');
 const runtime=run({getElementById:id=>elements[id]||{value:'0',checked:true}},msg=>alerts.push(msg));
 const g={state:runtime.getState(),eval:runtime.evalCode,elements,alerts};
 if(opts.setup!==false){
  let chosen=g.state.concessionDeck.find(x=>x.qty===(opts.concessionSize||5))||g.state.concessionDeck[0];
  g.eval('buyConcession('+chosen.id+')');
  assert.equal(g.state.phase,'setupShips');
  let b=g.state.boats.find(x=>x.cap===(opts.shipSize||3));
  g.eval('chooseOpeningShip('+b.id+')');
  assert.equal(g.state.phase,'extraction');
  g.eval('commitExtraction(2)');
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
  assert.ok(p.reserve>=0&&p.reserve<=18);
  assert.equal(p.extractedTotal+p.reserve,18);
  assert.ok(p.cash>=0);
  for(const c of p.concessions){
   assert.ok(c.remaining>=0&&c.remaining<=c.qty);
   assert.equal(c.fee,2*c.qty-1);
   ids.push(c.id);
  }
 }
 ids.push(...s.concessionDeck.map(x=>x.id),...s.removedConcessions.map(x=>x.id));
 assert.equal(ids.length,21);
 assert.equal(new Set(ids).size,21);
}
function advanceUntil(g,phase,max=150){
 let steps=0;
 while(g.state.phase!==phase&&g.state.phase!=='end'&&steps++<max){
  const s=g.state,p=s.phase;
  if(p==='concessionMarket'){
   if(g.eval('mustReplaceConcession(0)')){
    const c=s.concessionDeck.slice().sort((a,b)=>a.fee-b.fee)[0];
    assert.ok(c,'replacement should be available');g.eval('buyConcession('+c.id+')');
   }
   g.eval('finishConcessionPurchases()');
  }
  else if(p==='charter'||p==='charterReveal'||p==='charterPick'||p==='charterResults')processAuction(g,0);
  else if(p==='extraction')g.eval('commitExtraction('+g.eval('extractionMax(0)')+')');
  else if(p==='peru')g.eval('peru()');
  else if(p==='marketResolve')g.eval('marketAll()');
  else if(p==='sail')g.eval('sail()');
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

test('concession deck retains 21 licence cards with original fees',()=>{
 const g=game(3,{setup:false}),s=g.state;
 assert.equal(s.phase,'setupConcessions');
 assert.equal(s.concessionDeck.length,18);
 assert.equal(s.removedConcessions.length,3);
 assert.deepEqual([...new Set([...s.concessionDeck,...s.removedConcessions].map(x=>x.qty))].sort((a,b)=>a-b),[3,4,5,6]);
 assert.ok([...s.concessionDeck,...s.removedConcessions].every(x=>x.fee===2*x.qty-1));
 assertConcessions(g);
});

test('identities of the three discarded concessions never appear on screen',()=>{
 const g=game(3,{setup:false}),app=g.elements.app.innerHTML;
 for(const c of g.state.removedConcessions)assert.doesNotMatch(app,new RegExp('CONCESSION #'+c.id+'(?:<|[^0-9])','i'));
 assert.match(app,/secretly removed/i);
});

test('every merchant receives one different concession in setup turn order',()=>{
 for(const n of [3,4,5]){
  const g=game(n,{setup:false}),id=g.state.concessionDeck[0].id;
  g.eval('buyConcession('+id+')');
  assert.equal(g.state.phase,'setupShips');
  g.state.players.forEach((p,i)=>{assert.equal(p.concessions.length,1);assert.equal(p.cash,40-p.concessions[0].fee)});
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
 g.state.boats.forEach(b=>assert.equal(b.zone,b.cap===3?0:b.cap===4?3:b.cap===5?2:1));
 }
});

test('all players get one free ship and retain one free pawn',()=>{
 const g=game(5);
 g.state.players.forEach((p,i)=>{assert.equal(g.state.boats.filter(b=>b.owner===i).length,1);assert.equal(g.eval('freePawns('+i+')'),1)});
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
 assert.equal(s.concessionDeck.length,3);
 assertConcessions(g);
});

test('exhaustion prevents any further concession purchases',()=>{
 const g=game(3),s=g.state;s.exhausted=true;s.phase='concessionMarket';s.purchaseCursor=0;
 const id=s.concessionDeck[0].id;
 g.eval('buyConcession('+id+')');
 assert.equal(s.players[0].concessions.length,1);
 assert.equal(g.eval('canBuyConcession(0)'),false);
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
 assert.equal(b.cargo,3);assert.equal(s.players[1].stock,2);
 assert.equal(s.players[1].discardedTotal,15);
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
 for(const [n,caps] of [[3,[3,4,5,6,6]],[4,[3,3,4,5,5,6,6]],[5,[3,3,4,4,4,5,5,6,6]]]){
  const g=game(n);assert.deepEqual(g.state.boats.map(b=>b.cap),caps);assertFleet(g,n);
 }
});

test('complete games finish after 12 production rounds and two final sea moves',()=>{
 for(const n of [3,4,5])for(const cap of [3,4,5,6]){
  const g=game(n,{shipSize:cap});
  advanceUntil(g,'end',1200);
  assert.equal(g.state.phase,'end');
  const stat=g.eval('concessionStats()');
  assert.equal(g.state.round,14);
  assert.ok(g.state.exhausted&&g.state.docksClosed);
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


test('licence fees remain unchanged from previous card fees',()=>{
 const g=game(5,{setup:false});
 for(const c of [...g.state.concessionDeck,...g.state.removedConcessions]){
  assert.equal(c.fee,c.qty*2-1);
 }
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

test('new deck is 5 three-tonne, 6 four-tonne, 6 five-tonne, 4 six-tonne',()=>{
 const g=game(5,{setup:false});
 const q=[...g.state.concessionDeck,...g.state.removedConcessions].map(c=>c.qty);
 for(const [size,count] of [[3,5],[4,6],[5,6],[6,4]])assert.equal(q.filter(x=>x===size).length,count);
});
test('fifth player still has 4 options before fifteenth acquisition',()=>{
 const g=game(5,{setup:false}),s=g.state;
 s.concessionDeck.splice(0,14);
 assert.equal(s.concessionDeck.length,4);
});
test('opening purchase of six licensed rounds costs eleven dollars',()=>{
 const g=game(3,{setup:false}),c=g.state.concessionDeck.find(x=>x.qty===6);
 g.eval('buyConcession('+c.id+')');
 assert.equal(g.state.players[0].cash,29);assert.equal(g.state.players[0].concessions[0].qty,6);
});
test('compulsory replacement is enforced after Peru trade for exhausted owner',()=>{
 const g=game(3),s=g.state,p=s.players[0];
 p.concessions[0].remaining=0;
 s.firstPlayer=0;s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(s.phase,'concessionMarket');
 assert.equal(g.eval('mustReplaceConcession(0)'),true);
 g.eval('finishConcessionPurchases()');
 assert.equal(s.phase,'concessionMarket');assert.ok(g.alerts.some(x=>/replacement/i.test(x)));
});
test('mandatory concession is financed using ordinary $10 loans',()=>{
 const g=game(3),s=g.state,p=s.players[0];p.concessions[0].remaining=0;p.cash=0;
 s.firstPlayer=0;s.phase='concessionMarket';s.purchaseCursor=0;
 const cheapest=s.concessionDeck.slice().sort((a,b)=>a.fee-b.fee)[0];
 g.eval('buyConcession('+cheapest.id+')');
 assert.equal(p.concessions.length,2);assert.equal(p.loans,1);assert.equal(p.debt,10);
 assert.equal(p.cash,9-cheapest.fee);
 assert.equal(g.eval('playerWealth(S.players[0])'),-1-cheapest.fee);
});
test('automatic borrowing only finances mandatory replacement, never optional speculation',()=>{
 const g=game(3),s=g.state,p=s.players[0];p.cash=0;
 s.firstPlayer=0;s.phase='concessionMarket';s.purchaseCursor=0;
 const id=s.concessionDeck[0].id;
 g.eval('buyConcession('+id+')');
 assert.equal(p.concessions.length,1);assert.equal(p.debt,0);
});
test('third lifetime concession ends compulsory replacement even if all exhausted',()=>{
 const g=game(3),p=g.state.players[0];
 p.concessions.push({id:201,qty:3,remaining:0,fee:6},{id:202,qty:3,remaining:0,fee:6});
 p.concessions[0].remaining=0;
 assert.equal(g.eval('mustReplaceConcession(0)'),false);
 assert.equal(g.eval('canBuyConcession(0)'),false);
});
test('movement is final step and next round begins with closed-hand extraction',()=>{
 const g=game(3),s=g.state;
 s.phase='sail';const round=s.round,b=s.boats.find(x=>x.zone===3);
 g.eval('sail()');
 assert.equal(s.round,round+1);assert.equal(s.phase,'extraction');
 assert.equal(s.lastProduction.round,round);
 assert.equal(b.zone,0);
});
test('ships arriving in Europe from movement cannot unload until following round',()=>{
 const g=game(3),s=g.state;
 const b=s.boats.find(b=>b.owner===0),round=s.round;
 b.zone=1;b.cargo=1;
 s.phase='sail';g.eval('sail()');
 assert.equal(s.round,round+1);assert.equal(b.zone,2);assert.equal(b.cargo,1);
 assert.equal(s.phase,'extraction');
});
test('ships sold in Europe can be auctioned before end-of-round movement',()=>{
 const g=game(3),s=g.state;
 const b=s.boats.find(b=>b.owner===0);b.zone=2;b.cargo=2;
 s.euro={turns:[{i:0,k:0,id:b.id}],tokens:[{i:0,k:0,id:b.id,dest:0,type:'real'}]};
 g.eval('resolveEurope()');
 assert.equal(b.owner,null);
 g.eval('finishRound()');
 assert.equal(s.phase,'charter');
 assert.ok(s.auction.queue.includes(b.id));
});
test('final shipping permits two moves and one European sale after second move',()=>{
 const g=game(3),s=g.state;s.exhausted=true;s.docksClosed=true;s.finalMoves=2;
 const b=s.boats.find(b=>b.owner===0);b.zone=0;b.cargo=2;
 s.phase='sail';g.eval('sail()');assert.equal(b.zone,1);assert.equal(s.finalMoves,1);
 if(s.phase==='europe'){
  while(s.phase==='europe'){if(s.euro.pass===2)g.eval('euroPass()');else g.eval('euroHuman()')}
  if(s.phase==='euroResults')g.eval('finishRound()');
 }
 assert.equal(s.phase,'sail');
 g.eval('sail()');assert.equal(b.zone,2);assert.equal(s.finalMoves,0);
 assert.equal(s.finalSalePending,true);
 assert.equal(s.phase,'europe');
 while(s.phase==='europe'){if(s.euro.pass===2)g.eval('euroPass()');else g.eval('euroHuman()')}
 assert.equal(s.phase,'euroResults');g.eval('finishRound()');assert.equal(s.phase,'end');
});
test('playtest defaults to five players in the UI and test setup',()=>{
 assert.match(html,/<option selected>5<\/option>/);
 assert.equal(game().state.players.length,5);
});
test('all nine ships in five-player fleet have balanced hulls and capacity 40 tonnes',()=>{
 const g=game(5);
 assert.deepEqual(g.state.boats.map(b=>b.cap),[3,3,4,4,4,5,5,6,6]);
 assert.equal(g.state.boats.reduce((n,b)=>n+b.cap,0),40);
 for(const [cap,zone] of [[3,0],[4,3],[5,2],[6,1]]){
  assert.ok(g.state.boats.some(b=>b.cap===cap));
  assert.ok(g.state.boats.filter(b=>b.cap===cap).every(b=>b.zone===zone));
 }
});
test('opening setup legend identifies North Atlantic start for six-tonne ships',()=>{
 const g=game(5,{setup:false});
 g.eval('buyConcession('+g.state.concessionDeck[0].id+')');
 assert.equal(g.state.phase,'setupShips');
 assert.match(g.elements.app.innerHTML,/6t in the <b>North Atlantic<\/b>/);
});
test('a concession fee is an upfront licence cost, not a per-tonne production tax',()=>{
 const g=game(5,{setup:false});
 const card=g.state.concessionDeck.find(x=>x.qty===3);
 g.eval('buyConcession('+card.id+')');
 assert.equal(g.state.players[0].cash,35);
 g.eval('automaticProduction()');
 assert.equal(g.state.players[0].cash,35);
});

test('Build 027 retains the progressive loan interface',()=>{
 assert.match(html,/Build 027/);
 assert.match(html,/Bank of Peru · Loans/);
 assert.match(html,/\$9, then \$8, then \$7/);
 const g=game(5);
 assert.match(g.elements.app.innerHTML,/Bank of Peru · Loans/);
 assert.match(g.elements.app.innerHTML,/Borrow \$10 · receive \$9/);
 assert.match(g.elements.app.innerHTML,/Repay \$10/);
});
test('first, second, and third loans pay nine, eight, seven and each owe ten',()=>{
 const g=game(5),p=g.state.players[0],before=p.cash;
 g.eval('takeLoan(0)');
 assert.equal(p.cash,before+9);assert.equal(p.debt,10);assert.equal(p.loans,1);
 assert.match(g.elements.app.innerHTML,/Borrow \$10 · receive \$8/);
 g.eval('takeLoan(0)');
 assert.equal(p.cash,before+17);assert.equal(p.debt,20);assert.equal(p.loans,2);
 g.eval('takeLoan(0)');
 assert.equal(p.cash,before+24);assert.equal(p.debt,30);assert.equal(p.loans,3);
 assert.match(g.elements.app.innerHTML,/Borrow \$10 · receive \$6/);
});
test('repaying a loan costs its full face value and restores next loan proceeds',()=>{
 const g=game(5),p=g.state.players[0],start=p.cash;
 g.eval('takeLoan(0)');g.eval('takeLoan(0)');
 assert.equal(p.loans,2);
 g.eval('repayLoan(0)');
 assert.equal(p.cash,start+7);assert.equal(p.debt,10);assert.equal(p.loans,1);
 assert.match(g.elements.app.innerHTML,/Borrow \$10 · receive \$8/);
 g.eval('takeLoan(0)');
 assert.equal(p.debt,20);assert.equal(p.cash,start+15);
});
test('no early repayment is permitted when borrower has less than ten cash',()=>{
 const g=game(5),p=g.state.players[0];
 g.eval('takeLoan(0)');p.cash=9;const debt=p.debt;
 g.eval('repayLoan(0)');
 assert.equal(p.debt,debt);assert.equal(p.cash,9);
 assert.match(g.alerts.join(' '),/need \$10 cash/);
});
test('loans cannot be issued or repaid after the game has ended',()=>{
 const g=game(5),p=g.state.players[0];
 const start=p.cash;g.state.phase='end';
 g.eval('takeLoan(0)');g.eval('repayLoan(0)');
 assert.equal(p.cash,start);assert.equal(p.debt,0);
});
test('borrowing and repaying is possible multiple times in the same market phase',()=>{
 const g=game(5),p=g.state.players[0];
 g.state.phase='concessionMarket';
 g.eval('takeLoan(0)');g.eval('takeLoan(0)');
 assert.equal(p.loans,2);
 g.eval('repayLoan(0)');assert.equal(p.loans,1);
});
test('heavy borrowing preserves a minimum one dollar payout, while debt stays ten per note',()=>{
 const g=game(5),p=g.state.players[0],initial=p.cash;
 for(let i=0;i<12;i++)g.eval('takeLoan(0)');
 assert.equal(p.loans,12);assert.equal(p.debt,120);
 assert.equal(p.cash,initial+45+3);
 assert.equal(g.eval('loanProceeds(S.players[0])'),1);
});
test('voluntary loans enable an otherwise unaffordable concession purchase',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;p.cash=0;
 const chosen=s.concessionDeck.find(c=>c.qty===3);
 g.eval('buyConcession('+chosen.id+')');
 assert.equal(p.concessions.length,1);
 g.eval('takeLoan(0)');
 g.eval('buyConcession('+chosen.id+')');
 assert.equal(p.concessions.length,2);
 assert.equal(p.debt,10);assert.equal(p.cash,4);
});
test('mandatory replacement can issue two loans in sequence to pay twelve-dollar concession',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 s.firstPlayer=0;s.purchaseCursor=0;s.phase='concessionMarket';p.cash=0;
 p.concessions[0].remaining=0;
 const c=s.concessionDeck.find(x=>x.qty===6);
 g.eval('buyConcession('+c.id+')');
 assert.equal(p.concessions.length,2);assert.equal(p.loans,2);assert.equal(p.cash,6);assert.equal(p.debt,20);
});
test('net wealth is cash minus full debt rather than received loan cash',()=>{
 const g=game(5),p=g.state.players[0],start=p.cash;
 g.eval('takeLoan(0)');g.eval('takeLoan(0)');
 assert.equal(g.eval('playerWealth(S.players[0])'),start-3);
});
test('cash-poor bots may take loans when purchasing guano with a ship',()=>{
 const g=game(5),s=g.state,p=s.players[1];
 p.cash=0;
 const b=s.boats.find(x=>x.owner===1);b.zone=0;b.cargo=0;
 g.eval('peru()');
 assert.ok(p.loans>=1);assert.equal(p.debt,10*p.loans);assert.ok(p.cash>=9);
});
test('bank loan cash can fund a charter bid by bots that have no cash',()=>{
 const g=game(5),s=g.state,p=s.players[1];
 p.cash=0;p.hasEuropeanSale=true;const ships=s.boats.filter(x=>x.owner===null&&x.zone===2);
 assert.ok(ships.length);
 g.eval('botCharterBid(1,S.boats.filter(b=>b.owner===null&&b.zone===2))');
 assert.ok(p.loans>=1);assert.ok(p.cash>=9);
});

test('new game starts each of five merchants with 40 dollars',()=>{
 const g=game(5,{setup:false});
 assert.equal(g.state.players.length,5);
 for(const p of g.state.players)assert.equal(p.cash,40);
});
test('bot can finance an optional concession rather than sit with zero cash',()=>{
 const g=game(5),s=g.state,p=s.players[1];
 p.cash=0;p.loans=0;p.debt=0;p.hasEuropeanSale=true;
 s.round=3;s.phase='concessionMarket';s.firstPlayer=1;s.purchaseCursor=0;
 const chosen=g.eval('botAdditionalConcession(1)');
 // RNG may pass on a purchase; force it to take its decision by overriding random.
 g.eval('Math.random=()=>0');
 const pick=g.eval('botAdditionalConcession(1)');
 assert.ok(pick!==null);
 assert.ok(p.loans>=1);
 assert.ok(p.cash>=s.concessionDeck.find(c=>c.id===pick).fee);
});
test('bank remains available during Peru, charter, Europe, sail, and setup',()=>{
 for(const phase of ['setupConcessions','peru','charter','charterReveal','europe','sail','concessionMarket']){
  const g=game(5),s=g.state,p=s.players[0],start=p.cash;
  s.phase=phase;
  g.eval('issueLoan(0)');
  assert.equal(p.cash,start+9);
  assert.equal(p.debt,10);
 }
});
test('bots borrow sufficient capital to avoid useless empty-ship bids',()=>{
 const g=game(5),s=g.state,p=s.players[1];
 p.cash=0;p.loans=0;p.debt=0;
 const b=s.boats.find(b=>b.owner===1);
 b.zone=0;b.cargo=0;
 s.players[0].stock=15;
 g.eval('peru()');
 assert.ok(p.loans>=1);
 assert.ok(p.cash>=9);
 assert.ok(s.market.bids.some(x=>x.i===1));
});

test('bots repay loans from profitable cash balances while reserving operating funds',()=>{
 const g=game(5),s=g.state,p=s.players[1];
 p.loans=3;p.debt=30;p.cash=65;
 g.eval('botRepayLoans(1)');
 assert.equal(p.loans,1);assert.equal(p.debt,10);assert.equal(p.cash,45);
});
test('bots with little working cash do not repay a loan they cannot afford',()=>{
 const g=game(5),p=g.state.players[1];
 p.loans=2;p.debt=20;p.cash=30;
 g.eval('botRepayLoans(1)');
 assert.equal(p.loans,2);assert.equal(p.debt,20);assert.equal(p.cash,30);
});

test('borrow and repay actions are shown above the merchant houses throughout play',()=>{
 const g=game(5),app=g.elements.app.innerHTML;
 assert.ok(app.indexOf('Bank of Peru · Loans')>=0);
 assert.ok(app.indexOf('Bank of Peru · Loans')<app.indexOf('Merchant Houses'));
 assert.match(app,/Borrow \$10 · receive \$9/);
});
test('bots do not take cargo loans when Peru has no stock to sell',()=>{
 const g=game(5),s=g.state;
 s.players.forEach(p=>p.stock=0);
 s.players[1].cash=0;
 const b=s.boats.find(b=>b.owner===1);b.zone=0;
 g.eval('peru()');
 assert.equal(s.players[1].loans,0);
});

test('bots do not finance speculative ship charters before earning revenue in Europe',()=>{
 const g=game(5),s=g.state,p=s.players[1];p.cash=0;p.loans=0;p.debt=0;p.hasEuropeanSale=false;
 const ships=s.boats.filter(b=>b.owner===null&&b.zone===2);
 assert.ok(ships.length);
 g.eval('botCharterBid(1,S.boats.filter(b=>b.owner===null&&b.zone===2))');
 assert.equal(p.loans,0);assert.equal(p.cash,0);
});
test('pre-Europe loan risk is capped at two outstanding notes, not four or five',()=>{
 const g=game(5),p=g.state.players[1];
 p.cash=0;p.loans=0;p.debt=0;p.hasEuropeanSale=false;
 g.eval('botFinance(1,40,5,5)');
 assert.equal(p.loans,2);assert.equal(p.debt,20);
 assert.equal(p.cash,17);
 g.eval('botFinance(1,40,5,5)');
 assert.equal(p.loans,2);
});
test('after a real European sale, bots can finance larger cargo opportunities',()=>{
 const g=game(5),s=g.state,p=s.players[1];
 p.cash=0;p.loans=0;p.debt=0;p.hasEuropeanSale=true;
 g.eval('botFinance(1,40,5,5)');
 assert.ok(p.loans>=4);assert.ok(p.cash>=30);
});
test('bot will not borrow for optional concessions before European revenue',()=>{
 const g=game(5),s=g.state,p=s.players[1];
 p.cash=0;p.loans=0;p.debt=0;p.hasEuropeanSale=false;
 s.round=3;s.phase='concessionMarket';s.firstPlayer=1;s.purchaseCursor=0;
 g.eval('Math.random=()=>0');
 assert.equal(g.eval('botAdditionalConcession(1)'),null);
 assert.equal(p.loans,0);
});
test('a European sale marks the owning merchant as having revenue',()=>{
 const g=game(5),s=g.state,p=s.players[1],boat=s.boats.find(b=>b.owner===1);
 boat.zone=2;boat.cargo=3;p.hasEuropeanSale=false;
 s.euro={turns:[{i:1,k:0,id:boat.id}],tokens:[{i:1,k:0,id:boat.id,dest:0,type:'real'}]};
 g.eval('resolveEurope()');
 assert.equal(p.hasEuropeanSale,true);
});

test('fixed twelve extraction rounds, eighteen tonnes initially per player',()=>{
 const g=game(5,{setup:false}),s=g.state;
 assert.equal(g.eval('PRODUCTION_ROUNDS'),12);
 assert.equal(g.eval('INITIAL_RESERVE'),18);
 assert.equal(g.eval('DOCK_LIMIT'),2);
 assert.ok(s.players.every(p=>p.reserve===18&&p.extractedTotal===0&&p.discardedTotal===0));
 assert.match(html,/twelve production rounds/);
});
test('opening selection enters closed-hand extraction before the Peru market',()=>{
 const g=game(5,{setup:false}),s=g.state;
 g.eval('buyConcession('+s.concessionDeck[0].id+')');
 g.eval('chooseOpeningShip('+s.boats.find(b=>b.cap===3).id+')');
 assert.equal(s.phase,'extraction');
 assert.equal(s.players[0].reserve,18);
 assert.equal(s.players[0].stock,0);
 assert.equal(s.extraction.botChoices.length,5);
 assert.match(g.elements.app.innerHTML,/Reveal closed hand: 0 tonnes/);
 assert.match(g.elements.app.innerHTML,/Reveal closed hand: 2 tonnes/);
});
test('extraction zero preserves reserves but uses a licensed round',()=>{
 const g=game(5,{setup:false}),s=g.state;
 g.eval('buyConcession('+s.concessionDeck.find(c=>c.qty===3).id+')');
 g.eval('chooseOpeningShip('+s.boats.find(b=>b.cap===3).id+')');
 const p=s.players[0],c=p.concessions[0];
 g.eval('commitExtraction(0)');
 assert.equal(p.stock,0);assert.equal(p.reserve,18);
 assert.equal(c.remaining,2);
 assert.equal(s.lastProduction.byPlayer[0],0);
});
test('extracting 2 moves two tonnes from reserves to dock',()=>{
 const g=game(5,{setup:false}),s=g.state;
 g.eval('buyConcession('+s.concessionDeck[0].id+')');
 g.eval('chooseOpeningShip('+s.boats.find(b=>b.cap===3).id+')');
 g.eval('commitExtraction(2)');
 assert.equal(s.players[0].reserve,16);
 assert.equal(s.players[0].stock,2);
 assert.equal(s.players[0].extractedTotal,2);
 assert.equal(s.phase,'peru');
});
test('at most two tonnes per merchant may be extracted across any number of licences',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 p.concessions.push({id:103,qty:6,remaining:6,fee:11});
 s.phase='extraction';s.extraction={round:2,botChoices:[null,0,0,0,0]};
 const before=p.reserve,remaining=p.concessions[0].remaining;
 g.eval('commitExtraction(3)');
 assert.equal(p.reserve,before);
 assert.equal(p.concessions[0].remaining,remaining);
 g.eval('commitExtraction(2)');
 assert.equal(p.reserve,before-2);
 assert.equal(p.concessions[0].remaining,remaining-1);
 assert.equal(p.concessions[1].remaining,6);
});
test('three consecutive zero-production choices expire three-round licence',()=>{
 const g=game(5,{setup:false}),s=g.state;
 g.eval('buyConcession('+s.concessionDeck.find(c=>c.qty===3).id+')');
 g.eval('chooseOpeningShip('+s.boats.find(b=>b.cap===3).id+')');
 const p=s.players[0],c=p.concessions[0];
 for(let r=1;r<=3;r++){
  if(r>1)g.eval('automaticProduction()');
  g.eval('commitExtraction(0)');
  assert.equal(c.remaining,3-r);
 }
 assert.equal(p.reserve,18);
 assert.match(g.elements.app.innerHTML,/concession-card turned/);
});
test('queued licence activates only when current licence expires',()=>{
 const g=game(5),s=g.state,p=s.players[0],first=p.concessions[0];
 s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;
 const c=s.concessionDeck.find(c=>c.qty===6);
 g.eval('buyConcession('+c.id+')');
 assert.equal(p.concessions[1].remaining,6);
 first.remaining=1;
 g.eval('automaticProduction()');g.eval('commitExtraction(0)');
 assert.equal(first.remaining,0);
 assert.equal(p.concessions[1].remaining,6);
 g.eval('automaticProduction()');g.eval('commitExtraction(0)');
 assert.equal(p.concessions[1].remaining,5);
});
test('new concession licence does not add guano reserves',()=>{
 const g=game(5),s=g.state,p=s.players[0],before=p.reserve;
 s.phase='concessionMarket';s.firstPlayer=0;s.purchaseCursor=0;
 const c=s.concessionDeck[0];
 g.eval('buyConcession('+c.id+')');
 assert.equal(p.reserve,before);
 assert.equal(p.concessions.length,2);
});
test('without a licence or underground reserves extraction is forced to zero',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 p.concessions.forEach(c=>c.remaining=0);
 assert.equal(g.eval('extractionMax(0)'),0);
 p.concessions[0].remaining=3;p.reserve=0;
 assert.equal(g.eval('extractionMax(0)'),0);
});
test('bot with full dock and no ships selects zero extraction',()=>{
 const g=game(5),s=g.state,p=s.players[1];
 s.boats.forEach(b=>{b.zone=2});
 p.stock=2;
 assert.equal(g.eval('botExtraction(1)'),0);
});

test('after Peru market only two tonnes remain and the excess is lost',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 p.stock=5;p.extractedTotal+=3;p.reserve-=3;
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(p.stock,2);
 assert.equal(p.discardedTotal,3);
 assert.equal(p.reserve,13);
});
test('two tonnes may be retained between rounds with no dock storage charge',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 p.stock=2;
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(p.stock,2);assert.equal(p.discardedTotal,0);
});
test('extract two onto full dock and discard unsold surplus after trading',()=>{
 const g=game(5),s=g.state,p=s.players[0];p.stock=2;
 s.phase='extraction';s.extraction={round:s.round,botChoices:[null,0,0,0,0]};
 g.eval('commitExtraction(2)');
 assert.equal(p.stock,4);
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(p.stock,2);
 assert.equal(p.discardedTotal,2);
});
test('round twelve ends extraction and closes the Peru market with two final moves',()=>{
 const g=game(5),s=g.state;
 s.round=12;s.phase='extraction';s.extraction={round:12,botChoices:[null,0,0,0,0]};
 g.eval('commitExtraction(0)');
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(s.exhausted,true);assert.equal(s.docksClosed,true);assert.equal(s.finalMoves,2);
});
test('cargo loaded at Peru in round twelve reaches final European market',()=>{
 const g=game(5),s=g.state;
 const b=s.boats.find(b=>b.owner===0);b.zone=0;b.cargo=2;
 s.round=12;s.exhausted=true;s.docksClosed=true;s.finalMoves=2;s.phase='sail';
 g.eval('sail()');
 assert.equal(b.zone,1);assert.equal(s.round,13);assert.equal(s.finalMoves,1);
 s.phase='sail';g.eval('sail()');
 assert.equal(b.zone,2);assert.equal(s.round,14);assert.equal(s.finalSalePending,true);
});
test('the production phase is no longer automatic',()=>{
 const g=game(5,{setup:false}),s=g.state;
 g.eval('buyConcession('+s.concessionDeck[0].id+')');
 g.eval('chooseOpeningShip('+s.boats.find(b=>b.cap===3).id+')');
 assert.equal(s.phase,'extraction');assert.equal(s.lastProduction,null);
});
test('secret production reveal is bounded and reserves are never negative',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 p.reserve=1;p.extractedTotal=17;
 s.phase='extraction';s.extraction={round:2,botChoices:[null,0,0,0,0]};
 g.eval('commitExtraction(2)');
 assert.equal(s.phase,'extraction');assert.equal(p.reserve,1);
 g.eval('commitExtraction(1)');
 assert.equal(s.phase,'peru');assert.equal(p.reserve,0);
});
test('all five reserve piles total ninety tonnes initially',()=>{
 const g=game(5,{setup:false});
 assert.equal(g.state.players.reduce((n,p)=>n+p.reserve,0),90);
});
test('source rules show actual closed-hand supply constraints',()=>{
 assert.match(html,/Closed-hand extraction/);
 assert.match(html,/18 tonnes/);
 assert.match(html,/Round 12 is the last extraction/);
 assert.match(html,/at most 2t at the dock/);
});
