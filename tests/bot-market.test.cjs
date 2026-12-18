const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script,'game script exists');
function game(n=5,opts={}){
 const elements={count:{value:String(n)},status:{},app:{},log:{},ask:{value:'7'},bid:{value:'10'},portChoice:{value:'0'},markerChoice:{value:'real'}};
 const alerts=[];
 const run=new Function('document','alert',script+'\nreturn {getState:()=>S,evalCode:s=>eval(s)};');
 const runtime=run({getElementById:id=>elements[id]||{value:'0',checked:true}},msg=>alerts.push(msg));
 const g={state:runtime.getState(),eval:runtime.evalCode,elements,alerts};
 if(opts.setup!==false){
  assert.equal(g.state.phase,'setupShips');
  const b=g.state.boats.find(x=>x.cap===(opts.shipSize||3));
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
function assertInvariants(g){
 const s=g.state;
 for(const p of s.players){
  assert.ok(p.reserve>=0&&p.reserve<=18);
  assert.equal(p.extractedTotal+p.reserve,18);
  assert.ok(p.cash>=0);
  assert.ok(p.debt>=0);
  assert.ok(p.stock>=0);
 }
 assertFleet(g,s.players.length);
}
function advanceUntil(g,phase,max=150){
 let steps=0;
 while(g.state.phase!==phase&&g.state.phase!=='end'&&steps++<max){
  const s=g.state,p=s.phase;
  if(p==='extraction')g.eval('commitExtraction('+g.eval('extractionMax(0)')+')');
  else if(p==='charter'||p==='charterReveal'||p==='charterPick'||p==='charterResults')processAuction(g,0);
  else if(p==='peru')g.eval('peru()');
  else if(p==='marketResolve')g.eval('marketAll()');
  else if(p==='sail')g.eval('sail()');
  else if(p==='europe'){
   const turn=s.euro.turns[s.euro.cursor];assert.equal(turn.i,0);
   if(s.euro.pass===2)g.eval('euroPass()');else g.eval('euroHuman()');
  }else if(p==='euroResults')g.eval('finishRound()');
  else throw Error('Unexpected phase '+p);
  assertInvariants(g);
 }
 assert.ok(steps<max,'game should progress');
}
function ship(g,cap){return g.state.boats.find(b=>b.cap===cap);}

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
  assert.equal(g.state.round,14);
  assert.ok(g.state.exhausted&&g.state.docksClosed);
  assertFleet(g,n);assertInvariants(g);
  assert.ok(g.state.round>=5);
 }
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
 assert.equal(g.state.phase,'setupShips');
 assert.match(g.elements.app.innerHTML,/6t in the <b>North Atlantic<\/b>/);
});
test('Build 028 retains the progressive loan interface',()=>{
 assert.match(html,/Build 028/);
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

test('new game starts each of five merchants with 30 dollars',()=>{
 const g=game(5,{setup:false});
 assert.equal(g.state.players.length,5);
 for(const p of g.state.players)assert.equal(p.cash,30);
});
test('bank remains available during Peru, charter, Europe, sail, and setup',()=>{
 for(const phase of ['setupShips','peru','charter','charterReveal','europe','sail','concessionMarket']){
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
 assert.match(html,/12 production rounds/);
});
test('extracting 2 moves two tonnes from reserves to dock',()=>{
 const g=game(5,{setup:false}),s=g.state;
 g.eval('chooseOpeningShip('+s.boats.find(b=>b.cap===3).id+')');
 g.eval('commitExtraction(2)');
 assert.equal(s.players[0].reserve,16);
 assert.equal(s.players[0].stock,2);
 assert.equal(s.players[0].extractedTotal,2);
 assert.equal(s.phase,'peru');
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
 assert.match(html,/18-tonne Peruvian guano concession/);
 assert.match(html,/Round <strong>12<\/strong> is the final extraction/);
 assert.match(html,/only <strong>2 tonnes<\/strong> on their dock/);
});

test('no concession cards, deck, purchase phase or mandatory replacement exists',()=>{
 const g=game(5,{setup:false}),s=g.state;
 assert.equal(s.phase,'setupShips');
 assert.equal(Object.hasOwn(s,'concessionDeck'),false);
 assert.equal(Object.hasOwn(s,'removedConcessions'),false);
 assert.ok(s.players.every(p=>!Object.hasOwn(p,'concessions')));
 assert.doesNotMatch(g.elements.app.innerHTML,/Purchase for \$/);
 assert.doesNotMatch(g.elements.app.innerHTML,/Concession Office/);
 assert.doesNotMatch(html,/function purchaseConcession\(/);
 assert.doesNotMatch(html,/function mustReplaceConcession\(/);
});
test('starting cash is exactly thirty dollars and players have no concession fee',()=>{
 const g=game(5,{setup:false});
 assert.ok(g.state.players.every(p=>p.cash===30&&p.reserve===18));
 assert.match(html,/begins with <strong>\$30<\/strong>/);
});
test('opening flow chooses ship directly and begins secret extraction',()=>{
 const g=game(5,{setup:false}),s=g.state;
 const b=s.boats.find(b=>b.cap===3);
 assert.equal(s.phase,'setupShips');
 g.eval('chooseOpeningShip('+b.id+')');
 assert.equal(s.phase,'extraction');
 assert.equal(s.players[0].cash,30);
 assert.equal(s.players[0].reserve,18);
 assert.equal(s.lastProduction,null);
 assert.match(g.elements.app.innerHTML,/Reveal closed hand: 0 tonnes/);
});
test('zero extraction keeps guano underground while twelve-round term advances',()=>{
 const g=game(5,{setup:false}),s=g.state;
 g.eval('chooseOpeningShip('+s.boats.find(b=>b.cap===3).id+')');
 g.eval('commitExtraction(0)');
 assert.equal(s.players[0].reserve,18);
 assert.equal(s.lastProduction.byPlayer[0],0);
 assert.equal(s.phase,'peru');
});
test('secret extraction cannot exceed two tonnes or remaining reserves',()=>{
 const g=game(5,{setup:false}),s=g.state,p=s.players[0];
 g.eval('chooseOpeningShip('+s.boats.find(b=>b.cap===3).id+')');
 g.eval('commitExtraction(3)');
 assert.equal(s.phase,'extraction');
 assert.equal(p.reserve,18);
 p.reserve=1;p.extractedTotal=17;
 g.eval('commitExtraction(2)');
 assert.equal(s.phase,'extraction');
 g.eval('commitExtraction(1)');
 assert.equal(s.phase,'peru');
 assert.equal(p.reserve,0);
});
test('no extraction is possible after the twelfth production round',()=>{
 const g=game(5),s=g.state;
 s.round=13;
 assert.equal(g.eval('extractionMax(0)'),0);
});
test('concession term no longer depends on reserve exhaustion or cards',()=>{
 const g=game(5),s=g.state;
 s.players.forEach(p=>{p.reserve=0;p.extractedTotal=18});
 s.round=5;s.phase='extraction';s.extraction={round:5,botChoices:[null,0,0,0,0]};
 assert.equal(g.eval('extractionMax(0)'),0);
 g.eval('commitExtraction(0)');
 assert.equal(s.exhausted,false);
});
test('production is independent of buying new concessions or spending cash',()=>{
 const g=game(5),s=g.state,p=s.players[0];p.cash=0;
 s.phase='extraction';s.extraction={round:2,botChoices:[null,0,0,0,0]};
 g.eval('commitExtraction(2)');
 assert.equal(p.reserve,14);
 assert.equal(p.stock,4);
 assert.equal(p.cash,0);
});
test('one private 18-tonne concession replaces three separate screens',()=>{
 const g=game(5),app=g.elements.app.innerHTML;
 assert.match(app,/Your Peruvian concession · Private reserves/);
 assert.doesNotMatch(app,/Area A/);
 assert.doesNotMatch(app,/Area B/);
 assert.doesNotMatch(app,/Area C/);
});
test('closing dock phase transitions straight to Europe, not licence shopping',()=>{
 const g=game(5),s=g.state;
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.ok(!['concessionMarket','setupConcessions'].includes(s.phase));
 assert.equal(s.round,1);
});
