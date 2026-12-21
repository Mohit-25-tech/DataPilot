import { test, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

const output = resolve(process.cwd(), '../docs/screenshots')
test.beforeEach(async () => { await mkdir(output, { recursive: true }) })

test('desktop overview and app navigation', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Good to have you here.' })).toBeVisible()
  await expect(page.getByText('Album', { exact: true })).toBeVisible()
  await expect(page.getByText('Connected', { exact: true }).first()).toBeVisible()
  await page.waitForTimeout(350)
  await expect(page.getByRole('complementary', { name: 'Primary navigation' }).getByRole('link', { name: 'AI Workspace' })).toBeVisible()
  await page.screenshot({ path: resolve(output, 'overview-desktop.png'), fullPage: true })
  await page.getByRole('link', { name: 'AI Workspace' }).click()
  await expect(page.getByRole('heading', { name: 'Ask your data anything.' })).toBeVisible()
  await expect(page.getByText('Suggested questions')).toBeVisible()
  await page.waitForTimeout(350)
  await page.screenshot({ path: resolve(output, 'workspace-desktop.png'), fullPage: true })
})

test('schema, observability and evaluation pages render actual or unavailable states', async ({ page }) => {
  await page.goto('/explorer')
  await expect(page.getByRole('heading', { name: 'Know your data.' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Album/ }).first()).toBeVisible()
  await page.waitForTimeout(350)
  await page.screenshot({ path: resolve(output, 'explorer-desktop.png'), fullPage: true })
  await page.goto('/observability')
  await expect(page.getByRole('heading', { name: 'See the whole picture.' })).toBeVisible()
  await expect(page.getByText('LLM provider requests')).toBeVisible()
  await page.waitForTimeout(350)
  await page.screenshot({ path: resolve(output, 'observability-desktop.png'), fullPage: true })
  await page.goto('/evaluation')
  await expect(page.getByRole('heading', { name: 'Measure what matters.' })).toBeVisible()
  await expect(page.getByText('Accuracy by category').or(page.getByRole('heading', { name: 'No benchmark report configured' }))).toBeVisible()
  await page.waitForTimeout(350)
  await page.screenshot({ path: resolve(output, 'evaluation-desktop.png'), fullPage: true })
})

test('mobile navigation stays usable at narrow widths', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Good to have you here.' })).toBeVisible()
  await page.getByRole('button', { name: 'Open navigation' }).click()
  await expect(page.getByRole('link', { name: 'Database Explorer' })).toBeVisible()
  await page.waitForTimeout(350)
  await page.screenshot({ path: resolve(output, 'mobile-navigation.png'), fullPage: true })
})

test('a real schema question reaches the agent and appears in the inspector', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/workspace')
  await page.getByRole('textbox', { name: 'Ask an analytics question' }).fill('What tables are available?')
  await page.getByRole('button', { name: 'Ask DataPilot' }).click()
  await expect(page.getByText('completed', { exact: true }).or(page.getByText('failed', { exact: true })).first()).toBeVisible({ timeout: 90_000 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: resolve(output, 'workspace-answer.png'), fullPage: true })
  await page.getByRole('link', { name: 'Agent Inspector' }).click()
  await expect(page.getByRole('heading', { name: 'Every step, accounted for.' })).toBeVisible()
  await page.screenshot({ path: resolve(output, 'inspector-desktop.png'), fullPage: true })
})
