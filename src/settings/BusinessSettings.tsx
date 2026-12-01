import '../styles/screens.css'
import { useEffect, useState } from 'react'
import { doc, getDoc } from 'firebase/firestore'
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage'
import { httpsCallable } from 'firebase/functions'
import { db, functions, storage } from '../firebase'
import type { BusinessConfig } from '../types'

const MAX_LOGO_BYTES = 100 * 1024

const EMPTY: BusinessConfig = { legalName: '', address: '', email: '', phone: '', hstNumber: '' }

/**
 * docs/SCHEMA.md §22 — a change here applies to documents issued from
 * then on. An already-issued invoice/credit note keeps its own frozen
 * snapshot (issueInvoice.ts copies config/business in at issue time, so
 * nothing here can retroactively change a past document).
 */
export default function BusinessSettings() {
  const [form, setForm] = useState<BusinessConfig>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [logoFile, setLogoFile] = useState<File | null>(null)
  const [logoError, setLogoError] = useState('')

  useEffect(() => {
    let cancelled = false
    async function load() {
      const snap = await getDoc(doc(db, 'config', 'business'))
      if (!cancelled && snap.exists()) setForm(snap.data() as BusinessConfig)
      if (!cancelled) setLoading(false)
    }
    load()
    return () => {
      cancelled = true
    }
  }, [])

  function handleLogoChange(file: File | null) {
    setLogoError('')
    if (file && file.size > MAX_LOGO_BYTES) {
      setLogoError(`Logo is ${Math.round(file.size / 1024)} KB — must be under ${MAX_LOGO_BYTES / 1024} KB.`)
      setLogoFile(null)
      return
    }
    if (file && !['image/png', 'image/jpeg'].includes(file.type)) {
      setLogoError('Logo must be a PNG or JPEG image.')
      setLogoFile(null)
      return
    }
    setLogoFile(file)
  }

  async function handleSave() {
    setError('')
    setSaved(false)
    setSaving(true)
    try {
      let logoUrl = form.logoUrl
      if (logoFile) {
        const ext = logoFile.type === 'image/png' ? 'png' : 'jpg'
        const storageRef = ref(storage, `business/logo.${ext}`)
        await uploadBytes(storageRef, logoFile, { contentType: logoFile.type })
        logoUrl = await getDownloadURL(storageRef)
      }
      const updateBusinessConfig = httpsCallable(functions, 'updateBusinessConfig')
      await updateBusinessConfig({ ...form, ...(logoUrl ? { logoUrl } : {}) })
      setForm((f) => ({ ...f, ...(logoUrl ? { logoUrl } : {}) }))
      setLogoFile(null)
      setSaved(true)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="loading-state">
        <span className="spinner" />
        Loading…
      </div>
    )
  }

  return (
    <div className="page-form">
      <p className="text-muted mb-4 text-[13px]">
        Shown on invoices, credit notes and receipts from the next one issued — an already-issued document keeps its
        own frozen copy of these details.
      </p>

      {error && <p className="banner-danger mb-4">{error}</p>}
      {saved && <p className="banner-success mb-4">Saved.</p>}

      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[13px] font-medium">Legal name</span>
          <input
            className="input"
            value={form.legalName}
            onChange={(e) => setForm({ ...form, legalName: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[13px] font-medium">Address</span>
          <input className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[13px] font-medium">Phone</span>
          <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[13px] font-medium">Email</span>
          <input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[13px] font-medium">HST number</span>
          <input
            className="input"
            value={form.hstNumber}
            onChange={(e) => setForm({ ...form, hstNumber: e.target.value })}
          />
        </label>

        <div className="flex flex-col gap-1">
          <span className="text-[13px] font-medium">Logo (PNG or JPEG, under 100 KB)</span>
          {form.logoUrl && !logoFile && (
            <img src={form.logoUrl} alt="Current logo" className="h-16 w-auto rounded border border-line object-contain" />
          )}
          <input
            type="file"
            accept="image/png,image/jpeg"
            onChange={(e) => handleLogoChange(e.target.files?.[0] ?? null)}
            className="input"
          />
          {logoError && <p className="text-danger text-[13px]">{logoError}</p>}
        </div>

        <button onClick={() => void handleSave()} disabled={saving || !!logoError} className="btn-primary btn-block mt-2">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  )
}
