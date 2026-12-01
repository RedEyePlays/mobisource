// Dev-only visual acceptance for the redesign — not part of the app bundle,
// not run in CI. Against the emulator (seeded with scripts/seed.ts then
// scripts/screenshotSeed.ts) and a running dev server, it:
//
//  1. renders Home, Sell and Products (vs the reference Inventory frame) at 1440×900 and Sell at 390×844
//     from the app *next to* the same frames of
//     docs/design/mobisource-ui-reference.html, light and dark
//     (compare-*.jpg);
//  2. screenshots every screen at 1440 and 390, light and dark
//     (screens/*.jpg);
//  3. checks, and writes report.json + prints a summary:
//       - no page scrolls sideways at 390px; no visible button is clipped
//       - a staff account sees no cost or margin on Home, Products, Sell
//       - keyboard: "/" focuses the scan bar, Enter adds and focus returns
//         to it, ⌘K/Ctrl+K opens the jump palette and Escape closes it
//       - contrast: brand button text, muted text and sidebar text ≥ 4.5:1
//
// Usage:
//   npx tsx scripts/screenshot.ts <baseUrl> <outDir>
// Accounts (from screenshotSeed.ts): owner@ / staff@test.local, password123.
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Playwright is preinstalled globally (NODE_PATH); ESM imports don't read
// NODE_PATH, so load it through require.
const { chromium } = createRequire(import.meta.url)('playwright') as typeof import('playwright')
type Page = import('playwright').Page
type Browser = import('playwright').Browser

const [baseUrl, outArg] = process.argv.slice(2)
if (!baseUrl || !outArg) {
  console.error('Usage: npx tsx scripts/screenshot.ts <baseUrl> <outDir>')
  process.exit(1)
}
const outDir = resolve(outArg)
mkdirSync(`${outDir}/screens`, { recursive: true })
const REFERENCE = resolve('docs/design/mobisource-ui-reference.html')
const PASSWORD = 'password123'

type Scheme = 'light' | 'dark'
const SCHEMES: Scheme[] = ['light', 'dark']
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }

// Sidebar / "More" sheet labels, in nav order.
const SCREENS = [
  'Home', 'Sell', 'Orders', 'Daily close', 'Products', 'Count', 'Receiving', 'Phone batches', 'Donors',
  'Teardown', 'Teardown profiles', 'Buyers', 'Suppliers', 'Expenses', 'Reports', 'Settings',
]
const PHONE_TABS = ['Home', 'Sell', 'Products', 'Phones']
const PHONE_TAB_FOR: Record<string, string> = { 'Phone batches': 'Phones' }

const report: Record<string, unknown> = {}
const failures: string[] = []
function fail(msg: string) {
  failures.push(msg)
  console.log(`  ✗ ${msg}`)
}

async function signIn(browser: Browser, email: string, viewport: { width: number; height: number }, scheme: Scheme) {
  const context = await browser.newContext({ viewport, colorScheme: scheme })
  // tsx/esbuild wraps named functions with __name(); give page.evaluate callbacks a no-op shim.
  await context.addInitScript('globalThis.__name = (f) => f')
  const page = await context.newPage()
  await page.goto(baseUrl)
  await page.getByPlaceholder('Email').fill(email)
  await page.getByPlaceholder('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForSelector('.topbar', { timeout: 20000 })
  await settle(page)
  return { context, page }
}

// The Firebase SDK's own dev-only emulator banner sets an inline
// `display:block !important`; remove the node so it never shows in a shot.
async function settle(page: Page) {
  await page.waitForTimeout(1200)
  await page.evaluate(() => document.querySelector('.firebase-emulator-warning')?.remove())
}

// A nav button's name is its label plus any count ("Orders 2") or dot label.
function navName(label: string) {
  return new RegExp(`^${label}(\\s?\\d+|\\s?Yesterday.*)?$`)
}

async function go(page: Page, label: string, phone: boolean) {
  if (phone) {
    const tab = PHONE_TAB_FOR[label] ?? label
    if (PHONE_TABS.includes(tab)) {
      await page.locator('.bottom-nav').getByRole('button', { name: tab, exact: true }).click()
    } else {
      await page.locator('.bottom-nav').getByRole('button', { name: 'More', exact: true }).click()
      await page.locator('.sheet-panel').getByRole('button', { name: navName(label) }).first().click()
    }
  } else if (label === 'Settings') {
    await page.locator('aside').getByRole('button', { name: 'Settings', exact: true }).click()
  } else {
    await page.locator('aside').getByRole('button', { name: navName(label) }).first().click()
  }
  await settle(page)
}

function slug(s: string) {
  return s.toLowerCase().replace(/\W+/g, '-')
}

async function referenceFrames(browser: Browser, scheme: Scheme): Promise<Record<string, Buffer>> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, colorScheme: scheme })
  await page.goto(`file://${REFERENCE}`)
  await page.waitForTimeout(1500)
  const frames = page.locator('.frame')
  const shots = {
    Home: await frames.nth(0).screenshot(),
    Sell: await frames.nth(1).screenshot(),
    Inventory: await frames.nth(2).screenshot(),
    'Sell-phone': await page.locator('.phone').screenshot(),
  }
  await page.close()
  return shots
}

async function sideBySide(browser: Browser, left: Buffer, right: Buffer, title: string, path: string) {
  const page = await browser.newPage({ viewport: { width: 400, height: 400 } })
  const img = (b: Buffer) => `data:image/png;base64,${b.toString('base64')}`
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#D9D7D2;font:600 13px Inter,system-ui,sans-serif;color:#3B3934">
    <div id="w" style="display:inline-flex;gap:24px;padding:20px;align-items:flex-start">
      <figure style="margin:0"><figcaption style="margin:0 0 8px">${title} · app</figcaption><img src="${img(left)}" style="display:block;border-radius:10px"></figure>
      <figure style="margin:0"><figcaption style="margin:0 0 8px">${title} · reference</figcaption><img src="${img(right)}" style="display:block;border-radius:10px"></figure>
    </div></body></html>`)
  await page.waitForTimeout(300)
  await page.locator('#w').screenshot({ path, type: 'jpeg', quality: 82 })
  await page.close()
}

/** No sideways scroll; no visible button wider than its box or past the viewport edge. */
async function layoutChecks(page: Page, where: string) {
  const result = await page.evaluate(() => {
    const vw = window.innerWidth
    const clipped: string[] = []
    for (const el of Array.from(document.querySelectorAll('button, a.btn-primary, a.btn-secondary'))) {
      const box = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      if (box.width === 0 || box.height === 0 || style.visibility === 'hidden') continue
      // Inside a deliberately scrollable strip (tab rows, wide tables), a
      // button past the edge is reachable by scrolling — not clipped.
      let scroller = false
      for (let p = el.parentElement; p; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX
        if ((ox === 'auto' || ox === 'scroll') && p.scrollWidth > p.clientWidth) {
          scroller = true
          break
        }
      }
      if (scroller) continue
      const overflowing = el.scrollWidth > el.clientWidth + 1 && style.overflow !== 'visible'
      const offscreen = box.right > vw + 1 || box.left < -1
      if (overflowing || offscreen) clipped.push((el.textContent || el.getAttribute('aria-label') || '?').trim().slice(0, 40))
    }
    return { scrollWidth: document.documentElement.scrollWidth, vw, clipped }
  })
  if (result.scrollWidth > result.vw) fail(`${where}: page scrolls sideways (${result.scrollWidth} > ${result.vw})`)
  if (result.clipped.length) fail(`${where}: clipped buttons: ${result.clipped.join(', ')}`)
  return result
}

async function staffChecks(browser: Browser) {
  console.log('Staff role: no cost or margin on Home, Products, Sell')
  const staffReport: Record<string, string[]> = {}
  for (const [viewport, phone] of [[DESKTOP, false], [PHONE, true]] as const) {
    const { context, page } = await signIn(browser, 'staff@test.local', viewport, 'light')
    for (const label of ['Home', 'Products', 'Sell']) {
      await go(page, label, phone)
      const text = await page.locator('body').innerText()
      const hits = (text.match(/[^\n]*\b(cost|margin|at cost|value on hand|stock on hand)\b[^\n]*/gi) ?? []).map((s) => s.trim())
      staffReport[`${label}@${viewport.width}`] = hits
      if (hits.length) fail(`staff sees cost/margin on ${label} @${viewport.width}: ${hits.join(' | ')}`)
    }
    await context.close()
  }
  report.staff = staffReport
}

function expect(ok: boolean, what: string, results: Record<string, boolean>) {
  results[what] = ok
  if (!ok) fail(what)
}

/**
 * The brief's Products / Receiving / Opening stock tests (docs/SCHEMA.md
 * §7, §24), against the screenshot seed: a NEXOM cable (bulk, three
 * receive sources), an iPhone 14 Pro screen (serialized, 6 units) and
 * unstocked SKUs. Also captures the new screens at 1440 and 390.
 */
async function productsChecks(browser: Browser) {
  console.log('Products, receiving and opening stock')
  const r: Record<string, boolean> = {}
  const shot = (page: Page, name: string, fullPage = true) =>
    page.screenshot({ path: `${outDir}/screens/${name}.jpg`, type: 'jpeg', quality: 80, fullPage })

  for (const scheme of SCHEMES) {
    // --- Owner, desktop ---
    const { context, page } = await signIn(browser, 'owner@test.local', DESKTOP, scheme)
    await go(page, 'Products', false)
    const body = await page.locator('body').innerText()
    expect(/#10031/.test(body) && /#10001/.test(body) && /#10014/.test(body), `${scheme}: one page shows the cable, the screen and an unstocked SKU`, r)
    await page.locator('tr:has-text("#10001")').getByRole('button', { name: /^Show units/ }).click()
    await page.waitForTimeout(1500)
    expect((await page.locator('.units-table:visible tbody tr').count()) === 6, `${scheme}: expanding the screen lists its 6 units`, r)
    await page.locator('tr:has-text("#10031")').getByRole('button', { name: /^Show stock details/ }).click()
    await page.waitForTimeout(1500)
    const receipts = await page.locator('.receive-list:visible li').allInnerTexts()
    expect(receipts.length === 3, `${scheme}: expanding the cable shows its 3 receive sources`, r)
    expect(receipts.join(' ').includes('Opening stock') && receipts.join(' ').includes('NEXOM Canada') && receipts.join(' ').includes('INV-4471'), `${scheme}: cable receipts name opening stock, the CAD receipt's supplier and the old receipt`, r)
    await shot(page, `products-expanded-1440-${scheme}`)

    // Opening stock: bulk only, $0 needs confirming.
    await page.getByRole('button', { name: 'Opening stock', exact: true }).first().click()
    await page.waitForTimeout(500)
    const panel = page.getByRole('dialog', { name: 'Opening stock' })
    await panel.getByPlaceholder('Search name, SKU # or code').fill('10001')
    expect((await panel.locator('button.card').count()) === 0, `${scheme}: opening stock doesn't offer a serialized SKU`, r)
    await panel.getByPlaceholder('Search name, SKU # or code').fill('10031')
    await panel.locator('button.card').first().click()
    await panel.getByLabel('Qty').fill('50')
    await panel.getByLabel('Unit cost (CAD)').fill('0')
    await shot(page, `opening-stock-1440-${scheme}`, false)
    await panel.getByRole('button', { name: 'Add opening stock' }).click()
    await page.waitForTimeout(400)
    expect(await panel.getByRole('alert').getByText(/\$0\.00 cost/).isVisible(), `${scheme}: a $0 line asks for confirmation`, r)
    expect(await panel.getByRole('button', { name: 'Add opening stock' }).isDisabled(), `${scheme}: submit stays disabled until $0 is confirmed`, r)
    await shot(page, `opening-stock-zero-1440-${scheme}`, false)
    await panel.getByRole('button', { name: 'Cancel' }).click()

    // Receiving: CAD invoice has no rate; USD pre-fills Settings' rate.
    await go(page, 'Receiving', false)
    await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'NEXOM Canada' })
    await page.getByRole('radio', { name: 'USD' }).first().click()
    expect((await page.getByLabel('FX rate (USD→CAD)').inputValue()) === '1.37', `${scheme}: USD invoice pre-fills the default rate`, r)
    await page.getByRole('radio', { name: 'CAD' }).first().click()
    expect((await page.getByLabel('FX rate (USD→CAD)').count()) === 0, `${scheme}: CAD invoice asks for no FX rate`, r)
    expect(await page.getByText('Unit cost (CAD)').first().isVisible(), `${scheme}: CAD line costs are labelled CAD`, r)
    await shot(page, `receiving-cad-1440-${scheme}`)
    await context.close()

    // --- Owner, phone ---
    const phone = await signIn(browser, 'owner@test.local', PHONE, scheme)
    await go(phone.page, 'Products', true)
    expect((await phone.page.locator('.data-card').count()) > 0 && (await phone.page.locator('table.table-base:visible').count()) === 0, `${scheme} @390: rows become cards`, r)
    await phone.page.locator('.data-card:has-text("#10001")').getByRole('button', { name: 'Units' }).click()
    await phone.page.waitForTimeout(1500)
    await layoutChecks(phone.page, `Products expanded @390 ${scheme}`)
    await shot(phone.page, `products-expanded-390-${scheme}`)
    await go(phone.page, 'Receiving', true)
    await phone.page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'NEXOM Canada' })
    await phone.page.getByRole('radio', { name: 'CAD' }).first().click()
    await layoutChecks(phone.page, `Receiving CAD @390 ${scheme}`)
    await shot(phone.page, `receiving-cad-390-${scheme}`)
    await phone.context.close()
  }

  // --- Staff: no cost/value/avg cost, no New product / Opening stock, old links land on Products ---
  for (const [viewport, isPhone] of [[DESKTOP, false], [PHONE, true]] as const) {
    const { context, page } = await signIn(browser, 'staff@test.local', viewport, 'light')
    const w = viewport.width
    await go(page, 'Home', isPhone)
    const view = page.getByRole('button', { name: 'View', exact: true }).first()
    if (await view.count()) {
      await view.click() // Home's low-stock link still targets the old 'inventory' key
      await settle(page)
      expect((await page.locator('.topbar').innerText()).includes('Products'), `staff @${w}: Home's attention link lands on Products`, r)
    } else {
      expect(false, `staff @${w}: Home shows a low-stock View link`, r)
    }
    await go(page, 'Products', isPhone)
    if (isPhone) {
      await page.locator('.data-card:has-text("#10031")').getByRole('button', { name: 'Stock details' }).click()
    } else {
      await page.locator('tr:has-text("#10031")').getByRole('button', { name: /^Show stock details/ }).click()
    }
    await page.waitForTimeout(1500)
    const text = await page.locator('body').innerText()
    expect(!/\b(cost|value|avg|average)\b/i.test(text), `staff @${w}: no cost, value or avg cost on Products (cable expanded)`, r)
    expect((await page.getByRole('button', { name: /^(New product|Opening stock|Receive stock)$/ }).count()) === 0, `staff @${w}: no New product / Opening stock / Receive stock`, r)
    expect((await page.locator('.receive-list:visible').count()) === 0, `staff @${w}: no receipt history`, r)
    await shot(page, `products-staff-${w}-light`)
    await context.close()
  }

  for (const [k, v] of Object.entries(r)) console.log(`  ${v ? '✓' : '✗'} ${k}`)
  report.products = r
}

async function keyboardChecks(browser: Browser) {
  console.log('Keyboard')
  try {
    await keyboardChecksInner(browser)
  } catch (err) {
    fail(`keyboard checks errored: ${(err as Error).message.split('\n')[0]}`)
  }
}

async function keyboardChecksInner(browser: Browser) {
  const { context, page } = await signIn(browser, 'owner@test.local', DESKTOP, 'light')
  const kb: Record<string, boolean> = {}

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
  kb.paletteOpens = await page.getByRole('dialog', { name: 'Jump to page' }).isVisible()
  await page.keyboard.press('Escape')
  kb.escapeCloses = !(await page.getByRole('dialog', { name: 'Jump to page' }).isVisible())

  await go(page, 'Sell', false)
  const scan = page.locator('.scan-bar input').first()
  await page.locator('body').click({ position: { x: 700, y: 600 } })
  await page.keyboard.press('/')
  kb.slashFocusesScan = await scan.evaluate((el) => el === document.activeElement, undefined, { timeout: 5000 })
  const before = await page.locator('.cart-line').count()
  await page.keyboard.type('10031')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1500)
  kb.enterAdds = (await page.locator('.cart-line').count()) > before
  kb.focusReturnsToScan = await scan.evaluate((el) => el === document.activeElement)

  for (const [k, ok] of Object.entries(kb)) if (!ok) fail(`keyboard: ${k}`)
  report.keyboard = kb
  console.log(' ', JSON.stringify(kb))
  await context.close()
}

async function contrastChecks(browser: Browser) {
  console.log('Contrast')
  const out: Record<string, number> = {}
  for (const scheme of SCHEMES) {
    const { context, page } = await signIn(browser, 'owner@test.local', DESKTOP, scheme)
    await go(page, 'Sell', false)
    const ratios = await page.evaluate(() => {
      function rgb(s: string) {
        const m = s.match(/[\d.]+/g)!.map(Number)
        return m.slice(0, 3)
      }
      function lum([r, g, b]: number[]) {
        const f = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
      }
      function ratio(fg: string, bg: string) {
        const [a, b] = [lum(rgb(fg)), lum(rgb(bg))].sort((x, y) => y - x)
        return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100
      }
      const css = getComputedStyle(document.documentElement)
      const v = (n: string) => {
        const probe = document.createElement('span')
        probe.style.color = css.getPropertyValue(n).trim()
        document.body.appendChild(probe)
        const c = getComputedStyle(probe).color
        probe.remove()
        return c
      }
      return {
        'white on brand (Charge)': ratio('rgb(255,255,255)', v('--brand')),
        'ink-3 on panel': ratio(v('--ink-3'), v('--panel')),
        'ink-3 on bg': ratio(v('--ink-3'), v('--bg')),
        'ink-3 on panel-2': ratio(v('--ink-3'), v('--panel-2')),
        'ink-2 on panel': ratio(v('--ink-2'), v('--panel')),
        'side-ink-2 on side': ratio(v('--side-ink-2'), v('--side')),
        'side-ink on side': ratio(v('--side-ink'), v('--side')),
        'ok-ink on panel': ratio(v('--ok-ink'), v('--panel')),
        'warn-ink on panel': ratio(v('--warn-ink'), v('--panel')),
        'bad-ink on panel': ratio(v('--bad-ink'), v('--panel')),
        'bad-ink on bad-soft': ratio(v('--bad-ink'), v('--bad-soft')),
        'ok-ink on ok-soft': ratio(v('--ok-ink'), v('--ok-soft')),
        'input border on panel (3:1)': ratio(v('--control-line'), v('--panel')),
      }
    })
    for (const [k, r] of Object.entries(ratios)) {
      out[`${scheme}: ${k}`] = r
      const min = k.includes('(3:1)') ? 3 : 4.5
      if (r < min) fail(`contrast ${scheme} ${k}: ${r} < ${min}`)
    }
    await context.close()
  }
  report.contrast = out
  console.log(' ', JSON.stringify(out))
}

async function run() {
  const browser = await chromium.launch()

  console.log('Side-by-side with the reference')
  for (const scheme of SCHEMES) {
    const ref = await referenceFrames(browser, scheme)
    const desk = await signIn(browser, 'owner@test.local', DESKTOP, scheme)
    for (const [label, frame] of [['Home', 'Home'], ['Sell', 'Sell'], ['Products', 'Inventory']] as const) {
      await go(desk.page, label, false)
      const shot = await desk.page.screenshot()
      await sideBySide(browser, shot, ref[frame], `${label} · 1440×900 · ${scheme}`, `${outDir}/compare-${slug(label)}-1440-${scheme}.jpg`)
    }
    await desk.context.close()
    const phone = await signIn(browser, 'owner@test.local', PHONE, scheme)
    await go(phone.page, 'Sell', true)
    await sideBySide(browser, await phone.page.screenshot(), ref['Sell-phone'], `Sell · 390×844 · ${scheme}`, `${outDir}/compare-sell-390-${scheme}.jpg`)
    await phone.context.close()
  }

  console.log('Every screen, 1440 and 390, light and dark')
  const layout: Record<string, unknown> = {}
  for (const scheme of SCHEMES) {
    for (const [viewport, phone] of [[DESKTOP, false], [PHONE, true]] as const) {
      const { context, page } = await signIn(browser, 'owner@test.local', viewport, scheme)
      for (const label of SCREENS) {
        await go(page, label, phone)
        await page.screenshot({ path: `${outDir}/screens/${slug(label)}-${viewport.width}-${scheme}.jpg`, type: 'jpeg', quality: 80, fullPage: true })
        if (phone) layout[`${label}@390 ${scheme}`] = await layoutChecks(page, `${label} @390 ${scheme}`)
      }
      await context.close()
    }
  }
  report.layout390 = layout

  await staffChecks(browser)
  await productsChecks(browser)
  await keyboardChecks(browser)
  await contrastChecks(browser)

  report.failures = failures
  writeFileSync(`${outDir}/report.json`, JSON.stringify(report, null, 2))
  await browser.close()
  console.log(failures.length ? `\n${failures.length} check(s) failed — see report.json` : '\nAll checks passed.')
  process.exit(failures.length ? 1 : 0)
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
