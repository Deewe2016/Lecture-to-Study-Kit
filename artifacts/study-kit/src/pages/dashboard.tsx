import {DailyCoach} from "@/components/workspace-ai"
import {suggestedGoals} from "@/lib/workspace"
import {PracticeStrip} from '@/components/study-tools'
import {usePractice} from '@/lib/use-practice'
import { GoalBar } from "@/components/goal-review";
import type { ReviewItem } from "@/lib/goal-tracking";
import {track} from '@/lib/goal-tracking';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { authenticatedFetch, getStoredUser } from '@/lib/auth';
import { loadKits } from '@/lib/kit-store';

const URL=(import.meta.env.VITE_SUPABASE_URL||'').replace(/\/$/,'');
const KEY=import.meta.env.VITE_SUPABASE_ANON_KEY||'';
type Goal={id:string;title:string;type:'habit'|'score'|'set'|'task';target_value:number;confirmed_value:number|null;due_date:string|null;completed_at:string|null;status:'active'|'paused'|'done'|'archived';created_at:string;link:{metric?:import('@/lib/goal-tracking').Metric;items?:ReviewItem[];weekdays?:number[];kind?:string;item_id?:string;file_id?:string;match_key?:string}|null;value_edited:boolean};
type Activity={id:string;kind:string;ref_id:string;day:string;created_at:string};
type Checkin={id:string;user_id:string;goal_id:string;day:string;created_at:string};
type Session={id:string;title:string;file_name:string|null;result:any;type:string;created_at:string;updated_at:string};
type FileItem={id:string;name:string;created_at:string};
type EventItem={id?:string;date:string;title:string;start_at?:string;minutes?:number};
const dayKey=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const dateLabel=(s:string)=>new Date(s+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
const localEvents=():EventItem[]=>{try{const v=JSON.parse(localStorage.getItem('lecture-study-calendar')||'[]');return Array.isArray(v)?v:[];}catch{return[];}};

export default function DashboardPage(){
 const user=getStoredUser();
 const [goals,setGoals]=useState<Goal[]>([]),[activity,setActivity]=useState<Activity[]>([]),[checkins,setCheckins]=useState<Checkin[]>([]),[sessions,setSessions]=useState<Session[]>([]),[files,setFiles]=useState<FileItem[]>([]),[events,setEvents]=useState<EventItem[]>([]),[setTotals,setSetTotals]=useState<Record<string,number>>({});
 const [states,setStates]=useState({goals:'loading',activity:'loading',checkins:'loading',grades:'loading',files:'loading',calendar:'loading'});
 const load=async()=>{
  if(!user?.id){setStates({goals:'error',activity:'error',checkins:'error',grades:'error',files:'error',calendar:'ready'});return;}
  const read=async<T,>(key:keyof typeof states,url:string,setter:(v:T[])=>void)=>{
   try{const r=await authenticatedFetch(url,{headers:{apikey:KEY}});const v=await r.json();if(!r.ok||!Array.isArray(v))throw new Error();setter(v);setStates(s=>({...s,[key]:'ready'}));}
   catch{setStates(s=>({...s,[key]:'error'}));}
  };
  void read<Goal>('goals',URL+'/rest/v1/goals?select=*&user_id=eq.'+encodeURIComponent(user.id)+'&order=due_date.asc.nullslast',setGoals);
  void read<Activity>('activity',URL+'/rest/v1/study_activity?select=id,kind,ref_id,day,created_at&user_id=eq.'+encodeURIComponent(user.id)+'&order=day.desc',setActivity);
  void read<Checkin>('checkins',URL+'/rest/v1/goal_checkins?select=id,user_id,goal_id,day,created_at&user_id=eq.'+encodeURIComponent(user.id)+'&order=day.desc',setCheckins);
  void read<Session>('grades',URL+'/rest/v1/assistant_sessions?select=id,title,file_name,result,type,created_at,updated_at&user_id=eq.'+encodeURIComponent(user.id)+'&order=updated_at.desc',setSessions);
  void read<FileItem>('files',URL+'/rest/v1/files?select=id,name,created_at&owner_id=eq.'+encodeURIComponent(user.id)+'&order=created_at.desc&limit=5',setFiles);
  try{
   const [ownedResponse,inviteResponse]=await Promise.all([
    authenticatedFetch(URL+'/rest/v1/calendar_events?select=id,title,start_at,end_at,owner_id&owner_id=eq.'+encodeURIComponent(user.id)+'&order=start_at.asc&limit=500',{headers:{apikey:KEY}}),
    authenticatedFetch(URL+'/rest/v1/calendar_event_invites?select=event_id&user_id=eq.'+encodeURIComponent(user.id)+'&limit=500',{headers:{apikey:KEY}})
   ]);
   const [owned,invites]=await Promise.all([ownedResponse.json(),inviteResponse.json()]);
   if(!ownedResponse.ok||!inviteResponse.ok)throw new Error('Calendar unavailable');
   const ids=[...new Set((Array.isArray(invites)?invites:[]).map((x:any)=>String(x.event_id)).filter(Boolean))];
   const invitedResponse=ids.length?await authenticatedFetch(URL+'/rest/v1/calendar_events?select=id,title,start_at,end_at,owner_id&id=in.('+ids.join(',')+')&order=start_at.asc&limit=500',{headers:{apikey:KEY}}):null;
   const invited=invitedResponse?await invitedResponse.json():[];
   if(invitedResponse&&!invitedResponse.ok)throw new Error('Calendar unavailable');
   const byId=new Map<string,any>();
   [...(Array.isArray(owned)?owned:[]),...(Array.isArray(invited)?invited:[])].forEach((e:any)=>byId.set(e.id,e));
   setEvents([...byId.values()].filter((e:any)=>e.title&&e.start_at).map((e:any)=>({id:e.id,title:e.title,date:dayKey(new Date(e.start_at)),start_at:e.start_at})));
   setStates(s=>({...s,calendar:'ready'}));
  }catch{setStates(s=>({...s,calendar:'error'}));}
 };
 useEffect(()=>{void load();},[user?.id]);
 useEffect(()=>{const refresh=()=>{if(document.visibilityState==='visible')void load();};window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);return()=>{window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};},[user?.id]);
 useEffect(()=>{let live=true;void loadKits().then((rows:any[])=>{if(!live)return;const next:Record<string,number>={};(Array.isArray(rows)?rows:[]).forEach(k=>{if(k?.id&&Array.isArray(k.flashcards))next[String(k.id)]=k.flashcards.length;});setSetTotals(next);}).catch(()=>setSetTotals({}));return()=>{live=false;};},[]);
 const {data:practice}=usePractice()
 const [topic,setTopic]=useState('')
 const gradeTopics=Array.from(new Set(sessions.map(s=>practice.tags['grade:'+s.id]).filter(Boolean)))
 const scoreSessions=useMemo(()=>sessions.filter(s=>(!topic||practice.tags["grade:"+s.id]===topic)&&s.result?.gradeResult?.score!=null&&String(s.result.gradeResult.score).trim()!==""&&Number.isFinite(Number(s.result.gradeResult.score))).sort((a,b)=>a.created_at.localeCompare(b.created_at)).slice(-10),[sessions,topic,practice]);
 const reportUrl=(s:Session)=>'/assistant?tab=grade&session='+encodeURIComponent(s.id)+'#grade-result';
 const reportTitle=(s:Session)=>s.result?.reportAssignmentName||s.title||s.file_name||'Grade report'
 const dots=scoreSessions.map((session,i)=>{
   const score=Number(session.result.gradeResult.score);
   const date=new Date(session.result.gradeCompletedAt||session.created_at).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
   return {session,score,date,x:scoreSessions.length===1?50:i*100/(scoreSessions.length-1),y:100-Math.max(0,Math.min(100,score))};
 });
 const activeDays=useMemo(()=>new Set(activity.map(a=>a.day)),[activity]);
 const automaticDays=useMemo(()=>{const days=new Set(activity.map(a=>a.day));for(const session of sessions){if(session.type==='grade'&&session.result?.gradeResult?.score!==null&&session.result?.gradeResult?.score!==undefined&&Number.isFinite(Number(session.result.gradeResult.score)))days.add(dayKey(new Date(session.created_at)));if(session.type==='create'&&(session.result?.createdKitId||session.result?.generatedType||session.result?.generatedInteractiveHtml||Array.isArray(session.result?.creations)&&session.result.creations.length))days.add(dayKey(new Date(session.created_at)));}return days;},[activity,sessions]);
 const today=dayKey(new Date());
 const weekStart=new Date();weekStart.setHours(0,0,0,0);weekStart.setDate(weekStart.getDate()-((weekStart.getDay()+6)%7));
 const week=Array.from({length:7},(_,i)=>{const d=new Date(weekStart);d.setDate(d.getDate()+i);return dayKey(d);});
 const streak=useMemo(()=>{let n=0;const d=new Date();while(activeDays.has(dayKey(d))){n++;d.setDate(d.getDate()-1);}return n;},[activeDays]);
 const setExists=(g:Goal)=>{const id=g.link?.item_id||'';if(!id)return false;if(setTotals[id]!==undefined)return true;for(const session of sessions){const creations=Array.isArray(session.result?.creations)?session.result.creations:[];for(const creation of creations){const content=creation?.content||creation?.data||creation;if(String(content.kitId||creation?.id||creation?.creationId||session.id)===id&&Array.isArray(content.flashcards))return true;}}return false;};

 const summary=(g:Goal)=>track(g,week,today,automaticDays,checkins,sessions,activity,g.link?.kind==='set'&&!setExists(g))
 const topGoals=goals.filter(g=>g.status!=='archived').sort((a,b)=>(a.due_date||'9999').localeCompare(b.due_date||'9999')).slice(0,2);
 const upcomingGoals=goals.filter(g=>g.status==='active'&&!g.completed_at&&g.due_date&&g.due_date>=today).map(g=>({date:g.due_date!,title:g.title,href:'/goals/'+encodeURIComponent(g.id)}));
 const dueTasks=goals.filter(g=>(g.type==='task'||g.link?.kind==='review')&&g.status==='active'&&!g.completed_at&&g.due_date===today).map(g=>({date:today,title:g.title,href:'/goals/'+encodeURIComponent(g.id)}));
 const upcomingEvents=events.filter(e=>e.date>=today).map(e=>({date:e.date,title:e.title,href:'/calendar?date='+e.date}));
 const upNext=[...upcomingEvents,...upcomingGoals].sort((a,b)=>a.date.localeCompare(b.date)).slice(0,5);
 const focus=[...dueTasks,...upNext.filter(x=>!dueTasks.some(t=>t.title===x.title))].slice(0,3);
 const points=dots.map(({x,y})=>x+','+y).join(' ');
 const latestSessions=sessions.slice().sort((a,b)=>b.updated_at.localeCompare(a.updated_at)).slice(0,4);
 const todayEvents=events.filter(e=>e.date===today);
 const isLoading=(key:keyof typeof states)=>states[key]==='loading';
 const SectionState=({section}:{section:keyof typeof states})=>isLoading(section)?<div className="h-20 animate-pulse rounded-lg bg-secondary"/>:states[section]==='error'?<p className="text-xs text-muted-foreground">This section could not be loaded.</p>:null;
 return <div className="mx-auto w-full max-w-6xl px-5 py-8 sm:px-8">
  <div className="mb-7"><p className="text-xs uppercase tracking-[.18em] text-muted-foreground">Workspace</p><h1 className="mt-2 text-3xl font-semibold tracking-tight">Dashboard</h1><p className="mt-2 text-sm text-muted-foreground">A quick view of your study activity and next steps.</p></div>
  <DailyCoach goals={suggestedGoals(goals.filter(g=>g.type!=="habit"||g.link?.weekdays||!automaticDays.has(today)),today,week.indexOf(today),checkins)}/>
  <PracticeStrip events={events}/>
  <div className="grid items-stretch [&>section]:min-w-0 gap-3 lg:grid-cols-2">
   <section className="rounded-xl border border-border bg-card p-4"><div className="flex items-center justify-between"><h2 className="font-semibold">Today's focus</h2><span className="text-xs text-muted-foreground">{new Date().toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'})}</span></div><SectionState section="goals"/><SectionState section="calendar"/>{!isLoading('goals')&&!isLoading('calendar')&&states.goals==='ready'&&states.calendar==='ready'&&focus.length===0&&<p className="mt-4 text-sm text-muted-foreground">Nothing urgent scheduled for today.</p>}{focus.map((item,i)=><Link key={item.title+i} href={item.href} className="mt-3 flex items-center justify-between rounded-lg border border-border p-3 hover:bg-secondary"><span className="min-w-0"><span className="block truncate text-sm font-medium">{item.title}</span><span className="text-xs text-muted-foreground">{dateLabel(item.date)}</span></span><span className="text-xs text-primary">Open</span></Link>)}</section>
   <section className="rounded-xl border border-border bg-card p-4"><div className="flex items-center justify-between"><h2 className="font-semibold">Goal progress</h2><Link href="/goals" className="inline-flex items-center rounded-full bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary">View all</Link></div><SectionState section="goals"/>{states.goals==='ready'&&topGoals.length===0&&<div className="mt-4"><p className="text-sm text-muted-foreground">No goals yet. Choose one small thing to work toward.</p><Link href="/goals" className="mt-2 inline-block text-xs text-primary underline">Create your first goal</Link></div>}{topGoals.map(g=>{const {status,p,reason,checked,planned,barValue,target}=summary(g);const metric=g.link?.metric;return <Link href={"/goals/"+encodeURIComponent(g.id)} key={g.id} className="mt-2 block rounded-xl border border-border/70 p-2.5 hover:bg-secondary"><div className="flex justify-between gap-3 text-sm"><span className="truncate font-medium">{g.title}</span><span className="text-xs font-semibold text-muted-foreground">{status}</span></div><p className="mt-1 text-xs text-muted-foreground">{metric?(g.value_edited?p+' '+metric.unit+' · ':'')+'Target '+(metric.lower?'≤ ':'≥ ')+target+' '+metric.unit:g.type==='score'?(!g.value_edited?'Target '+g.target_value+'%':'Your grade '+p+'%, target '+g.target_value+'%'):g.type==='set'?p+' of '+g.target_value+(g.link?.kind==='review'?' complete'+(g.due_date?' · Due '+dateLabel(g.due_date):''):' cards reviewed'):g.type==='habit'?p+' of '+g.target_value+' check-ins this week':g.status==='done'?'Task completed':g.due_date?'Due '+dateLabel(g.due_date):'Task not done'}</p><p className="mt-1 text-xs text-muted-foreground">{g.type==='score'&&g.link?.match_key&&g.link.match_key!==g.title?g.link.match_key+' · ':''}{reason}</p>{g.type==='habit'?<div className="mt-2 grid grid-cols-7 gap-1">{week.map((d,i)=>{const automatic=!g.link?.weekdays&&automaticDays.has(d),manual=checked.includes(d);return <div key={d} className={'relative h-2 rounded-full '+(automatic?'bg-primary':manual?'bg-primary/70':planned.includes(d)?'bg-secondary':'bg-transparent')} title={automatic?'Counted from your activity':manual?'Checked in manually':['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][i]}/>;})}</div>:g.type!=='task'?<GoalBar value={barValue} target={target}/>:null}</Link>})}</section>
   <section className="flex flex-col rounded-xl border border-border bg-card p-4">
    <div className="flex items-center justify-between gap-2">
     <h2 className="font-semibold">Grade trend</h2>
     {dots.length>0&&<span className="text-xs text-muted-foreground">Latest · <strong className="text-primary">{dots[dots.length-1].score}%</strong></span>}
    </div>
    {gradeTopics.length>0&&<select aria-label="Filter grade trend by topic" value={topic} onChange={e=>setTopic(e.target.value)} className="mt-2 w-full rounded-xl border border-border bg-background p-2 text-xs"><option value="">All topics</option>{gradeTopics.map(t=><option key={t}>{t}</option>)}</select>}<SectionState section="grades"/>
    {states.grades==='ready'&&!dots.length&&<p className="mt-4 text-sm text-muted-foreground">No saved Grade Reports yet.</p>}
    {dots.length>0&&<>
     <p className="mt-1 text-xs text-muted-foreground">Select a dot to open its grade report.</p>
     <div className="relative ml-10 mr-4 mt-7 mb-6 min-h-44 flex-1" role="group" aria-label="Grade reports">
      {[0,25,50,75,100].map(value=><div key={value} aria-hidden="true" className="absolute w-full border-t border-dashed border-border" style={{bottom:value+'%'}}>
        <span className="absolute right-full w-10 whitespace-nowrap text-right -translate-y-1/2 pr-2 text-[11px] tabular-nums text-muted-foreground">{value}%</span>
      </div>)}
      <svg className="absolute inset-0 h-full w-full overflow-visible text-primary" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
       <defs><linearGradient id="grade-fill" x1="0" y1="0" x2="0" y2="1"><stop stopColor="currentColor" stopOpacity=".22"/><stop offset="100%" stopColor="currentColor" stopOpacity=".01"/></linearGradient></defs>
       {dots.length>1&&<polygon points={'0,100 '+points+' 100,100'} fill="url(#grade-fill)"/>}
       <polyline points={points} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="2.5" strokeLinejoin="round"/>
      </svg>
      {dots.map(({session,x,y,score,date})=><div className="group" key={session.id}>
       <a href={reportUrl(session)} aria-label={'Open grade report for '+reportTitle(session)+', '+score+'%, '+date}
        style={{left:x+'%',top:y+'%',width:dots.length>1?'min(40px, '+100/(dots.length-1)+'%)':'40px'}}
        className="absolute grid h-10 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full focus-visible:outline-primary">
        <span className="size-3.5 rounded-full border-[3px] border-primary bg-card transition-transform group-hover:scale-125 group-hover:bg-primary group-focus-within:scale-125 group-focus-within:bg-primary"/>
       </a>
       <div role="tooltip" className="pointer-events-none invisible absolute z-20 w-44 max-w-full rounded-xl border border-border bg-card px-3 py-2 text-xs shadow-xl group-hover:visible group-focus-within:visible"
        style={{left:'clamp(0px, calc('+x+'% - 5.5rem), 100% - 11rem)',...(y<50?{top:'calc('+y+'% + 15px)'}:{bottom:'calc('+(100-y)+'% + 15px)'})}}>
        <p className="truncate font-semibold">{reportTitle(session)}</p>
        <p className="mt-1 text-muted-foreground">{date} · {score}%</p>
        <p className="mt-1 font-medium text-primary">Open report <svg aria-hidden="true" className="inline size-3" viewBox="0 0 12 12" stroke="currentColor" fill="none"><path d="M2 10L10 2M3 2H10V9"/></svg></p>
       </div>
      </div>)}
      <div className="absolute top-full mt-3 flex w-full justify-between text-[11px] text-muted-foreground">{dots.length>1?<><span>Older</span><span>Latest</span></>:<span className="mx-auto">{dots[0].date}</span>}</div>
     </div>
    </>}
   </section>

   <section className="rounded-xl border border-border bg-card p-4"><h2 className="font-semibold">Recent</h2><div className="mt-3 grid gap-4 sm:grid-cols-2"><div><h3 className="text-xs font-medium text-muted-foreground">Files</h3><SectionState section="files"/>{states.files==='ready'&&files.length===0&&<p className="mt-2 text-xs text-muted-foreground">No recent files.</p>}{files.map(f=><Link key={f.id} href={"/files?fileId="+encodeURIComponent(f.id)} className="mt-2 block truncate text-sm hover:text-primary">{f.name}</Link>)}</div><div><h3 className="text-xs font-medium text-muted-foreground">AI Assistant</h3><SectionState section="grades"/>{states.grades==='ready'&&latestSessions.length===0&&<p className="mt-2 text-xs text-muted-foreground">No recent sessions.</p>}{latestSessions.map(s=><Link key={s.id} href={"/assistant?session="+encodeURIComponent(s.id)} className="mt-2 block truncate text-sm hover:text-primary">{s.title||s.file_name||'Assistant session'}</Link>)}</div></div></section>
   <section className="rounded-xl border border-border bg-card p-4"><h2 className="font-semibold">Up next</h2><SectionState section="calendar"/><SectionState section="goals"/>{!isLoading('calendar')&&!isLoading('goals')&&upNext.length===0&&<p className="mt-4 text-sm text-muted-foreground">No upcoming calendar events or goal deadlines.</p>}{upNext.map((item,i)=><Link href={item.href} key={item.title+i} className="mt-3 flex items-center justify-between gap-3 border-b border-border/70 pb-3 last:border-0"><span className="truncate text-sm">{item.title}</span><span className="shrink-0 text-xs text-muted-foreground">{dateLabel(item.date)}</span></Link>)}</section>
   <section className="rounded-xl border border-border bg-card p-4"><div className="flex items-center justify-between"><h2 className="font-semibold">Streak</h2><span className="text-2xl font-semibold tabular-nums">{states.activity==='ready'?streak:'—'} <span className="text-sm font-normal text-muted-foreground">days</span></span></div><SectionState section="activity"/>{states.activity==='ready'&&<div className="mt-5 grid grid-cols-7 gap-2">{week.map(d=><div key={d} className="text-center"><div className={'mx-auto h-7 w-7 rounded-full border '+(activeDays.has(d)?'border-primary bg-primary':'border-border bg-secondary')}/><span className="mt-1 block text-[10px] text-muted-foreground">{new Date(d+'T12:00:00').toLocaleDateString(undefined,{weekday:'narrow'})}</span></div>)}</div>}</section>
  </div>
  <section className="mt-4 rounded-xl border border-border bg-card p-4"><h2 className="font-semibold">Quick actions</h2><div className="mt-4 flex flex-wrap gap-3"><Link href="/assistant?tab=grade" className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Grade something</Link><Link href="/assistant?tab=create" className="rounded-lg border border-border px-4 py-2.5 text-sm font-medium hover:bg-secondary">Create material</Link></div></section>
 </div>;
}
