import { test, expect } from '@playwright/test'

test('public landing page presents the product and authentication entry points', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /Analytics you can trust/ })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Get Started' }).first()).toHaveAttribute('href', '/signup')
  await expect(page.getByText('Guardrails by design')).toBeVisible()
})

test('login, signup and password reset pages remain accessible', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible()
  await page.getByRole('link', { name: 'Create an account' }).click()
  await expect(page.getByRole('heading', { name: 'Create your workspace.' })).toBeVisible()
  await page.goto('/forgot-password')
  await expect(page.getByRole('heading', { name: 'Reset your password.' })).toBeVisible()
})

test('dashboard and its APIs deny unauthenticated visitors', async ({ page, request }) => {
  await page.goto('/app')
  await expect(page).toHaveURL(/\/login$/)
  await page.goto('/app/workspace')
  await expect(page).toHaveURL(/\/login$/)
  const response = await request.get('/api/backend/api/v1/database/schema')
  expect(response.status()).toBe(401)
})
