import { useState } from 'react'
import type { FormEvent } from 'react'
import { signInWithEmailAndPassword } from 'firebase/auth'
import { auth } from './firebase'

// No sign-up flow — the first owner is provisioned out-of-band via
// scripts/grantRole.ts; every account after that is created from
// Settings → Users (owner-only).
export default function SignIn() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      await signInWithEmailAndPassword(auth, email, password)
    } catch {
      setError('Sign-in failed. Check your email and password.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="surface-page flex min-h-screen items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="panel flex w-full max-w-[360px] flex-col gap-4 p-6">
        <div className="flex items-center gap-2.5">
          <span className="wordmark-mark">M</span>
          <h1 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">MobiSource</h1>
        </div>
        <p className="-mt-2 text-[13px] text-ink-3">Sign in to continue.</p>
        <label className="field">
          Email
          <input
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="input"
            autoComplete="username"
            required
          />
        </label>
        <label className="field">
          Password
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="input"
            autoComplete="current-password"
            required
          />
        </label>
        {error && <p className="banner-danger">{error}</p>}
        <button type="submit" disabled={submitting} className="btn-primary btn-block">
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}
