export const CHINOOK_SUGGESTIONS = [
  'How many customers are in each country?',
  'Which genres have the most tracks?',
  'What is total invoice revenue by country?',
  'Show the five longest tracks and their albums.',
] as const

const CHINOOK_TABLES = new Set(['customer', 'genre', 'invoice', 'track'])

/**
 * Returns schema-grounded starter questions for the active database.
 * Avoids showing Chinook-specific prompts when an unrelated database is selected.
 */
export function suggestionsForTables(tableNames: string[] | undefined): string[] {
  if (!tableNames || !tableNames.length) return [...CHINOOK_SUGGESTIONS]
  const normalized = new Set(tableNames.map(name => name.toLowerCase()))
  const matchesChinook = [...CHINOOK_TABLES].every(name => normalized.has(name))
  if (matchesChinook) return [...CHINOOK_SUGGESTIONS]

  const first = tableNames[0]
  const second = tableNames[1]
  const prompts = [
    `How many records are in ${first}?`,
    `Show a sample of 10 rows from ${first}.`,
  ]
  if (second) {
    prompts.push(`How many records are in ${second}?`)
    prompts.push(`Compare record counts across ${first} and ${second}.`)
  } else {
    prompts.push(`Summarize the main columns available in ${first}.`)
  }
  return prompts
}
