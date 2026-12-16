const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script,'game script exists');

function game(n=3){
 const elements={
  count:{value:String(n)},status:{},app:{},log:{},
  ask:{value:'1'},bid:{value:'5'},extract:{value:'3'},
  charterOffer:{value:'0'},portChoice:{value:'0'},markerChoice:{value:'real'}
 };
 const alerts=[];
 const exec=new Function('document','alert',script+'\nreturn {getState:()=>S,evalCode:s=>eval(s)};');
 const runner=exec({getElementById:id=>elements[id]||{value:'0',checked:true}},message=>alerts.push(message));
 return {state:runner.getState(),eval:runner.evalCode,elements,alerts};
}
function botBidsZero(g){g.eval('botCharterBid=(i,b)=>freePawns(i)>0?0:-1')}
function hire(g,bid=0){g.eval('charterBid('+bid+')');g.eval('nextCharter()')}
function hireAll(g,bid=0){while(g.state.phase==='charter'||g.state.phase==='charterReveal'){if(g.state.phase==='charter')g.eval('charterBid('+bid+')');else g.eval('nextCharter()')}}
function boat(g,cap){return g.state.boats.find(b=>b.cap===cap)}
function assertFleet(g,n){
 const s=g.state;
 assert.equal(s.boats.length,2*n-1);
 assert.equal(s.boats.reduce((v,b)=>v+b.cap,0),8*n);
 assert.equal(s.markets.length,n);
 for(const b of s.boats)assert.ok(b.cargo>=0&&b.cargo<=b.cap);
 s.players.forEach((p,i)=>assert.ok(s.boats.filter(b=>b.owner===i).length<=2));
}

test('3-player fleet has 5 differently sized communal ships carrying 24t',()=>{
 const g=game(3);assertFleet(g,3);
 assert.deepEqual(g.state.boats.map(b=>b.cap),[3,4,5,6,6]);
 assert.ok(g.state.boats.every(b=>b.owner===null&&b.zone===2&&b.cargo===0));
 assert.equal(g.state.phase,'charter');
 assert.match(g.elements.app.innerHTML,/Charter Auction/);
});
test('4-player fleet has 7 ships carrying 32t',()=>{
 const g=game(4);assertFleet(g,4);
 assert.deepEqual(g.state.boats.map(b=>b.cap),[3,4,4,4,5,6,6]);
});
test('5-player fleet has 9 ships carrying 40t',()=>{
 const g=game(5);assertFleet(g,5);
 assert.deepEqual(g.state.boats.map(b=>b.cap),[3,4,4,4,4,4,5,6,6]);
});
test('ship sizes and both charter pawns are visible on the shipping board',()=>{
 const g=game(3),screen=g.elements.app.innerHTML;
 assert.match(screen,/Ship 5 \(6t\)/);
 assert.match(screen,/Ship 1 \(3t\)/);
 assert.match(screen,/Pawn 1 free/);
 assert.match(screen,/Pawn 2 free/);
});
test('a valid zero-dollar bid beats a pass and hires a ship',()=>{
 const g=game(3);botBidsZero(g);
 g.eval('charterBid(0)');
 assert.equal(g.state.phase,'charterReveal');
 const a=g.state.auction;
 assert.equal(a.history[0].price,0);
 assert.equal(a.history[0].winner,0);
 assert.equal(g.state.players[0].cash,20);
 assert.equal(g.state.boats.find(b=>b.id===a.queue[0]).owner,0);
});
test('charter bids are hidden until the closed-hand reveal',()=>{
 const g=game(3);assert.doesNotMatch(g.elements.app.innerHTML,/bids revealed/i);
 g.eval('charterBid(0)');assert.match(g.elements.app.innerHTML,/bids revealed/i);
 assert.match(g.elements.app.innerHTML,/wins and pays/);
});
test('ties in charter auction go to earlier player in rotating turn order',()=>{
 const g=game(3);botBidsZero(g);g.state.firstPlayer=1;
 g.eval('charterBid(0)');
 assert.equal(g.state.auction.history[0].winner,1);
});
test('highest bid pays the bank and assigns a particular pawn',()=>{
 const g=game(3);botBidsZero(g);g.eval('charterBid(7)');
 const first=g.state.boats.find(b=>b.id===g.state.auction.queue[0]);
 assert.equal(first.owner,0);assert.equal(first.pawn,0);
 assert.equal(g.state.players[0].cash,13);
 assert.match(g.elements.app.innerHTML,/charter pawn 1/);
});
test('a passed player never wins even against a zero-dollar bid',()=>{
 const g=game(3);botBidsZero(g);g.eval('charterBid(-1)');
 assert.equal(g.state.auction.history[0].bids.find(x=>x.i===0).bid,-1);
 assert.equal(g.state.auction.history[0].winner,1);
});
test('the interface refuses bids larger than available cash',()=>{
 const g=game(3);g.eval('charterBid(100)');
 assert.equal(g.state.phase,'charter');
 assert.equal(g.state.players[0].cash,20);
 assert.match(g.alerts.join(' '),/cannot bid more/);
});
test('the third charter pawn cannot be placed because each house has only two',()=>{
 const g=game(3);botBidsZero(g);hire(g,8);hire(g,8);
 assert.equal(g.state.boats.filter(b=>b.owner===0).length,2);
 assert.equal(g.eval('freePawns(0)'),0);
 assert.match(g.elements.app.innerHTML,/two pawns are already on ships/);
 g.eval('charterBid(50)');
 assert.equal(g.state.auction.history.at(-1).bids.find(x=>x.i===0).bid,-1);
 assert.equal(g.state.players[0].cash,4);
});
test('all opening auctions proceed sequentially before extraction starts',()=>{
 const g=game(3);hireAll(g);
 assert.equal(g.state.phase,'produce');
 assert.equal(g.state.auction,null);
 assert.equal(g.state.lastCharters.length,5);
 assert.ok(g.state.lastCharters.every(x=>x.bids.length===3));
 assertFleet(g,3);
});
test('unhired ships stay in Europe and may be auctioned in a later round',()=>{
 const g=game(3);
 g.eval('botCharterBid=()=>-1');
 hireAll(g,-1);
 assert.equal(g.state.phase,'produce');
 assert.ok(g.state.boats.every(b=>b.owner===null));
 g.state.phase='sail';
 g.eval('sail()');
 assert.equal(g.state.phase,'charter');
 assert.equal(g.state.auction.queue.length,5);
});
test('chartered ships leave Europe, pass through South Atlantic, then reach Peru',()=>{
 const g=game(3);botBidsZero(g);hireAll(g);
 const hired=g.state.boats.find(b=>b.owner===0);
 assert.ok(hired);
 g.state.phase='sail';g.eval('sail()');
 assert.equal(hired.zone,3);
 g.state.phase='sail';g.eval('sail()');
 assert.equal(hired.zone,0);
 assert.equal(hired.owner,0);
});
test('a small ship cannot load more than its own capacity',()=>{
 const g=game(3),b=boat(g,3),p=g.state.players[0];
 b.owner=0;b.pawn=0;b.zone=0;
 p.stock=12;p.cash=100;
 g.state.market={asks:[{i:0,price:2,left:12}],bids:[{i:0,id:b.id,price:3}],cursor:0,sales:0,history:[]};
 g.state.phase='marketResolve';g.eval('marketAll()');
 assert.equal(b.cargo,3);
 assert.equal(p.stock,9);
 assert.equal(g.state.market.sales,1);
});
test('a six-tonne ship can purchase six tonnes in a single transaction',()=>{
 const g=game(3),b=boat(g,6),p=g.state.players[0];
 b.owner=0;b.pawn=0;b.zone=0;
 g.state.players[1].stock=12;p.cash=100;
 g.state.market={asks:[{i:1,price:2,left:12}],bids:[{i:0,id:b.id,price:3}],cursor:0,sales:0,history:[]};
 g.state.phase='marketResolve';g.eval('marketAll()');
 assert.equal(b.cargo,6);assert.equal(g.state.players[1].stock,6);
 assert.equal(p.cash,82);
});
test('the highest Peru offer still buys from lowest-priced seller at buyer offer',()=>{
 const g=game(3),b=boat(g,3);
 b.owner=1;b.pawn=0;b.zone=0;
 g.state.players[1].cash=50;g.state.players[0].stock=3;
 g.state.market={asks:[{i:0,price:4,left:3}],bids:[{i:1,id:b.id,price:9}],cursor:0,sales:0,history:[]};
 g.state.phase='marketResolve';g.eval('marketAll()');
 assert.equal(g.state.players[1].cash,23);
 assert.equal(g.state.players[0].cash,47);
 assert.equal(b.cargo,3);
});
test('all deliveries at one port receive the same two-tonne-level clearing price',()=>{
 const g=game(3);const small=boat(g,3),big=boat(g,6);
 small.owner=0;small.pawn=0;small.zone=2;small.cargo=3;
 big.owner=1;big.pawn=0;big.zone=2;big.cargo=6;
 g.state.markets[0].price=20;
 g.state.euro={turns:[{i:0,k:0,id:small.id},{i:1,k:0,id:big.id}],tokens:[
  {i:0,k:0,id:small.id,dest:0,type:'real'},
  {i:1,k:0,id:big.id,dest:0,type:'real'}
 ]};
 g.eval('resolveEurope()');
 assert.equal(g.state.markets[0].price,16);
 assert.equal(g.state.markets[0].fill,1);
 assert.equal(g.state.euroReport.boats[0].price,16);
 assert.equal(g.state.euroReport.boats[1].price,16);
 assert.equal(small.owner,null);assert.equal(big.owner,null);
 assert.equal(small.zone,2);assert.equal(big.zone,2);
 assert.equal(small.cargo,0);assert.equal(big.cargo,0);
});
test('bluff-only ship retains its cargo, charter pawn and Europe location',()=>{
 const g=game(3),b=boat(g,5);
 b.owner=0;b.pawn=1;b.zone=2;b.cargo=4;
 g.state.euro={turns:[{i:0,k:1,id:b.id}],tokens:[{i:0,k:1,id:b.id,dest:0,type:'bluff'}]};
 g.eval('resolveEurope()');
 assert.equal(b.owner,0);assert.equal(b.pawn,1);assert.equal(b.zone,2);assert.equal(b.cargo,4);
 assert.match(g.elements.app.innerHTML,/4 tonnes remain aboard in Europe/);
});
test('a sold ship is reauctioned before turn order and price recovery',()=>{
 const g=game(3),b=boat(g,4);b.owner=0;b.pawn=0;b.zone=2;b.cargo=2;
 g.state.markets[0].price=12;
 g.state.euro={turns:[{i:0,k:0,id:b.id}],tokens:[{i:0,k:0,id:b.id,dest:0,type:'real'}]};
 g.eval('resolveEurope()');
 assert.equal(g.state.phase,'euroResults');assert.equal(g.state.markets[0].price,11);
 assert.equal(g.state.firstPlayer,0);
 g.eval('finishRound()');
 assert.equal(g.state.phase,'charter');
 assert.ok(g.state.auction.queue.includes(b.id));
 assert.equal(g.state.markets[0].price,11);
});
test('after the charter auctions, first player advances and port price recovers',()=>{
 const g=game(3);
 g.state.auction={queue:[1],cursor:0,after:'finishRound',history:[]};
 g.state.phase='charter';botBidsZero(g);
 g.eval('charterBid(0)');g.eval('nextCharter()');
 assert.equal(g.state.firstPlayer,1);
 assert.equal(g.state.round,2);
 assert.equal(g.state.markets[0].price,10);
 assert.equal(g.state.phase,'produce');
});
test('two-tonne price levels retain half-filled spaces through recovery',()=>{
 const g=game(3),m=g.state.markets[0];m.price=17;
 assert.equal(g.eval('fillPort(S.markets[0],3)'),16);assert.equal(m.fill,1);
 g.state.auctionReady=true;g.eval('finishRound()');
 assert.equal(m.price,17);assert.equal(m.fill,1);
 assert.equal(g.eval('fillPort(S.markets[0],1)'),16);
});
test('exhaustion closes docks only after a zero-sale Peru market',()=>{
 const g=game(3);g.state.exhausted=true;
 g.state.market={asks:[],bids:[],cursor:0,sales:0,history:[]};g.state.phase='marketResolve';
 g.eval('marketAll()');
 assert.equal(g.state.docksClosed,true);
 assert.equal(g.state.finalMoves,2);
 assert.equal(g.state.phase,'sail');
});
test('the rules popup explains the new fleet and closed-hand auction',()=>{
 assert.match(html,/Build 017/);
 assert.match(html,/id="rulesButton"/);
 assert.match(html,/Two|two charter pawns/);
 assert.match(html,/Charter auctions — closed hands/);
 assert.match(html,/including \$0/);
 assert.match(html,/two ships per player minus one/);
});
test('automated games complete for three, four and five players without breaking the fleet constraints',()=>{
 for(const n of [3,4,5]){
  const g=game(n);let steps=0;
  while(g.state.phase!=='end'&&steps++<1000){
   const s=g.state,phase=s.phase;
   if(phase==='charter')g.eval('charterBid(0)');
   else if(phase==='charterReveal')g.eval('nextCharter()');
   else if(phase==='produce')g.eval('produce()');
   else if(phase==='extractReveal')g.eval('revealExtraction()');
   else if(phase==='peru')g.eval('peru()');
   else if(phase==='marketResolve')g.eval('marketAll()');
   else if(phase==='sail'||phase==='finalSail')g.eval('sail()');
   else if(phase==='europe'){
    const t=s.euro.turns[s.euro.cursor];
    assert.equal(t.i,0);
    if(s.euro.pass===2)g.eval('euroPass()');
    else g.eval('euroHuman()');
   }else if(phase==='euroResults')g.eval('finishRound()');
   else throw Error('Unexpected phase '+phase);
   assertFleet(g,n);
   assert.ok(s.players.every(p=>p.cash>=0));
  }
  assert.equal(g.state.phase,'end','game must finish with '+n+' players');
  assert.ok(g.state.round>=4);
 }
});
