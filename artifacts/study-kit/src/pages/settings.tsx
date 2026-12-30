import { FormEvent, useState } from 'react';
import { Link } from 'wouter';
import { ArrowLeft, Save } from 'lucide-react';
import { getStoredUser, updateProfile } from '@/lib/auth';

const grades = [
  'Kindergarten',
  '1st grade',
  '2nd grade',
  '3rd grade',
  '4th grade',
  '5th grade',
  '6th grade',
  '7th grade',
  '8th grade',
  '9th grade',
  '10th grade',
  '11th grade',
  '12th grade',
  'College',
  'Other',
];

export default function SettingsPage() {
  const user = getStoredUser();
  const [age, setAge] = useState(user?.age ? String(user.age) : '');
  const [grade, setGrade] = useState(user?.grade || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setNotice('');
    const parsedAge = Number(age);
    if (!Number.isInteger(parsedAge) || parsedAge < 3 || parsedAge > 100) {
      setError('Enter a valid age between 3 and 100.');
      return;
    }
    if (!grades.includes(grade)) {
      setError('Please select your school grade.');
      return;
    }

    setBusy(true);
    try {
      await updateProfile(parsedAge, grade);
      setNotice('Your profile settings have been saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your profile settings.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="workspace-main mx-auto w-full max-w-3xl space-y-6 px-5 py-8 md:px-8">
      <header>
        <Link href="/dashboard" className="focus-ring inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft size={16} /> Back to Dashboard
        </Link>
        <p className="mt-6 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Account</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Update your age and school grade so AI Assistant can personalize rubrics, grading, and study support.</p>
      </header>

      <section className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <h2 className="text-base font-semibold">Student profile</h2>
        <form onSubmit={save} className="mt-5 max-w-xl space-y-5">
          <label className="block text-sm font-medium">
            Age
            <input
              type="number"
              min="3"
              max="100"
              step="1"
              required
              value={age}
              onChange={event => setAge(event.target.value)}
              placeholder="Enter your age"
              className="focus-ring mt-2 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none"
            />
          </label>
          <label className="block text-sm font-medium">
            School grade
            <select
              required
              value={grade}
              onChange={event => setGrade(event.target.value)}
              className="focus-ring mt-2 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none"
            >
              <option value="">Select grade</option>
              {grades.map(option => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>

          {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="rounded-lg border border-border bg-secondary/40 px-3 py-2 text-sm text-muted-foreground">{notice}</p>}

          <button
            type="submit"
            disabled={busy}
            className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Save size={16} /> {busy ? 'Saving…' : 'Save Changes'}
          </button>
        </form>
      </section>
    </main>
  );
}
