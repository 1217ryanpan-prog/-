import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import { getDatabase, ref, get, set, runTransaction, onValue } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-database.js";
import { getAuth, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyBaCpXaFVLMsAI6j0fB-U1aAzB3PVH0QzQ",
  authDomain: "math-classroom-games.firebaseapp.com",
  databaseURL: "https://math-classroom-games-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "math-classroom-games",
  storageBucket: "math-classroom-games.firebasestorage.app",
  messagingSenderId: "290884571105",
  appId: "1:290884571105:web:1764ae06d8042d71898ca0",
  measurementId: "G-J30ZZDYDXX"
};

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);
const auth = getAuth(app);

const root = document.getElementById("app");
const screens = {
  home: document.getElementById("homeScreen"),
  countdown: document.getElementById("countdownScreen"),
  game: document.getElementById("gameScreen"),
  result: document.getElementById("resultScreen"),
  leaderboard: document.getElementById("leaderboardScreen"),
  history: document.getElementById("historyScreen")
};
const ids = ["a","c","b","d"];
const inputs = Object.fromEntries(["a","b","c","d"].map(id => [id, document.getElementById(id)]));

let active=0, score=0, timeLeft=90, timer=null, countdownTimer=null, running=false, answerLocked=false;
let roundQuestions=[];
let current=null, wrongCount=0, used=new Set(), questionNo=0, firebaseReady=false, pendingResult=null, lastLeaderboard=[];

let audioCtx=null;

function ensureAudio(){
  if(!audioCtx){
    const AudioContextClass=window.AudioContext||window.webkitAudioContext;
    if(!AudioContextClass)return null;
    audioCtx=new AudioContextClass();
  }
  if(audioCtx.state==="suspended") audioCtx.resume().catch(()=>{});
  return audioCtx;
}

const SOUND_VOLUME_MULTIPLIER=15;

function tone(freq=520,duration=.055,volume=.055,type="sine",delay=0){
  const ctx=ensureAudio();
  if(!ctx)return;
  const start=ctx.currentTime+delay;
  const osc=ctx.createOscillator();
  const gain=ctx.createGain();
  const boostedVolume=Math.min(volume*SOUND_VOLUME_MULTIPLIER,0.8);
  osc.type=type;
  osc.frequency.setValueAtTime(freq,start);
  gain.gain.setValueAtTime(0.0001,start);
  gain.gain.exponentialRampToValueAtTime(Math.max(boostedVolume,0.0002),start+.008);
  gain.gain.exponentialRampToValueAtTime(0.0001,start+duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start+duration+.02);
}

function playSound(kind){
  if(kind==="key"){
    tone(570,.045,.04,"sine");
  }else if(kind==="clear"){
    tone(430,.055,.045,"triangle");
    tone(300,.065,.04,"triangle",.045);
  }else if(kind==="next"){
    tone(520,.045,.035,"sine");
    tone(720,.06,.045,"sine",.04);
  }else if(kind==="count"){
    tone(650,.09,.065,"sine");
  }else if(kind==="go"){
    tone(880,.08,.065,"sine");
    tone(1100,.11,.055,"sine",.07);
  }else if(kind==="correct"){
    tone(660,.075,.055,"sine");
    tone(830,.08,.055,"sine",.07);
    tone(1040,.12,.06,"sine",.145);
  }else if(kind==="wrong"){
    tone(260,.11,.06,"square");
    tone(190,.14,.05,"square",.09);
  }
}

function show(name){
  Object.values(screens).forEach(s=>s.classList.add("hidden"));
  screens[name].classList.remove("hidden");
  window.scrollTo({top:0,behavior:"smooth"});
  root.focus();
}
function setFirebaseStatus(text,ok=true){
  const el=document.getElementById("firebaseStatus");
  el.textContent=text;
  el.style.color=ok?"#3d6e58":"#9a4747";
}
onValue(ref(db,".info/connected"),snap=>{
  if(snap.val()) setFirebaseStatus("✓ Firebase 已連線");
  else setFirebaseStatus("Firebase 尚未連線",false);
});
async function ensureAnonymous(){
  if(auth.currentUser){firebaseReady=true;return auth.currentUser;}
  try{
    const result=await signInAnonymously(auth);
    firebaseReady=true;
    return result.user;
  }catch(err){
    firebaseReady=false;
    throw err;
  }
}
onAuthStateChanged(auth,user=>{ if(user) firebaseReady=true; });
ensureAnonymous().catch(err=>{console.error(err);setFirebaseStatus("排行榜登入失敗，遊戲仍可單機遊玩",false);});

function rand1to9(){return 1+Math.floor(Math.random()*9);}
function signed1to9(){return rand1to9()*(Math.random()<.5?-1:1);}
function factorPairCount(n){
  n=Math.abs(n);
  if(n===0)return 0;
  let count=0;
  for(let i=1;i*i<=n;i++) if(n%i===0) count++;
  return Math.max(count,1);
}

function difficultyInfo(A,C){
  const fA=factorPairCount(A);
  const fC=factorPairCount(C);

  if(A===1){
    const value=fC===1?10:(fC===2?12:14);
    return{value,coefficient:fC,label:`F=${fC}`};
  }

  const T=2*fA*fC;
  const value=T<=2?14:(T<=4?16:(T<=8?18:20));
  return{value,coefficient:T,label:`T=${T}`};
}
function gcd2(a,b){
  a=Math.abs(a);b=Math.abs(b);
  while(b){const t=b;b=a%b;a=t;}
  return a;
}
function gcd3(a,b,c){
  return gcd2(gcd2(a,b),c);
}

function formatPoly(A,B,C){
  let s=(A===1?"":A)+"x²";
  for(const [v,suf] of [[B,"x"],[C,""]]){
    if(v===0)continue;
    const sign=v<0?" − ":" + ",abs=Math.abs(v);
    s+=sign+((abs===1&&suf)?"":abs)+suf;
  }
  return s;
}
function formatFactor(a,b){
  const ax=a===1?"x":`${a}x`;
  const sign=b<0?" − ":" + ";
  return `(${ax}${sign}${Math.abs(b)})`;
}
function formatAnswer(q){
  return `${formatFactor(q.a,q.b)}${formatFactor(q.c,q.d)}`;
}

function questionTarget(no){
  if(no<=5)return{AType:"one",allowed:[10,12,14],name:"warmup"};

  const slot=(no-6)%8;
  if(slot===0)return{AType:"nonOne",allowed:[14,16],name:"nonOneLow"};
  if(slot===1)return{AType:"one",allowed:[14],name:"oneHigh"};
  if(slot===2)return{AType:"nonOne",allowed:[14,16],name:"nonOneLow"};
  if(slot===3)return{AType:"one",allowed:[10,12],name:"oneLow"};
  if(slot===4)return{AType:"nonOne",allowed:[14,16],name:"nonOneLow"};
  if(slot===5)return{AType:"one",allowed:[14],name:"oneHigh"};
  if(slot===6)return{AType:"nonOne",allowed:[18,20],name:"nonOneHigh"};
  return{AType:"one",allowed:[10,12],name:"oneLow"};
}

function generateQuestion(){
  const target=questionTarget(questionNo);

  for(let t=0;t<6000;t++){
    let a,c;

    if(target.AType==="one"){
      a=1;c=1;
    }else{
      a=rand1to9();
      c=rand1to9();
      if(a*c===1)continue;
    }

    const b=signed1to9(),d=signed1to9();
    const A=a*c,B=a*d+b*c,C=b*d,key=`${A},${B},${C}`;

    if(gcd3(A,B,C)!==1)continue;

    const info=difficultyInfo(A,C);
    if(!target.allowed.includes(info.value))continue;
    if(used.has(key))continue;

    used.add(key);
    return{
      A,B,C,a,b,c,d,
      value:info.value,
      difficultyCoefficient:info.coefficient,
      difficultyLabel:info.label
    };
  }

  used.clear();

  const fallbacks={
    warmup:{A:1,B:5,C:6,a:1,b:2,c:1,d:3},
    nonOneLow:{A:2,B:7,C:3,a:2,b:1,c:1,d:3},
    oneHigh:{A:1,B:9,C:20,a:1,b:4,c:1,d:5},
    nonOneHigh:{A:6,B:13,C:6,a:3,b:2,c:2,d:3},
    oneLow:{A:1,B:5,C:6,a:1,b:2,c:1,d:3}
  };
  const q=fallbacks[target.name];
  const info=difficultyInfo(q.A,q.C);
  return{
    ...q,
    value:info.value,
    difficultyCoefficient:info.coefficient,
    difficultyLabel:info.label
  };
}
function setActive(index){
  active=(index+4)%4;
  Object.values(inputs).forEach(x=>x.classList.remove("active"));
  inputs[ids[active]].classList.add("active");
}
function clearInputs(){
  Object.values(inputs).forEach(x=>{x.value="";x.dataset.sign="1";x.classList.remove("wrong");});
  setActive(0);
}
function newQuestion(){
  answerLocked=false;
  questionNo++;current=generateQuestion();wrongCount=0;clearInputs();
  roundQuestions.push({
    number:questionNo,
    A:current.A,B:current.B,C:current.C,
    a:current.a,b:current.b,c:current.c,d:current.d,
    question:formatPoly(current.A,current.B,current.C),
    answer:formatAnswer(current)
  });
  document.getElementById("questionLabel").textContent=`第 ${questionNo} 題`;
  document.getElementById("polynomial").textContent=formatPoly(current.A,current.B,current.C);
  document.getElementById("questionValue").textContent=`+${current.value}`;
  const fb=document.getElementById("feedback");
  fb.className="feedback neutral";
  fb.textContent=questionNo<=5?`暖身題 ${questionNo}/5：二次項係數為 1。`:"仔細配對，交叉相乘後再送出。";
}
function numeric(id){
  const v=inputs[id].value;
  if(!v||v==="−")return null;
  const n=Number(v.replace("−","-"));
  return Number.isFinite(n)?n:null;
}
function toggleSign(){
  const inp=inputs[ids[active]],has=/\d/.test(inp.value),neg=inp.value.startsWith("−")||inp.dataset.sign==="-1";
  inp.dataset.sign=neg?"1":"-1";
  inp.value=has?(neg?inp.value.slice(1):"−"+inp.value):(neg?"":"−");
  inp.classList.remove("wrong");
}
function press(key){
  if(!running)return;
  const inp=inputs[ids[active]];
  if(/^\d$/.test(key)){
    playSound("key");
    const neg=inp.value.startsWith("−")||inp.dataset.sign==="-1";
    let digits=inp.value.replace("−","");
    if(digits.length>=3)return;
    digits=digits==="0"?key:digits+key;
    inp.value=(neg?"−":"")+digits;
    inp.dataset.sign=neg?"-1":"1";
    inp.classList.remove("wrong");
  }else if(key==="sign"){playSound("key");toggleSign();}
  else if(key==="clear"){playSound("clear");inp.value="";inp.dataset.sign="1";inp.classList.remove("wrong");}
  else if(key==="next"){playSound("next");setActive(active+1);}
  else if(key==="prev"){playSound("next");setActive(active-1);}
  else if(key==="enter")submitAnswer();
}
function submitAnswer(){
  if(answerLocked)return;
  const av=numeric("a"),bv=numeric("b"),cv=numeric("c"),dv=numeric("d"),fb=document.getElementById("feedback");
  if([av,bv,cv,dv].some(v=>v===null)){playSound("wrong");fb.className="feedback bad";fb.textContent="四個係數都要輸入，1 也不能省略。";return;}
  const A=av*cv,B=av*dv+bv*cv,C=bv*dv;
  if(A===current.A&&B===current.B&&C===current.C){
    answerLocked=true;
    playSound("correct");
    score+=current.value;document.getElementById("score").textContent=score;fb.className="feedback good";fb.textContent=`答對！ +${current.value}`;
    setTimeout(()=>{if(running)newQuestion();},220);
  }else{
    playSound("wrong");
    wrongCount++;const penalty=wrongCount===1?current.value/2:current.value;
    score=Math.max(0,score-penalty);document.getElementById("score").textContent=score;
    Object.values(inputs).forEach(x=>x.classList.add("wrong"));
    fb.className="feedback bad";
    fb.textContent=wrongCount===1?`答案不正確，扣 ${penalty} 分。請再試一次！`:`再錯一次，扣 ${penalty} 分；仍需答對才能換題。`;
  }
}
function stopTimers(){if(timer)clearInterval(timer);if(countdownTimer)clearInterval(countdownTimer);timer=null;countdownTimer=null;}
function startCountdown(){
  ensureAudio();
  stopTimers();running=false;show("countdown");
  let n=3;const el=document.getElementById("countdownNumber");
  el.textContent="3";
  playSound("count");
  countdownTimer=setInterval(()=>{
    n--;
    if(n>0){
      el.textContent=n;
      playSound("count");
    }else{
      clearInterval(countdownTimer);
      countdownTimer=null;
      playSound("go");
      setTimeout(beginGame,120);
    }
  },700);
}
function beginGame(){
  score=0;timeLeft=90;document.getElementById("time").classList.remove("danger");questionNo=0;roundQuestions=[];wrongCount=0;used.clear();pendingResult=null;answerLocked=false;running=true;
  document.getElementById("score").textContent="0";document.getElementById("time").textContent="90";
  newQuestion();show("game");
  timer=setInterval(()=>{timeLeft--;const timeEl=document.getElementById("time");timeEl.textContent=timeLeft;timeEl.classList.toggle("danger",timeLeft<=10);if(timeLeft<=0)finishGame();},1000);
}
function todayString(){
  const d=new Date(),y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,"0"),day=String(d.getDate()).padStart(2,"0");
  return `${y}-${m}-${day}`;
}

const BOARD_NAMES={
  public:"",
  jajh:"仁愛國中",
  syajh:"興雅國中",
  swjhs:"爽文國中",
  mdjh:"明德國中",
  tmjh:"天母國中"
};

function getBoardCode(){
  const params=new URLSearchParams(window.location.search);
  const raw=(params.get("board")||"public").trim().toLowerCase();
  return /^[a-z0-9_-]{1,32}$/.test(raw)?raw:"public";
}

const BOARD_CODE=getBoardCode();
const IS_PUBLIC_BOARD=BOARD_CODE==="public";
const BOARD_NAME=BOARD_NAMES[BOARD_CODE]||BOARD_CODE.toUpperCase();
const boardLeaderboardRef=ref(db,`leaderboards/factorizationBoards/${BOARD_CODE}`);

// ===== 身份系統：代碼 + 自訂暱稱 + 歷史紀錄 =====
const ACTIVE_ID_KEY="factorizationActiveIdentityIdV1";
const IDENTITIES_KEY="factorizationIdentitiesV1";
const LOCAL_LEADERBOARD_KEY="factorizationLocalLeaderboardV1";

function generateIdentityCode(){
  const chars="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code="ID-";
  for(let i=0;i<6;i++) code+=chars[Math.floor(Math.random()*chars.length)];
  return code;
}

function getAllIdentities(){
  try{
    return JSON.parse(localStorage.getItem(IDENTITIES_KEY)||"{}")||{};
  }catch{
    return {};
  }
}

function saveAllIdentities(map){
  localStorage.setItem(IDENTITIES_KEY,JSON.stringify(map));
}

function getOrCreateActiveIdentity(){
  const all=getAllIdentities();
  let activeId=(localStorage.getItem(ACTIVE_ID_KEY)||"").trim().toUpperCase();
  if(!activeId || !all[activeId]){
    activeId=generateIdentityCode();
    all[activeId]={
      id:activeId,
      nickname:"玩家",
      history:[]
    };
    saveAllIdentities(all);
    localStorage.setItem(ACTIVE_ID_KEY,activeId);
  }
  return all[activeId];
}

let currentIdentity=getOrCreateActiveIdentity();

function syncIdentityUI(msg=""){
  document.getElementById("currentIdBadge").textContent=currentIdentity.id;
  document.getElementById("resultIdBadge").textContent=currentIdentity.id;
  document.getElementById("homeNicknameInput").value=currentIdentity.nickname||"";
  const resNick=document.getElementById("nickname");
  if(resNick && !resNick.value) resNick.value=currentIdentity.nickname||"";
  if(msg) document.getElementById("identityStatus").textContent=msg;
}

async function syncIdentityToCloud(identity){
  if(!firebaseReady)return;
  try{
    await ensureAnonymous();
    await set(ref(db,`factorizationIdentities/${identity.id}`),{
      id:identity.id,
      nickname:identity.nickname,
      history:(identity.history||[]).slice(0,100),
      updatedAt:Date.now()
    });
  }catch(err){
    console.error("雲端身份同步失敗：",err);
  }
}

async function loadIdentityByCode(rawCode){
  const code=String(rawCode||"").trim().toUpperCase();
  if(!code){
    syncIdentityUI("請先輸入身份代碼。");
    return;
  }
  const all=getAllIdentities();
  if(all[code]){
    currentIdentity=all[code];
    localStorage.setItem(ACTIVE_ID_KEY,code);
    syncIdentityUI(`✓ 已載入身份 ${code}（${currentIdentity.nickname}）`);
    return;
  }
  if(firebaseReady){
    try{
      await ensureAnonymous();
      const snap=await get(ref(db,`factorizationIdentities/${code}`));
      if(snap.exists()){
        const data=snap.val();
        currentIdentity={
          id:code,
          nickname:String(data.nickname||"玩家").slice(0,16),
          history:Array.isArray(data.history)?data.history:[]
        };
        all[code]=currentIdentity;
        saveAllIdentities(all);
        localStorage.setItem(ACTIVE_ID_KEY,code);
        syncIdentityUI(`✓ 已從雲端找回身份 ${code}（${currentIdentity.nickname}）`);
        return;
      }
    }catch(err){
      console.error(err);
    }
  }
  syncIdentityUI(`找不到代碼「${code}」，請確認是否輸入正確。`);
}

function createNewIdentity(){
  const all=getAllIdentities();
  let code=generateIdentityCode();
  while(all[code]) code=generateIdentityCode();
  const customNick=(document.getElementById("homeNicknameInput").value||"").trim().slice(0,16)||"玩家";
  currentIdentity={
    id:code,
    nickname:customNick,
    history:[]
  };
  all[code]=currentIdentity;
  saveAllIdentities(all);
  localStorage.setItem(ACTIVE_ID_KEY,code);
  syncIdentityUI(`✓ 已建立新身份 ${code}`);
  syncIdentityToCloud(currentIdentity);
}

async function updateNickname(newNickRaw){
  const nick=String(newNickRaw||"").trim().slice(0,16);
  if(!nick){
    syncIdentityUI("暱稱不能為空白。");
    return;
  }
  currentIdentity.nickname=nick;
  const all=getAllIdentities();
  all[currentIdentity.id]=currentIdentity;
  saveAllIdentities(all);
  document.getElementById("nickname").value=nick;
  syncIdentityUI(`✓ 暱稱已更新為「${nick}」`);
  await syncIdentityToCloud(currentIdentity);
}

function appendHistoryRecord(record){
  const all=getAllIdentities();
  const target=all[currentIdentity.id]||currentIdentity;
  target.nickname=currentIdentity.nickname;
  target.history=Array.isArray(target.history)?target.history:[];
  target.history.unshift(record);
  target.history=target.history.slice(0,100);
  currentIdentity=target;
  all[target.id]=target;
  saveAllIdentities(all);
  syncIdentityToCloud(target);
}

async function openHistoryScreen(targetId=null){
  const idToShow=(targetId||currentIdentity.id).toUpperCase();
  let recordObj=getAllIdentities()[idToShow];
  if(!recordObj && firebaseReady){
    try{
      await ensureAnonymous();
      const snap=await get(ref(db,`factorizationIdentities/${idToShow}`));
      if(snap.exists()) recordObj=snap.val();
    }catch(err){console.error(err);}
  }
  const nick=recordObj?.nickname||"未知";
  const hist=Array.isArray(recordObj?.history)?recordObj.history:[];
  document.getElementById("historySub").textContent=`身份代碼：${idToShow}｜暱稱：${nick}（共 ${hist.length} 局）`;
  const listEl=document.getElementById("historyList");
  listEl.innerHTML="";
  if(!hist.length){
    listEl.innerHTML='<div class="note">這個身份目前還沒有挑戰紀錄。</div>';
  }else{
    hist.forEach((h,idx)=>{
      const row=document.createElement("div");
      row.className="history-item";
      row.innerHTML=`<div><strong>#${hist.length-idx} ${h.score} 分</strong><div class="note">${h.date||""}｜作答 ${h.questionsCount||0} 題</div></div>`;
      listEl.appendChild(row);
    });
  }
  show("history");
}

// ===== 排行榜：以「身份」為單位排名（取該身份最高分） =====
let showGlobalTop50=false;
let currentSavedIdentityId=null;

function normalizeIdentityLeaderboard(raw){
  const list=Array.isArray(raw)?raw:Object.values(raw||{});
  const byIdentity=new Map();

  for(const x of list){
    if(!x || !Number.isFinite(Number(x.score))) continue;
    const identityId=String(x.identityId || x.id || "").trim().toUpperCase() || "LEGACY";
    const sc=Number(x.score)||0;
    const createdAt=Number(x.createdAt)||0;
    const entry={
      identityId,
      nickname:String(x.nickname||"匿名").slice(0,16),
      score:sc,
      date:String(x.date||""),
      createdAt
    };
    const prev=byIdentity.get(identityId);
    if(!prev || sc>prev.score || (sc===prev.score && createdAt<prev.createdAt)){
      byIdentity.set(identityId,entry);
    }
  }

  return Array.from(byIdentity.values())
    .sort((a,b)=>b.score!==a.score?b.score-a.score:a.createdAt-b.createdAt)
    .slice(0,50);
}

async function fetchLeaderboard(){
  const snap=await get(boardLeaderboardRef);
  return normalizeIdentityLeaderboard(snap.val());
}

function getLocalLeaderboard(){
  try{
    return normalizeIdentityLeaderboard(JSON.parse(localStorage.getItem(LOCAL_LEADERBOARD_KEY)||"[]"));
  }catch{
    return[];
  }
}

function saveLocalLeaderboard(entries){
  localStorage.setItem(LOCAL_LEADERBOARD_KEY,JSON.stringify(normalizeIdentityLeaderboard(entries).slice(0,50)));
}

function upsertLocalScore(entry){
  const list=getLocalLeaderboard();
  list.push(entry);
  const normalized=normalizeIdentityLeaderboard(list).slice(0,50);
  saveLocalLeaderboard(normalized);
  return normalized;
}

function rankByIdentityId(entries,identityId){
  const idx=entries.findIndex(x=>x.identityId===identityId);
  return idx>=0?idx+1:null;
}

function renderLeaderboardList(container,entries,limit,currentId=null){
  container.innerHTML="";
  const shown=entries.slice(0,limit);
  if(!shown.length){
    container.innerHTML='<div class="note">目前還沒有紀錄。</div>';
    return;
  }
  shown.forEach((e,i)=>{
    const row=document.createElement("div");
    row.className="leaderboard-row"+(currentId&&e.identityId===currentId?" current":"");
    row.style.cursor="pointer";
    row.title="點擊查看此身份歷史紀錄";
    const rank=document.createElement("div");
    rank.className="rank";rank.textContent=`#${i+1}`;
    const name=document.createElement("div");
    name.className="name";name.textContent=e.nickname;
    const small=document.createElement("small");
    small.textContent=`${e.identityId} ${e.date?`· ${e.date}`:""}`;name.appendChild(small);
    const sc=document.createElement("div");
    sc.className="score";sc.textContent=e.score;
    row.append(rank,name,sc);
    row.addEventListener("click",()=>openHistoryScreen(e.identityId));
    container.appendChild(row);
  });
}

function renderAllLeaderboards(){
  renderLeaderboardList(
    document.getElementById("localLeaderboardList"),
    getLocalLeaderboard(),
    50,
    currentSavedIdentityId||currentIdentity.id
  );

  renderLeaderboardList(
    document.getElementById("globalLeaderboardList"),
    lastLeaderboard,
    showGlobalTop50?50:10,
    currentSavedIdentityId||currentIdentity.id
  );

  document.getElementById("toggleTop50Btn").textContent=
    showGlobalTop50?"收合為 Top 10":"查看完整 Top 50";
}

function setLeaderboardTab(tab){
  const local=tab==="local";
  document.getElementById("localTabBtn").classList.toggle("active",local);
  document.getElementById("globalTabBtn").classList.toggle("active",!local);
  document.getElementById("localLeaderboardPanel").classList.toggle("hidden",!local);
  document.getElementById("globalLeaderboardPanel").classList.toggle("hidden",local);
  renderAllLeaderboards();
}

// ===== PDF 匯出（維持原功能） =====
function drawPdfHeader(ctx,title,date,scoreValue,pageLabel){
  ctx.fillStyle="#17324d";
  ctx.font='700 48px "PingFang TC","Microsoft JhengHei",sans-serif';
  ctx.fillText(title,92,110);
  ctx.fillStyle="#5c6b78";
  ctx.font='26px "PingFang TC","Microsoft JhengHei",sans-serif';
  ctx.fillText(`日期：${date}  本局得分：${scoreValue} 分`,92,165);
  ctx.fillText(pageLabel,92,207);
  ctx.strokeStyle="#c7d9e6";
  ctx.lineWidth=3;
  ctx.beginPath();ctx.moveTo(92,235);ctx.lineTo(1148,235);ctx.stroke();
}

function drawQuestionLine(ctx,item,y,withAnswer){
  ctx.fillStyle="#1f2d36";
  ctx.font='32px "PingFang TC","Microsoft JhengHei",sans-serif';
  const prefix=`${item.number}. ${item.question} = `;
  ctx.fillText(prefix,100,y);
  const width=ctx.measureText(prefix).width;
  if(withAnswer){
    ctx.font='30px "PingFang TC","Microsoft JhengHei",sans-serif';
    ctx.fillText(item.answer,100+width,y);
  }else{
    const start=Math.min(100+width,920);
    ctx.strokeStyle="#263746";
    ctx.lineWidth=2;
    ctx.beginPath();ctx.moveTo(start,y+10);ctx.lineTo(1130,y+10);ctx.stroke();
  }
}

function makePdfPageCanvas(title,date,scoreValue,pageLabel,items,withAnswer){
  const canvas=document.createElement("canvas");
  canvas.width=1240;canvas.height=1754;
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="#ffffff";ctx.fillRect(0,0,canvas.width,canvas.height);
  drawPdfHeader(ctx,title,date,scoreValue,pageLabel);
  let y=315;
  for(const item of items){
    drawQuestionLine(ctx,item,y,withAnswer);
    y+=withAnswer?92:108;
  }
  ctx.fillStyle="#7a8792";
  ctx.font='22px "PingFang TC","Microsoft JhengHei",sans-serif';
  ctx.fillText("因式分解挑戰｜Math Classroom Games",92,1685);
  return canvas;
}

function jpegDataUrlToBytes(dataUrl){
  const base64=dataUrl.split(",")[1];
  const binary=atob(base64);
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
}

function asciiBytes(s){return new TextEncoder().encode(s);}
function concatBytes(chunks){
  const total=chunks.reduce((n,c)=>n+c.length,0);
  const out=new Uint8Array(total);let offset=0;
  for(const c of chunks){out.set(c,offset);offset+=c.length;}
  return out;
}

function buildPdfFromJpegs(images){
  const chunks=[];const offsets=[0];let length=0;
  const push=bytes=>{chunks.push(bytes);length+=bytes.length;};
  const pushText=s=>push(asciiBytes(s));
  pushText("%PDF-1.4\n%PDFGEN\n");
  const pageObjNums=[];
  for(let i=0;i<images.length;i++)pageObjNums.push(3+i*3);
  function obj(num,parts){
    offsets[num]=length;
    pushText(`${num} 0 obj\n`);
    for(const p of parts) typeof p==="string"?pushText(p):push(p);
    pushText("\nendobj\n");
  }
  obj(1,["<< /Type /Catalog /Pages 2 0 R >>"]);
  obj(2,[`<< /Type /Pages /Kids [${pageObjNums.map(n=>`${n} 0 R`).join(" ")}] /Count ${images.length} >>`]);
  images.forEach((img,i)=>{
    const pageObj=3+i*3,imageObj=4+i*3,contentObj=5+i*3;
    obj(pageObj,[`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ${imageObj} 0 R >> >> /Contents ${contentObj} 0 R >>`]);
    obj(imageObj,[`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`,img.bytes,"\nendstream"]);
    const content=`q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n`;
    obj(contentObj,[`<< /Length ${asciiBytes(content).length} >>\nstream\n${content}endstream`]);
  });
  const xrefOffset=length;
  const maxObj=2+images.length*3;
  pushText(`xref\n0 ${maxObj+1}\n`);
  pushText("0000000000 65535 f \n");
  for(let i=1;i<=maxObj;i++)pushText(`${String(offsets[i]).padStart(10,"0")} 00000 n \n`);
  pushText(`trailer\n<< /Size ${maxObj+1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
  return concatBytes(chunks);
}

async function exportRoundPdf(){
  const btn=document.getElementById("exportPdfBtn");
  const status=document.getElementById("pdfStatus");
  if(!roundQuestions.length){status.textContent="目前沒有可匯出的題目。";return;}
  btn.disabled=true;status.textContent="正在產生 PDF…";
  try{
    const date=todayString();
    const scoreValue=Number(document.getElementById("finalScore").textContent)||score;
    const practicePerPage=11;
    const answerPerPage=13;
    const canvases=[];
    const practicePages=Math.ceil(roundQuestions.length/practicePerPage);
    const answerPages=Math.ceil(roundQuestions.length/answerPerPage);

    for(let p=0;p<practicePages;p++){
      const items=roundQuestions.slice(p*practicePerPage,(p+1)*practicePerPage);
      canvases.push(makePdfPageCanvas(
        "因式分解挑戰｜本局練習",
        date,scoreValue,
        `練習題 ${p+1}/${practicePages}`,
        items,false
      ));
    }
    for(let p=0;p<answerPages;p++){
      const items=roundQuestions.slice(p*answerPerPage,(p+1)*answerPerPage);
      canvases.push(makePdfPageCanvas(
        "因式分解挑戰｜解答",
        date,scoreValue,
        `解答 ${p+1}/${answerPages}`,
        items,true
      ));
    }

    const images=[];
    for(const canvas of canvases){
      const dataUrl=canvas.toDataURL("image/jpeg",0.92);
      images.push({width:canvas.width,height:canvas.height,bytes:jpegDataUrlToBytes(dataUrl)});
    }
    const pdfBytes=buildPdfFromJpegs(images);
    const blob=new Blob([pdfBytes],{type:"application/pdf"});
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=url;
    a.download=`因式分解挑戰_${date}_本局練習.pdf`;
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
    status.textContent=`✓ 已產生 ${roundQuestions.length} 題的練習 PDF`;
  }catch(err){
    console.error(err);
    status.textContent="PDF 產生失敗，請重新嘗試。";
  }finally{
    btn.disabled=false;
  }
}

async function prepareResult(){
  document.getElementById("finalScore").textContent=score;
  document.getElementById("resultIdBadge").textContent=currentIdentity.id;
  document.getElementById("nickname").value=currentIdentity.nickname||"";
  document.getElementById("rankBox").classList.add("hidden");
  document.getElementById("saveStatus").textContent="";
  document.getElementById("saveScoreBtn").disabled=false;
  document.getElementById("saveScoreBtn").textContent="儲存成績";
  document.getElementById("localRankResult").textContent="儲存後計算";
  document.getElementById("globalRankResult").textContent="儲存後計算";
  pendingResult={
    identityId:currentIdentity.id,
    score,
    date:todayString(),
    createdAt:Date.now(),
    questionsCount:roundQuestions.length
  };
  if(firebaseReady){
    try{
      lastLeaderboard=await fetchLeaderboard();
    }catch(err){console.error(err);}
  }
}
async function finishGame(){running=false;stopTimers();show("result");await prepareResult();}

async function saveScore(){
  const nickname=(document.getElementById("nickname").value||currentIdentity.nickname||"玩家").trim().slice(0,16);
  const status=document.getElementById("saveStatus");
  const btn=document.getElementById("saveScoreBtn");

  if(!pendingResult){status.textContent="這次紀錄已儲存。";return;}

  btn.disabled=true;
  status.textContent="儲存中…";

  // 同步更新目前身份的暱稱與歷史紀錄
  currentIdentity.nickname=nickname;
  appendHistoryRecord({
    score:Number(pendingResult.score)||0,
    date:pendingResult.date,
    createdAt:pendingResult.createdAt,
    questionsCount:pendingResult.questionsCount||0
  });
  syncIdentityUI();

  const entry={
    identityId:currentIdentity.id,
    nickname,
    score:Number(pendingResult.score)||0,
    date:pendingResult.date,
    createdAt:pendingResult.createdAt
  };
  currentSavedIdentityId=entry.identityId;

  // 本機身份排行榜（依身份最高分排名）
  const localEntries=upsertLocalScore(entry);
  const localRank=rankByIdentityId(localEntries,entry.identityId);
  document.getElementById("localRankResult").textContent=
    localRank?`第 ${localRank} 名`:"未進 Top 50";

  // 分區身份排行榜（依身份最高分排名）
  let globalRank=null;
  if(firebaseReady){
    try{
      await ensureAnonymous();
      await runTransaction(boardLeaderboardRef,current=>{
        const list=Array.isArray(current)?current:Object.values(current||{});
        list.push(entry);
        return normalizeIdentityLeaderboard(list);
      });
      lastLeaderboard=await fetchLeaderboard();
      globalRank=rankByIdentityId(lastLeaderboard,entry.identityId);
    }catch(err){
      console.error(err);
    }
  }

  document.getElementById("globalRankResult").textContent=
    globalRank?`第 ${globalRank} 名`:(firebaseReady?"未進 Top 50":"未連線");

  if(globalRank){
    document.getElementById("rankBox").classList.remove("hidden");
    document.getElementById("rankText").textContent=IS_PUBLIC_BOARD?`身份目前排行榜第 ${globalRank} 名`:`身份目前分區榜第 ${globalRank} 名`;
    if(globalRank===1){
      document.getElementById("rankGap").textContent="目前是最高分！";
    }else{
      const ahead=lastLeaderboard[globalRank-2];
      if(ahead){
        const gap=Math.max(0,ahead.score-entry.score);
        document.getElementById("rankGap").textContent=
          gap===0?"與前一名同分":`距離前一名還差 ${gap} 分`;
      }
    }
  }

  pendingResult=null;
  btn.textContent="已儲存";
  status.textContent=firebaseReady?(IS_PUBLIC_BOARD?"✓ 已存入身份歷史並更新排行榜":"✓ 已存入身份歷史並更新分區榜"):"✓ 已存入本機身份歷史";
  renderAllLeaderboards();
}

async function refreshLeaderboard(){
  const status=document.getElementById("leaderboardStatus");
  status.textContent="讀取中…";
  try{
    if(firebaseReady){
      await ensureAnonymous();
      lastLeaderboard=await fetchLeaderboard();
      status.textContent=lastLeaderboard.length?`目前共 ${lastLeaderboard.length} 位身份上榜`:`目前還沒有身份紀錄。`;
    }else{
      status.textContent="目前未連線；本機身份榜仍可使用。";
    }
  }catch(err){
    console.error(err);
    status.textContent="排行榜讀取失敗；本機身份榜仍可使用。";
  }
  renderAllLeaderboards();
}

const homeBoardBadge=document.getElementById("homeBoardBadge");
const homeBoardName=document.getElementById("homeBoardName");
const leaderboardBoardName=document.getElementById("leaderboardBoardName");
const sharedLeaderboardTitle=document.getElementById("sharedLeaderboardTitle");
const globalTabBtn=document.getElementById("globalTabBtn");
const sharedRankLabel=document.getElementById("sharedRankLabel");

if(IS_PUBLIC_BOARD){
  homeBoardBadge.classList.add("hidden");
  sharedLeaderboardTitle.textContent="身份排行榜";
  globalTabBtn.textContent="分區身份榜";
  sharedRankLabel.textContent="分區身份排名";
}else{
  homeBoardName.textContent=BOARD_NAME;
  leaderboardBoardName.textContent=BOARD_NAME;
  globalTabBtn.textContent="分區身份榜";
}

document.getElementById("copyIdBtn").addEventListener("click",()=>{
  navigator.clipboard?.writeText(currentIdentity.id).catch(()=>{});
  syncIdentityUI(`✓ 已複製代碼 ${currentIdentity.id}`);
});
document.getElementById("saveNicknameHomeBtn").addEventListener("click",()=>{
  updateNickname(document.getElementById("homeNicknameInput").value);
});
document.getElementById("loadIdBtn").addEventListener("click",()=>{
  loadIdentityByCode(document.getElementById("loadIdInput").value);
});
document.getElementById("newIdBtn").addEventListener("click",createNewIdentity);
document.getElementById("openHistoryBtn").addEventListener("click",()=>openHistoryScreen(currentIdentity.id));
document.getElementById("historyBackBtn").addEventListener("click",()=>show("home"));

document.getElementById("localTabBtn").addEventListener("click",()=>setLeaderboardTab("local"));
document.getElementById("globalTabBtn").addEventListener("click",()=>setLeaderboardTab("global"));
document.getElementById("toggleTop50Btn").addEventListener("click",()=>{
  showGlobalTop50=!showGlobalTop50;
  renderAllLeaderboards();
});
document.getElementById("resetLocalLeaderboardBtn").addEventListener("click",()=>{
  if(confirm("確定要清除這台裝置的所有本機排行榜紀錄嗎？")){
    localStorage.removeItem(LOCAL_LEADERBOARD_KEY);
    currentSavedIdentityId=null;
    renderAllLeaderboards();
  }
});
document.getElementById("startBtn").addEventListener("click",()=>{
  const homeNick=(document.getElementById("homeNicknameInput").value||"").trim();
  if(homeNick && homeNick!==currentIdentity.nickname){
    updateNickname(homeNick);
  }
  startCountdown();
});
document.getElementById("againBtn").addEventListener("click",startCountdown);
document.getElementById("homeBtn").addEventListener("click",()=>{running=false;stopTimers();show("home");});
document.getElementById("resultHomeBtn").addEventListener("click",()=>show("home"));
document.getElementById("leaderboardBtn").addEventListener("click",async()=>{show("leaderboard");setLeaderboardTab("local");await refreshLeaderboard();});
document.getElementById("resultLeaderboardBtn").addEventListener("click",async()=>{show("leaderboard");setLeaderboardTab("local");await refreshLeaderboard();});
document.getElementById("leaderboardBackBtn").addEventListener("click",()=>show("home"));
document.getElementById("saveScoreBtn").addEventListener("click",saveScore);
document.getElementById("exportPdfBtn").addEventListener("click",exportRoundPdf);

const keypad=document.getElementById("keypad");
const activePointers=new Set();
let ignoreClicksUntil=0;

keypad.addEventListener("pointerdown",e=>{
  const btn=e.target.closest("button[data-key]");
  if(!btn || !running)return;

  if(e.pointerType==="touch" || e.pointerType==="pen"){
    e.preventDefault();
    if(activePointers.has(e.pointerId))return;
    activePointers.add(e.pointerId);
    ignoreClicksUntil=performance.now()+500;
    press(btn.dataset.key);
  }
},{passive:false});

function releasePointer(e){
  activePointers.delete(e.pointerId);
}
keypad.addEventListener("pointerup",releasePointer);
keypad.addEventListener("pointercancel",releasePointer);

keypad.addEventListener("click",e=>{
  const btn=e.target.closest("button[data-key]");
  if(!btn || !running)return;
  if(performance.now()<ignoreClicksUntil){
    e.preventDefault();
    return;
  }
  press(btn.dataset.key);
});

Object.entries(inputs).forEach(([id,el])=>{
  const idx=ids.indexOf(id);
  el.addEventListener("pointerdown",e=>{
    if(e.pointerType==="touch" || e.pointerType==="pen"){
      e.preventDefault();
      setActive(idx);
    }
  },{passive:false});
  el.addEventListener("click",()=>setActive(idx));
});

document.addEventListener("keydown",e=>{
  if(!running)return;
  let key=null;
  if(/^\d$/.test(e.key)){
    key=e.key;
  }else if(e.key==="-"){
    key="sign";
  }else if(e.key==="Tab"){
    key=e.shiftKey ? "prev" : "next";
  }else if(e.key==="ArrowRight" || e.key==="ArrowDown"){
    key="next";
  }else if(e.key==="ArrowLeft" || e.key==="ArrowUp"){
    key="prev";
  }else if(e.key==="Backspace" || e.key==="Delete"){
    key="clear";
  }else if(e.key==="Enter"){
    if(e.repeat)return;
    key="enter";
  }
  if(key){
    e.preventDefault();
    press(key);
  }
});

syncIdentityUI();
setActive(0);
show("home");

document.addEventListener("dblclick",e=>{
  if(e.target.closest("#keypad, .slot input")) e.preventDefault();
},{passive:false});