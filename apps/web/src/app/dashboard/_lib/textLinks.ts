/** A piece of a notice's text: plain, or a web address to follow. */
export interface TextPiece {
  text: string;
  href?: string;
}

// A web address as people write it. What closes the sentence around it is not part of it.
const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const TRAILING = /[.,;:!?'"\u201c\u201d\u2026]+$/;

/** An address without the punctuation after it, and without a bracket that was opened before it. */
function trimAddress(found: string): string {
  let address = found.replace(TRAILING, "");
  while (address.endsWith(")") && address.split(")").length > address.split("(").length) address = address.slice(0, -1).replace(TRAILING, "");
  return address;
}

/** The text in pieces, its web addresses (http, https, www) as links; anything else stays the text it is. */
export function textPieces(text: string): TextPiece[] {
  const pieces: TextPiece[] = [];
  let from = 0;
  for (const match of text.matchAll(ADDRESS)) {
    const address = trimAddress(match[0]);
    const href = /^www\./i.test(address) ? `https://${address}` : address;
    if (!URL.canParse(href)) continue;
    if (match.index > from) pieces.push({ text: text.slice(from, match.index) });
    pieces.push({ text: address, href });
    from = match.index + address.length;
  }
  if (from < text.length) pieces.push({ text: text.slice(from) });
  return pieces;
}
