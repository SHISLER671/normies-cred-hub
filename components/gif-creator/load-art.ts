import { rasterizeNormieSvg, svgIsSafe } from "@/lib/gif-creator/svg-face"
import { publicAgentList } from "@/lib/gif-creator/agents"
import type { PublicAgent, RgbaSprite } from "@/lib/gif-creator/types"

export type SkinLoad = { sprite: RgbaSprite | null; reason: "ok" | "missing" | "unread" }

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError"
}

const LOAD_TIMEOUT_MS = 12_000

/** fetch that gives up after 12 s, so a slow upstream shows an error instead of loading forever. */
async function fetchTimed(url: string, init: RequestInit & { signal?: AbortSignal }): Promise<Response> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(new DOMException("timeout", "TimeoutError")), LOAD_TIMEOUT_MS)
  const onAbort = () => ac.abort(init.signal?.reason)
  if (init.signal?.aborted) ac.abort(init.signal.reason)
  else init.signal?.addEventListener("abort", onAbort, { once: true })
  try {
    return await fetch(url, { ...init, signal: ac.signal })
  } catch (err) {
    // A timeout is an unread load, not a cancel by the user.
    if (!init.signal?.aborted && isAbort(err)) throw new Error("unread")
    if (!init.signal?.aborted && err instanceof DOMException && err.name === "TimeoutError") throw new Error("unread")
    throw err
  } finally {
    clearTimeout(timer)
    init.signal?.removeEventListener("abort", onAbort)
  }
}

async function rasterizeBlob(blob: Blob): Promise<RgbaSprite> {
  const canvas = document.createElement("canvas")
  const ctx = canvas.getContext("2d", { willReadFrequently: true })
  if (!ctx) throw new Error("no canvas")
  ctx.imageSmoothingEnabled = false

  if (typeof createImageBitmap === "function") {
    const bmp = await createImageBitmap(blob)
    try {
      canvas.width = bmp.width
      canvas.height = bmp.height
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(bmp, 0, 0)
      const data = ctx.getImageData(0, 0, bmp.width, bmp.height)
      return { w: bmp.width, h: bmp.height, rgba: new Uint8Array(data.data) }
    } finally {
      bmp.close()
    }
  }

  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.decoding = "sync"
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error("unread"))
      img.src = url
    })
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(img, 0, 0)
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
    return { w: canvas.width, h: canvas.height, rgba: new Uint8Array(data.data) }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Browser fallback when the SVG is not the official 40x40 plot. Drawn 1:1, never smoothed. */
async function rasterizeSvgElement(svg: string): Promise<RgbaSprite> {
  const sized = svg.replace(/<svg\b([^>]*)>/i, (_m, attrs: string) => {
    const cleaned = String(attrs).replace(/\swidth="[^"]*"/i, "").replace(/\sheight="[^"]*"/i, "")
    return `<svg${cleaned} width="40" height="40">`
  })
  const blob = new Blob([sized], { type: "image/svg+xml" })
  const sprite = await rasterizeBlob(blob)
  if (sprite.w !== 40 || sprite.h !== 40) throw new Error("unread")
  return sprite
}

export async function loadFaceSprite(id: number, signal?: AbortSignal): Promise<RgbaSprite> {
  const res = await fetchTimed(`https://api.normies.art/normie/${id}/image.svg`, { mode: "cors", signal })
  if (!res.ok) throw new Error("unread")
  const text = await res.text()
  if (!svgIsSafe(text)) throw new Error("unread")
  const parsed = rasterizeNormieSvg(text)
  if (parsed) return parsed
  return rasterizeSvgElement(text)
}

export async function loadSkinSprite(id: number, signal?: AbortSignal): Promise<SkinLoad> {
  try {
    const res = await fetchTimed(`/api/gif/arena-skin?id=${id}`, { signal })
    if (res.status === 404) return { sprite: null, reason: "missing" }
    if (!res.ok) return { sprite: null, reason: "unread" }
    const type = res.headers.get("content-type") ?? ""
    if (!type.startsWith("image/png")) return { sprite: null, reason: "unread" }
    const blob = await res.blob()
    if (blob.size > 256 * 1024) return { sprite: null, reason: "unread" }
    const sprite = await rasterizeBlob(blob)
    if (sprite.w < 1 || sprite.h < 1 || sprite.w > 64 || sprite.h > 64) return { sprite: null, reason: "unread" }
    return { sprite, reason: "ok" }
  } catch (err) {
    if (isAbort(err)) throw err
    return { sprite: null, reason: "unread" }
  }
}

export async function loadAgentInfo(id: number, signal?: AbortSignal): Promise<PublicAgent | null> {
  try {
    const res = await fetchTimed(`/api/gif/agents?id=${id}`, { signal })
    if (!res.ok) return null
    const data: unknown = await res.json()
    return publicAgentList(data)[0] ?? null
  } catch (err) {
    if (isAbort(err)) throw err
    return null
  }
}

export async function searchAgents(
  q: string,
  signal?: AbortSignal,
): Promise<{ items: PublicAgent[]; truncated: boolean } | { error: "rate" | "unread" | "bad" }> {
  try {
    const res = await fetchTimed(`/api/gif/agents?q=${encodeURIComponent(q)}`, { signal })
    if (res.status === 429) return { error: "rate" }
    if (res.status === 400) return { error: "bad" }
    if (!res.ok) return { error: "unread" }
    const data: unknown = await res.json()
    const truncated = Boolean(data && typeof data === "object" && (data as { truncated?: unknown }).truncated === true)
    return { items: publicAgentList(data), truncated }
  } catch (err) {
    if (isAbort(err)) throw err
    return { error: "unread" }
  }
}
