export type Species = "bird" | "mouse";
export type HanbokColor = "dahong" | "jjok" | "songhwa" | "yeondu" | "bunhong";
export type GrudgeState = "written" | "delivered" | "promised" | "declined" | "resolved" | "burned";
export type ThanksState = "sent" | "locked";
export type Emote = "fire" | "angry" | "pray" | "laugh" | "cry";

export interface PublicUser {
  id: string;
  nickname: string;
  species: Species;
  color: HanbokColor;
}

export interface Grudge {
  id: string;
  author_id: string;
  recipient_nick: string;
  recipient_id: string | null;
  content: string;
  condition: string;
  state: GrudgeState;
  burn_public: 0 | 1 | null;
  hidden: 0 | 1;
  created_at: number;
  updated_at: number;
  burned_at: number | null;
}

export interface Thanks {
  id: string;
  author_id: string;
  recipient_nick: string;
  recipient_id: string | null;
  content: string;
  is_public: 0 | 1;
  state: ThanksState;
  hidden: 0 | 1;
  created_at: number;
  locked_at: number | null;
}

export type GrudgeView = Omit<Grudge, "author_id" | "recipient_id"> & {
  authorNick: string;
  authorSpecies: Species;
  authorColor: HanbokColor;
};

export type ThanksView = Omit<Thanks, "author_id" | "recipient_id"> & {
  authorNick: string;
  authorSpecies: Species;
  authorColor: HanbokColor;
};
