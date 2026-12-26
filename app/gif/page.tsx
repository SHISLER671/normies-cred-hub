import type { Metadata } from "next"

import { Chip } from "@/components/brand"
import { GifCreator } from "@/components/gif-creator/gif-creator"
import { SiteFooter } from "@/components/site-footer"
import { ZuloChromeHeader } from "@/components/zulo-chrome-header"
import { COPY } from "@/lib/gif-creator/copy"
import { parseTokenId } from "@/lib/gif-creator/token"

import "../zulo/styles.css"
import "./gif.css"

const TITLE = "GIF Creator — Normies CredHub"
const DESCRIPTION = "Fan tool. Animate a Normie's on-chain 40x40 face or Arena skin and download a pixel GIF. Not official Normies content."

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

export default async function GifPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const sp = await searchParams
  const initialId = parseTokenId(sp.id ?? null) ?? 7141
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
        <GifCreator initialId={initialId} />
      </main>
      <SiteFooter extra="GIF Creator does not connect a wallet, sign anything, or store the file." />
    </div>
  )
}
