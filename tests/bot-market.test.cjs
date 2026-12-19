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
  assert.equal(g.state.phase,'setupConcessions');
  g.eval('drawConcessionOffer()');
  const offered=g.state.concessionOffer.choices;
  const c=offered.find(x=>x.qty===(opts.concessionSize||5))||offered[0];
  g.eval('buyConcession('+c.id+')');
  assert.equal(g.state.phase,'setupShips');
  const b=g.state.boats.find(x=>x.cap===(opts.shipSize||3));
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
 assert.equal(s.markets.length,3);
 for(const b of s.boats)assert.ok(b.cargo>=0&&b.cargo<=b.cap);
 s.players.forEach((p,i)=>assert.ok(s.boats.filter(b=>b.owner===i).length<=2));
}
function assertInvariants(g){
 const s=g.state,ids=[];
 for(const p of s.players){
  assert.ok(p.cash>=0);assert.ok(p.debt>=0);assert.ok(p.stock>=0);
  for(const c of p.concessions){assert.ok(c.remaining>=0&&c.remaining<=c.qty);ids.push(c.id);}
 }
 ids.push(...s.concessionDeck.map(x=>x.id),...s.concessionDiscards.map(x=>x.id),...(s.concessionOffer?[...s.concessionOffer.skipped,...s.concessionOffer.choices].map(x=>x.id):[]),...s.removedConcessions.map(x=>x.id));
 assert.equal(ids.length,21);assert.equal(new Set(ids).size,21);
 assertFleet(g,s.players.length);
}
function advanceUntil(g,phase,max=350){
 let steps=0;
 while(g.state.phase!==phase&&g.state.phase!=='end'&&steps++<max){
  const s=g.state,p=s.phase;
  if(p==='concessionMarket')g.eval('finishConcessionPurchases()');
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

test('charter auction supports a separate sealed bid for each free pawn',()=>{
 const g=game(3,{auction:true});
 assert.equal(g.state.phase,'charter');
 assert.match(g.elements.app.innerHTML,/One bid per free pawn/);
 assert.match(g.elements.app.innerHTML,/charterOffer0/);
 assert.match(g.elements.app.innerHTML,/charterOffer1/);
 g.eval('botCharterBids=(i,ships)=>[0,0]');g.eval('charterBid(0,0)');
 assert.equal(g.state.auction.bids.length,6);assert.equal(g.state.phase,'charterReveal');
});

test('highest charter bidder selects first; each winning bidder pays own bid',()=>{
 const g=game(3,{auction:true});g.eval('botCharterBids=(i)=>[i===1?8:2,-1]');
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
 const g=game(3,{auction:true});g.eval('botCharterBids=()=>[0,-1]');g.state.firstPlayer=2;
 g.eval('charterBid(0)');
 assert.deepEqual(g.state.auction.ranked.map(x=>x.i),[2,0,1]);
});

test('a player with both shipping pawns in use is excluded from charter bids',()=>{
 const g=game(3,{auction:true});
 g.state.boats[0].owner=0;g.state.boats[0].pawn=0;
 g.state.boats[1].owner=0;g.state.boats[1].pawn=1;
 g.eval('charterBid(5)');
 assert.equal(g.state.auction.bids.filter(x=>x.i===0).length,0);
});

test('charter pass never incurs a fee',()=>{
 const g=game(3,{auction:true});g.eval('botCharterBids=()=>[-1,-1]');
 const cash=g.state.players.map(p=>p.cash);
 processAuction(g,-1);
 assert.deepEqual(g.state.players.map(p=>p.cash),cash);
 assert.equal(g.state.phase,'peru');
});

test('Peru buyer pays bid while seller receives only ask',()=>{
 const g=game(3),s=g.state,b=ship(g,3);
 b.owner=1;b.pawn=0;b.zone=0;b.cargo=0;
 s.players[1].cash=100;s.players[0].stock=3;
 const sellerBefore=s.players[0].cash;
 s.market={asks:[{i:0,price:4,left:3}],bids:[{i:1,id:b.id,price:9}],cursor:0,sales:0,history:[]};
 s.phase='marketResolve';g.eval('marketAll()');
 assert.equal(s.players[1].cash,73);assert.equal(b.cargo,3);
 assert.equal(s.players[0].cash,sellerBefore+12);
 assert.equal(s.bankSpreadTotal,15);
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

test('complete games end from concession depletion plus two final sea moves',()=>{
 for(const n of [3,4,5])for(const cap of [3,4,5,6]){
  const g=game(n,{shipSize:cap});
  advanceUntil(g,'end',1200);
  assert.equal(g.state.phase,'end');
  assert.ok(g.state.round>=6);
  assert.ok(g.state.closingReason==='no active concessions remain'||g.state.closingReason.startsWith('all concession cards purchased'));
  assert.ok(g.state.exhausted&&g.state.docksClosed);
  assertFleet(g,n);assertInvariants(g);
  assert.ok(g.state.round>=5);
 }
});

test('movement is final step and next round begins with automatic concession production',()=>{
 const g=game(3),s=g.state;
 s.phase='sail';const round=s.round,b=s.boats.find(x=>x.zone===3);
 g.eval('sail()');
 assert.equal(s.round,round+1);assert.equal(s.phase,'peru');
 assert.equal(s.lastProduction.round,s.round);
 assert.equal(b.zone,0);
});
test('ships arriving in Europe from movement cannot unload until following round',()=>{
 const g=game(3),s=g.state;
 const b=s.boats.find(b=>b.owner===0),round=s.round;
 b.zone=1;b.cargo=1;
 s.phase='sail';g.eval('sail()');
 assert.equal(s.round,round+1);assert.equal(b.zone,2);assert.equal(b.cargo,1);
 assert.equal(s.phase,'peru');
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
 g.eval('drawConcessionOffer()');
 const c=g.state.concessionOffer.choices[0];
 g.eval('buyConcession('+c.id+')');
 assert.equal(g.state.phase,'setupShips');
 assert.match(g.elements.app.innerHTML,/6t in the <b>North Atlantic<\/b>/);
});

test('Build 037 retains the progressive loan interface',()=>{
 assert.match(html,/Build 037/);
 assert.match(html,/Bank of Peru · Loans/);
 assert.match(html,/\$9 for the first outstanding note, then \$8, \$7/);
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

test('new game starts each merchant with 40 dollars',()=>{
 const g=game(5,{setup:false});
 assert.equal(g.state.players.length,5);
 for(const p of g.state.players)assert.equal(p.cash,40);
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

test('after Peru market only two tonnes remain and the excess is lost',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 p.stock=5;p.extractedTotal+=3;
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(p.stock,2);
 assert.equal(p.discardedTotal,3);
 assert.equal(p.extractedTotal,4);
});
test('two tonnes may be retained between rounds with no dock storage charge',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 p.stock=2;
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(p.stock,2);assert.equal(p.discardedTotal,0);
});
test('five active concessions never trigger the old premature end',()=>{
 const g=game(5),s=g.state;
 s.concessionDeck=[];s.concessionDiscards=[];
 s.players.forEach(p=>p.concessions.forEach(c=>c.remaining=3));
 assert.equal(g.eval('activeConcessionCount()'),5);
 assert.equal(g.eval('concessionEndReason()'),null);
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(s.exhausted,false);assert.equal(s.docksClosed,false);
});

test('deck may have cards but no active concessions still closes Peru',()=>{
 const g=game(5),s=g.state;
 assert.ok(s.concessionDeck.length);
 s.players.forEach(p=>p.concessions.forEach(c=>c.remaining=0));
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(s.exhausted,true);assert.equal(s.docksClosed,true);
 assert.match(s.closingReason,/no active concessions/);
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

test('opening purchase requires reveal and uses all twenty-one concession cards',()=>{
 const g=game(5,{setup:false}),s=g.state;
 assert.equal(s.phase,'setupConcessions');
 assert.ok(s.players.every(p=>p.concessions.length===0&&p.cash===40));
 assert.equal(s.concessionDeck.length,21);assert.equal(s.concessionDiscards.length,0);
 assert.equal(s.removedConcessions.length,0);
 assert.match(g.elements.app.innerHTML,/must buy one opening concession/);
 g.eval('chooseOpeningShip('+s.boats[0].id+')');
 assert.equal(s.phase,'setupConcessions');
 g.eval('drawConcessionOffer()');
 assert.equal(s.concessionOffer.skipped.length,3);
 assert.equal(s.concessionOffer.choices.length,3);
 const c=s.concessionOffer.choices[0];
 g.eval('buyConcession('+c.id+')');
 assert.equal(s.phase,'setupShips');
 assert.equal(s.players[0].cash,40-2*c.qty);
 assert.ok(s.players.every(p=>p.concessions.length===1));
});

test('opening concessions each produce one tonne automatically in round one',()=>{
 const g=game(5),s=g.state;
 assert.equal(s.phase,'peru');
 assert.deepEqual(s.lastProduction.byPlayer,[1,1,1,1,1]);
 s.players.forEach(p=>{
  assert.equal(p.stock,1);
  assert.equal(p.extractedTotal,1);
  assert.equal(p.concessions[0].remaining,p.concessions[0].qty-1);
 });
});
test('all 21 concession cards have 3 to 6 one-tonne producing rounds',()=>{
 const g=game(5,{setup:false}),s=g.state;
 const all=[...s.concessionDeck,...s.removedConcessions];
 assert.equal(all.length,21);
 assert.deepEqual([...new Set(all.map(c=>c.qty))].sort(),[3,4,5,6]);
 assert.ok(all.every(c=>c.fee===2*c.qty));
});
test('concessions have no special final round production change',()=>{
 const g=game(5),s=g.state,c=s.players[0].concessions[0];
 c.remaining=1;const stock=s.players[0].stock;
 g.eval('automaticProduction()');
 assert.equal(s.players[0].stock,stock+1);
 assert.equal(c.remaining,0);
 assert.match(g.elements.app.innerHTML,/concession-card turned/);
});
test('any number of owned active concessions produce simultaneously',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 p.concessions.push(...[101,102,103,104,105].map(id=>({id,qty:3,remaining:3,fee:6})));
 assert.equal(p.concessions.length,6);
 const before=p.stock;
 g.eval('automaticProduction()');
 assert.equal(p.stock,before+6);
 assert.equal(s.lastProduction.byPlayer[0],6);
});

test('concessions bought after Peru market begin producing next round',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;
 const old=p.stock;
 g.eval('drawConcessionOffer()');const card=s.concessionOffer.choices[0];
 g.eval('buyConcession('+card.id+')');
 assert.equal(p.stock,old);
 assert.equal(p.concessions.at(-1).remaining,card.qty);
 g.eval('automaticProduction()');
 assert.equal(p.stock,old+2);
 assert.equal(p.concessions.at(-1).remaining,card.qty-1);
});

test('only one concession is purchased each visit but repeated visits have no ownership cap',()=>{
 const g=game(5),s=g.state,p=s.players[0];p.cash=300;
 for(let visit=0;visit<5;visit++){
  s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;
  g.eval('drawConcessionOffer()');
  const id=s.concessionOffer.choices[0].id,before=p.concessions.length;
  g.eval('buyConcession('+id+')');
  assert.equal(p.concessions.length,before+1);
  g.eval('buyConcession('+id+')');
  assert.equal(p.concessions.length,before+1);
 }
 assert.equal(p.concessions.length,6);
});

test('no forced concession replacement after depletion',()=>{
 const g=game(5),s=g.state;
 s.players[0].concessions.forEach(c=>c.remaining=0);
 s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;
 g.eval('finishConcessionPurchases()');
 assert.notEqual(s.phase,'concessionMarket');
});
test('an empty dock may become full but overflow is discarded only after Peru trade',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 p.concessions.push({id:60,qty:4,remaining:4,fee:4},{id:61,qty:4,remaining:4,fee:4});
 p.stock=1;g.eval('automaticProduction()');
 assert.equal(p.stock,4);
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(p.stock,2);
 assert.equal(p.discardedTotal,2);
});
test('first market automatically transitions to concession office, not extraction',()=>{
 const g=game(5),s=g.state;
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(s.phase,'concessionMarket');
});
test('no secret production or closed-hand production choice exists',()=>{
 const g=game(5),s=g.state;
 assert.equal(s.phase,'peru');
 assert.doesNotMatch(html,/function commitExtraction\(/);
 assert.doesNotMatch(html,/function botExtraction\(/);
 assert.doesNotMatch(g.elements.app.innerHTML,/Reveal closed hand/);
 assert.match(g.elements.app.innerHTML,/Automatic production/);
});
test('production can continue beyond twelve rounds if concessions are active',()=>{
 const g=game(5),s=g.state;
 s.round=14;
 s.players[0].concessions[0].remaining=5;
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(s.docksClosed,false);assert.equal(s.exhausted,false);
 const before=s.players[0].extractedTotal;
 g.eval('automaticProduction()');
 assert.equal(s.players[0].extractedTotal,before+1);
});
test('concession purchases are forbidden after Peru docks close',()=>{
 const g=game(5),s=g.state;
 s.round=12;s.exhausted=true;s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;
 const count=s.players[0].concessions.length,id=s.concessionDeck[0].id;
 g.eval('buyConcession('+id+')');
 assert.equal(s.players[0].concessions.length,count);
});
test('a concession purchase requires enough actual cash and does not borrow automatically',()=>{
 const g=game(5),s=g.state,p=s.players[0];
 s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;p.cash=0;
 g.eval('drawConcessionOffer()');
 const c=s.concessionOffer.choices[0],id=c.id;
 g.eval('buyConcession('+id+')');
 assert.equal(p.concessions.length,1);assert.equal(p.loans,0);
 while(p.cash<c.fee)g.eval('takeLoan(0)');
 const loans=p.loans,before=p.cash;
 g.eval('buyConcession('+id+')');
 assert.equal(p.concessions.length,2);
 assert.equal(p.loans,loans);
 assert.equal(p.cash,before-c.fee);
});

test('six-tonne ship continues buying at $8 from a second seller after first has one tonne',()=>{
 const g=game(5),s=g.state;
 const b=s.boats.find(b=>b.cap===6);
 b.owner=0;b.pawn=0;b.zone=0;b.cargo=0;
 s.players[0].cash=60;s.players[1].stock=1;s.players[2].stock=5;
 s.market={asks:[{i:1,price:8,left:1},{i:2,price:8,left:5}],
   bids:[{i:0,id:b.id,price:8}],cursor:0,sales:0,history:[]};
 s.phase='marketResolve';
 g.eval('marketStep()');
 assert.equal(b.cargo,1);assert.equal(s.market.cursor,0);
 assert.equal(s.market.asks[0].left,0);assert.equal(s.market.asks[1].left,5);
 g.eval('marketStep()');
 assert.equal(b.cargo,6);assert.equal(s.players[0].cash,12);
 assert.equal(s.players[2].stock,0);assert.equal(s.phase,'concessionMarket');
});
test('ship crosses multiple distinct sellers until its hold fills, at same bid',()=>{
 const g=game(5),s=g.state;
 const b=s.boats.find(b=>b.cap===6);b.owner=0;b.pawn=0;b.zone=0;b.cargo=0;
 s.players[0].cash=100;
 for(let i=1;i<5;i++)s.players[i].stock=2;
 s.market={asks:[1,2,3,4].map(i=>({i,price:5+i,left:2})),
  bids:[{i:0,id:b.id,price:10}],cursor:0,sales:0,history:[]};s.phase='marketResolve';
 g.eval('marketAll()');
 assert.equal(b.cargo,6);
 assert.equal(s.players[0].cash,40);
 assert.equal(s.players[1].stock,0);assert.equal(s.players[2].stock,0);
 assert.equal(s.players[3].stock,0);assert.equal(s.players[4].stock,2);
});
test('ship skips a seller asking above bid without exhausting other qualifying offers',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=0;b.zone=0;b.cargo=0;s.players[0].cash=60;s.players[1].stock=2;s.players[2].stock=3;
 s.market={asks:[{i:1,price:10,left:2},{i:2,price:6,left:3}],
  bids:[{i:0,id:b.id,price:8}],cursor:0,sales:0,history:[]};s.phase='marketResolve';
 g.eval('marketAll()');
 assert.equal(b.cargo,3);assert.equal(s.players[0].cash,36);
 assert.equal(s.players[1].stock,2);
});
test('human ship pauses at cash shortfall so human can borrow before next seller',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=0;b.pawn=0;b.zone=0;b.cargo=0;
 s.players[0].cash=8;s.players[1].stock=1;s.players[2].stock=1;
 s.market={asks:[{i:1,price:6,left:1},{i:2,price:6,left:1}],
  bids:[{i:0,id:b.id,price:8}],cursor:0,sales:0,history:[]};s.phase='marketResolve';
 g.eval('marketStep()');
 assert.equal(b.cargo,1);assert.equal(s.market.cursor,0);
 g.eval('takeLoan(0)');
 g.eval('marketAll()');
 assert.equal(b.cargo,2);assert.equal(s.players[0].loans,1);
});
test('bot may borrow for a profitable second purchase at an eligible seller',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=1;b.pawn=0;b.zone=0;b.cargo=0;
 s.players[1].cash=8;s.players[0].stock=1;s.players[2].stock=1;
 s.markets.forEach(m=>{m.price=22;m.fill=0});
 s.market={asks:[{i:0,price:6,left:1},{i:2,price:6,left:1}],
  bids:[{i:1,id:b.id,price:8}],cursor:0,sales:0,history:[]};s.phase='marketResolve';
 g.eval('marketStep()');
 assert.equal(b.cargo,1);assert.equal(s.market.cursor,0);
 g.eval('marketAll()');
 assert.equal(b.cargo,2);assert.equal(s.players[1].loans,1);
});
test('bot rejects extra cargo debt when potential European payout is too low',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=1;b.pawn=0;b.zone=0;b.cargo=0;
 s.players[1].cash=8;s.players[0].stock=1;s.players[2].stock=1;
 s.markets.forEach(m=>{m.price=2;m.fill=0});
 s.market={asks:[{i:0,price:6,left:1},{i:2,price:6,left:1}],
  bids:[{i:1,id:b.id,price:8}],cursor:0,sales:0,history:[]};s.phase='marketResolve';
 g.eval('marketAll()');
 assert.equal(b.cargo,1);assert.equal(s.players[1].loans,0);
});
test('bot lowers asking price for tonnes likely discarded above two-tonne dock capacity',()=>{
 const g=game(5),s=g.state,p=s.players[1];
 p.cash=35;
 const balanced={buyers:2,sellers:2,supply:8,capacity:8,pressure:0,
  maxPurchasePrice:22,typicalBudget:22};
 const glut={...balanced,capacity:2,pressure:0.2};
 p.stock=4;
 const safe=g.eval('botAsk(S.players[1],'+JSON.stringify(balanced)+')');
 const risky=g.eval('botAsk(S.players[1],'+JSON.stringify(glut)+')');
 assert.ok(risky<safe,'price should fall for guano likely thrown off the dock');
});
test('bot with only two tonnes of safe stock need not dump at the lowest price',()=>{
 const g=game(5),s=g.state,p=s.players[1];p.cash=35;p.stock=2;
 const market={buyers:2,sellers:2,supply:8,capacity:2,pressure:0.2,maxPurchasePrice:22,typicalBudget:22};
 const safe=g.eval('botAsk(S.players[1],'+JSON.stringify(market)+')');
 p.stock=5;
 const risky=g.eval('botAsk(S.players[1],'+JSON.stringify({...market,supply:12})+')');
 assert.ok(safe>risky);
});
test('two free pawn bids can each be zero and take two boats if unopposed',()=>{
 const g=game(3,{auction:true}),s=g.state;
 g.eval('botCharterBids=()=>[-1,-1]');
 const cash=s.players[0].cash;
 g.eval('charterBid(0,0)');
 assert.equal(s.auction.ranked.filter(x=>x.i===0).length,2);
 g.eval('nextCharter()');
 while(s.phase==='charterPick'){
  const id=s.auction.queue.find(id=>s.boats.find(b=>b.id===id).owner===null);
  g.eval('chooseCharterShip('+id+')');
 }
 assert.equal(s.auction.picks.length,2);
 assert.equal(s.players[0].cash,cash);
 assert.equal(s.boats.filter(b=>b.owner===0).length,2);
});
test('two pawn bids are ranked independently and both paid when successful',()=>{
 const g=game(3,{auction:true}),s=g.state;
 g.eval('botCharterBids=()=>[-1,-1]');
 s.players[0].cash=25;
 g.eval('charterBid(5,3)');
 assert.deepEqual(s.auction.ranked.map(x=>x.bid),[5,3]);
 g.eval('nextCharter()');
 while(s.phase==='charterPick'){
  const id=s.auction.queue.find(id=>s.boats.find(b=>b.id===id).owner===null);
  g.eval('chooseCharterShip('+id+')');
 }
 assert.equal(s.players[0].cash,17);
 assert.equal(s.boats.filter(b=>b.owner===0).length,2);
});
test('each owner cannot bid more than its available cash across two pawns',()=>{
 const g=game(3,{auction:true}),s=g.state;
 s.players[0].cash=6;
 g.eval('charterBid(5,5)');
 assert.equal(s.phase,'charter');
 assert.match(g.alerts.join(' '),/combined pawn bids/);
});
test('two zero bids split evenly at tie before a second pawn picks',()=>{
 const g=game(3,{auction:true}),s=g.state;
 g.eval('botCharterBids=()=>[0,0]');
 s.firstPlayer=2;
 g.eval('charterBid(0,0)');
 assert.deepEqual(s.auction.ranked.map(x=>x.i),[2,0,1,2,0,1]);
});
test('an in-use pawn cannot bid for another ship',()=>{
 const g=game(3,{auction:true}),s=g.state;
 s.boats[0].owner=0;s.boats[0].pawn=0;
 g.eval('charterBid(0,0)');
 assert.equal(s.auction.bids.filter(x=>x.i===0).length,1);
});
test('no player pays a bid that fails to win a ship',()=>{
 const g=game(3,{auction:true}),s=g.state;
 g.eval('botCharterBids=()=>[8,6]');
 s.players[0].cash=10;const before=s.players[0].cash;
 g.eval('charterBid(0,0)');
 g.eval('nextCharter()');
 while(s.phase==='charterPick'){
  if(s.auction.ranked[s.auction.cursor].i===0){
   const id=s.auction.queue.find(id=>s.boats.find(b=>b.id===id).owner===null);
   g.eval('chooseCharterShip('+id+')');
  }else break;
 }
 assert.equal(s.players[0].cash,before);
});

test('cash-poor human with another eligible seller gets inline Bank of Peru borrowing',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=0;b.pawn=0;b.zone=0;b.cargo=1;
 s.players[0].cash=2;s.players[1].stock=3;
 s.market={asks:[{i:1,price:7,left:3}],bids:[{i:0,id:b.id,price:8}],cursor:0,sales:0,history:[]};
 s.phase='marketResolve';g.eval('render()');
 assert.match(g.elements.app.innerHTML,/Your ship can continue buying/);
 assert.match(g.elements.app.innerHTML,/Borrow \$10 · receive/);
 g.eval('takeLoan(0)');
 g.eval('marketAll()');
 assert.equal(b.cargo,2);
});
test('human is not prompted to borrow for a ship with no more qualifying sellers',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=0;b.pawn=0;b.zone=0;b.cargo=0;
 s.players[0].cash=1;
 s.market={asks:[{i:1,price:12,left:4}],bids:[{i:0,id:b.id,price:8}],cursor:0,sales:0,history:[]};
 s.phase='marketResolve';g.eval('render()');
 assert.doesNotMatch(g.elements.app.innerHTML,/Your ship can continue buying/);
});


test('bot departs Peru with one tonne rather than wait with no future supply',()=>{
 const g=game(5),s=g.state;
 const b=s.boats.find(b=>b.owner===1);
 b.zone=0;b.cargo=1;b.peruWait=0;
 s.round=4;
 s.players.forEach(p=>{p.stock=0;p.concessions.forEach(c=>{c.remaining=0})});
 assert.equal(g.eval('botShouldDepartPeru(S.boats.find(b=>b.id==='+b.id+'))'),true);
 s.phase='sail';g.eval('sail()');
 assert.equal(b.zone,1);assert.equal(b.peruWait,0);
});
test('bot with two tonnes and poor buying power returns to Europe',()=>{
 const g=game(5),s=g.state;
 const b=s.boats.find(b=>b.owner===1);
 b.zone=0;b.cargo=2;b.peruWait=0;
 s.players[1].cash=0;s.players[1].loans=2;
 s.players.forEach(p=>p.stock=0);
 assert.equal(g.eval('botShouldDepartPeru(S.boats.find(b=>b.id==='+b.id+'))'),true);
});
test('bot with three tonnes leaves immediately as before',()=>{
 const g=game(5),s=g.state;
 const b=s.boats.find(b=>b.owner===1);b.zone=0;b.cargo=3;b.peruWait=0;
 assert.equal(g.eval('botShouldDepartPeru(S.boats.find(b=>b.id==='+b.id+'))'),true);
});
test('a lightly loaded bot can wait one market when another purchase is profitable',()=>{
 const g=game(5),s=g.state;
 const b=s.boats.find(b=>b.owner===1);b.zone=0;b.cargo=1;b.peruWait=0;
 s.round=3;s.players[1].cash=100;
 s.players.forEach(p=>{p.stock=2;p.concessions[0].remaining=5});
 s.boats.filter(x=>x.id!==b.id).forEach(x=>{x.zone=2});
 s.markets.forEach(m=>{m.price=25;m.fill=0});
 assert.equal(g.eval('botShouldDepartPeru(S.boats.find(b=>b.id==='+b.id+'))'),false);
 s.phase='sail';g.eval('sail()');
 assert.equal(b.zone,0);assert.equal(b.peruWait,1);
});
test('loaded bot cannot wait a second buying opportunity in Peru',()=>{
 const g=game(5),s=g.state;
 const b=s.boats.find(b=>b.owner===1);b.zone=0;b.cargo=1;b.peruWait=1;
 s.round=3;s.players[1].cash=100;
 s.players.forEach(p=>{p.stock=2;p.concessions[0].remaining=5});
 s.boats.filter(x=>x.id!==b.id).forEach(x=>{x.zone=2});
 s.markets.forEach(m=>m.price=25);
 assert.equal(g.eval('botShouldDepartPeru(S.boats.find(b=>b.id==='+b.id+'))'),true);
 s.phase='sail';g.eval('sail()');
 assert.equal(b.zone,1);assert.equal(b.peruWait,0);
});
test('a loaded bot departs near the true final concession rather than arbitrary deck reshuffle',()=>{
 const g=game(5),s=g.state,b=s.boats.find(b=>b.owner===1);
 b.zone=0;b.cargo=1;b.peruWait=0;
 s.concessionDeck=[];s.concessionDiscards=[];
 s.players.forEach(p=>{p.stock=2;p.concessions.forEach(c=>c.remaining=0)});
 s.players[0].concessions[0].remaining=2;s.round=17;s.players[1].cash=100;
 assert.equal(g.eval('botShouldDepartPeru(S.boats.find(b=>b.id==='+b.id+'))'),true);
});

test('empty bot ships can remain at Peru and cannot depart without cargo',()=>{
 const g=game(5),s=g.state;
 const b=s.boats.find(b=>b.owner===1);b.zone=0;b.cargo=0;b.peruWait=0;
 assert.equal(g.eval('botShouldDepartPeru(S.boats.find(b=>b.id==='+b.id+'))'),false);
 s.phase='sail';g.eval('sail()');assert.equal(b.zone,0);
});
test('entering Peru resets the voyage waiting counter',()=>{
 const g=game(5),s=g.state;
 const b=s.boats.find(b=>b.owner===1);b.zone=3;b.cargo=0;b.peruWait=1;
 s.phase='sail';g.eval('sail()');assert.equal(b.zone,0);assert.equal(b.peruWait,0);
});
test('human departure choice is still independent from bot decisions',()=>{
 const g=game(5),s=g.state,b=s.boats.find(b=>b.owner===0);
 b.zone=0;b.cargo=1;b.peruWait=1;s.phase='sail';
 g.elements['depart'+b.id]={checked:false};
 g.eval('sail()');assert.equal(b.zone,0);
});
test('chartering a new boat resets its previous voyage waiting counter',()=>{
 const g=game(3,{auction:true}),s=g.state;
 const b=s.boats.find(x=>x.owner===null&&x.zone===2);
 assert.ok(b);
 b.peruWait=2;
 g.eval('botCharterBids=()=>[-1,-1]');
 g.eval('charterBid(0,0)');g.eval('nextCharter()');
 g.eval('chooseCharterShip('+b.id+')');
 assert.equal(b.peruWait,0);
});

test('Build 037 documents that bot departures weigh delay and potential cargo',()=>{
 assert.match(html,/Build 037/);
 assert.match(html,/Bot captains assess prospective cargo, competition, cash, European sale value/);
 assert.match(html,/Human merchants decide for their own ships/);
});
test('when bot waits for a lucrative future market it explains the delay in the log',()=>{
 const g=game(5),s=g.state;
 const b=s.boats.find(x=>x.owner===1);b.zone=0;b.cargo=1;b.peruWait=0;
 s.round=3;s.players[1].cash=100;
 s.players.forEach(p=>{p.stock=2;p.concessions[0].remaining=5});
 s.boats.filter(x=>x.id!==b.id).forEach(x=>x.zone=2);
 s.markets.forEach(m=>{m.price=25;m.fill=0});
 s.phase='sail';g.eval('sail()');
 assert.equal(b.zone,0);assert.equal(b.peruWait,1);
 assert.match(g.elements.log.textContent,/waits in Peru with 1\//);
 assert.match(g.elements.log.textContent,/next departure is mandatory/);
});

test('a dollar ask earns one dollar per tonne even against a high bid',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=1;b.zone=0;b.cargo=0;s.players[1].cash=100;
 s.players[0].stock=4;
 s.market={asks:[{i:0,price:1,left:4}],bids:[{i:1,id:b.id,price:12}],cursor:0,sales:0,history:[]};
 s.phase='marketResolve';const before=s.players[0].cash;
 g.eval('marketAll()');
 assert.equal(s.players[0].cash-before,4);
 assert.equal(s.players[1].cash,52);
 assert.equal(s.bankSpreadTotal,44);
 assert.equal(b.cargo,4);
 assert.match(s.market.history[0],/seller receives \$4/);
 assert.match(s.market.history[0],/bank keeps \$44/);
});
test('a higher ask earns more and leaves less bank spread at a fixed bid',()=>{
 assert.equal(game(5).eval('peruBankSpread(1,12)'),11);
 assert.equal(game(5).eval('peruBankSpread(8,12)'),4);
 assert.equal(game(5).eval('peruBankSpread(12,12)'),0);
});
test('seller can undercut for priority, but sacrifices revenue',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=1;b.zone=0;b.cargo=0;s.players[1].cash=100;s.players[0].stock=1;s.players[2].stock=1;
 s.market={asks:[{i:0,price:1,left:1},{i:2,price:9,left:1}],
  bids:[{i:1,id:b.id,price:12}],cursor:0,sales:0,history:[]};s.phase='marketResolve';
 const c0=s.players[0].cash,c2=s.players[2].cash;
 g.eval('marketAll()');
 assert.equal(s.players[0].cash-c0,1);
 assert.equal(s.players[2].cash-c2,9);
 assert.equal(s.bankSpreadTotal,14);
 assert.equal(b.cargo,2);
});
test('bank spread is an integer and is zero only for matching ask and bid',()=>{
 const g=game(5);
 for(let ask=1;ask<=25;ask++)for(let bid=ask;bid<=25;bid++){
  const p=g.eval('peruBankSpread('+ask+','+bid+')');
  assert.ok(Number.isInteger(p)&&p>=0&&p===bid-ask);
 }
});
test('buyer must afford their whole bid even when seller asks much less',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=0;b.pawn=0;b.zone=0;b.cargo=0;
 s.players[0].cash=20;s.players[1].stock=3;
 s.market={asks:[{i:1,price:2,left:3}],
  bids:[{i:0,id:b.id,price:10}],cursor:0,sales:0,history:[]};s.phase='marketResolve';
 g.eval('marketAll()');
 assert.equal(b.cargo,2);
 assert.equal(s.players[0].cash,0);
 assert.equal(s.players[1].stock,1);
 assert.equal(s.bankSpreadTotal,16);
});
test('next seller receives its own ask while the same boat pays the same bid',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=0;b.pawn=0;b.zone=0;b.cargo=0;s.players[0].cash=60;
 s.players[1].stock=1;s.players[2].stock=1;
 s.market={asks:[{i:1,price:1,left:1},{i:2,price:8,left:1}],
  bids:[{i:0,id:b.id,price:12}],cursor:0,sales:0,history:[]};s.phase='marketResolve';
 g.eval('marketStep()');assert.equal(s.players[0].cash,48);
 assert.equal(s.market.cursor,0);
 g.eval('marketStep()');assert.equal(s.players[0].cash,36);
 assert.equal(s.bankSpreadTotal,15);
 assert.equal(b.cargo,2);
});
test('human must afford full buyer bid even if seller asks one dollar',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=0;b.zone=0;b.cargo=0;s.players[0].cash=12;s.players[1].stock=2;
 s.market={asks:[{i:1,price:1,left:2}],bids:[{i:0,id:b.id,price:12}],
  cursor:0,sales:0,history:[]};s.phase='marketResolve';
 g.eval('render()');
 assert.doesNotMatch(g.elements.app.innerHTML,/Your ship can continue buying/);
 s.players[0].cash=11;g.eval('render()');
 assert.match(g.elements.app.innerHTML,/Next tonne costs \$12/);
});

test('self trading at a high bid costs bank spread rather than returning the full bid',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=0;b.pawn=0;b.zone=0;b.cargo=0;s.players[0].cash=100;s.players[0].stock=2;
 s.market={asks:[{i:0,price:1,left:2}],bids:[{i:0,id:b.id,price:15}],cursor:0,sales:0,bankSpread:0,history:[]};
 s.phase='marketResolve';g.eval('marketAll()');
 assert.equal(b.cargo,2);
 assert.equal(s.players[0].cash,72); // $30 bid payment less $2 own sales.
 assert.equal(s.bankSpreadTotal,28);
 assert.equal(s.market.bankSpread,28);
});
test('self dealing with matching bid and ask creates no bank spread, but low bid means low priority',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=0;b.pawn=0;b.zone=0;b.cargo=0;s.players[0].cash=30;s.players[0].stock=1;
 s.market={asks:[{i:0,price:1,left:1}],bids:[{i:0,id:b.id,price:1}],cursor:0,sales:0,bankSpread:0,history:[]};
 s.phase='marketResolve';g.eval('marketAll()');
 assert.equal(b.cargo,1);assert.equal(s.players[0].cash,30);assert.equal(s.bankSpreadTotal,0);
});
test('a transaction with equal bids and asks transfers money without any bank spread',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=1;b.zone=0;b.cargo=0;s.players[1].cash=60;s.players[0].stock=2;
 s.market={asks:[{i:0,price:9,left:2}],bids:[{i:1,id:b.id,price:9}],cursor:0,sales:0,bankSpread:0,history:[]};
 s.phase='marketResolve';g.eval('marketAll()');
 assert.equal(s.players[1].cash,42);assert.equal(s.bankSpreadTotal,0);
});
test('bank receives exactly the difference between buyer payment and seller revenue',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=1;b.zone=0;b.cargo=0;s.players[1].cash=100;s.players[0].stock=3;
 const before=s.players.reduce((x,p)=>x+p.cash,0);
 s.market={asks:[{i:0,price:4,left:3}],bids:[{i:1,id:b.id,price:11}],cursor:0,sales:0,bankSpread:0,history:[]};
 s.phase='marketResolve';g.eval('marketAll()');
 assert.equal(before-s.players.reduce((x,p)=>x+p.cash,0),21);
 assert.equal(s.bankSpreadTotal,21);
});
test('next market preview explains all three payment amounts',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=1;b.zone=0;b.cargo=0;s.players[0].stock=2;
 s.market={asks:[{i:0,price:5,left:2}],bids:[{i:1,id:b.id,price:12}],cursor:0,sales:0,bankSpread:0,history:[]};
 s.phase='marketResolve';
 const preview=g.eval('marketNextText()');
 assert.match(preview,/Buyer pays \$12/);
 assert.match(preview,/seller receives \$5/);
 assert.match(preview,/bank keeps \$7/);
});
test('bank spread amount is displayed during Peru market resolution',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.cap===6);
 b.owner=0;b.zone=0;b.cargo=0;s.players[1].stock=1;
 s.market={asks:[{i:1,price:5,left:1}],bids:[{i:0,id:b.id,price:8}],cursor:0,sales:0,bankSpread:0,history:[]};
 s.phase='marketResolve';g.eval('render()');
 assert.match(g.elements.app.innerHTML,/Bank spread collected this market: \$0/);
 g.eval('marketStep()');
 assert.equal(s.bankSpreadTotal,3);
});

test('a concession costs two dollars per tonne of lifetime extraction',()=>{
 const g=game(5,{setup:false}),s=g.state;
 for(const c of s.concessionDeck)assert.equal(c.fee,2*c.qty);
 g.eval('drawConcessionOffer()');
 const card=s.concessionOffer.choices[0],before=s.players[0].cash;
 g.eval('buyConcession('+card.id+')');
 assert.equal(s.players[0].cash,before-2*card.qty);
 assert.equal(s.players[0].concessions[0].fee,2*card.qty);
});

test('all six initial players are not possible, but all five have affordable mandatory concessions',()=>{
 const g=game(5);
 assert.equal(g.state.players.length,5);
 assert.equal(g.state.players.every(p=>p.concessions.length===1),true);
 assert.ok(g.state.players.every(p=>p.cash>=18));
});
test('all cards purchased with multiple active concessions still allows trading',()=>{
 const g=game(5),s=g.state;
 s.concessionDeck=[];s.concessionDiscards=[];
 s.players.forEach(p=>p.concessions.forEach(c=>c.remaining=3));
 s.players[0].concessions.push({id:999,qty:3,remaining:3,fee:6});
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(s.docksClosed,false);assert.equal(s.exhausted,false);
});

test('buying the final concession does not end the age until just one remains active',()=>{
 const g=game(3),s=g.state;
 s.players.forEach(p=>p.concessions.forEach(c=>c.remaining=4));
 s.concessionDeck=[{id:987,qty:3,fee:6}];s.concessionDiscards=[];
 s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;s.players[0].cash=40;
 g.eval('drawConcessionOffer()');
 assert.equal(s.concessionOffer.choices.length,1);
 g.eval('buyConcession(987)');
 assert.equal(g.eval('unownedConcessionCount()'),0);
 assert.equal(g.eval('activeConcessionCount()'),4);
 assert.equal(s.docksClosed,false);
 s.players[0].concessions[0].remaining=0;
 s.players[1].concessions[0].remaining=0;
 s.players[2].concessions[0].remaining=0;
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(s.docksClosed,true);
 assert.equal(g.eval('activeConcessionCount()'),1);
});

test('end is not triggered while one active concession remains if deck is not empty',()=>{
 const g=game(5),s=g.state;
 s.players.forEach(p=>p.concessions.forEach(c=>c.remaining=0));
 s.players[0].concessions[0].remaining=3;
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(s.docksClosed,false);
});
test('no fixed production-round constant remains',()=>{
 assert.doesNotMatch(html,/PRODUCTION_ROUNDS/);
 assert.doesNotMatch(html,/12 production rounds/);
 assert.match(html,/No fixed round limit/);
});
test('closing condition preserves two movements and final European selling window',()=>{
 const g=game(3),s=g.state,b=s.boats.find(b=>b.owner===0);
 s.players.forEach(p=>p.concessions.forEach(c=>c.remaining=0));
 s.concessionDeck=[];b.cargo=2;b.zone=0;
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(s.docksClosed,true);assert.equal(s.finalMoves,2);
 s.phase='sail';g.eval('sail()');
 assert.equal(b.zone,1);assert.equal(s.finalMoves,1);
 // If there is no other European sale, round 13 is simply skipped through.
 if(s.phase==='europe'){while(s.phase==='europe'){if(s.euro.pass===2)g.eval('euroPass()');else g.eval('euroHuman()')};if(s.phase==='euroResults')g.eval('finishRound()')}
 s.phase='sail';g.eval('sail()');
 assert.equal(b.zone,2);assert.equal(s.finalSalePending,true);
});

test('concession clock shows draw and discard counts without revealing deck cards',()=>{
 const g=game(5),s=g.state,app=g.elements.app.innerHTML;
 assert.match(app,/Concession clock:/);
 assert.match(app,new RegExp(s.concessionDeck.length+' in draw pile'));
 assert.match(app,/two final ship movements and the last European sale/);
 assert.doesNotMatch(app,/cards available/);
});

test('endgame condition is one total active concession, never one per merchant',()=>{
 for(const n of [3,4,5]){
  const g=game(n),s=g.state;s.concessionDeck=[];s.concessionDiscards=[];
  s.players.forEach(p=>p.concessions.forEach(c=>c.remaining=4));
  assert.equal(g.eval('concessionEndReason()'),null);
  for(let i=1;i<n;i++)s.players[i].concessions[0].remaining=0;
  assert.match(g.eval('concessionEndReason()'),/only one active/);
 }
});

test('all cards bought, but two active concessions remain, does not end prematurely',()=>{
 const g=game(5),s=g.state;s.concessionDeck=[];s.concessionDiscards=[];
 s.players.forEach(p=>p.concessions.forEach(c=>c.remaining=0));
 s.players[0].concessions[0].remaining=2;s.players[1].concessions[0].remaining=2;
 s.phase='marketResolve';s.market={asks:[],bids:[],sales:0,cursor:0,history:[]};
 g.eval('marketAll()');
 assert.equal(s.docksClosed,false);
 assert.equal(g.eval('activeConcessionCount()'),2);
});

test('late speculative bot charters are declined when no unowned concessions remain',()=>{
 const g=game(5),s=g.state,ships=s.boats.filter(b=>b.owner===null&&b.zone===2);
 assert.ok(ships.length);
 s.concessionDeck=[];s.concessionDiscards=[];
 s.players.forEach(p=>p.concessions.forEach(c=>c.remaining=2));
 const money=s.players.map(p=>p.cash);
 assert.equal(g.eval('botCharterBid(1,S.boats.filter(b=>b.owner===null&&b.zone===2))'),-1);
 assert.deepEqual(s.players.map(p=>p.cash),money);
});

test('bots can still charter normally when concession cards remain available',()=>{
 const g=game(5),s=g.state;
 const ships=s.boats.filter(b=>b.owner===null&&b.zone===2);
 assert.ok(ships.length);assert.ok(s.concessionDeck.length);
 const result=g.eval('botCharterBid(1,S.boats.filter(b=>b.owner===null&&b.zone===2))');
 assert.ok(result>=0);
});
test('late loaded bot ships depart when production is virtually exhausted',()=>{
 const g=game(5),s=g.state,b=s.boats.find(b=>b.owner===1);
 b.zone=0;b.cargo=1;b.peruWait=0;
 s.concessionDeck=[];s.concessionDiscards=[];
 s.players.forEach(p=>p.concessions.forEach(c=>c.remaining=0));
 s.players[0].concessions[0].remaining=2;
 assert.equal(g.eval('botShouldDepartPeru(S.boats.find(b=>b.id==='+b.id+'))'),true);
});

test('rules communicate hidden recycling and the correct closure trigger',()=>{
 assert.match(html,/every concession has been purchased and only one active concession remains/);
 assert.match(html,/Bot merchants avoid new charters/);
 assert.match(html,/new draw deck whenever the draw deck runs out/);
 assert.match(html,/Build 037/);
});

test('exactly three European ports are present for every player count',()=>{
 for(const n of [3,4,5]){
  const g=game(n);
  assert.equal(g.state.markets.length,3);
  assert.equal((g.elements.app.innerHTML.match(/Current level/g)||[]).length,3);
  assert.match(g.elements.app.innerHTML,/European Ports · 3 markets/);
 }
});
test('five-player ports retain the full original price range',()=>{
 const g=game(5);
 assert.deepEqual(g.state.markets.map(p=>[p.name,p.price]),[['Liverpool',9],['Hamburg',13],['Rotterdam',17]]);
});
test('four-player ports still have three markets and their original highest price',()=>{
 const g=game(4);
 assert.deepEqual(g.state.markets.map(p=>[p.name,p.price]),[['Liverpool',9],['Hamburg',13],['Antwerp',15]]);
});
test('three-player markets retain their original starting prices',()=>{
 const g=game(3);
 assert.deepEqual(g.state.markets.map(p=>[p.name,p.price]),[['Liverpool',9],['Le Havre',11],['Hamburg',13]]);
});
test('a second European marker must choose one of the two different ports',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.owner===0);
 b.zone=2;b.cargo=2;
 s.euro={turns:[{i:0,k:0,id:b.id}],cursor:0,pass:1,tokens:[]};s.phase='europe';
 g.elements.portChoice.value='2';g.elements.markerChoice.value='real';
 g.eval('euroHuman()');
 assert.equal(s.euro.pass,2);assert.equal(s.euro.tokens.length,1);
 g.elements.portChoice.value='2';g.elements.markerChoice.value='bluff';
 g.eval('euroHuman()');
 assert.match(g.alerts.join(' '),/different port/);
 assert.equal(s.euro.tokens.length,1);
 g.elements.portChoice.value='1';
 g.eval('euroHuman()');
 assert.equal(s.euroReport.boats[0].commit,2);
 assert.equal(s.euroReport.boats[0].bluff,1);
});
test('multiple ships choosing the same port reduce both ships common clearing price',()=>{
 const g=game(5),s=g.state;
 const b0=s.boats.find(b=>b.owner===0),b1=s.boats.find(b=>b.owner===1);
 b0.zone=2;b0.cargo=2;b1.zone=2;b1.cargo=2;
 s.markets[2].price=17;s.markets[2].fill=0;
 s.euro={turns:[{i:0,k:0,id:b0.id},{i:1,k:0,id:b1.id}],
 tokens:[{i:0,k:0,id:b0.id,dest:2,type:'real'},{i:1,k:0,id:b1.id,dest:2,type:'real'}]};
 g.eval('resolveEurope()');
 assert.equal(s.euroReport.ports[0].total,4);
 assert.equal(s.euroReport.ports[0].payout,15);
 assert.equal(s.euroReport.boats[0].price,15);
 assert.equal(s.euroReport.boats[1].price,15);
});
test('port selection rules communicate density adjustment',()=>{
 assert.match(html,/three trading ports/);
 assert.match(html,/Liverpool \(\$9\), Hamburg \(\$13\) and Rotterdam \(\$17\)/);
 assert.match(html,/Build 037/);
});

test('bots do not put a first European manifest at the clearly lowest paying port',()=>{
 const g=game(5),s=g.state,b=s.boats.find(x=>x.owner===1);
 b.zone=2;b.cargo=3;
 s.markets.forEach((m,i)=>{m.price=9+i*4;m.fill=0});
 s.euro={turns:[{i:1,k:0,id:b.id}],cursor:0,pass:1,tokens:[]};s.phase='europe';
 g.eval('advanceEurope=()=>{}');
 for(let i=0;i<50;i++){
  s.euro.tokens=[];s.euro.cursor=0;
  g.eval('botPlace(1,0)');
  assert.ok([1,2].includes(s.euro.tokens[0].dest));
 }
});

test('when two draw cards remain skip both, reshuffle all discards including them, then skip a third and offer three',()=>{
 const g=game(5),s=g.state;
 s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;
 const pool=[...s.concessionDeck,...s.concessionDiscards],top=pool.slice(0,2);
 assert.ok(pool.length>=8);
 s.concessionDeck=top.slice();s.concessionDiscards=pool.slice(2);
 const before=g.eval('unownedConcessionCount()');
 g.eval('drawConcessionOffer()');
 assert.equal(s.concessionOffer.skipped.length,3);
 assert.deepEqual(s.concessionOffer.skipped.slice(0,2),top.slice().reverse().map(c=>c.id));
 assert.equal(s.concessionOffer.choices.length,3);
 assert.equal(g.eval('unownedConcessionCount()'),before);
 assert.match(g.elements.log.textContent,/shuffles its discard pile/);
});

test('with four total concession cards, discard three and offer only the fourth',()=>{
 const g=game(5),s=g.state;
 s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;
 const pool=[...s.concessionDeck,...s.concessionDiscards],four=pool.slice(0,4);
 s.concessionDeck=four.slice();s.concessionDiscards=[];
 g.eval('drawConcessionOffer()');
 assert.equal(s.concessionOffer.skipped.length,3);
 assert.equal(s.concessionOffer.choices.length,1);
 assert.equal(s.concessionOffer.choices[0].id,four[0].id);
 const selected=s.concessionOffer.choices[0],previous=s.players[0].concessions.length;
 assert.equal(g.eval('resolveConcessionOffer(0,'+selected.id+')'),true);
 assert.equal(s.players[0].concessions.length,previous+1);
 assert.equal(g.eval('unownedConcessionCount()'),3);
 assert.deepEqual([...s.concessionDiscards.map(c=>c.id)].sort((a,b)=>a-b),four.slice(1).map(c=>c.id).sort((a,b)=>a-b));
});
test('mid-skip reshuffling includes the cards discarded earlier in the same turn',()=>{
 const g=game(5),s=g.state;s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;
 const pool=[...s.concessionDeck,...s.concessionDiscards];
 s.concessionDeck=pool.slice(0,2);s.concessionDiscards=pool.slice(2);
 g.eval('shuffleConcessions=cards=>cards');
 g.eval('drawConcessionOffer()');
 const firstSkipped=s.concessionOffer.skipped[0],secondSkipped=s.concessionOffer.skipped[1];
 assert.ok(firstSkipped&&secondSkipped);
 // With unshuffled piles the first newly discarded card is reached when
 // continuing the skips; this proves it entered the reshuffled pile.
 assert.equal(s.concessionOffer.skipped[2],secondSkipped);
 const offerIDs=s.concessionOffer.choices.map(c=>c.id);
 assert.ok(offerIDs.includes(firstSkipped));
});

test('declining an offer returns all six cards to discards without acquiring a concession',()=>{
 const g=game(5),s=g.state,p=s.players[0];s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;
 g.eval('drawConcessionOffer()');
 const chosen=s.concessionOffer.skipped.length+s.concessionOffer.choices.length;
 const cards=p.concessions.length,before=g.eval('unownedConcessionCount()');
 assert.equal(g.eval('resolveConcessionOffer(0,null)'),true);
 assert.equal(p.concessions.length,cards);
 assert.equal(g.eval('unownedConcessionCount()'),before);
 assert.ok(s.concessionDiscards.length>=chosen);
});
test('card outside the revealed three cannot be purchased',()=>{
 const g=game(5),s=g.state,p=s.players[0];s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;
 g.eval('drawConcessionOffer()');
 const outside=s.concessionDeck[0]||s.concessionDiscards[0]||s.concessionOffer.skipped[0];
 const before=p.concessions.length;
 g.eval('buyConcession('+outside.id+')');
 assert.equal(p.concessions.length,before);
 assert.equal(s.concessionOffer.choices.length,3);
});
test('all twenty-one cards remain in circulation until purchased, even across many reshuffles',()=>{
 const g=game(5),s=g.state,p=s.players[0];p.cash=500;
 let bought=0;
 while(g.eval('unownedConcessionCount()')>0){
  s.phase='concessionMarket';s.purchaseCursor=0;s.firstPlayer=0;
  g.eval('drawConcessionOffer()');
  assert.ok(s.concessionOffer&&s.concessionOffer.choices.length);
  const pick=s.concessionOffer.choices[0].id;
  assert.equal(g.eval('resolveConcessionOffer(0,'+pick+')'),true);
  bought++;
  assert.ok(bought<=21);
 }
 assert.equal(bought,16);
 assert.equal(g.eval('unownedConcessionCount()'),0);
 assert.equal(s.players.reduce((z,p)=>z+p.concessions.length,0),21);
 const ids=s.players.flatMap(p=>p.concessions.map(c=>c.id));
 assert.equal(new Set(ids).size,21);
 assert.equal(s.concessionDiscards.length,0);
});
test('an empty draw pile with cards in the discard pile never triggers the end condition',()=>{
 const g=game(5),s=g.state;
 s.concessionDiscards.push(...s.concessionDeck.splice(0));
 s.players.forEach(p=>p.concessions.forEach(c=>c.remaining=0));
 s.players[0].concessions[0].remaining=1;
 assert.ok(s.concessionDiscards.length>0);
 assert.equal(g.eval('unownedConcessionCount()')>0,true);
 assert.equal(g.eval('concessionEndReason()'),null);
});
test('the opening acquisition is mandatory and cannot be passed before drawing',()=>{
 const g=game(5,{setup:false}),s=g.state;
 g.eval('finishConcessionPurchases()');
 assert.equal(s.phase,'setupConcessions');
 g.eval('drawConcessionOffer()');
 assert.equal(s.concessionOffer.i,0);
 assert.equal(s.concessionOffer.choices.length,3);
});
