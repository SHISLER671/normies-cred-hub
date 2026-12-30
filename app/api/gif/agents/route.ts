import { lookupAgents } from "@/lib/gif-creator/lookup"
import { enforceDualRateLimit } from "@/lib/middleware/rateLimit"
import { parseAgentQuery, parseTokenId } from "@/lib/gif-creator/token"
import { type NextRequest, NextResponse } from "next/server"

const PRIVATE = { "Cache-Control": "no-store" }
const PUBLIC = "public, max-age=60, s-maxage=120, stale-while-revalidate=300"

/**
 * Registered agent names for the GIF Creator.
 * `?id=` reads the public name of one token. `?q=` searches registered agents.
 * The JSON is only tokenId, name, and type.
 */
export async function GET(req: NextRequest) {
  const rl = await enforceDualRateLimit(req, "default", { bucketPrefix: "gif-agents" })
  if (!rl.ok) return rl.response

  const idRaw = req.nextUrl.searchParams.get("id")
  const qRaw = req.nextUrl.searchParams.get("q")

  const result =
    idRaw !== null
      ? await (async () => {
          const id = parseTokenId(idRaw)
          if (id === null) return { ok: false as const, status: 400 as const, error: "Token ID must be an integer from 0 to 9999" }
          return lookupAgents({ id })
        })()
      : await (async () => {
          const q = parseAgentQuery(qRaw)
          if (!q) return { ok: false as const, status: 400 as const, error: "Enter a token ID from 0 to 9999, or an agent name." }
          return lookupAgents({ q })
        })()

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status, headers: PRIVATE })
  }
  return NextResponse.json(
    { items: result.items, truncated: result.truncated },
    { headers: { "Cache-Control": PUBLIC } },
  )
}
