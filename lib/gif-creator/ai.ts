import type { DailyCap, LimitCheck } from "@/lib/middleware/dailyCap"
import { checkDailyCap } from "@/lib/middleware/dailyCap"
import { fetchJsonWithLimits } from "@/lib/fetch-with-timeout"
import {
  cleanPrompt,
  parseModelRecipe,
  RECIPE_SYSTEM_PROMPT,
  type Recipe,
  recipeIsEmpty,
  wordsToRecipe,
} from "@/lib/gif-creator/recipe"

/**
 * The prompt box's optional AI step.
 *
 * Off unless the site owner sets GIF_PROMPT_AI=on in the deployment's environment. It then uses the xAI key the site
 * already has for Ask (XAI_API_KEY). Every call costs a little, so it has its own limits on top of the route's normal
 * per-minute limit, and when any limit is reached the prompt box quietly uses the free word matcher instead of failing.
 */

export const XAI_ENDPOINT = "https://api.x.ai/v1/chat/completions"
export const DEFAULT_GIF_MODEL = "grok-4"
export const AI_TIMEOUT_MS = 15_000

/** Per address per minute, for the AI step only. */
export const GIF_AI_PER_MINUTE = 4
/** The AI step's daily ceiling: per address, per wallet (unused here), and for everyone combined. Tune here. */
export const GIF_AI_DAILY_CAP: DailyCap = { ip: 20, wallet: 20, all: 150 }

export type RecipeSource = "ai" | "words"

/** Why the words were used instead of the AI, for the page to explain in plain words. Never upstream error text. */
export type WordsReason = "off" | "busy" | "resting" | "unavailable"

export interface PlanResult {
  recipe: Recipe
  source: RecipeSource
  reason?: WordsReason
}

export function aiConfig(env: Record<string, string | undefined>): { key: string; model: string } | null {
  if ((env.GIF_PROMPT_AI ?? "").trim().toLowerCase() !== "on") return null
  const key = (env.XAI_API_KEY ?? "").trim()
  if (!key) return null
  const model = (env.GIF_PROMPT_MODEL ?? "").trim()
  return { key, model: /^[\w.:/-]{1,64}$/.test(model) ? model : DEFAULT_GIF_MODEL }
}

export interface PlanDeps {
  env: Record<string, string | undefined>
  clientId: string
  limit: LimitCheck
  fetchImpl?: typeof fetch
}

export async function planRecipe(rawPrompt: unknown, deps: PlanDeps): Promise<PlanResult> {
  const prompt = cleanPrompt(rawPrompt)
  const words = (reason: WordsReason): PlanResult => ({ recipe: wordsToRecipe(prompt), source: "words", reason })

  const cfg = aiConfig(deps.env)
  if (!cfg || !prompt) return words("off")

  const minute = await deps.limit(deps.clientId, "gif-ai-ip", GIF_AI_PER_MINUTE, 60)
  if (!minute.ok) return words("busy")
  const day = await checkDailyCap(deps.limit, "gif-ai", GIF_AI_DAILY_CAP, { ip: deps.clientId })
  if (!day.ok) return words("resting")

  try {
    const res = await fetchJsonWithLimits(
      XAI_ENDPOINT,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.key}` },
        body: JSON.stringify({
          model: cfg.model,
          messages: [
            { role: "system", content: RECIPE_SYSTEM_PROMPT },
            { role: "user", content: `Request: ${prompt}` },
          ],
          temperature: 0.9,
          max_tokens: 400,
        }),
      },
      { timeoutMs: AI_TIMEOUT_MS, maxBytes: 64_000, fetchImpl: deps.fetchImpl },
    )
    if (!res.ok) return words("unavailable")
    const content = (res.data as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices?.[0]?.message
      ?.content
    const recipe = typeof content === "string" ? parseModelRecipe(content) : {}
    if (recipeIsEmpty(recipe)) return words("unavailable")
    return { recipe, source: "ai" }
  } catch {
    return words("unavailable")
  }
}
