/** A tightly packed RGBA sprite. Alpha below 128 is treated as clear when composing. */
export interface RgbaSprite {
  w: number
  h: number
  rgba: Uint8Array
}

export interface PublicAgent {
  tokenId: number
  name: string
  type?: string
}
