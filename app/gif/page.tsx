import type { Metadata } from "next"

import { Chip } from "@/components/brand"
import { GifCreator } from "@/components/gif-creator/gif-creator"
import { SiteFooter } from "@/components/site-footer"
import { ZuloChromeHeader } from "@/components/zulo-chrome-header"
import { COPY } from "@/lib/gif-creator/copy"
import { settingsFromParams } from "@/lib/gif-creator/presets"
import { cleanCaption, parseTokenId } from "@/lib/gif-creator/token"

import "../zulo/styles.css"
import "./gif.css"

const TITLE = "GIF Creator — Normies CredHub"
const DESCRIPTION = "Fan tool. Animate a Normie's on-chain 40x40 face or Arena skin, then share or save a crisp pixel GIF. Not official Normies content."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/gif" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/gif",
    images: [{ url: "/og.png", width: 1200, height: 630 }],
  },
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
}

type Search = Record<string, string | string[] | undefined>

function first(v: string | string[] | undefined): string | null {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null)
}

export default async function GifPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams
  const initialId = parseTokenId(first(sp.id)) ?? 7141
  const initialSettings = settingsFromParams((key) => first(sp[key]))
  const initialCaption = cleanCaption(first(sp.text) ?? "")
  return (
    <div className="zulo-chrome gif-page">
      <ZuloChromeHeader active="gif" showActiveNormie={false} />
      <div className="header-spacer" aria-hidden />
      <main className="gif-main">
        <header className="gif-intro">
          <p className="hh-tags">
            <Chip>Fan tool</Chip>
            <Chip>Read-only</Chip>
          </p>
          <h1 className="gif-title">GIF Creator</h1>
          <p className="gif-lede">{COPY.lede}</p>
          <p className="gif-fan">{COPY.fan}</p>
        </header>
        <GifCreator initialId={initialId} initialSettings={initialSettings} initialCaption={initialCaption} />
      </main>
      <SiteFooter extra="GIF Creator does not connect a wallet, sign anything, or store the file." />
    </div>
  )
}
