// Dev-only screenshot helper for the UI overhaul PR — not part of the app
// bundle, not run in CI. Signs in against the emulator (seeded via
// `npm run seed:emulator` + scripts/grantStaffClaim.ts) and walks every
// screen at 390px and 1366px, light and dark.
//
// Usage: npx tsx scripts/screenshot.ts <email> <password> <baseUrl> <outDir>
import { chromium } from 'playwright'

const [email, password, baseUrl, outDir] = process.argv.slice(2)
if (!email || !password || !baseUrl || !outDir) {
  console.error('Usage: npx tsx scripts/screenshot.ts <email> <password> <baseUrl> <outDir>')
  process.exit(1)
}

interface Shot {
  name: string
  // Clicks to perform, in order, by visible text, before the screenshot.
  clicks?: string[]
}

const DESKTOP_SHOTS: Shot[] = [
  { name: '01-home', clicks: ['Home'] },
  { name: '02-sell', clicks: ['Sell'] },
  { name: '03-stock-inventory', clicks: ['Inventory'] },
  { name: '04-stock-count', clicks: ['Count'] },
  { name: '05-stock-receiving', clicks: ['Receiving'] },
  { name: '06-phones-batches', clicks: ['Phone batches'] },
  { name: '07-phones-donors', clicks: ['Donors'] },
  { name: '08-phones-teardown', clicks: ['Teardown'] },
  { name: '09-catalog-skus', clicks: ['SKUs'] },
  { name: '10-catalog-teardownprofiles', clicks: ['Teardown profiles'] },
  { name: '11-people-buyers', clicks: ['Buyers'] },
  { name: '12-people-suppliers', clicks: ['Suppliers'] },
  { name: '13-money-expenses', clicks: ['Expenses'] },
  { name: '14-money-reports', clicks: ['Reports'] },
  { name: '15-sell-orders', clicks: ['Orders'] },
  { name: '16-sell-dailyclose', clicks: ['Daily close'] },
]

async function run() {
  const browser = await chromium.launch()

  for (const [scheme, label] of [['light', 'light'] as const, ['dark', 'dark'] as const]) {
    for (const [width, height, tag] of [
      [390, 844, '390'],
      [1366, 900, '1366'],
    ] as const) {
      const context = await browser.newContext({
        viewport: { width, height },
        colorScheme: scheme,
      })
      const page = await context.newPage()
      await page.goto(baseUrl)

      // The Firebase SDK's own dev-only "running in emulator mode" banner
      // sets its own inline `display: block !important`, so no stylesheet
      // rule can hide it — remove the node outright instead. It never
      // exists against a real project, so this only affects these shots.
      async function removeEmulatorBanner() {
        await page.evaluate(() => document.querySelector('.firebase-emulator-warning')?.remove())
      }
      await removeEmulatorBanner()
      await page.getByPlaceholder('Email').fill(email)
      await page.getByPlaceholder('Password').fill(password)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await page.waitForSelector('h2.page-title', { timeout: 15000 })
      await page.waitForTimeout(500)

      // Every screen is shot at both widths. At 390 (no sidebar) every
      // section past Home/Sell/Stock/Phones is reached through the bottom
      // nav's "More" sheet, so navigation re-opens that sheet each time.
      for (const shot of DESKTOP_SHOTS) {
        if (shot.clicks) {
          for (const label2 of shot.clicks) {
            if (tag === '390' && (label2 === 'Home' || label2 === 'Sell')) {
              // Reachable directly from the bottom tab bar — no sheet to open.
              await page.locator('.bottom-nav').getByRole('button', { name: label2, exact: true }).click({ force: true })
              await page.waitForTimeout(400)
              continue
            }
            if (tag === '390') {
              const more = page.locator('.bottom-nav').getByRole('button', { name: 'More', exact: true })
              if ((await more.count()) > 0) {
                await more.click({ force: true })
                await page.waitForTimeout(250)
              }
              // Scoped to the open sheet — force-clicking a bottom-tab button
              // while the sheet overlay sits on top of it would actually hit
              // whatever sheet content occupies that screen coordinate instead.
              const sheetLink = page.locator('.sheet-panel').getByRole('button', { name: label2, exact: true })
              if ((await sheetLink.count()) > 0) {
                await sheetLink.first().click({ force: true })
                await page.waitForTimeout(400)
                continue
              }
              // Not in the sheet — close it before falling back, for the
              // same reason (don't force-click through an open overlay).
              await page.keyboard.press('Escape').catch(() => {})
              await page.locator('.overlay-backdrop').click({ force: true }).catch(() => {})
              await page.waitForTimeout(200)
            }
            const link = page.getByRole('button', { name: label2, exact: true }).first()
            if ((await link.count()) === 0) continue
            await link.click({ force: true })
            await page.waitForTimeout(400)
          }
        }
        await removeEmulatorBanner()
        await page.screenshot({ path: `${outDir}/${tag}-${scheme}-${shot.name}.png`, fullPage: false })
      }

      if (tag === '390') {
        // A dedicated shot of the bottom-nav "More" sheet itself, open.
        const more = page.getByRole('button', { name: 'More', exact: true }).first()
        if ((await more.count()) > 0) {
          await more.click({ force: true })
          await page.waitForTimeout(300)
          await removeEmulatorBanner()
          await page.screenshot({ path: `${outDir}/${tag}-${scheme}-00-more-sheet.png`, fullPage: false })
        }
      }

      await context.close()
    }
  }

  await browser.close()
  console.log('Done.')
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
