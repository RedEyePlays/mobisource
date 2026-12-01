import '../styles/screens.css'
import { useState } from 'react'
import { getPrinterSettings, setPrinterSettings } from '../printing/printerSettings'
import { printHarvestedLabel } from '../printing/printClient'

const TEST_FIELDS = { itemId: 'TEST-0000', skuCode: 'TEST-000', grade: 'A', model: 'Test Print' }

export default function DeviceSettings() {
  const [settings, setSettings] = useState(() => getPrinterSettings())
  const [saved, setSaved] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<'ok' | 'error' | null>(null)
  const [testError, setTestError] = useState('')

  function handleSave() {
    setPrinterSettings(settings)
    setSaved(true)
    window.setTimeout(() => setSaved(false), 2000)
  }

  async function handleTestPrint() {
    setTesting(true)
    setTestResult(null)
    setTestError('')
    try {
      setPrinterSettings(settings)
      await printHarvestedLabel(TEST_FIELDS)
      setTestResult('ok')
    } catch (err) {
      setTestResult('error')
      setTestError((err as Error).message)
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="page-form">
      <p className="text-muted mb-4 text-[13px]">
        This bench's own print setup — stored on this device only, not shared with other registers.
      </p>

      {saved && <p className="banner-success mb-4">Saved on this device.</p>}
      {testResult === 'ok' && <p className="banner-success mb-4">Test label sent.</p>}
      {testResult === 'error' && <p className="banner-danger mb-4">{testError}</p>}

      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[13px] font-medium">Print service URL</span>
          <input
            className="input"
            placeholder="http://localhost:9100"
            value={settings.serviceUrl ?? ''}
            onChange={(e) => setSettings({ ...settings, serviceUrl: e.target.value || null })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[13px] font-medium">Label DPI</span>
          <select
            className="select"
            value={settings.dpi}
            onChange={(e) => setSettings({ ...settings, dpi: Number(e.target.value) as 203 | 300 })}
          >
            <option value={203}>203 dpi</option>
            <option value={300}>300 dpi</option>
          </select>
        </label>

        <button onClick={handleSave} className="btn-primary btn-block mt-2">
          Save
        </button>
        <button onClick={() => void handleTestPrint()} disabled={testing} className="btn-secondary btn-block">
          {testing ? 'Printing…' : 'Test print'}
        </button>
      </div>
    </div>
  )
}
