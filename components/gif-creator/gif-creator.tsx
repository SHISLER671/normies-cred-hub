"use client"

import { useEffect, useRef, useState } from "react"

import { COPY } from "@/lib/gif-creator/copy"
import { composeFrame } from "@/lib/gif-creator/compose"
import {
  BACKGROUNDS,
  backgroundRgba,
  delayCs,
  FRAME_COUNT,
  GIF_SCALE,
  LAYOUTS,
  MODES,
  PRESETS,
  SPEEDS,
  type BackgroundId,
  type LayoutId,
  type ModeId,
  type PresetId,
  type SpeedId,
} from "@/lib/gif-creator/presets"
import { cleanCaption, parseAgentQuery, parseTokenId } from "@/lib/gif-creator/token"
import type { PublicAgent, RgbaSprite } from "@/lib/gif-creator/types"

import { loadAgentInfo, loadFaceSprite, loadSkinSprite, searchAgents } from "@/components/gif-creator/load-art"

const FILE_PART = { face: "original-face", skin: "arena-skin", both: "both" } as const

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError"
}

export function GifCreator({ initialId }: { initialId: number }) {
  const [query, setQuery] = useState(String(initialId))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [skinNote, setSkinNote] = useState<string | null>(null)
  const [agent, setAgent] = useState<PublicAgent | null>(null)
  const [loadedId, setLoadedId] = useState<number | null>(null)
  const [face, setFace] = useState<RgbaSprite | null>(null)
  const [skin, setSkin] = useState<RgbaSprite | null>(null)
  const [matches, setMatches] = useState<PublicAgent[]>([])
  const [truncated, setTruncated] = useState(false)
  const [mode, setMode] = useState<ModeId>("both")
  const [layout, setLayout] = useState<LayoutId>("beside")
  const [preset, setPreset] = useState<PresetId>("bounce")
  const [speed, setSpeed] = useState<SpeedId>("normal")
  const [background, setBackground] = useState<BackgroundId>("dark")
  const [caption, setCaption] = useState("")
  const [playing, setPlaying] = useState(true)
  const [building, setBuilding] = useState(false)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const view = useRef({ face, skin, mode, layout, preset, speed, background, caption, playing })
  view.current = { face, skin, mode, layout, preset, speed, background, caption, playing }

  async function loadId(id: number) {
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setLoading(true)
    setError(null)
    setMatches([])
    setTruncated(false)
    setQuery(String(id))
    try {
      const [faceSprite, skinLoad, info] = await Promise.all([
        loadFaceSprite(id, ac.signal),
        loadSkinSprite(id, ac.signal),
        loadAgentInfo(id, ac.signal),
      ])
      if (ac.signal.aborted) return
      setFace(faceSprite)
      setSkin(skinLoad.sprite)
      setAgent(info && info.tokenId === id ? info : null)
      setLoadedId(id)
      setSkinNote(skinLoad.reason === "missing" ? COPY.noSkin : skinLoad.reason === "unread" ? COPY.skinUnread : null)
      if (skinLoad.reason !== "ok" && (mode === "skin" || mode === "both")) setMode("face")
      window.history.replaceState(null, "", `/gif?id=${id}`)
    } catch (err) {
      if (isAbort(err) || ac.signal.aborted) return
      setFace(null)
      setSkin(null)
      setAgent(null)
      setLoadedId(null)
      setSkinNote(null)
      setError(COPY.faceUnread)
    } finally {
      if (!ac.signal.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)")
    if (mq.matches) setPlaying(false)
    void loadId(initialId)
    return () => abortRef.current?.abort()
    // initialId is the only load trigger; loadId closes over the latest mode on purpose for the skin fallback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialId])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let raf = 0
    let last = 0
    let frame = 0

    const paint = (index: number) => {
      const v = view.current
      if (!v.face && !v.skin) return
      const composed = composeFrame({
        face: v.face,
        skin: v.skin,
        mode: v.mode,
        layout: v.layout,
        preset: v.preset,
        frame: index,
        scale: GIF_SCALE,
        background: backgroundRgba(v.background),
        caption: cleanCaption(v.caption),
      })
      if (canvas.width !== composed.w) canvas.width = composed.w
      if (canvas.height !== composed.h) canvas.height = composed.h
      const ctx = canvas.getContext("2d")
      if (!ctx) return
      ctx.imageSmoothingEnabled = false
      ctx.putImageData(new ImageData(new Uint8ClampedArray(composed.rgba), composed.w, composed.h), 0, 0)
    }

    const tick = (now: number) => {
      const v = view.current
      const wait = delayCs(v.speed) * 10
      if (v.playing && now - last >= wait) {
        last = now
        frame = (frame + 1) % FRAME_COUNT
        paint(frame)
      }
      raf = requestAnimationFrame(tick)
    }

    paint(0)
    if (!view.current.playing) return
    last = performance.now()
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [face, skin, mode, layout, preset, speed, background, caption, playing])

  async function runQuery(rawInput: string) {
    const raw = rawInput.trim()
    setQuery(raw)
    const id = parseTokenId(raw)
    if (id !== null) {
      await loadId(id)
      return
    }
    const q = parseAgentQuery(raw)
    if (!q) {
      setError(COPY.badInput)
      setMatches([])
      return
    }
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setLoading(true)
    setError(null)
    try {
      const found = await searchAgents(q, ac.signal)
      if (ac.signal.aborted) return
      if ("error" in found) {
        setError(found.error === "rate" ? COPY.rate : found.error === "bad" ? COPY.badInput : COPY.lookupUnread)
        setMatches([])
        return
      }
      if (found.items.length === 0) {
        setError(COPY.noMatch)
        setMatches([])
        setTruncated(false)
        return
      }
      if (found.items.length === 1) {
        await loadId(found.items[0].tokenId)
        return
      }
      setMatches(found.items)
      setTruncated(found.truncated)
    } catch (err) {
      if (!isAbort(err)) setError(COPY.lookupUnread)
    } finally {
      if (!ac.signal.aborted) setLoading(false)
    }
  }

  async function onDownload() {
    if (!face || building) return
    setBuilding(true)
    try {
      const bg = backgroundRgba(background)
      const text = cleanCaption(caption)
      const delay = delayCs(speed)
      const frames = []
      for (let i = 0; i < FRAME_COUNT; i++) {
        const composed = composeFrame({ face, skin, mode, layout, preset, frame: i, scale: GIF_SCALE, background: bg, caption: text })
        frames.push({ w: composed.w, h: composed.h, rgba: composed.rgba, delayCs: delay })
      }
      const { encodeGif } = await import("@/lib/gif-creator/encode")
      const gif = encodeGif(frames)
      const blob = new Blob([gif], { type: "image/gif" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      const id = loadedId ?? initialId
      a.href = url
      a.download = `normie-${id}-${FILE_PART[mode]}.gif`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } finally {
      setBuilding(false)
    }
  }

  const who = agent ? `${agent.name}${agent.type ? ` · ${agent.type}` : ""} · #${agent.tokenId}` : loadedId !== null ? `Normie #${loadedId}` : "Normie"
  const showFace = mode !== "skin" || !skin
  const showSkin = mode !== "face" && Boolean(skin)
  const motionNote = preset === "flip" && face && skin && mode === "both" ? COPY.flip : mode === "both" && layout === "swap" && skin ? COPY.swap : null

  return (
    <div className="gif-tool">
      <form
        className="gif-form"
        onSubmit={(e) => {
          e.preventDefault()
          void runQuery(query)
        }}
      >
        <label className="gif-label" htmlFor="gif-query">
          Token ID or agent name
        </label>
        <div className="gif-form-row">
          <input
            id="gif-query"
            className="gif-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="7141 or Zulo"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={40}
            enterKeyHint="search"
            aria-describedby="gif-hint"
          />
          <button className="button" type="submit" disabled={loading}>
            {loading ? "Loading" : "Load"}
          </button>
        </div>
        <p id="gif-hint" className="gif-hint">
          Registered names search the public agent list. Any token ID from 0 to 9999 loads, registered or not.
        </p>
        <div className="gif-chips">
          <button className="button button-sm" type="button" onClick={() => void loadId(7141)}>
            Zulo #7141
          </button>
          <button className="button button-sm" type="button" onClick={() => void runQuery("Obvel")}>
            Obvel
          </button>
        </div>
      </form>

      {error ? (
        <p className="gif-error" role="alert">
          {error}
        </p>
      ) : null}

      {matches.length > 1 ? (
        <div className="gif-picker-wrap">
          <p className="gif-hint">{COPY.pick}</p>
          {truncated ? <p className="gif-hint">{COPY.truncated}</p> : null}
          <ul className="gif-picker">
            {matches.map((hit) => (
              <li key={hit.tokenId}>
                <button className="gif-choice" type="button" onClick={() => void loadId(hit.tokenId)}>
                  {hit.name}
                  {hit.type ? ` · ${hit.type}` : ""} · #{hit.tokenId}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="gif-who" aria-live="polite">
        {loading ? "Loading the Normie." : who}
      </p>
      {skinNote ? <p className="gif-note">{skinNote}</p> : null}

      <div className="gif-stage-wrap">
        <div className="gif-stage">
          <canvas ref={canvasRef} hidden={!face} role="img" aria-label={`Animated preview of ${who}`} />
        </div>
        <div className="gif-legend">
          {showFace ? (
            <span>
              <b>{COPY.faceLabel}</b>
              <span>{COPY.faceDetail}</span>
            </span>
          ) : null}
          {showSkin ? (
            <span>
              <b>{COPY.skinLabel}</b>
              <span>{COPY.skinDetail}</span>
            </span>
          ) : null}
        </div>
        {motionNote ? <p className="gif-hint">{motionNote}</p> : null}
        <button className="button button-sm" type="button" onClick={() => setPlaying((v) => !v)} aria-pressed={playing}>
          {playing ? "Pause preview" : "Play preview"}
        </button>
      </div>

      <div className="gif-download-bar">
        <button className="gif-download" type="button" onClick={() => void onDownload()} disabled={!face || loading || building}>
          {building ? "Building GIF" : "Download GIF"}
        </button>
        <p className="gif-hint">{COPY.builtHere}</p>
      </div>

      <fieldset className="gif-group">
        <legend>Art</legend>
        <div className="gif-options" role="group" aria-label="Art">
          {MODES.map((item) => (
            <button key={item.id} className="button button-sm" type="button" aria-pressed={mode === item.id} onClick={() => setMode(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        {mode === "both" ? (
          <div className="gif-options" role="group" aria-label="Both layout">
            {LAYOUTS.map((item) => (
              <button key={item.id} className="button button-sm" type="button" aria-pressed={layout === item.id} onClick={() => setLayout(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
      </fieldset>

      <fieldset className="gif-group">
        <legend>Animation</legend>
        <div className="gif-options">
          {PRESETS.map((item) => (
            <button key={item.id} className="button button-sm" type="button" aria-pressed={preset === item.id} onClick={() => setPreset(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="gif-group">
        <legend>Background</legend>
        <div className="gif-swatches">
          {BACKGROUNDS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="gif-swatch"
              aria-pressed={background === item.id}
              aria-label={item.label}
              title={item.label}
              onClick={() => setBackground(item.id)}
              style={item.id === "transparent" ? undefined : { background: `rgb(${item.rgba[0]} ${item.rgba[1]} ${item.rgba[2]})` }}
            >
              {item.id === "transparent" ? <i className="gif-clear" aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="gif-group">
        <legend>Speed</legend>
        <div className="gif-options">
          {SPEEDS.map((item) => (
            <button key={item.id} className="button button-sm" type="button" aria-pressed={speed === item.id} onClick={() => setSpeed(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="gif-group">
        <label className="gif-label" htmlFor="gif-caption">
          Caption
        </label>
        <input
          id="gif-caption"
          className="gif-input"
          value={caption}
          maxLength={28}
          placeholder="Optional short caption"
          onChange={(e) => setCaption(e.target.value)}
        />
      </div>

    </div>
  )
}
