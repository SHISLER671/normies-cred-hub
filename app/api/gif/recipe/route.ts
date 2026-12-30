import { planRecipe } from "@/lib/gif-creator/ai"
import { PROMPT_MAX } from "@/lib/gif-creator/recipe"
import { enforceDualRateLimit } from "@/lib/middleware/rateLimit"
import { checkRateLimitById, getClientId } from "@/lib/ratelimit"
import { type NextRequest, NextResponse } from "next/server"

const NO_STORE = { "Cache-Control": "no-store" }
/** A prompt is 200 characters at most; anything much bigger is not from the page. */
const MAX_BODY_BYTES = 2_048

/**
 * Turns a short description into a GIF recipe (a list of effect choices, never pixels).
 * Uses an AI model only when GIF_PROMPT_AI=on and XAI_API_KEY is set; otherwise, and whenever the AI is busy,
 * resting or fails, it uses the free word matcher. The answer holds only values from the creator's own lists.
 */
export async function POST(req: NextRequest) {
  const rl = await enforceDualRateLimit(req, "default", { bucketPrefix: "gif-recipe" })
  if (!rl.ok) return rl.response

  const length = Number(req.headers.get("content-length") ?? "0")
  if (length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "That description is too long." }, { status: 413, headers: NO_STORE })
  }

  let body: unknown
  try {
    const text = await req.text()
    if (text.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "That description is too long." }, { status: 413, headers: NO_STORE })
    }
    body = JSON.parse(text)
  } catch {
    return NextResponse.json({ error: "Send JSON like {\"prompt\": \"...\"}." }, { status: 400, headers: NO_STORE })
  }
  const prompt = body && typeof body === "object" ? (body as Record<string, unknown>).prompt : undefined
  if (typeof prompt !== "string" || !prompt.trim()) {
    return NextResponse.json({ error: "Describe the GIF you want." }, { status: 400, headers: NO_STORE })
  }
  if (prompt.length > PROMPT_MAX * 2) {
    return NextResponse.json({ error: "That description is too long." }, { status: 413, headers: NO_STORE })
  }

  const result = await planRecipe(prompt, {
    env: process.env,
    clientId: getClientId(req),
    limit: checkRateLimitById,
  })
  return NextResponse.json(result, { headers: NO_STORE })
}
