/**
 * UI copy for the GIF Creator. American English. No exclamation marks.
 * Kept here so tests can lock the fan-tool line and the wallet/price bans.
 */
export const COPY = {
  fan: "Fan tool. Not official Normies content. The 40x40 face is on-chain; the full-body sprite is the Arena skin.",
  lede: "Load any Normie by token ID (0 to 9999) or registered agent name, then download a pixel GIF. Nothing is uploaded.",
  noSkin: "This Normie has no Arena skin yet. Showing the original face.",
  skinUnread: "Could not read the Arena skin. Showing the original face.",
  faceUnread: "Could not read that Normie. Check the token ID and try again.",
  badInput: "Enter a token ID from 0 to 9999, or an agent name.",
  noMatch: "No registered agent matches that name. Unregistered Normies are not in search. Enter a token ID from 0 to 9999.",
  pick: "More than one registered agent matches. Pick one, or enter a token ID from 0 to 9999.",
  truncated: "Showing the first 20 matches. Narrow the name, or enter a token ID.",
  rate: "Too many lookups. Wait a moment and try again.",
  lookupUnread: "Could not look up that name. You can still enter a token ID from 0 to 9999.",
  builtHere: "Built in your browser. Nothing is uploaded.",
  swap: "Swap alternates the original face and the Arena skin.",
  flip: "Face-to-Skin Flip alternates the original face and the Arena skin.",
  faceLabel: "Original face",
  skinLabel: "Arena skin",
  faceDetail: "On-chain 40x40",
  skinDetail: "Full-body sprite",
} as const
