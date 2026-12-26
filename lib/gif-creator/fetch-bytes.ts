export interface CappedBytes {
  status: number
  contentType: string
  body: Uint8Array | null
}

/**
 * Read a response body with one deadline for headers and bytes, and a hard size cap.
 * A non-OK body is cancelled unread so upstream error text never lands in memory.
 */
export async function fetchCappedBytes(
  url: string,
  {
    timeoutMs = 8_000,
    maxBytes,
    accept,
    fetchImpl = fetch,
  }: { timeoutMs?: number; maxBytes: number; accept: string; fetchImpl?: typeof fetch },
): Promise<CappedBytes> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, { headers: { Accept: accept }, signal: controller.signal })
    const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase()
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => {})
      return { status: res.status, contentType, body: null }
    }
    const declared = Number(res.headers.get("content-length") ?? "0")
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body.cancel().catch(() => {})
      return { status: 413, contentType, body: null }
    }
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return { status: 413, contentType, body: null }
      }
      chunks.push(value)
    }
    const body = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      body.set(chunk, offset)
      offset += chunk.byteLength
    }
    return { status: res.status, contentType, body }
  } catch {
    return { status: 504, contentType: "", body: null }
  } finally {
    clearTimeout(timer)
  }
}
