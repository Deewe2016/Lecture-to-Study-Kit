import { FormEvent, useState } from 'react';
import { LogIn, UserPlus } from 'lucide-react';
import { requestPasswordReset, updatePassword, signIn, signUp, type AuthUser } from '@/lib/auth';

export default function AuthPage({ onAuthenticated }: { onAuthenticated: (user: AuthUser) => void }) {
  const recoveryToken = new URLSearchParams(window.location.hash.slice(1)).get('access_token');
  const recoveryType = new URLSearchParams(window.location.hash.slice(1)).get('type');
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot' | 'reset'>(
    recoveryToken && recoveryType === 'recovery' ? 'reset' : 'login'
  );
  const [resetToken, setResetToken] = useState(recoveryToken || '');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [age, setAge] = useState('');
  const [grade, setGrade] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    if (mode === 'forgot') {
      if (!email.trim()) {
        setError('Please enter your email address.');
        return;
      }
      setBusy(true);
      try {
        await requestPasswordReset(email.trim(), `${window.location.origin}/auth?mode=reset`);
        setMessage('If an account exists for that email, a password-reset link has been sent. Check your inbox.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not send the reset email.');
      } finally {
        setBusy(false);
      }
      return;
    }
    if (mode === 'reset') {
      if (!resetToken) {
        setError('This reset link is missing or expired. Request a new password-reset email.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      setBusy(true);
      try {
        await updatePassword(password, resetToken);
        window.history.replaceState({}, '', '/auth');
        setResetToken('');
        setPassword('');
        setMode('login');
        setMessage('Your password has been updated. You can now log in.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not update the password.');
      } finally {
        setBusy(false);
      }
      return;
    }
    if (mode === 'signup' && !name.trim()) {
      setError('Please enter your name.');
      return;
    }
    if (mode === 'signup' && (!age || !Number.isInteger(Number(age)) || Number(age) < 3 || Number(age) > 100)) {
      setError('Please enter a valid age.');
      return;
    }
    if (mode === 'signup' && !grade) {
      setError('Please select your school grade.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signup') {
        const user = await signUp(name.trim(), email.trim(), password, Number(age), grade);
        if (user) onAuthenticated(user);
        else setMessage('Account created. Check your email to confirm your account, then log in.');
      } else {
        onAuthenticated(await signIn(email.trim(), password));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return <main className="flex min-h-[100dvh] items-center justify-center bg-background px-5 py-10 text-foreground">
    <div className="w-full max-w-md">
      <div className="mb-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          {mode === 'login' ? <LogIn size={22} /> : mode === 'signup' ? <UserPlus size={22} /> : <LogIn size={22} />}
        </div>
        <h1 className="mt-5 text-3xl font-semibold tracking-tight">{mode === 'login' ? 'Welcome back' : mode === 'signup' ? 'Create your account' : mode === 'forgot' ? 'Reset your password' : 'Choose a new password'}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{mode === 'login' ? 'Log in to your Flexus workspace.' : mode === 'signup' ? 'Set up your Flexus workspace in a minute.' : mode === 'forgot' ? 'Enter your email and we will send you a reset link.' : 'Enter a new password for your Flexus account.'}</p>
      </div>

      <form onSubmit={submit} className="rounded-2xl border border-border bg-card p-6 shadow-xl sm:p-8">
        {mode === 'signup' && <>
          <label className="block text-sm font-medium">Name<input value={name} onChange={e => setName(e.target.value)} autoComplete="name" placeholder="Your name" required className="focus-ring mt-2 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none" /></label>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <label className="block text-sm font-medium">Age<input value={age} onChange={e => setAge(e.target.value)} type="number" min="3" max="100" step="1" required placeholder="Age" className="focus-ring mt-2 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none" /></label>
            <label className="block text-sm font-medium">School grade<select value={grade} onChange={e => setGrade(e.target.value)} required className="focus-ring mt-2 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none"><option value="">Select grade</option><option value="Kindergarten">Kindergarten</option><option value="1st grade">1st grade</option><option value="2nd grade">2nd grade</option><option value="3rd grade">3rd grade</option><option value="4th grade">4th grade</option><option value="5th grade">5th grade</option><option value="6th grade">6th grade</option><option value="7th grade">7th grade</option><option value="8th grade">8th grade</option><option value="9th grade">9th grade</option><option value="10th grade">10th grade</option><option value="11th grade">11th grade</option><option value="12th grade">12th grade</option><option value="College">College</option><option value="Other">Other</option></select></label>
          </div>
        </>}
        {mode !== 'reset' && <label className={`block text-sm font-medium ${mode === 'signup' ? 'mt-4' : ''}`}>Email<input value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="email" placeholder="you@example.com" required className="focus-ring mt-2 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none" /></label>}
        {mode !== 'forgot' && <label className="mt-4 block text-sm font-medium">{mode === 'reset' ? 'New password' : 'Password'}<input value={password} onChange={e => setPassword(e.target.value)} type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="At least 8 characters" minLength={8} required className="focus-ring mt-2 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none" /></label>}

        {error && <p role="alert" className="mt-4 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2.5 text-xs text-red-200">{error}</p>}
        {message && <p role="status" className="mt-4 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2.5 text-xs text-primary">{message}</p>}

        <button disabled={busy} className="mt-6 flex h-11 w-full items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground transition-opacity disabled:cursor-not-allowed disabled:opacity-60">
          {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : mode === 'signup' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Update password'}
        </button>
        {mode === 'login' && <button type="button" onClick={() => { setMode('forgot'); setError(''); setMessage(''); }} className="mt-4 w-full text-sm text-primary hover:underline">Forgot password?</button>}
        {mode !== 'reset' && mode !== 'forgot' && <button type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); setMessage(''); }} className="mt-4 w-full text-sm text-muted-foreground hover:text-foreground">
          {mode === 'login' ? 'New here? Create an account' : 'Already have an account? Log in'}
        </button>}
        {(mode === 'forgot' || mode === 'reset') && <button type="button" onClick={() => { setMode('login'); setError(''); setMessage(''); setPassword(''); window.history.replaceState({}, '', '/auth'); }} className="mt-4 w-full text-sm text-muted-foreground hover:text-foreground">Back to log in</button>}
      </form>
      <p className="mt-5 text-center text-[11px] text-muted-foreground">Your password is handled by the authentication provider and is never stored by Flexus.</p>
    </div>
  </main>;
}
