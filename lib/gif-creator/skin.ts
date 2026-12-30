import { fetchCappedBytes } from "@/lib/gif-creator/fetch-bytes"
import { parseTokenId } from "@/lib/gif-creator/token"

export const ARENA_SKIN_MAX_BYTES = 256 * 1024
export const ARENA_SKIN_TIMEOUT_MS = 8_000
export const ARENA_SKIN_CACHE = "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800"
export const ARENA_SKIN_MISS_CACHE = "public, max-age=120, s-maxage=300"

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Allowlisted Arena skin URL. Null unless `id` is an integer 0..9999. */
export function arenaSkinUrl(id: number): string | null {
  if (parseTokenId(String(id)) !== id) return null
  return `https://arena.normies.art/api/world/skin/png?id=${id}`
}

export type SkinPngResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; status: 400 | 404 | 502; error: string }

/**
 * Fetch the official Arena skin PNG. Only image bytes come back.
 * A 404 is "no skin". Any other upstream body (including JSON prices) is discarded.
 */
export async function loadArenaSkinPng(id: number, fetchImpl: typeof fetch = fetch): Promise<SkinPngResult> {
  const url = arenaSkinUrl(id)
  if (!url) return { ok: false, status: 400, error: "Token ID must be an integer from 0 to 9999" }

  const res = await fetchCappedBytes(url, {
    timeoutMs: ARENA_SKIN_TIMEOUT_MS,
    maxBytes: ARENA_SKIN_MAX_BYTES,
    accept: "image/png",
    fetchImpl,
  })

  if (res.status === 404) return { ok: false, status: 404, error: "No Arena skin" }
  const body = res.body
  if (res.status !== 200 || res.contentType !== "image/png" || !body) {
    return { ok: false, status: 502, error: "Could not read the Arena skin" }
  }
  if (body.byteLength < PNG_MAGIC.length || !PNG_MAGIC.every((b, i) => body[i] === b)) {
    return { ok: false, status: 502, error: "Could not read the Arena skin" }
  }
  return { ok: true, bytes: body }
}
