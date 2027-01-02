import test from "node:test"
import assert from "node:assert/strict"
import {day,daysUntil,validQuestion,finish,secondsLeft,retry,trialSeries} from "../src/lib/practice.ts"
import {track} from "../src/lib/goal-tracking.ts"
const date=new Date(2026,11,31,23,50)
const q={prompt:"Question",options:["A","B","C","D"],answer:0,explanation:"Because A"}
test("Local review date crosses year boundaries",()=>{
 assert.equal(day(date,1),"2027-01-01")
 assert.equal(daysUntil("2027-01-01",date),1)
})
test("Countdown uses an absolute deadline and stops at zero",()=>{
 assert.equal(secondsLeft(10001,2000),9)
 assert.equal(secondsLeft(10001,12000),0)
})
test("Reject ambiguous or incomplete generated questions",()=>{
 assert.ok(validQuestion(q))
 assert.ok(!validQuestion({...q,answer:4}))
 assert.ok(!validQuestion({...q,options:["A","A","B","C"]}))
})
test("Correct, incorrect and skipped answers are graded after reload",()=>{
 const answers=[];answers[0]=0;answers[2]=1
 const {attempt,missed}=finish("Science",[q,q,q],JSON.parse(JSON.stringify(answers)),date)
 assert.equal(attempt.correct,1)
 assert.equal(missed.length,2)
 assert.ok(missed[0].note.includes("Skipped"))
 assert.equal(missed[1].answer,"A")
 assert.equal(missed[1].due,"2027-01-01")
 assert.equal(retry(missed[1],true,date).due,"2027-01-03")
 assert.equal(retry({...missed[1],level:3},false,date).level,0)
})
test("Separate trial series by project, unit and direction",()=>{
 const t={topic:"Flight",unit:"s",lower:false}
 assert.deepEqual(trialSeries([t,{...t,unit:"min"},{...t,topic:"Race"},{...t,lower:true}],t),[t])
})
test("Lower measurements count only after recording a result",()=>{
 const goal={type:"score",target_value:100,created_at:date.toISOString(),link:{kind:"manual",metric:{unit:"seconds",lower:true,target:150.5}}}
 const run=g=>track(g,[],day(date),new Set(),[],[],[])
 assert.equal(run(goal).met,false)
 assert.equal(run({...goal,value_edited:true,confirmed_value:149}).met,true)
 assert.equal(run({...goal,value_edited:true,confirmed_value:151}).met,false)
})
