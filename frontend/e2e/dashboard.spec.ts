import { test, expect } from '@playwright/test'

test('public landing page presents the product cleanly with no console errors', async ({ page }) => {
  const errors: string[] = []
  const failedUrls: string[] = []
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  page.on('pageerror', err => errors.push(err.message))
  page.on('response', res => { if (res.status() >= 400) failedUrls.push(`${res.status()} ${res.url()}`) })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /Ask your data.*Trust the answer/i })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Get Started' }).first()).toHaveAttribute('href', '/signup')
  await expect(page.getByText('SQL guardrails & read-only execution')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Footer navigation' })).toBeVisible()
  expect(failedUrls, 'Unexpected failed network requests').toEqual([])
  expect(errors).toEqual([])
})

test('landing page renders without horizontal overflow across viewports', async ({ page }) => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    await page.goto('/')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow, `Horizontal overflow at ${viewport.width}x${viewport.height}`).toBe(false)
  }
})

test('login, signup and password reset pages remain accessible', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Sign in to DataPilot' })).toBeVisible()
  await page.getByRole('link', { name: 'Create an account' }).click()
  await expect(page.getByRole('heading', { name: 'Create your workspace' })).toBeVisible()
  await page.goto('/forgot-password')
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
})

test('protected workspace routes and APIs deny unauthenticated visitors', async ({ page, request }) => {
  for (const route of ['/app', '/app/workspace', '/app/history', '/app/saved', '/app/dashboards', '/app/connections', '/app/settings']) {
    await page.goto(route)
    await expect(page).toHaveURL(/\/login$/)
  }
  for (const apiPath of [
    '/api/backend/api/v1/database/schema',
    '/api/backend/api/v1/connections',
    '/api/backend/api/v1/workspace/history',
    '/api/backend/api/v1/workspace/saved-queries',
    '/api/backend/api/v1/workspace/dashboards',
    '/api/dashboard/metrics',
    '/api/dashboard/evaluation',
  ]) {
    const response = await request.get(apiPath)
    expect(response.status(), `Expected 401 for ${apiPath}`).toBe(401)
  }
  const csrf = await request.post('/api/backend/api/v1/connections', {
    headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    data: '{}',
  })
  expect(csrf.status()).toBe(403)
})
