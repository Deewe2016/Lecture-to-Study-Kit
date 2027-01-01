import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { authenticatedFetch, getStoredUser } from '@/lib/auth';
import { loadKits } from '@/lib/kit-store';

const URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
type Goal = { id: string; user_id: string; title: string; type: 'score'|'habit'|'material'|'task'; target_value: number; unit_label: string|null; source_ref: string|null; confirmed_value: number; value_edited: boolean; due_date: string|null; completed_at: string|null; created_at: string };
type Activity = { id:string; kind:string; ref_id:string; day:string; count:number };
type Session = { id:string; file_name:string|null; result:any; created_at:string };
const headers = () => ({ apikey: KEY, 'Content-Type':'application/json' });
const localDay = () => { const d=new Date(); return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'); };
const monday = (date=new Date()) => { const d=new Date(date); d.setHours(0,0,0,0); d.setDate(d.getDate() - ((d.getDay()+6)%7)); return localDayFrom(d); };
const localDayFrom = (d:Date) => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const fmtDate = (value:string|null) => value ? new Date(value+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}) : 'No due date';

export default function GoalsPage() {
  const user=getStoredUser();
  const [goals,setGoals]=useState<Goal[]>([]);
  const [activity,setActivity]=useState<Activity[]>([]);
  const [sessions,setSessions]=useState<Session[]>([]);
  const [decks,setDecks]=useState<Array<{id:string;title:string;flashcards?:any[]}>>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [errorDetail,setErrorDetail]=useState('');
  const [formOpen,setFormOpen]=useState(false);
  const [editing,setEditing]=useState<Goal|null>(null);
  const [title,setTitle]=useState('');
  const [type,setType]=useState<Goal['type']>('score');
  const [target,setTarget]=useState('90');
  const [unit,setUnit]=useState('points');
  const [due,setDue]=useState('');
  const [source,setSource]=useState('');
  const [manualValues,setManualValues]=useState<Record<string,string>>({});
  const [menuId,setMenuId]=useState('');

  const load=async()=>{
    if(!user?.id){setError('Sign in to use Goals.');setLoading(false);return;}
    setLoading(true);setError('');
    try{
      const [g,a,s]=await Promise.all([
        authenticatedFetch(URL+'/rest/v1/goals?select=*&user_id=eq.'+encodeURIComponent(user.id)+'&order=created_at.desc',{headers:{apikey:KEY}}),
        authenticatedFetch(URL+'/rest/v1/study_activity?select=id,kind,ref_id,day,count&user_id=eq.'+encodeURIComponent(user.id),{headers:{apikey:KEY}}),
        authenticatedFetch(URL+'/rest/v1/assistant_sessions?select=id,file_name,result,created_at&user_id=eq.'+encodeURIComponent(user.id)+'&order=created_at.desc',{headers:{apikey:KEY}})
      ]);
      const [gr,ar,sr]=await Promise.all([g.json(),a.json(),s.json()]);
      if(!g.ok||!a.ok||!s.ok)throw new Error('Could not load your goals and progress.');
      setGoals(Array.isArray(gr)?gr:[]);setActivity(Array.isArray(ar)?ar:[]);setSessions(Array.isArray(sr)?sr:[]);
      try{const saved=await loadKits();setDecks(Array.isArray(saved)?saved.filter((x:any)=>x?.id&&Array.isArray(x.flashcards)):[]);}catch{setDecks([]);}
    }catch(e){setError(e instanceof Error?e.message:'Could not load Goals.');}
    finally{setLoading(false);}
  };
  useEffect(()=>{void load();},[user?.id]);

  const scoreFor=(goal:Goal)=>{
    const scores=sessions.filter(s=>String(s.result?.reportAssignmentName||s.file_name||'').toLowerCase()===String(goal.source_ref||'').toLowerCase()&&Number.isFinite(Number(s.result?.gradeResult?.score))).map(s=>Number(s.result.gradeResult.score));
    return scores.length?Math.max(...scores):0;
  };
  const suggestedFor=(goal:Goal)=>new Set(activity.filter(a=>a.kind==='flashcards_reviewed'&&a.ref_id.startsWith(String(goal.source_ref||'')+':')).map(a=>a.ref_id)).size;
  const valueFor=(goal:Goal)=>goal.value_edited?Number(goal.confirmed_value||0):goal.type==='score'?scoreFor(goal):goal.type==='habit'?new Set(activity.filter(a=>a.day>=monday()&&a.day<=localDay()).map(a=>a.day)).size:goal.type==='material'?Number(goal.confirmed_value||0):Number(goal.confirmed_value||0);
  const saveGoal=async(event:FormEvent)=>{
    event.preventDefault();
    setError('');
    setErrorDetail('');
    if(!user?.id||!title.trim())return;
    const numericTarget=Number(target);
    if(!Number.isFinite(numericTarget)||numericTarget<=0){
      setError('Could not save this goal.');
      setErrorDetail('Target must be a number greater than zero.');
      return;
    }
    const body={
      user_id:user.id,
      title:title.trim(),
      type,
      target_value:numericTarget,
      unit_label:unit.trim()||null,
      due_date:due.trim()?due.trim():null,
      source_ref:(type==='score'||type==='material')?(source.trim()||null):null,
      confirmed_value:Number(editing?.confirmed_value||0),
      value_edited:Boolean(editing?.value_edited||false)
    };
    try{
      const response=await authenticatedFetch(URL+'/rest/v1/goals'+(editing?'?id=eq.'+encodeURIComponent(editing.id):''),{
        method:editing?'PATCH':'POST',
        headers:{...headers(),Prefer:'return=representation'},
        body:JSON.stringify(body)
      });
      if(!response.ok){
        const raw=await response.text().catch(()=> '');
        let supabaseError:any={message:raw||response.statusText,code:'',details:'',hint:''};
        try{const parsed=JSON.parse(raw);supabaseError={message:parsed.message||parsed.msg||parsed.error||raw,code:parsed.code||'',details:parsed.details||'',hint:parsed.hint||''};}catch{}
        console.error('[Flexus] Goal save failed', {
          message:supabaseError.message,
          code:supabaseError.code,
          details:supabaseError.details,
          hint:supabaseError.hint,
          status:response.status
        });
        const shortDetail=[supabaseError.code,supabaseError.message].filter(Boolean).join(' · ').slice(0,220);
        setError('Could not save this goal.');
        setErrorDetail(shortDetail||'Supabase rejected the request.');
        return;
      }
      setError('');
      setErrorDetail('');
      setFormOpen(false);setEditing(null);setTitle('');setDue('');setSource('');await load();
    }catch(e){
      const failure=e instanceof Error?e.message:String(e);
      console.error('[Flexus] Goal save failed', {message:failure,code:'',details:'',hint:''});
      setError('Could not save this goal.');
      setErrorDetail(failure.slice(0,220));
    }
  };
  const openEdit=(goal:Goal)=>{setEditing(goal);setTitle(goal.title);setType(goal.type);setTarget(String(goal.target_value));setUnit(goal.unit_label||'');setDue(goal.due_date||'');setSource(goal.source_ref||'');setFormOpen(true);setMenuId('');};
  const update=async(goal:Goal,patch:Partial<Goal>)=>{
    const response=await authenticatedFetch(URL+'/rest/v1/goals?id=eq.'+goal.id,{method:'PATCH',headers:headers(),body:JSON.stringify(patch)});
    if(!response.ok){setError('Could not update this goal.');return;}await load();
  };
  const remove=async(goal:Goal)=>{if(!window.confirm('Delete this goal?'))return;const r=await authenticatedFetch(URL+'/rest/v1/goals?id=eq.'+goal.id,{method:'DELETE',headers:headers()});if(!r.ok){setError('Could not delete this goal.');return;}await load();};
  const createNew=()=>{setEditing(null);setTitle('');setType('score');setTarget('90');setUnit('points');setDue('');setSource('');setFormOpen(true);};
  const linkedOptions=type==='score'?sessions.map(s=>({value:String(s.result?.reportAssignmentName||s.file_name||''),label:String(s.result?.reportAssignmentName||s.file_name||'').trim()})).filter(x=>x.value):decks.map(d=>({value:d.id,label:d.title}));
  const planHref=(goal:Goal)=>'/assistant?tab=create&prompt='+encodeURIComponent('Study plan to reach: '+goal.title+'\nGoal type: '+goal.type+'\nTarget: '+goal.target_value+' '+(goal.unit_label||'')+'\nCurrent progress: '+valueFor(goal)+'\nDue date: '+(goal.due_date||'No due date')+'\nLinked item: '+(goal.source_ref||'None')+'\nCreate a practical plan that helps me reach this goal.');
  const statusFor=(goal:Goal,value:number)=>{if(goal.completed_at)return 'Done';if(goal.due_date){const start=new Date(goal.created_at).getTime(),end=new Date(goal.due_date+'T23:59:59').getTime(),now=Date.now();const elapsed=end<=start?1:Math.max(0,Math.min(1,(now-start)/(end-start)));if(value<goal.target_value*elapsed)return 'Behind';}return 'On track';};

  return <div className="mx-auto w-full max-w-6xl px-5 py-8 sm:px-8">
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs uppercase tracking-[.18em] text-muted-foreground">Workspace</p><h1 className="mt-2 text-3xl font-semibold tracking-tight">Goals</h1><p className="mt-2 text-sm text-muted-foreground">Set targets and track progress from your study activity.</p></div><button onClick={createNew} className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">New goal</button></div>
    {error&&<div role="alert" className="mb-5 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm">{error}{errorDetail&&<p className="mt-1 text-xs text-muted-foreground">{errorDetail}</p>}<button className="ml-3 underline" onClick={()=>{setError('');setErrorDetail('');}}>Dismiss</button></div>}
    {formOpen&&<form onSubmit={saveGoal} className="mb-6 grid gap-4 rounded-xl border border-border bg-card p-5 sm:grid-cols-2">
      <label className="grid gap-1.5 text-sm sm:col-span-2">Title<input required value={title} onChange={e=>setTitle(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2"/></label>
      <label className="grid gap-1.5 text-sm">Type<select value={type} onChange={e=>{const v=e.target.value as Goal['type'];setType(v);setUnit(v==='habit'?'days per week':v==='score'?'points':v==='material'?'cards':'tasks');setSource('');}} className="rounded-lg border border-border bg-background px-3 py-2"><option value="score">Score</option><option value="habit">Habit</option><option value="material">Material</option><option value="task">Task</option></select></label>
      <label className="grid gap-1.5 text-sm">Target<input required min="1" type="number" value={target} onChange={e=>setTarget(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2"/></label>
      <label className="grid gap-1.5 text-sm">Unit label<input value={unit} onChange={e=>setUnit(e.target.value)} placeholder="points, cards, days per week" className="rounded-lg border border-border bg-background px-3 py-2"/></label>
      <label className="grid gap-1.5 text-sm">Due date<input type="date" value={due} onChange={e=>setDue(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2"/></label>
      {(type==='score'||type==='material')&&<label className="grid gap-1.5 text-sm sm:col-span-2">Link a material (optional)<select value={source} onChange={e=>setSource(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2"><option value="">No materials yet — track manually</option>{linkedOptions.map((o,i)=><option key={o.value+i} value={o.value}>{o.label}</option>)}</select><span className="text-xs text-muted-foreground">{linkedOptions.length===0?'No materials yet. You can still create this goal and track it manually.':'Leave unlinked to track this goal manually.'}</span></label>}
      <div className="flex justify-end gap-2 sm:col-span-2"><button type="button" onClick={()=>setFormOpen(false)} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button><button type="submit" className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">{editing?'Save changes':'Create goal'}</button></div>
    </form>}
    {loading?<div className="grid gap-4 md:grid-cols-2">{[1,2,3].map(x=><div key={x} className="h-44 animate-pulse rounded-xl border border-border bg-card"/>)}</div>:goals.length===0?<div className="rounded-xl border border-dashed border-border px-6 py-16 text-center"><h2 className="text-lg font-medium">No goals yet. Create your first goal</h2><button onClick={createNew} className="mt-4 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">New goal</button></div>:<div className="grid gap-4 md:grid-cols-2">{goals.map(goal=>{
      const value=valueFor(goal),suggested=goal.type==='material'?suggestedFor(goal):0,status=statusFor(goal,value),pct=Math.min(100,Math.max(0,value/goal.target_value*100));
      return <article key={goal.id} className="rounded-xl border border-border bg-card p-5">
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="font-semibold">{goal.title}</h2><p className="mt-1 text-xs text-muted-foreground">{goal.due_date?'Due '+fmtDate(goal.due_date):'No due date'} · {goal.type}</p></div><div className="relative"><button aria-label="Goal menu" onClick={()=>setMenuId(menuId===goal.id?'':goal.id)} className="rounded-md border border-border px-2 py-1 text-sm">•••</button>{menuId===goal.id&&<div className="absolute right-0 z-10 mt-1 w-32 rounded-lg border border-border bg-popover p-1 shadow-lg"><button onClick={()=>openEdit(goal)} className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent">Edit</button><button onClick={()=>remove(goal)} className="block w-full rounded px-3 py-2 text-left text-sm text-destructive hover:bg-accent">Delete</button></div>}</div></div>
        <div className="mt-5 flex items-baseline justify-between"><button onClick={()=>{const v=window.prompt('Correct your progress value',String(value));if(v!==null&&v.trim()!==''&&Number.isFinite(Number(v))&&Number(v)>=0)void update(goal,{confirmed_value:Number(v),value_edited:true});}} className="text-xl font-semibold tabular-nums underline decoration-dotted underline-offset-4">{goal.type==='material'&&!goal.value_edited?Number(goal.confirmed_value||0):value} <span className="text-sm font-normal text-muted-foreground">/ {goal.target_value} {goal.unit_label||''}</span></button><span className={'text-xs font-medium '+(status==='Done'?'text-emerald-400':status==='Behind'?'text-amber-400':'text-muted-foreground')}>{status}</span></div>
        <progress className="flexus-progress mt-3" value={pct} max={100}/>
        <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground"><span>{goal.value_edited?'Edited':!goal.source_ref?'Manual':goal.type==='task'||goal.type==='material'?'Manual':'Auto'}</span>{goal.type==='material'&&<span>Suggested: {suggested} of {goal.target_value}</span>}</div>
        {goal.type==='material'&&<div className="mt-3 flex gap-2"><button onClick={()=>void update(goal,{confirmed_value:suggested,value_edited:false})} className="rounded-md border border-border px-3 py-1.5 text-xs">Confirm suggested</button><input aria-label="Confirmed material progress" type="number" min="0" value={manualValues[goal.id]??String(goal.confirmed_value)} onChange={e=>setManualValues(v=>({...v,[goal.id]:e.target.value}))} className="w-20 rounded-md border border-border bg-background px-2 text-xs"/><button onClick={()=>void update(goal,{confirmed_value:Number(manualValues[goal.id]??goal.confirmed_value),value_edited:true})} className="rounded-md border border-border px-3 py-1.5 text-xs">Save</button></div>}
        {goal.type==='task'&&<label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={value>=goal.target_value} onChange={e=>void update(goal,{confirmed_value:e.target.checked?goal.target_value:0,value_edited:false})}/> Task progress complete</label>}
        <div className="mt-5 flex flex-wrap gap-2"><button disabled={Boolean(goal.completed_at)||value<goal.target_value} onClick={()=>void update(goal,{completed_at:new Date().toISOString()})} className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-40">{goal.completed_at?'Completed':'Mark as done'}</button><Link href={planHref(goal)} className="rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-secondary">Make a plan</Link></div>
      </article>;
    })}</div>}
  </div>;
}
