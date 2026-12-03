import type { GrudgeView, Thanks, ThanksView, Grudge, HanbokColor, Species } from "../../shared/types";

export type AuthorInfo = { authorNick: string; authorSpecies: Species; authorColor: HanbokColor };
export type GrudgeRow = Grudge & AuthorInfo;
export type ThanksRow = Thanks & AuthorInfo;

export function toGrudgeView(r: GrudgeRow): GrudgeView {
  const { author_id: _a, recipient_id: _r, ...rest } = r;
  return rest;
}

export function toThanksView(r: ThanksRow): ThanksView {
  const { author_id: _a, recipient_id: _r, ...rest } = r;
  return rest;
}

/** SELECT fragment joining the author's public profile. */
export const AUTHOR_COLS = "u.nickname AS authorNick, u.species AS authorSpecies, u.color AS authorColor";
