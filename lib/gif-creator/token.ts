/** Integer token id 0..9999, or null. Leading zeros are allowed ("007" is 7). */
export function parseTokenId(raw: string | null | undefined): number | null {
  if (raw == null) return null
  const s = raw.trim()
  if (!/^\d{1,4}$/.test(s)) return null
  const n = Number(s)
  if (!Number.isInteger(n) || n > 9999) return null
  return n
}

const WALLET = /0x[a-fA-F0-9]{40}/

/**
 * A name or partial name safe to send to the agent search endpoint.
 * Token IDs are accepted here too (the page treats a bare id as an id first).
 * Wallet-shaped strings are refused so this route is never a wallet lookup.
 */
export function parseAgentQuery(raw: string | null | undefined): string | null {
  if (raw == null) return null
  const q = raw.trim().replace(/\s+/g, " ")
  if (q.length < 1 || q.length > 40) return null
  if (WALLET.test(q)) return null
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .'_-]{0,39}$/u.test(q)) return null
  return q
}

/** Caption stored in the GIF. Control characters are dropped. Capped so the line stays short. */
export function cleanCaption(raw: string): string {
  return raw.replace(/[\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 28)
}
