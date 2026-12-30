import { agentIdentityUrl, agentSearchUrl, publicAgentList, searchWasTruncated } from "@/lib/gif-creator/agents"
import type { PublicAgent } from "@/lib/gif-creator/types"
import { fetchJsonWithLimits } from "@/lib/fetch-with-timeout"

export interface AgentLookupOk {
  ok: true
  items: PublicAgent[]
  truncated: boolean
}

export interface AgentLookupErr {
  ok: false
  status: 400 | 502
  error: string
}

const LOOKUP_ERROR = "Could not look up that agent"

/**
 * Registered-agent search, or the public name for one token id.
 * The result is only tokenId, name, and type. Wallets, hashes, and prices never pass.
 */
export async function lookupAgents(
  params: { id: number } | { q: string },
  fetchImpl: typeof fetch = fetch,
): Promise<AgentLookupOk | AgentLookupErr> {
  const url = "id" in params ? agentIdentityUrl(params.id) : agentSearchUrl(params.q)
  if (!url) return { ok: false, status: 400, error: "Enter a token ID from 0 to 9999, or an agent name." }

  try {
    const res = await fetchJsonWithLimits(
      url,
      { headers: { Accept: "application/json" } },
      { timeoutMs: 8_000, maxBytes: 100_000, fetchImpl },
    )
    if (!res.ok) {
      if ("id" in params && res.status === 404) return { ok: true, items: [], truncated: false }
      return { ok: false, status: 502, error: LOOKUP_ERROR }
    }
    const items = publicAgentList(res.data)
    const truncated = "q" in params && searchWasTruncated(res.data)
    return { ok: true, items, truncated }
  } catch {
    return { ok: false, status: 502, error: LOOKUP_ERROR }
  }
}
