import type { PublicAgent } from "@/lib/gif-creator/types"
import { parseAgentQuery, parseTokenId } from "@/lib/gif-creator/token"

export const AGENT_SEARCH_LIMIT = 20

const WALLET = /0x[a-fA-F0-9]{40}/
const TYPE_OK = /^[A-Za-z][A-Za-z -]{0,24}$/

export function agentSearchUrl(q: string): string | null {
  const clean = parseAgentQuery(q)
  if (!clean) return null
  const u = new URL("https://api.normies.art/agents/search")
  u.searchParams.set("q", clean)
  u.searchParams.set("limit", String(AGENT_SEARCH_LIMIT))
  return u.toString()
}

export function agentIdentityUrl(id: number): string | null {
  if (parseTokenId(String(id)) !== id) return null
  return `https://api.normies.art/agents/identity/${id}`
}

/** One search hit, keeping only fields the page is allowed to show. */
export function toPublicAgent(raw: unknown): PublicAgent | null {
  if (raw === null || typeof raw !== "object") return null
  const o = raw as Record<string, unknown>
  const tokenId = parseTokenId(typeof o.tokenId === "number" ? String(o.tokenId) : typeof o.tokenId === "string" ? o.tokenId : null)
  if (tokenId === null) return null
  if (typeof o.name !== "string") return null
  const name = o.name.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 48)
  if (!name || WALLET.test(name)) return null
  const type = typeof o.type === "string" && TYPE_OK.test(o.type) && !WALLET.test(o.type) ? o.type : undefined
  return type ? { tokenId, name, type } : { tokenId, name }
}

/** Search `{ items }` or a single identity object. Extra fields (wallets, prices, hashes) are dropped. */
export function publicAgentList(data: unknown): PublicAgent[] {
  let rows: unknown[] = []
  if (Array.isArray(data)) rows = data
  else if (data !== null && typeof data === "object") {
    const o = data as Record<string, unknown>
    if (Array.isArray(o.items)) rows = o.items
    else if ("tokenId" in o) rows = [data]
  }
  const out: PublicAgent[] = []
  const seen = new Set<number>()
  for (const row of rows) {
    const hit = toPublicAgent(row)
    if (!hit || seen.has(hit.tokenId)) continue
    seen.add(hit.tokenId)
    out.push(hit)
    if (out.length >= AGENT_SEARCH_LIMIT) break
  }
  return out
}

export function searchWasTruncated(data: unknown): boolean {
  return Boolean(data && typeof data === "object" && (data as { hasMore?: unknown }).hasMore === true)
}
