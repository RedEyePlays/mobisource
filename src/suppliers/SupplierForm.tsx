import { useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase'
import PageHeader from '../components/PageHeader'
import type { Supplier } from '../types'

interface SupplierFormState {
  name: string
  country: string
  phone: string
  email: string
  notes: string
  active: boolean
}

// supplier: null for create, or an existing supplier doc's data for edit.
export default function SupplierForm({ supplier, onDone }: { supplier: Supplier | null; onDone: () => void }) {
  const isEdit = Boolean(supplier)

  const [form, setForm] = useState<SupplierFormState>({
    name: supplier?.name ?? '',
    country: supplier?.country ?? '',
    phone: supplier?.contact?.phone ?? '',
    email: supplier?.contact?.email ?? '',
    notes: supplier?.notes ?? '',
    active: supplier?.active ?? true,
  })
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  function field<K extends keyof SupplierFormState>(name: K) {
    return {
      value: form[name],
      onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        setForm((f) => ({ ...f, [name]: e.target.value as SupplierFormState[K] })),
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const contact: Record<string, string> = {}
      if (form.phone) contact.phone = form.phone
      if (form.email) contact.email = form.email

      if (isEdit && supplier) {
        const updateSupplier = httpsCallable(functions, 'updateSupplier')
        await updateSupplier({
          supplierId: supplier.supplierId,
          name: form.name,
          country: form.country,
          contact,
          notes: form.notes,
          active: form.active,
        })
      } else {
        const createSupplier = httpsCallable(functions, 'createSupplier')
        await createSupplier({ name: form.name, country: form.country, contact, notes: form.notes })
      }
      onDone()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="p-4 sm:p-6 md:mx-auto md:max-w-md">
      <PageHeader title={isEdit ? `Edit ${supplier!.name}` : 'New supplier'} />
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="card flex flex-col gap-4 p-4">
          <p className="eyebrow">Identity</p>
          <label className="field">
            Name
            <input {...field('name')} className="input" required />
          </label>

          <label className="field">
            Country
            <input {...field('country')} className="input" required />
          </label>
        </div>

        <div className="card flex flex-col gap-4 p-4">
          <p className="eyebrow">Contact</p>
          <label className="field">
            Phone
            <input {...field('phone')} type="tel" className="input" />
          </label>

          <label className="field">
            Email
            <input {...field('email')} type="email" className="input" />
          </label>

          <label className="field">
            Notes
            <textarea {...field('notes')} className="input" rows={3} />
          </label>
        </div>

        {isEdit && (
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
              className="checkbox"
            />
            Active — inactive suppliers can't take new batches, but stay visible on old phones
          </label>
        )}

        {error && <p className="banner-danger">{error}</p>}

        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <button type="submit" disabled={submitting} className="btn-primary sm:flex-1">
            Save
          </button>
          <button type="button" onClick={onDone} className="btn-secondary sm:flex-1">
            Cancel
          </button>
        </div>
      </form>
    </div>
  )
}
