import { ARENA_SKIN_CACHE, ARENA_SKIN_MISS_CACHE, loadArenaSkinPng } from "@/lib/gif-creator/skin"
import { enforceDualRateLimit } from "@/lib/middleware/rateLimit"
import { parseTokenId } from "@/lib/gif-creator/token"
import { type NextRequest, NextResponse } from "next/server"

/**
 * Same-origin Arena skin PNG so the browser can paint it on a canvas and export a GIF.
 * `id` is an integer 0..9999. Upstream bodies are never forwarded: a miss is our 404,
 * and anything that is not a PNG (including a JSON price) is a plain "could not read".
 */
export async function GET(req: NextRequest) {
  const rl = await enforceDualRateLimit(req, "default", { bucketPrefix: "gif-skin" })
  if (!rl.ok) return rl.response

  const id = parseTokenId(req.nextUrl.searchParams.get("id"))
  if (id === null) {
    return NextResponse.json(
      { error: "Token ID must be an integer from 0 to 9999" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    )
  }

  const result = await loadArenaSkinPng(id)
  if (!result.ok) {
    if (result.status === 502) console.error("[gif-skin]", id, result.status)
    const cache = result.status === 404 ? ARENA_SKIN_MISS_CACHE : "no-store"
    return NextResponse.json({ error: result.error }, { status: result.status, headers: { "Cache-Control": cache } })
  }

  return new NextResponse(result.bytes, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Content-Length": String(result.bytes.byteLength),
      "Cache-Control": ARENA_SKIN_CACHE,
      "X-Content-Type-Options": "nosniff",
    },
  })
}
