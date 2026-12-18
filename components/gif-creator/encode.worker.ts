/// Builds the GIF off the main thread, so the preview and buttons stay smooth on a phone.
import { encodeGif, type GifFrame } from "@/lib/gif-creator/encode"

export interface EncodeRequest {
  id: number
  frames: GifFrame[]
}

export type EncodeReply = { id: number; bytes: Uint8Array } | { id: number; error: true }

const scope = globalThis as unknown as {
  onmessage: ((e: MessageEvent<EncodeRequest>) => void) | null
  postMessage: (message: EncodeReply, transfer?: Transferable[]) => void
}

scope.onmessage = (e) => {
  const { id, frames } = e.data
  try {
    const bytes = encodeGif(frames)
    scope.postMessage({ id, bytes }, [bytes.buffer])
  } catch {
    scope.postMessage({ id, error: true })
  }
}
