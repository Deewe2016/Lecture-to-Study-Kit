import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { authenticatedFetch, getStoredUser } from '@/lib/auth';

const ACTIVITY_URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\\/$/, '') + '/rest/v1/study_activity';
const ACTIVITY_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
function logFlashcardReview(deckId: string, cardId: string) {
  const user = getStoredUser();
  if (!user?.id || !deckId) return;
  const now = new Date();
  const day = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  void authenticatedFetch(ACTIVITY_URL + '?on_conflict=user_id,kind,ref_id,day', {
    method: 'POST',
    headers: { apikey: ACTIVITY_KEY, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: user.id, kind: 'flashcards_reviewed', ref_id: deckId + ':' + cardId, count: 1, day }),
  }).catch(error => console.error('[Flexus] Could not log flashcard review:', error));
}

export type FlashcardItem = { id?: string; front: string; back: string; hint?: string | null; chapterId?: string };
export type QuizQuestion = { id?: string; prompt: string; options: string[]; answer: number; explanation: string; difficulty?: string };
export type PlanDay = { day: number; label?: string; focus: string; tasks: string[]; minutes?: number };

export function FlashcardViewer({ cards, reviewedIds = [], onMarkReviewed, chapterNames = {}, activityRef = '' }: {
  cards: FlashcardItem[]; reviewedIds?: string[]; onMarkReviewed?: (id: string) => void; chapterNames?: Record<string, string>; activityRef?: string;
}) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  useEffect(() => { setIndex(0); setFlipped(false); }, [cards]);
  if (!cards.length) return <p className="text-sm text-muted-foreground">No flashcards are available.</p>;
  const card = cards[Math.min(index, cards.length - 1)];
  const cardId = String(card.id || index);
  const reviewed = reviewedIds.includes(cardId);
  const move = (delta: number) => { setIndex(current => (current + delta + cards.length) % cards.length); setFlipped(false); };
  return <div className="mx-auto max-w-3xl">
    <div className="flex items-end justify-between"><div><p className="font-mono text-[10px] uppercase tracking-[.2em] text-primary">Flashcards</p><h2 className="mt-3 font-serif text-3xl tracking-[-.03em]">One card at a time.</h2></div><span className="font-mono text-xs text-muted-foreground">{index + 1} / {cards.length}</span></div>
    <div className="flashcard-scene mt-8">
      <div className={flipped ? "flashcard-inner is-flipped" : "flashcard-inner"}>
        <button type="button" onClick={() => { setFlipped(true); if (activityRef) logFlashcardReview(activityRef, cardId); }} className="flashcard-face paper-surface flex flex-col justify-between rounded-2xl p-7 text-left shadow-lg sm:p-12">
          <span className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-[.18em]"><span>Question</span><span>{reviewed ? 'Reviewed' : 'In progress'}</span></span>
          <span className="flex min-h-[205px] flex-col justify-center"><span className="font-serif text-3xl leading-snug tracking-[-.03em] sm:text-4xl">{card.front}</span>{card.hint && <span className="mt-5 text-xs italic opacity-70">Hint: {card.hint}</span>}</span>
          <span className="flex items-center justify-between border-t border-slate-900/10 pt-5 text-xs"><span className="font-semibold">Click to flip</span><span>{chapterNames[card.chapterId || ''] || ''}</span></span>
        </button>
        <button type="button" onClick={() => { setFlipped(false); }} className="flashcard-face flashcard-back flex flex-col justify-between rounded-2xl p-7 text-left shadow-lg sm:p-12">
          <span className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-[.18em]"><span>Answer</span><span>{reviewed ? 'Reviewed' : 'In progress'}</span></span>
          <span className="flex min-h-[205px] flex-col justify-center"><span className="font-serif text-3xl leading-snug tracking-[-.03em] sm:text-4xl">{card.back}</span></span>
          <span className="flex items-center justify-between border-t border-slate-900/10 pt-5 text-xs"><span className="font-semibold">Click to flip back</span><span>{chapterNames[card.chapterId || ''] || ''}</span></span>
        </button>
      </div>
    </div>
    <div className="mt-5 flex items-center justify-center gap-3"><button type="button" onClick={() => move(-1)} className="flex h-10 w-10 items-center justify-center rounded-full border border-border hover:bg-secondary" aria-label="Previous card"><ChevronLeft size={17}/></button>{onMarkReviewed && <button type="button" onClick={() => onMarkReviewed(cardId)} className={reviewed ? 'h-10 rounded-lg border border-border bg-secondary px-5 text-xs font-semibold' : 'h-10 rounded-lg bg-primary px-5 text-xs font-semibold text-primary-foreground'}>{reviewed ? 'Reviewed' : 'Mark as reviewed'}</button>}<button type="button" onClick={() => move(1)} className="flex h-10 w-10 items-center justify-center rounded-full border border-border hover:bg-secondary" aria-label="Next card"><ChevronRight size={17}/></button></div>
  </div>;
}

export function QuizViewer({ questions, answers = {}, onAnswer }: { questions: QuizQuestion[]; answers?: Record<string, number>; onAnswer?: (id: string, index: number) => void }) {
  const [index, setIndex] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => { setIndex(0); setSubmitted(false); }, [questions]);
  if (!questions.length) return <p className="text-sm text-muted-foreground">No quiz questions are available.</p>;
  const question = questions[Math.min(index, questions.length - 1)];
  const id = String(question.id || index);
  const selected = answers[id];
  const score = questions.filter((item, i) => answers[String(item.id || i)] === item.answer).length;
  const choose = (option: number) => { if (!submitted) onAnswer?.(id, option); };
  const move = (delta: number) => { setIndex(current => (current + delta + questions.length) % questions.length); setSubmitted(false); };
  return <div className="mx-auto max-w-3xl"><div className="flex items-end justify-between"><div><p className="font-mono text-[10px] uppercase tracking-[.2em] text-primary">Practice quiz</p><h2 className="mt-3 font-serif text-3xl tracking-[-.03em]">Check your understanding.</h2></div><span className="rounded-full border border-border px-3 py-1.5 font-mono text-[10px] text-muted-foreground">Score {score}/{questions.length}</span></div>
    <section className="mt-8 rounded-2xl border border-border bg-card p-6 sm:p-9"><div className="flex items-center justify-between"><span className="font-mono text-xs text-primary">Question {index + 1} of {questions.length}</span><span className="text-[10px] uppercase tracking-[.14em] text-muted-foreground">{question.difficulty || 'Practice'}</span></div><h3 className="mt-8 font-serif text-2xl leading-snug sm:text-3xl">{question.prompt}</h3><div className="mt-8 space-y-2.5">{question.options.map((option, i) => <button key={i} type="button" onClick={() => choose(i)} className={selected === i ? 'flex w-full items-center gap-3 rounded-lg border border-primary bg-primary/10 p-3.5 text-left text-sm' : 'flex w-full items-center gap-3 rounded-lg border border-border p-3.5 text-left text-sm hover:bg-secondary'}><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-muted-foreground/40 font-mono text-[10px]">{String.fromCharCode(65+i)}</span>{option}</button>)}</div>{submitted && <div className="mt-6 rounded-lg border border-primary/20 bg-primary/[.06] p-4 text-sm leading-6 text-muted-foreground"><strong className="text-foreground">Why:</strong> {question.explanation}</div>}<div className="mt-7 flex justify-between border-t border-border pt-5"><button type="button" onClick={() => move(-1)} className="text-xs text-muted-foreground hover:text-foreground">Previous</button>{submitted ? <button type="button" onClick={() => move(1)} className="rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground">Next question</button> : <button type="button" disabled={selected === undefined} onClick={() => setSubmitted(true)} className="rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground disabled:opacity-40">Check answer</button>}</div></section></div>;
}

export function StudyPlanViewer({ days, completedTasks = [], onToggleTask }: { days: PlanDay[]; completedTasks?: string[]; onToggleTask?: (task: string) => void }) {
  if (!days.length) return <p className="text-sm text-muted-foreground">No study-plan days are available.</p>;
  const tasks = days.flatMap(day => day.tasks || []);
  const done = tasks.filter(task => completedTasks.includes(task)).length;
  return <div className="mx-auto max-w-4xl"><div className="flex items-end justify-between"><div><p className="font-mono text-[10px] uppercase tracking-[.2em] text-primary">Study plan</p><h2 className="mt-3 font-serif text-3xl tracking-[-.03em]">A clear path forward.</h2></div><span className="font-mono text-xs text-muted-foreground">{done}/{tasks.length} tasks</span></div><div className="mt-8 space-y-3">{days.map(day => <section key={day.day} className={day.day === 1 ? 'rounded-xl border border-primary/40 bg-primary/[.05] p-5' : 'rounded-xl border border-border bg-card p-5'}><div className="flex flex-col gap-4 sm:flex-row sm:items-start"><div className="sm:w-44"><span className="font-mono text-xs text-primary">DAY {day.day}</span><h3 className="mt-1 font-semibold">{day.label || 'Study session'}</h3><p className="mt-1 text-xs text-muted-foreground">{day.minutes || 20} min</p></div><div className="min-w-0 flex-1"><p className="font-semibold">{day.focus}</p><div className="mt-3 space-y-2">{(day.tasks || []).map((task, i) => <label key={i} className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" checked={completedTasks.includes(task)} onChange={() => onToggleTask?.(task)} disabled={!onToggleTask} className="mt-1 accent-primary"/><span className={completedTasks.includes(task) ? 'text-muted-foreground line-through' : ''}>{task}</span></label>)}</div></div></div></section>)}</div></div>;
}
