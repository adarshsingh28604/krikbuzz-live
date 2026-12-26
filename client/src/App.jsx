import React,{useEffect,useMemo,useState} from "react";
import {io} from "socket.io-client";
import { Activity, MessageCircle, Trophy, Sparkles, Radio, LogOut, Send, Zap } from "lucide-react";

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "");
const tokenKey = "krikbuzz_token", seqKey = "krikbuzz_demo_seq";
async function request(path,opts={}) {
  const token=localStorage.getItem(tokenKey);
  const res=await fetch(`${API}${path}`,{...opts,credentials:"include",headers:{"Content-Type":"application/json",...(token?{Authorization:`Bearer ${token}`} : {}),...(opts.headers||{})}});
  const data=await res.json().catch(()=>({}));
  if(!res.ok) throw new Error(data.error||"Request failed");
  return data;
}
export default function App(){
  const [user,setUser]=useState(()=>JSON.parse(localStorage.getItem("krikbuzz_user")||"null"));
  const [authMode,setAuthMode]=useState("login"),[form,setForm]=useState({name:"",email:"",password:""});
  const [match,setMatch]=useState(null),[balls,setBalls]=useState([]),[leaderboard,setLeaderboard]=useState([]);
  const [chat,setChat]=useState([]),[chatText,setChatText]=useState(""),[question,setQuestion]=useState(""),[answer,setAnswer]=useState("");
  const [bucket,setBucket]=useState("6-10"),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[tab,setTab]=useState("feed");
  const lastSeq=useMemo(()=>balls.reduce((m,b)=>Math.max(m,b.seq),Number(localStorage.getItem(seqKey)||0)),[balls]);
  const score=useMemo(()=>{
    const runs=balls.reduce((s,b)=>s+b.runs,0),wickets=balls.filter(b=>b.wicket).length,legal=balls.filter(b=>b.legal).length;
    return {runs,wickets,legal,overs:`${Math.floor(legal/6)}.${legal%6}`,rr:legal?(runs/(legal/6)).toFixed(2):"0.00",complete:legal>=120||wickets>=10};
  },[balls]);
  const currentOver=Math.floor(score.legal/6);
  useEffect(()=>{request("/api/matches").then(d=>setMatch(d[0])).catch(e=>setNotice(e.message));},[]);
  useEffect(()=>{
    if(!user)return;
    request("/api/matches/demo/balls?since=0").then(d=>{setBalls(d.balls);if(d.balls.length)localStorage.setItem(seqKey,String(d.balls.at(-1).seq));}).catch(e=>setNotice(e.message));
    request("/api/matches/demo/leaderboard").then(d=>setLeaderboard(d.leaderboard)).catch(()=>{});
    request("/api/matches/demo/chat").then(d=>setChat(d.messages)).catch(()=>{});
  },[user]);
  useEffect(()=>{
    if(!user)return;
    const socket=io(API,{query:{matchId:"demo",since:localStorage.getItem(seqKey)||"0"},transports:["websocket","polling"]});
    socket.on("ball",event=>{setBalls(old=>old.some(b=>b.seq===event.seq)?old:[...old,event].sort((a,b)=>a.seq-b.seq));localStorage.setItem(seqKey,String(Math.max(Number(localStorage.getItem(seqKey)||0),event.seq)));});
    socket.on("commentary",event=>setBalls(old=>old.map(b=>b.seq===event.seq?{...b,commentary:event.commentary}:b)));
    socket.on("chat",m=>setChat(old=>old.some(x=>x.id===m.id)?old:[...old,m].slice(-60)));
    socket.on("connect_error",()=>setNotice("Live connection reconnecting…"));
    return()=>socket.disconnect();
  },[user]);
  async function authenticate(e){
    e.preventDefault();setBusy(true);setNotice("");
    try{const d=await request(`/api/auth/${authMode}`,{method:"POST",body:JSON.stringify(form)});localStorage.setItem(tokenKey,d.token);localStorage.setItem("krikbuzz_user",JSON.stringify(d.user));setUser(d.user);}
    catch(e){setNotice(e.message);}finally{setBusy(false);}
  }
  function logout(){localStorage.removeItem(tokenKey);localStorage.removeItem("krikbuzz_user");setUser(null);setBalls([]);}
  async function sendChat(e){e.preventDefault();if(!chatText.trim())return;try{await request("/api/matches/demo/chat",{method:"POST",body:JSON.stringify({text:chatText})});setChatText("");}catch(e){setNotice(e.message);}}
  async function predict(){if(score.complete)return;try{await request("/api/matches/demo/predictions",{method:"POST",body:JSON.stringify({innings:1,over:currentOver,bucket})});setNotice("Prediction locked for the next over.");}catch(e){setNotice(e.message);}}
  async function ask(e){e.preventDefault();setAnswer("Thinking…");try{const d=await request("/api/matches/demo/ask",{method:"POST",body:JSON.stringify({question})});setAnswer(d.answer);}catch(e){setAnswer(e.message);}}
  const recent=[...balls].reverse().slice(0,18);
  if(!user)return <main className="auth-wrap"><div className="auth-card"><div className="brand-mark">K<span>●</span></div><p className="eyebrow">THE MATCH NEVER STOPS</p><h1>Every ball.<br/><em>Every fan.</em></h1><p className="muted">Your real-time cricket match centre.</p>
    <form onSubmit={authenticate}>{authMode==="signup"&&<input placeholder="Your name" required value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/>}<input type="email" placeholder="Email address" required value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/><input type="password" placeholder="Password (8+ characters)" minLength="8" required value={form.password} onChange={e=>setForm({...form,password:e.target.value})}/><button className="primary" disabled={busy}>{busy?"Please wait…":authMode==="login"?"Sign in":"Create account"}</button></form>
    <button className="link" onClick={()=>setAuthMode(authMode==="login"?"signup":"login")}>{authMode==="login"?"New here? Create an account":"Already have an account? Sign in"}</button>{notice&&<p className="error">{notice}</p>}</div></main>;
  return <div className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-icon">K</span><span>krikbuzz<span className="green">.</span></span><small>LIVE</small></div><div className="top-right"><span className="live-pill">{!score.complete&&<i/>} {score.complete?"INNINGS COMPLETE":"LIVE NOW"}</span><span className="user-name">{user.name}</span><button className="icon-btn" onClick={logout} aria-label="Log out"><LogOut size={17}/></button></div></header>
    <main className="layout">
      <section className="main-column">
        <div className="match-heading"><div><p className="eyebrow">DEMO MATCH · MEN'S T20</p><h1>India <span>vs</span> World XI</h1><p className="muted">Krikbuzz Arena · 1st Innings</p></div><div className="match-status">{!score.complete&&<Radio size={15}/>} {score.complete?"INNINGS COMPLETE":"IN PLAY"}</div></div>
        <section className="score-card"><div className="score-top"><span>INDIA</span><span className="live-dot">{score.complete?"● INNINGS COMPLETE":"● LIVE SCORE"}</span></div><div className="score-line"><strong>{score.runs}<small>/{score.wickets}</small></strong><span className="overs">({score.overs} ov)</span></div><div className="score-bottom"><div><small>RUN RATE</small><b>{score.rr}</b></div><div><small>LAST BALL</small><b>{balls.at(-1)?.runs??"—"} {balls.at(-1)?.wicket?"W":"RUNS"}</b></div><div><small>DELIVERIES</small><b>{score.legal}</b></div></div></section>
        <nav className="tabs"><button className={tab==="feed"?"active":""} onClick={()=>setTab("feed")}><Activity size={16}/> Ball by ball</button><button className={tab==="predict"?"active":""} onClick={()=>setTab("predict")}><Zap size={16}/> Predict</button><button className={tab==="ask"?"active":""} onClick={()=>setTab("ask")}><Sparkles size={16}/> Ask match</button></nav>
        {tab==="feed"&&<section className="panel"><div className="panel-head"><div><h2>Live commentary</h2><p className="muted">Every delivery, as it happens</p></div><span className="live-pill"><i/> AUTO UPDATING</span></div>{recent.length===0?<div className="empty">Waiting for the first delivery…</div>:recent.map(b=><article className="ball-row" key={b.seq}><div className="ball-number">{b.over+1}.{b.ball}</div><div className="ball-copy"><b>{b.wicket?"WICKET":b.batterRuns===4?"FOUR":b.batterRuns===6?"SIX":`${b.runs} run${b.runs===1?"":"s"}`}</b><p>{b.commentary||`${b.bowler} to ${b.batter} — ${b.runs} run(s)`}</p></div><span className={`run-chip ${b.wicket?"wicket":b.batterRuns>=4?"boundary":""}`}>{b.wicket?"W":b.runs}</span></article>)}</section>}
        {tab==="predict"&&<section className="panel"><div className="panel-head"><div><h2>Predict the over</h2><p className="muted">How many runs will India score in over {currentOver+1}?</p></div><Zap/></div><div className="bucket-grid">{["0-5","6-10","11+"].map(x=><button key={x} onClick={()=>setBucket(x)} className={bucket===x?"chosen":""}>{x}<small>RUNS</small></button>)}</div><button className="primary" onClick={predict}>Lock my prediction</button><p className="hint">10 points for exact · 3 points for adjacent bucket. Locks when the over starts.</p></section>}
        {tab==="ask"&&<section className="panel"><div className="panel-head"><div><h2>Ask the match</h2><p className="muted">Answers grounded in this match's stored data</p></div><Sparkles/></div><form className="ask-form" onSubmit={ask}><input value={question} onChange={e=>setQuestion(e.target.value)} placeholder="Who is the top scorer?" maxLength="300"/><button className="primary" aria-label="Ask"><Send size={16}/></button></form>{answer&&<div className="answer"><Sparkles size={16}/><p>{answer}</p></div>}<div className="suggestions"><button onClick={()=>setQuestion("Who is the top scorer?")}>Who is the top scorer?</button><button onClick={()=>setQuestion("How many runs have been scored?")}>Total runs?</button></div></section>}
      </section>
      <aside className="side-column"><section className="panel chat-panel"><div className="panel-head"><div><h2><MessageCircle size={18}/> Fan zone</h2><p className="muted">Fans watching together</p></div><span className="online-count">● LIVE</span></div><div className="chat-list" aria-live="polite">{chat.length===0?<div className="empty">Start the conversation.</div>:chat.map(m=><div className="chat-message" key={m.id}><b>{m.name}</b><p>{m.text}</p></div>)}</div><form className="chat-form" onSubmit={sendChat}><input value={chatText} onChange={e=>setChatText(e.target.value)} placeholder="Say something…" maxLength="400" aria-label="Chat message"/><button aria-label="Send message"><Send size={16}/></button></form><small className="hint">Be respectful · 5 messages per 10 seconds</small></section>
      <section className="panel leaderboard"><div className="panel-head"><div><h2><Trophy size={18}/> Leaderboard</h2><p className="muted">Top match predictors</p></div></div>{leaderboard.length===0?<div className="empty compact">Points appear after an over is completed.</div>:leaderboard.slice(0,8).map((p,i)=><div className="leader-row" key={p.name}><span className="rank">{String(i+1).padStart(2,"0")}</span><b>{p.name}</b><strong>{p.points} pts</strong></div>)}</section>
      <div className="ai-note"><Sparkles size={17}/><p><b>AI match companion</b><br/>Commentary and answers are generated from match events and stored stats.</p></div></aside>
    </main>
    {notice&&<button className="toast" onClick={()=>setNotice("")}>{notice} <span>×</span></button>}
    <footer>KRiKBUZZ LIVE <span>·</span> Built for the love of the game</footer>
  </div>;
}
