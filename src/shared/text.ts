const segmenter = new Intl.Segmenter("ko", { granularity: "grapheme" });

/** Grapheme-cluster length; client and server must count identically. */
export function graphemeLength(s: string): number {
  let n = 0;
  for (const _ of segmenter.segment(s)) n++;
  return n;
}
