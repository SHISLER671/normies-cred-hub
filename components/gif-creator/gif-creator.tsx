"use client"

import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react"

import { COPY } from "@/lib/gif-creator/copy"
import { type ComposedFrame, composeFrames } from "@/lib/gif-creator/compose"
import {
  BACKGROUNDS,
  backgroundRgba,
  delayCs,
  FRAMES,
  type GifSettings,
  LAYOUTS,
  MODES,
  PRESETS,
  SIZES,
  sizeScale,
  settingsToQuery,
  SPEEDS,
} from "@/lib/gif-creator/presets"
import { cleanCaption, parseAgentQuery, parseTokenId } from "@/lib/gif-creator/token"
import {
  COLORS,
  EXTRAS,
  type ExtraId,
  type FxSettings,
  fxIsOff,
  MAX_PALETTE,
  NO_FX,
  PARTICLES,
  parseHex,
  SCENES,
  toHex,
} from "@/lib/gif-creator/effects"
import {
  applyRecipe,
  describeRecipe,
  PROMPT_MAX,
  type Recipe,
  sanitizeRecipe,
  surpriseRecipe,
  wordsToRecipe,
} from "@/lib/gif-creator/recipe"
import type { PublicAgent, RgbaSprite } from "@/lib/gif-creator/types"

import type { EncodeReply } from "@/components/gif-creator/encode.worker"
import { loadAgentInfo, loadFaceSprite, loadSkinSprite, searchAgents } from "@/components/gif-creator/load-art"
import type { GifFrame } from "@/lib/gif-creator/encode"

interface BuiltGif {
  key: string
  url: string
  file: File
  bytes: number
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError"
}

/** Encode in a worker when the browser allows one, otherwise on the page. */
function makeEncoder(): { encode: (frames: GifFrame[]) => Promise<Uint8Array>; stop: () => void } {
  let worker: Worker | null = null
  try {
    worker = new Worker(new URL("./encode.worker.ts", import.meta.url), { type: "module" })
  } catch {
    worker = null
  }
  let nextId = 0
  const waiting = new Map<number, { resolve: (b: Uint8Array) => void; reject: (e: Error) => void }>()
  const fallback = async (frames: GifFrame[]) => (await import("@/lib/gif-creator/encode")).encodeGif(frames)
  if (worker) {
    worker.onmessage = (e: MessageEvent<EncodeReply>) => {
      const job = waiting.get(e.data.id)
      if (!job) return
      waiting.delete(e.data.id)
      if ("bytes" in e.data) job.resolve(e.data.bytes)
      else job.reject(new Error("encode"))
    }
    worker.onerror = () => {
      // A worker that cannot start hands its jobs back to the page.
      worker?.terminate()
      worker = null
      for (const job of waiting.values()) job.reject(new Error("worker"))
      waiting.clear()
    }
  }
  return {
    encode(frames) {
      if (!worker) return fallback(frames)
      const id = ++nextId
      const w = worker
      return new Promise<Uint8Array>((resolve, reject) => {
        waiting.set(id, { resolve, reject })
        w.postMessage({ id, frames })
      }).catch(() => fallback(frames))
    },
    stop() {
      worker?.terminate()
      worker = null
      waiting.clear()
    },
  }
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

/** Display width where every Normie pixel is a whole number of screen pixels, so the preview stays crisp. */
function crispWidth(frameW: number, scale: number, room: number, dpr: number): number {
  if (room <= 0) return frameW / dpr
  const unitsAcross = frameW / scale
  const maxDevice = Math.floor(room * dpr)
  const perUnit = Math.max(1, Math.min(scale * 2, Math.floor(maxDevice / unitsAcross)))
  return (perUnit * unitsAcross) / dpr
}

/** Starting points for "Add color": the brand gold, a violet, a coral and a mint. */
const NEW_COLORS = [
  [242, 210, 122],
  [138, 92, 194],
  [240, 120, 120],
  [110, 220, 170],
] as const

type Choice<T extends string> = { id: T; label: string; disabled?: boolean }

function ChoiceGroup<T extends string>({
  name,
  legend,
  value,
  options,
  onChange,
  hint,
}: {
  name: string
  legend: string
  value: T
  options: ReadonlyArray<Choice<T>>
  onChange: (v: T) => void
  hint?: string | null
}) {
  return (
    <fieldset className="gif-group">
      <legend>{legend}</legend>
      <div className="gif-options">
        {options.map((item) => (
          <label key={item.id} className="gif-chip" data-disabled={item.disabled ? "true" : undefined}>
            <input
              type="radio"
              name={name}
              value={item.id}
              checked={value === item.id}
              disabled={item.disabled}
              onChange={() => onChange(item.id)}
            />
            <span>{item.label}</span>
          </label>
        ))}
      </div>
      {hint ? <p className="gif-hint">{hint}</p> : null}
    </fieldset>
  )
}

export function GifCreator({
  initialId,
  initialSettings,
  initialCaption,
}: {
  initialId: number
  initialSettings: GifSettings
  initialCaption: string
}) {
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
  const [settings, setSettings] = useState<GifSettings>(initialSettings)
  const [caption, setCaption] = useState(cleanCaption(initialCaption))
  const [playing, setPlaying] = useState(true)
  const [gif, setGif] = useState<BuiltGif | null>(null)
  const [building, setBuilding] = useState(false)
  const [buildFailed, setBuildFailed] = useState(false)
  const [canShareFiles, setCanShareFiles] = useState(false)
  const [status, setStatus] = useState("")
  const [displayW, setDisplayW] = useState<number | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const gifUrlRef = useRef<string | null>(null)
  const encoderRef = useRef<ReturnType<typeof makeEncoder> | null>(null)

  const [prompt, setPrompt] = useState("")
  const [planning, setPlanning] = useState(false)
  const [planNote, setPlanNote] = useState<string | null>(null)

  const set = useCallback(<K extends keyof GifSettings>(key: K, value: GifSettings[K]) => {
    setStatus("")
    setSettings((s) => ({ ...s, [key]: value }))
  }, [])

  const text = cleanCaption(caption)
  const scale = sizeScale(settings.size)
  const frameDelay = delayCs(settings.speed)

  const frames: ComposedFrame[] = useMemo(() => {
    if (!face && !skin) return []
    return composeFrames({
      face,
      skin,
      mode: settings.mode,
      layout: settings.layout,
      preset: settings.preset,
      scale,
      background: backgroundRgba(settings.background),
      caption: text,
      shape: settings.shape,
      fx: settings.fx,
    })
  }, [face, skin, settings.mode, settings.layout, settings.preset, settings.background, settings.shape, settings.fx, scale, text])

  const buildKey = `${settingsToQuery(loadedId ?? -1, settings, text)}|${skin ? "s" : ""}`

  const setFx = useCallback((patch: Partial<FxSettings>) => {
    setStatus("")
    setPlanNote(null)
    setSettings((s) => ({ ...s, fx: { ...s.fx, ...patch } }))
  }, [])

  function toggleExtra(id: ExtraId) {
    const on = settings.fx.extras.includes(id)
    setFx({ extras: EXTRAS.map((e) => e.id).filter((e) => (e === id ? !on : settings.fx.extras.includes(e))) })
  }

  function applyLook(r: Recipe, note: string) {
    setStatus("")
    setSettings((s) => applyRecipe(s, r))
    if (r.caption) setCaption(r.caption)
    setPlanNote(note)
  }

  async function onPlan(e?: FormEvent) {
    e?.preventDefault()
    const words = prompt.trim()
    if (!words) {
      setPlanNote(COPY.promptEmpty)
      return
    }
    setPlanning(true)
    setPlanNote(null)
    try {
      const res = await fetch("/api/gif/recipe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: words.slice(0, PROMPT_MAX) }),
      })
      if (!res.ok) throw new Error("plan")
      const data = (await res.json()) as { recipe?: Recipe; source?: string; reason?: string }
      // Checked again here, so only values from the creator's own lists can reach the page.
      const recipe = sanitizeRecipe(data.recipe)
      const from = data.source === "ai" ? COPY.fromAi : data.reason === "busy" || data.reason === "resting" ? COPY.fromWordsRested : COPY.fromWords
      applyLook(recipe, `${from} ${describeRecipe(recipe)}.`)
    } catch {
      const recipe = wordsToRecipe(words)
      applyLook(recipe, `${COPY.fromWords} ${describeRecipe(recipe)}.`)
    } finally {
      setPlanning(false)
    }
  }

  function onSurprise() {
    const recipe = surpriseRecipe(Math.floor(Math.random() * 2 ** 31))
    applyLook(recipe, `${COPY.surprise} ${describeRecipe(recipe)}.`)
  }

  async function loadId(id: number) {
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setLoading(true)
    setError(null)
    setStatus("")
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

  // First load, reduced motion, and whether this phone can share a file.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(false)
    try {
      const probe = new File([new Uint8Array(1)], "probe.gif", { type: "image/gif" })
      setCanShareFiles(typeof navigator.canShare === "function" && navigator.canShare({ files: [probe] }))
    } catch {
      setCanShareFiles(false)
    }
    void loadId(initialId)
    return () => abortRef.current?.abort()
    // initialId is the only load trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialId])

  // Keep the address bar in step, so a copied link opens the same GIF.
  useEffect(() => {
    if (loadedId === null) return
    const t = window.setTimeout(() => {
      window.history.replaceState(null, "", `/gif?${settingsToQuery(loadedId, settings, text)}`)
    }, 250)
    return () => window.clearTimeout(t)
  }, [loadedId, settings, text])

  // Fit the preview to the screen at a whole number of pixels per Normie pixel.
  const first = frames[0]
  const firstW = first?.w ?? 0
  useEffect(() => {
    const stage = stageRef.current
    if (!stage || firstW === 0) return
    const measure = () => {
      const styles = window.getComputedStyle(stage)
      const room = stage.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight)
      setDisplayW(crispWidth(firstW, scale, room, window.devicePixelRatio || 1))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(stage)
    return () => ro.disconnect()
  }, [firstW, scale])

  // Preview: the exact frames the GIF holds, on the GIF's own clock.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || frames.length === 0) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    canvas.width = frames[0].w
    canvas.height = frames[0].h
    ctx.imageSmoothingEnabled = false
    const images = frames.map((f) => new ImageData(new Uint8ClampedArray(f.rgba), f.w, f.h))
    let index = 0
    ctx.putImageData(images[0], 0, 0)
    if (!playing || images.length < 2) return
    const step = frameDelay * 10
    let due = performance.now() + step
    let timer = 0
    const tick = () => {
      const now = performance.now()
      // After a background tab, start fresh instead of racing through missed frames.
      if (now - due > step * images.length) due = now
      // Advance by the schedule, not by "now", so timing never drifts from the GIF's.
      while (due <= now) {
        index = (index + 1) % images.length
        due += step
      }
      ctx.putImageData(images[index], 0, 0)
      timer = window.setTimeout(tick, Math.max(0, due - performance.now()))
    }
    timer = window.setTimeout(tick, step)
    return () => window.clearTimeout(timer)
  }, [frames, playing, frameDelay])

  // Build the GIF once the settings stop changing, so Share and Download are instant.
  useEffect(() => {
    if (frames.length === 0 || loadedId === null) return
    let cancelled = false
    setBuilding(true)
    setBuildFailed(false)
    const key = buildKey
    const t = window.setTimeout(async () => {
      try {
        encoderRef.current ??= makeEncoder()
        const bytes = await encoderRef.current.encode(frames.map((f) => ({ w: f.w, h: f.h, rgba: f.rgba, delayCs: frameDelay })))
        if (cancelled) return
        const file = new File([bytes], `normie-${loadedId}-${settings.preset}.gif`, { type: "image/gif" })
        const url = URL.createObjectURL(file)
        if (gifUrlRef.current) URL.revokeObjectURL(gifUrlRef.current)
        gifUrlRef.current = url
        setGif({ key, url, file, bytes: bytes.byteLength })
      } catch {
        if (!cancelled) setBuildFailed(true)
      } finally {
        if (!cancelled) setBuilding(false)
      }
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [frames, frameDelay, loadedId, settings.preset, buildKey])

  useEffect(
    () => () => {
      encoderRef.current?.stop()
      if (gifUrlRef.current) URL.revokeObjectURL(gifUrlRef.current)
    },
    [],
  )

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

  const ready = gif !== null && gif.key === buildKey && !building

  async function onShare() {
    if (!ready || !gif) return
    try {
      await navigator.share({ files: [gif.file], title: gif.file.name })
      setStatus(COPY.shared)
    } catch (err) {
      if (isAbort(err)) return
      setStatus(COPY.shareFailed)
    }
  }

  async function onCopyLink() {
    if (loadedId === null) return
    const link = `${window.location.origin}/gif?${settingsToQuery(loadedId, settings, text)}`
    try {
      await navigator.clipboard.writeText(link)
      setStatus(COPY.linkCopied)
    } catch {
      setStatus(COPY.linkUnread)
    }
  }

  const who = agent ? `${agent.name}${agent.type ? ` · ${agent.type}` : ""} · #${agent.tokenId}` : loadedId !== null ? `Normie #${loadedId}` : "Normie"
  const hasSkin = skin !== null
  const isFlip = settings.preset === "flip"
  const shownMode = !hasSkin ? "face" : settings.mode
  const showFace = isFlip || shownMode !== "skin"
  const showSkin = hasSkin && (isFlip || shownMode !== "face")
  const sizeLine = first
    ? `${first.w} × ${first.h} px · ${frames.length} ${frames.length === 1 ? "frame" : "frames"}${ready && gif ? ` · ${formatBytes(gif.bytes)}` : ""}`
    : ""

  const motionNote = isFlip ? (hasSkin ? COPY.flip : COPY.flipNoSkin) : shownMode === "both" && settings.layout === "swap" ? COPY.swap : null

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
          {COPY.queryHint}
        </p>
        <div className="gif-chips">
          <button className="button button-sm" type="button" onClick={() => void loadId(7141)}>
            Zulo #7141
          </button>
          <button className="button button-sm" type="button" onClick={() => void loadId(Math.floor(Math.random() * 10000))}>
            Random Normie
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

      <form className="gif-prompt" onSubmit={(e) => void onPlan(e)}>
        <label className="gif-label" htmlFor="gif-prompt">
          Describe your GIF
        </label>
        <textarea
          id="gif-prompt"
          className="gif-input gif-textarea"
          value={prompt}
          maxLength={PROMPT_MAX}
          rows={2}
          placeholder={COPY.promptPlaceholder}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault()
              void onPlan()
            }
          }}
          enterKeyHint="go"
          aria-describedby="gif-prompt-hint"
        />
        <div className="gif-form-row">
          <button className="button gif-make" type="submit" disabled={planning}>
            {planning ? "Thinking" : "Make it"}
          </button>
          <button className="button" type="button" onClick={onSurprise} disabled={planning}>
            Surprise me
          </button>
        </div>
        <p id="gif-prompt-hint" className="gif-hint" aria-live="polite">
          {planNote ?? `${COPY.promptHint} ${prompt.length}/${PROMPT_MAX}`}
        </p>
      </form>

      <div className="gif-layout">
        <section className="gif-preview" aria-label="Preview">
          <p className="gif-who" aria-live="polite">
            {loading ? "Loading the Normie." : who}
          </p>
          {skinNote ? <p className="gif-note">{skinNote}</p> : null}
          <div ref={stageRef} className="gif-stage">
            <canvas
              ref={canvasRef}
              hidden={!first}
              role="img"
              aria-label={`Animated preview of ${who}`}
              style={displayW && first ? { width: `${displayW}px`, height: `${(displayW * first.h) / first.w}px` } : undefined}
            />
            {!first && !loading ? <p className="gif-hint">{COPY.empty}</p> : null}
          </div>
          <div className="gif-meta">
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
            <button className="button button-sm" type="button" onClick={() => setPlaying((v) => !v)} aria-pressed={playing} disabled={frames.length < 2}>
              {playing ? "Pause" : "Play"}
            </button>
          </div>
          {motionNote ? <p className="gif-hint">{motionNote}</p> : null}
          <p className="gif-size">{sizeLine}</p>

          <div className="gif-actions">
            {canShareFiles ? (
              <button className="gif-cta" type="button" onClick={() => void onShare()} disabled={!ready}>
                {ready ? "Share GIF" : "Building GIF"}
              </button>
            ) : null}
            <a
              className={canShareFiles ? "button gif-save" : "gif-cta"}
              href={ready && gif ? gif.url : undefined}
              download={ready && gif ? gif.file.name : undefined}
              aria-disabled={!ready}
              onClick={(e) => {
                if (!ready) e.preventDefault()
                else setStatus(COPY.saved)
              }}
            >
              {ready || canShareFiles ? "Download GIF" : "Building GIF"}
            </a>
            <button className="button gif-link" type="button" onClick={() => void onCopyLink()} disabled={loadedId === null}>
              Copy link
            </button>
          </div>
          {buildFailed ? (
            <p className="gif-error" role="alert">
              {COPY.buildFailed}
            </p>
          ) : null}
          <p className="gif-hint gif-status" role="status">
            {status || COPY.builtHere}
          </p>
        </section>

        <section className="gif-controls" aria-label="Options">
          <ChoiceGroup
            name="gif-anim"
            legend="Animation"
            value={settings.preset}
            options={PRESETS.map((p) => ({ id: p.id, label: p.label, disabled: p.id === "flip" && !hasSkin && !loading }))}
            onChange={(v) => set("preset", v)}
          />

          <div className="gif-fx">
            <div className="gif-fx-head">
              <h2>Effects</h2>
              <button
                className="button button-sm"
                type="button"
                onClick={() => setFx(NO_FX)}
                disabled={fxIsOff(settings.fx)}
              >
                Clear effects
              </button>
            </div>
            <ChoiceGroup name="gif-scene" legend="Scene" value={settings.fx.scene} options={SCENES} onChange={(v) => setFx({ scene: v })} />
            <ChoiceGroup
              name="gif-particles"
              legend="Particles"
              value={settings.fx.particles}
              options={PARTICLES}
              onChange={(v) => setFx({ particles: v })}
            />
            <ChoiceGroup
              name="gif-color"
              legend="Color"
              value={settings.fx.color}
              options={COLORS}
              onChange={(v) => setFx({ color: v })}
              hint={settings.fx.color === "invert" ? COPY.flashHint : null}
            />
            <fieldset className="gif-group">
              <legend>Extras</legend>
              <div className="gif-options">
                {EXTRAS.map((item) => (
                  <label key={item.id} className="gif-chip">
                    <input type="checkbox" checked={settings.fx.extras.includes(item.id)} onChange={() => toggleExtra(item.id)} />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="gif-group">
              <legend>Effect colors</legend>
              <div className="gif-palette">
                {settings.fx.palette.map((c, i) => (
                  <span key={`${i}-${toHex(c)}`} className="gif-paint">
                    <input
                      type="color"
                      value={`#${toHex(c)}`}
                      aria-label={`Effect color ${i + 1}`}
                      onChange={(e) => {
                        const next = parseHex(e.target.value)
                        if (!next) return
                        setFx({ palette: settings.fx.palette.map((p, j) => (j === i ? next : p)) })
                      }}
                    />
                    <button
                      type="button"
                      className="gif-paint-x"
                      aria-label={`Remove effect color ${i + 1}`}
                      onClick={() => setFx({ palette: settings.fx.palette.filter((_, j) => j !== i) })}
                    >
                      ×
                    </button>
                  </span>
                ))}
                {settings.fx.palette.length < MAX_PALETTE ? (
                  <button
                    className="button button-sm"
                    type="button"
                    onClick={() => setFx({ palette: [...settings.fx.palette, NEW_COLORS[settings.fx.palette.length % NEW_COLORS.length]] })}
                  >
                    Add color
                  </button>
                ) : null}
              </div>
              <p className="gif-hint">{COPY.paletteHint}</p>
            </fieldset>
          </div>

          <ChoiceGroup
            name="gif-art"
            legend="Art"
            value={shownMode}
            options={MODES.map((m) => ({ id: m.id, label: m.label, disabled: isFlip || (m.id !== "face" && !hasSkin) }))}
            onChange={(v) => set("mode", v)}
            hint={isFlip ? COPY.artFlip : null}
          />

          {shownMode === "both" && !isFlip ? (
            <ChoiceGroup name="gif-layout" legend="Both" value={settings.layout} options={LAYOUTS} onChange={(v) => set("layout", v)} />
          ) : null}

          <fieldset className="gif-group">
            <legend>Background</legend>
            <div className="gif-swatches">
              {BACKGROUNDS.map((item) => (
                <label key={item.id} className="gif-swatch" title={item.label}>
                  <input
                    type="radio"
                    name="gif-bg"
                    value={item.id}
                    checked={settings.background === item.id}
                    onChange={() => set("background", item.id)}
                    aria-label={item.label}
                  />
                  <span
                    aria-hidden="true"
                    className={item.id === "transparent" ? "gif-clear" : undefined}
                    style={item.id === "transparent" ? undefined : { background: `rgb(${item.rgba[0]} ${item.rgba[1]} ${item.rgba[2]})` }}
                  />
                </label>
              ))}
            </div>
          </fieldset>

          <ChoiceGroup name="gif-speed" legend="Speed" value={settings.speed} options={SPEEDS} onChange={(v) => set("speed", v)} />
          <ChoiceGroup name="gif-size" legend="Size" value={settings.size} options={SIZES} onChange={(v) => set("size", v)} />
          <ChoiceGroup
            name="gif-shape"
            legend="Shape"
            value={settings.shape}
            options={FRAMES}
            onChange={(v) => set("shape", v)}
            hint={settings.shape === "square" ? COPY.square : null}
          />

          <div className="gif-group">
            <label className="gif-label" htmlFor="gif-caption">
              Caption
            </label>
            <input
              id="gif-caption"
              className="gif-input"
              value={caption}
              maxLength={28}
              placeholder="Optional, up to 28 characters"
              autoCapitalize="characters"
              onChange={(e) => setCaption(e.target.value)}
              aria-describedby="gif-caption-hint"
            />
            <p id="gif-caption-hint" className="gif-hint">
              {COPY.captionHint} {text.length}/28
            </p>
          </div>
        </section>
      </div>
    </div>
  )
}
