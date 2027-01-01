import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { authenticatedFetch, getStoredUser } from '@/lib/auth';
import { loadKits } from '@/lib/kit-store';

const URL=(import.meta.env.VITE_SUPABASE_URL||'').replace(/\/$/,'');
const KEY=import.meta.env.VITE_SUPABASE_ANON_KEY||'';
type GoalType='habit'|'score'|'set'|'task';
type GoalLink={kind:'file'|'set'|'grade';session_id?:string|null;item_id?:string|null;file_id?:string|null;match_key?:string|null};
type Goal={id:string;user_id:string;title:string;type:GoalType;target_value:number;due_date:string|null;status:'active'|'paused'|'done'|'archived';link:GoalLink|null;confirmed_value:number|null;value_edited:boolean;completed_at:string|null;created_at:string};
type Activity={id:string;kind:string;ref_id:string;day:string;count:number};
type Checkin={id:string;user_id:string;goal_id:string;day:string;created_at:string};
type Session={id:string;file_name:string|null;title?:string;type?:string;result:any;created_at:string};
type FileItem={id:string;name:string;created_at:string};
type SetOption={id:string;title:string;total:number;kind:'kit'|'creation';sessionId?:string;matchKey:string};
const headers=()=>({apikey:KEY,'Content-Type':'application/json'});
const dayKey=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const mondayDate=(date=new Date())=>{const d=new Date(date);d.setHours(0,0,0,0);d.setDate(d.getDate()-((d.getDay()+6)%7));return d;};
const dateLabel=(s:string)=>new Date(s+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
const norm=(s:string)=>s.trim().toLocaleLowerCase().replace(/\s+/g,' ');
const readJson=async(r:Response)=>{const raw=await r.text();let body:any=null;try{body=raw?JSON.parse(raw):null;}catch{body={message:raw};}return {raw,body};};

export default function GoalsPage(){
 const user=getStoredUser();
 const [goals,setGoals]=useState<Goal[]>([]),[activity,setActivity]=useState<Activity[]>([]),[checkins,setCheckins]=useState<Checkin[]>([]),[sessions,setSessions]=useState<Session[]>([]),[files,setFiles]=useState<FileItem[]>([]),[sets,setSets]=useState<SetOption[]>([]);
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[errorDetail,setErrorDetail]=useState('');
 const [formOpen,setFormOpen]=useState(false),[step,setStep]=useState<1|2>(1),[editing,setEditing]=useState<Goal|null>(null);
 const [title,setTitle]=useState(''),[type,setType]=useState<GoalType>('habit'),[target,setTarget]=useState('4'),[due,setDue]=useState('');
 const [linkMode,setLinkMode]=useState<'none'|'file'|'set'|'name'>('none'),[linkValue,setLinkValue]=useState(''),[assignmentName,setAssignmentName]=useState('');
 const [menuId,setMenuId]=useState(''),[manualValues,setManualValues]=useState<Record<string,string>>({});

 const load=async()=>{
  if(!user?.id){setLoading(false);setError('Sign in to use Goals.');return;}
  setLoading(true);setError('');setErrorDetail('');
  try{
   const requests=await Promise.all([
    authenticatedFetch(URL+'/rest/v1/goals?select=*&user_id=eq.'+encodeURIComponent(user.id)+'&order=created_at.desc',{headers:{apikey:KEY}}),
    authenticatedFetch(URL+'/rest/v1/study_activity?select=id,kind,ref_id,day,count&user_id=eq.'+encodeURIComponent(user.id),{headers:{apikey:KEY}}),
    authenticatedFetch(URL+'/rest/v1/goal_checkins?select=id,user_id,goal_id,day,created_at&user_id=eq.'+encodeURIComponent(user.id),{headers:{apikey:KEY}}),
    authenticatedFetch(URL+'/rest/v1/assistant_sessions?select=id,file_name,title,type,result,created_at&user_id=eq.'+encodeURIComponent(user.id)+'&order=created_at.desc',{headers:{apikey:KEY}}),
    authenticatedFetch(URL+'/rest/v1/files?select=id,name,created_at&owner_id=eq.'+encodeURIComponent(user.id)+'&order=created_at.desc&limit=500',{headers:{apikey:KEY}})
   ]);
   const results=await Promise.all(requests.map(readJson));
   const failed=requests.findIndex(x=>!x.ok);
   if(failed>=0){const f=results[failed].body||{};throw Object.assign(new Error(f.message||f.details||'Could not load goals.'),{status:requests[failed].status,body:results[failed].raw,supabaseError:f});}
   setGoals(Array.isArray(results[0].body)?results[0].body:[]);
   setActivity(Array.isArray(results[1].body)?results[1].body:[]);
   setCheckins(Array.isArray(results[2].body)?results[2].body:[]);
   setSessions(Array.isArray(results[3].body)?results[3].body:[]);
   setFiles(Array.isArray(results[4].body)?results[4].body:[]);
   const kitRows:any[]=await loadKits().catch(()=>[]);
   const kitOptions:SetOption[]=(Array.isArray(kitRows)?kitRows:[]).filter(k=>k?.id&&Array.isArray(k.flashcards)).map(k=>({id:String(k.id),title:String(k.title||k.name||'Flashcard set'),total:k.flashcards.length,kind:'kit',matchKey:String(k.id)}));
   const creationOptions:SetOption[]=[];
   for(const s of (Array.isArray(results[2].body)?results[2].body:[]) as Session[]){
    const creations=Array.isArray(s.result?.creations)?s.result.creations:[];
    for(const c of creations){const data=c?.data||c?.content||c;const cards=Array.isArray(data?.flashcards)?data.flashcards:Array.isArray(c?.flashcards)?c.flashcards:[];if(cards.length){const kitId=String(data?.kitId||c.id||c.creationId||s.id);creationOptions.push({id:kitId,title:String(c.title||s.title||'Flashcard set'),total:cards.length,kind:'creation',sessionId:s.id,matchKey:kitId});}}
   }
   const all=[...kitOptions,...creationOptions];setSets(all.filter((x,i)=>all.findIndex(y=>y.id===x.id)===i));
  }catch(e){const f=e as any;console.error('[Flexus] Goals load failed',{status:f.status??null,responseBody:f.body??null,supabaseError:f.supabaseError??null,validationReason:f.message||'Unable to load Goals.'});setError('Could not load Goals.');setErrorDetail(String(f.message||'Check the Supabase table and policies.').slice(0,200));}
  finally{setLoading(false);}
 };
 useEffect(()=>{void load();},[user?.id]);

 const currentWeek=mondayDate(),today=dayKey(new Date());
 const weekDays=Array.from({length:7},(_,i)=>{const d=new Date(currentWeek);d.setDate(d.getDate()+i);return dayKey(d);});
 const activityDaySet=useMemo(()=>new Set(activity.map(a=>a.day)),[activity]);
 const habitDays=(goal:Goal)=>new Set([...activity.filter(a=>a.day>=dayKey(currentWeek)&&a.day<=today).map(a=>a.day),...checkins.filter(c=>c.goal_id===goal.id&&c.day>=dayKey(currentWeek)&&c.day<=today).map(c=>c.day)]).size;
 const habitWeeks=(goal:Goal)=>{let weeks=0;const anchor=mondayDate();const countWeek=(start:Date)=>{const end=new Date(start);end.setDate(end.getDate()+6);const startKey=dayKey(start),endKey=dayKey(end);return new Set([...activity.filter(a=>a.day>=startKey&&a.day<=endKey).map(a=>a.day),...checkins.filter(c=>c.goal_id===goal.id&&c.day>=startKey&&c.day<=endKey).map(c=>c.day)]).size;};if(countWeek(anchor)>=goal.target_value)weeks++;anchor.setDate(anchor.getDate()-7);while(countWeek(anchor)>=goal.target_value){weeks++;anchor.setDate(anchor.getDate()-7);}return weeks;};
 const toggleCheckin=async(goal:Goal,day:string)=>{if(day>today||activityDaySet.has(day))return;const existing=checkins.find(c=>c.goal_id===goal.id&&c.day===day);const snapshot=checkins;setError('');setErrorDetail('');if(existing)setCheckins(prev=>prev.filter(c=>c.id!==existing.id));else setCheckins(prev=>[...prev,{id:'optimistic:'+goal.id+':'+day,user_id:user!.id,goal_id:goal.id,day,created_at:new Date().toISOString()}]);try{const response=await authenticatedFetch(URL+'/rest/v1/goal_checkins'+(existing?'?goal_id=eq.'+encodeURIComponent(goal.id)+'&day=eq.'+encodeURIComponent(day):''),{method:existing?'DELETE':'POST',headers:{...headers(),Prefer:'return=representation'},...(existing?{}:{body:JSON.stringify({user_id:user!.id,goal_id:goal.id,day})})});if(!response.ok){const raw=await response.text();let detail:any={message:raw};try{detail=JSON.parse(raw);}catch{}throw Object.assign(new Error(detail.message||detail.details||'Could not save check-in.'),{status:response.status,raw,detail});}if(!existing){const rows=await response.json().catch(()=>[]);setCheckins(prev=>[...prev.filter(c=>c.id!=='optimistic:'+goal.id+':'+day),...(Array.isArray(rows)&&rows.length?rows:[])]);}}catch(err){const e=err as any;console.error('[Flexus] Habit check-in failed',{status:e.status??null,responseBody:e.raw??null,supabaseError:e.detail??null});setCheckins(snapshot);setError('Could not save that check-in.');setErrorDetail(String(e.message||'Please try again.').slice(0,180));}};
 const gradeRows=(goal:Goal)=>sessions.filter(s=>s.created_at>=goal.created_at&&Number.isFinite(Number(s.result?.gradeResult?.score))&&goal.link&&(
  goal.link.file_id?(String(s.result?.fileId||s.result?.file_id||'')===goal.link.file_id||(!s.result?.fileId&&!s.result?.file_id&&norm(String(s.result?.reportAssignmentName||s.file_name||''))===norm(goal.link.match_key||''))):
  norm(String(s.result?.reportAssignmentName||s.file_name||''))===norm(goal.link.match_key||'')
 )).map(s=>({score:Number(s.result.gradeResult.score),created_at:s.created_at})).sort((a,b)=>a.created_at.localeCompare(b.created_at));
 const reviewedFor=(goal:Goal)=>{if(!goal.link?.item_id)return 0;return new Set(activity.filter(a=>a.kind==='flashcards_reviewed'&&a.ref_id.startsWith(goal.link!.item_id+':')&&a.day>=goal.created_at.slice(0,10)).map(a=>a.ref_id)).size;};
 const setFor=(goal:Goal)=>sets.find(s=>s.id===goal.link?.item_id);
 const deletedLink=(goal:Goal)=>Boolean(goal.link&&(goal.link.kind==='set'&&!setFor(goal)||goal.link.kind==='file'&&goal.link.file_id&&!files.some(f=>f.id===goal.link!.file_id)&&!sessions.some(s=>String(s.result?.fileId||s.result?.file_id||'')===goal.link!.file_id)));
 const progress=(goal:Goal)=>goal.value_edited?Number(goal.confirmed_value||0):goal.type==='habit'?habitDays(goal):goal.type==='score'?(gradeRows(goal).at(-1)?.score||0):goal.type==='set'?reviewedFor(goal):Number(goal.confirmed_value||0);
 const statusFor=(goal:Goal)=>goal.status==='paused'?'Paused':goal.status==='archived'?'Archived':goal.status==='done'?'Done':goal.type==='habit'?(habitDays(goal)+(7-((new Date().getDay()+6)%7))>=goal.target_value?'On track':'Behind'):'Active';

 const createNew=()=>{setEditing(null);setStep(1);setTitle('');setType('habit');setTarget('4');setDue('');setLinkMode('none');setLinkValue('');setAssignmentName('');setFormOpen(true);};
 const chooseType=(v:GoalType)=>{setType(v);setStep(2);setTarget(v==='habit'?'4':v==='score'?'90':v==='set'?'20':'1');setDue('');setLinkMode('none');setLinkValue('');setAssignmentName('');};
 const openEdit=(g:Goal)=>{setEditing(g);setStep(2);setTitle(g.title);setType(g.type);setTarget(String(g.target_value));setDue(g.due_date||'');setLinkMode(g.link?.kind==='set'?'set':g.link?.kind==='file'?'file':'none');setLinkValue(g.link?.item_id||g.link?.file_id||'');setAssignmentName(g.link?.match_key||'');setFormOpen(true);setMenuId('');};
 const makeLink=():GoalLink|null=>{if(type==='set'&&linkMode==='set'&&linkValue){const item=sets.find(x=>x.id===linkValue);return {kind:'set',item_id:linkValue,session_id:item?.sessionId||null,match_key:item?.matchKey||linkValue};}if(type==='score'){if(linkMode==='file'&&linkValue){const f=files.find(x=>x.id===linkValue);return {kind:'file',file_id:linkValue,match_key:f?.name||assignmentName||''};}if(linkMode==='name'&&assignmentName.trim())return {kind:'grade',match_key:assignmentName.trim()};}return null;};
 const saveGoal=async(e:FormEvent)=>{
  e.preventDefault();setError('');setErrorDetail('');
  if(!user?.id||!title.trim())return;
  const n=Number(target);if(!Number.isFinite(n)||n<=0||(type==='habit'&&n>7)||(type==='score'&&n>100)){setError('Could not save this goal.');setErrorDetail(type==='habit'?'Days per week must be between 1 and 7.':type==='score'?'Score target must be between 1 and 100.':'Target must be greater than zero.');return;}
  if(type==='task'&&!due){setError('Could not save this goal.');setErrorDetail('Choose a due date for this task.');return;}
  const link=makeLink();if(type==='set'&&!link){setError('Choose a flashcard set to continue.');return;}
  const body={user_id:user.id,title:title.trim(),type,target_value:n,due_date:type==='habit'?null:(due||null),status:editing?.status||'active',link,confirmed_value:editing?.confirmed_value??0,value_edited:editing?.value_edited??false};
  try{
   const response=await authenticatedFetch(URL+'/rest/v1/goals'+(editing?'?id=eq.'+encodeURIComponent(editing.id):''),{method:editing?'PATCH':'POST',headers:{...headers(),Prefer:'return=representation'},body:JSON.stringify(body)});
   if(!response.ok){const raw=await response.text();let data:any={message:raw};try{data=JSON.parse(raw);}catch{}console.error('[Flexus] Goal save failed',{status:response.status,responseBody:raw,supabaseError:data,validationReason:data.message||'Supabase rejected the goal.'});setError('Could not save this goal.');setErrorDetail(String(data.message||data.code||'Supabase rejected the request.').slice(0,200));return;}
   setFormOpen(false);setEditing(null);await load();
  }catch(err){console.error('[Flexus] Goal save failed',{status:null,responseBody:null,supabaseError:null,validationReason:String(err)});setError('Could not save this goal.');setErrorDetail(String(err).slice(0,200));}
 };
 const update=async(g:Goal,patch:Partial<Goal>)=>{const r=await authenticatedFetch(URL+'/rest/v1/goals?id=eq.'+encodeURIComponent(g.id),{method:'PATCH',headers:headers(),body:JSON.stringify(patch)});if(!r.ok){const raw=await r.text();console.error('[Flexus] Goal update failed',{status:r.status,responseBody:raw});setError('Could not update this goal.');setErrorDetail(raw.slice(0,180));return;}await load();};
 const remove=async(g:Goal)=>{if(!window.confirm('Delete this goal?'))return;const r=await authenticatedFetch(URL+'/rest/v1/goals?id=eq.'+encodeURIComponent(g.id),{method:'DELETE',headers:headers()});if(!r.ok){const raw=await r.text();console.error('[Flexus] Goal delete failed',{status:r.status,responseBody:raw});setError('Could not delete this goal.');setErrorDetail(raw.slice(0,180));return;}await load();};
 const switchManual=(g:Goal)=>void update(g,{link:{kind:'manual'},confirmed_value:progress(g),value_edited:true});
 const relink=(g:Goal)=>openEdit(g);
 const markDone=(g:Goal)=>void update(g,{status:'done',completed_at:new Date().toISOString()});
 const planHref=(g:Goal)=>'/assistant?tab=create&prompt='+encodeURIComponent('Help me make a plan for this goal: '+g.title+'. Type: '+g.type+'. Target: '+g.target_value+'. Current progress: '+progress(g)+'. Due: '+(g.due_date||'none')+'.');

 const gradeOptions=useMemo(()=>{const map=new Map<string,{id:string;label:string}>();sessions.forEach(s=>{const name=String(s.result?.reportAssignmentName||s.file_name||'').trim();if(name){const fileId=String(s.result?.fileId||s.result?.file_id||'');map.set(norm(name),{id:fileId?'file:'+fileId:'name:'+name,label:name});}});return Array.from(map.values());},[sessions]);
 const stepOne=[{type:'habit' as const,name:'Habit',desc:'Build a consistent study routine each week.'},{type:'score' as const,name:'Score',desc:'Reach a target percentage on an assignment.'},{type:'set' as const,name:'Study set',desc:'Review cards in one of your saved flashcard sets.'},{type:'task' as const,name:'Task',desc:'Finish a specific task by a due date.'}];
 return <div className="mx-auto w-full max-w-6xl px-5 py-8 sm:px-8">
  <div className="mb-7 flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs uppercase tracking-[.18em] text-muted-foreground">Workspace</p><h1 className="mt-2 text-3xl font-semibold tracking-tight">Goals</h1><p className="mt-2 text-sm text-muted-foreground">Track study habits, scores, flashcard sets, and tasks.</p></div><button onClick={createNew} className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">New goal</button></div>
  {error&&<div role="alert" className="mb-5 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm">{error}<p className="mt-1 text-xs text-muted-foreground">{errorDetail}</p><button className="mt-2 underline" onClick={()=>{setError('');setErrorDetail('');}}>Dismiss</button></div>}
  {formOpen&&<section className="mb-6 rounded-xl border border-border bg-card p-5">
   {step===1?<><div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold">Choose a goal type</h2><button onClick={()=>setFormOpen(false)} className="text-sm text-muted-foreground">Cancel</button></div><div className="grid gap-3 sm:grid-cols-2">{stepOne.map(item=><button key={item.type} onClick={()=>chooseType(item.type)} className="rounded-xl border border-border bg-background p-5 text-left transition hover:border-primary hover:bg-secondary"><span className="block text-lg font-semibold">{item.name}</span><span className="mt-2 block text-sm text-muted-foreground">{item.desc}</span></button>)}</div></>:<form onSubmit={saveGoal} className="grid gap-4 sm:grid-cols-2"><div className="sm:col-span-2 flex items-center justify-between"><div><button type="button" onClick={()=>setStep(1)} className="text-xs text-primary">Back</button><h2 className="mt-1 text-lg font-semibold">{editing?'Edit':'New'} {type==='set'?'study set':type} goal</h2></div><button type="button" onClick={()=>setFormOpen(false)} className="text-sm text-muted-foreground">Cancel</button></div>
    <label className="grid gap-1.5 text-sm sm:col-span-2">Title<input required value={title} onChange={e=>setTitle(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2"/></label>
    {type!=='task'&&<label className="grid gap-1.5 text-sm">Target {type==='habit'?'(days per week)':type==='score'?'(percent)':'(cards reviewed)'}<input required type="number" min="1" max={type==='habit'?7:type==='score'?100:undefined} value={target} onChange={e=>setTarget(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2"/></label>}
    {type==='task'&&<label className="grid gap-1.5 text-sm">Due date<input required type="date" value={due} onChange={e=>setDue(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2"/></label>}
    {type==='score'&&<div className="grid gap-2 text-sm sm:col-span-2"><span className="font-medium">Link an assignment (optional)</span><select value={linkMode==='file'?'file:'+linkValue:linkMode==='name'?'name:'+assignmentName:'none'} onChange={e=>{const v=e.target.value;if(v==='none'){setLinkMode('none');setLinkValue('');setAssignmentName('');}else if(v.startsWith('file:')){setLinkMode('file');setLinkValue(v.slice(5));setAssignmentName(gradeOptions.find(g=>g.id===v)?.label||files.find(f=>f.id===v.slice(5))?.name||'');}else{setLinkMode('name');setAssignmentName(v.slice(5));}}} className="rounded-lg border border-border bg-background px-3 py-2"><option value="none">No assignment — track manually</option>{files.map(f=><option key={f.id} value={'file:'+f.id}>File: {f.name}</option>)}{gradeOptions.map(g=><option key={g.id} value={g.id}>Graded: {g.label}</option>)}</select><label className="text-xs text-muted-foreground">Or type an assignment name<input value={assignmentName} onChange={e=>{setAssignmentName(e.target.value);setLinkMode(e.target.value.trim()?'name':'none');}} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"/></label></div>}
    {type==='set'&&<div className="grid gap-2 text-sm sm:col-span-2"><label>Flashcard set<select required value={linkValue} onChange={e=>{setLinkMode(e.target.value?'set':'none');setLinkValue(e.target.value);}} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"><option value="">Choose a set</option>{sets.map(s=><option key={s.kind+':'+s.id} value={s.id}>{s.title} ({s.total} cards)</option>)}</select></label>{sets.length===0&&<div className="rounded-lg border border-border p-3"><p className="text-sm text-muted-foreground">Create flashcards first</p><Link href="/assistant?tab=create" className="mt-2 inline-block text-sm text-primary underline">Open Create tab</Link></div>}</div>}
    {type==='score'&&<p className="text-xs text-muted-foreground sm:col-span-2">Only grades saved after this goal is created count toward progress.</p>}
    <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" onClick={()=>setFormOpen(false)} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button><button type="submit" className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">{editing?'Save changes':'Create goal'}</button></div>
   </form>}
  </section>}
  {loading?<div className="h-40 animate-pulse rounded-xl border border-border bg-card"/>:goals.filter(g=>g.status!=='archived').length===0?<div className="rounded-xl border border-dashed border-border px-6 py-16 text-center"><h2 className="text-lg font-medium">No goals yet. Create your first goal</h2><button onClick={createNew} className="mt-4 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">New goal</button></div>:<div className="grid gap-4 md:grid-cols-2">{goals.filter(g=>g.status!=='archived').map(g=>{
   const p=progress(g),grade=gradeRows(g),best=grade.length?Math.max(...grade.map(x=>x.score)):null,last=grade.length?grade[grade.length-1].score:null,deleted=deletedLink(g),done=g.status==='done';
   const tag=g.type==='habit'?'Auto + check-in':g.link?.kind==='manual'?'Manual':g.value_edited?'Edited':g.link?'Auto':'Manual';
   const habitStatus=statusFor(g);
   return <article key={g.id} className="rounded-xl border border-border bg-card p-5">
    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="font-semibold">{g.title}</h2><p className="mt-1 text-xs text-muted-foreground">{g.type==='set'?'Study set':g.type[0].toUpperCase()+g.type.slice(1)}{g.due_date?' · Due '+dateLabel(g.due_date):''}</p></div><div className="relative"><button aria-label="Goal menu" onClick={()=>setMenuId(menuId===g.id?'':g.id)} className="rounded-md border border-border px-2 py-1 text-sm">More</button>{menuId===g.id&&<div className="absolute right-0 z-10 mt-1 w-36 rounded-lg border border-border bg-popover p-1 shadow-lg">{g.type==='habit'?<><button onClick={()=>{void update(g,{status:g.status==='paused'?'active':'paused'});setMenuId('');}} className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent">{g.status==='paused'?'Resume':'Pause'}</button><button onClick={()=>void update(g,{status:'archived'})} className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent">Archive</button></>:<><button onClick={()=>openEdit(g)} className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent">Edit</button><button onClick={()=>void update(g,{status:g.status==='paused'?'active':'paused'})} className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent">{g.status==='paused'?'Resume':'Pause'}</button><button onClick={()=>void update(g,{status:'archived'})} className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent">Archive</button></>}<button onClick={()=>void remove(g)} className="block w-full rounded px-3 py-2 text-left text-sm text-destructive hover:bg-accent">Delete</button></div>}</div></div>
    <div className="mt-4 flex items-center justify-between gap-3"><span className="text-xs text-muted-foreground">{tag}</span><span className="text-xs font-medium">{g.type==='habit'?habitStatus:statusFor(g)}</span></div>
    {g.type === 'habit' ? (
      <div className="mt-3">
        <div className="grid grid-cols-7 gap-1.5">
          {weekDays.map((day, index) => {
            const automatic = activityDaySet.has(day);
            const manual = checkins.some(checkin => checkin.goal_id === g.id && checkin.day === day);
            const future = day > today;
            const weekday = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][index];
            const label = automatic
              ? 'Counted from your activity'
              : manual
                ? 'Uncheck ' + weekday + ' studied'
                : 'Mark ' + weekday + ' as studied';
            return (
              <div key={day} className="text-center">
                <button
                  type="button"
                  disabled={future || automatic}
                  aria-label={label}
                  title={automatic ? 'Counted from your activity' : undefined}
                  onClick={() => void toggleCheckin(g, day)}
                  className={'relative mx-auto flex h-7 w-7 items-center justify-center rounded-full border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ' + (future ? 'cursor-not-allowed border-border/50 bg-secondary/40 opacity-35' : automatic ? 'cursor-default border-primary bg-primary/80' : manual ? 'border-primary bg-primary' : 'border-border bg-secondary hover:border-primary hover:bg-primary/15')}
                >
                  <span className="sr-only">{weekday}</span>
                  {automatic ? <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-primary-foreground" /> : null}
                </button>
                <span className="mt-1 block text-[10px] text-muted-foreground">{['M', 'T', 'W', 'T', 'F', 'S', 'S'][index]}</span>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{habitDays(g)} of {g.target_value} days this week · {habitWeeks(g)} consecutive weeks met</p>
        <p className="mt-1 text-xs text-muted-foreground">Counts days you graded, created, reviewed flashcards, or checked in yourself</p>
      </div>
    ) : null}
    {g.type === 'score' ? (
      <div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          <span>Last score: {last === null ? 'Waiting for first grade' : last + '%'}</span>
          <span>Best score: {best === null ? '—' : best + '%'}</span>
        </div>
        <div className="mt-3 text-sm tabular-nums">{p}% / {g.target_value}%</div>
        <progress className="flexus-progress mt-2" value={Math.min(100, p / g.target_value * 100)} max={100} />
        <button onClick={() => openEdit(g)} className="mt-3 text-xs text-primary underline">Link a grade report</button>
      </div>
    ) : null}
    {g.type === 'set' ? (
      <div>
        <div className="mt-3 flex items-center gap-2 text-sm">
          <button className="text-lg font-semibold underline decoration-dotted" onClick={() => {
            const value = window.prompt('Correct the number of cards reviewed', String(p));
            if (value !== null && Number.isFinite(Number(value)) && Number(value) >= 0) {
              void update(g, { confirmed_value: Number(value), value_edited: true });
            }
          }}>{p}</button>
          <span className="text-muted-foreground">reviewed / {setFor(g)?.total ?? '—'} cards</span>
        </div>
        <progress className="flexus-progress mt-2" value={Math.min(100, p / Math.max(1, setFor(g)?.total || g.target_value) * 100)} max={100} />
      </div>
    ) : null}
    {deleted&&<div className="mt-3 rounded-lg border border-amber-500/30 p-3 text-xs"><p>The linked item was deleted</p><div className="mt-2 flex gap-3"><button onClick={()=>relink(g)} className="text-primary underline">Relink</button><button onClick={()=>switchManual(g)} className="underline">Switch to manual</button></div></div>}
    {g.type==='task'&&<label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={done} onChange={e=>e.target.checked?markDone(g):void update(g,{status:'active',completed_at:null})}/> Mark done</label>}
    {g.type!=='habit'&&g.type!=='task'&&!done&&p>=g.target_value&&<button onClick={()=>markDone(g)} className="mt-4 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground">Mark done</button>}
    <div className="mt-4 flex flex-wrap items-center gap-3"><Link href={planHref(g)} className="rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-secondary">Make a plan</Link>{g.status==='paused'&&<span className="text-xs text-muted-foreground">Paused</span>}{done&&<span className="text-xs text-muted-foreground">Done</span>}</div>
   </article>;
  })}</div>}
 </div>;
}
