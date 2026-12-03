import * as Phaser from "phaser";
import { EMOTES, MAP_H, MAP_W, MAX_FIRE, type Peer } from "@shared/protocol";
import type { Emote, HanbokColor, Species } from "@shared/types";
import type { CampfireClient } from "../net/campfire-client";
import { INTERP_DELAY_MS, interpolate, pushSample, type Sample } from "./interp";
import { recolor } from "./palette";

const FRAME = 32;
const SPEED = 90; // px/s, keyboard and tap-to-walk
const SNAP_PX = 48; // own position is corrected only when the server disagrees by more than this
const SETTLE_MS = 1000; // …and only after we stopped sending moves (in-flight mv lag is not divergence)
const EMOTE_MS = 2000;
const FIRE_X = MAP_W / 2;
const FIRE_Y = 262; // feet of the fire sprite, inside the dirt ring of bg-campfire
const MIN_Y = 206; // top edge of the grass
const FONT = '-apple-system,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif';

interface Avatar {
  sprite: Phaser.GameObjects.Sprite;
  label: Phaser.GameObjects.Text; // created once per peer, moved every frame
  emote: Phaser.GameObjects.Image | null;
  emoteTimer: Phaser.Time.TimerEvent | null;
  samples: Sample[];
  tex: string;
  drawn: { x: number; y: number };
}

const clampX = (x: number) => Phaser.Math.Clamp(x, 8, MAP_W - 8);
const clampY = (y: number) => Phaser.Math.Clamp(y, MIN_Y, MAP_H - 2);
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

class CampfireScene extends Phaser.Scene {
  private avatars = new Map<string, Avatar>();
  private self: { x: number; y: number } | null = null;
  private target: { x: number; y: number } | null = null;
  private lastLocalMove = -Infinity;
  private fire!: Phaser.GameObjects.Sprite;
  private keys!: Record<"UP" | "DOWN" | "LEFT" | "RIGHT" | "W" | "A" | "S" | "D", Phaser.Input.Keyboard.Key>;
  private unsub: Array<() => void> = [];
  private ready = false;
  private queuedFly = false;
  /** `/play?fps=1`: FPS overlay for the manual low-end phone check (README). */
  private fpsText: Phaser.GameObjects.Text | null = null;
  private fpsAt = 0;

  constructor(private readonly client: CampfireClient) {
    super("campfire");
  }

  preload(): void {
    const base = `${import.meta.env.BASE_URL}sprites/`;
    this.load.image("bg", `${base}bg-campfire.png`);
    this.load.spritesheet("campfire", `${base}campfire.png`, { frameWidth: 48, frameHeight: 48 });
    this.load.spritesheet("emotes", `${base}emotes.png`, { frameWidth: 16, frameHeight: 16 });
    this.load.image("bird-raw", `${base}bird.png`);
    this.load.image("mouse-raw", `${base}mouse.png`);
  }

  create(): void {
    this.add.image(0, 0, "bg").setOrigin(0, 0);
    this.anims.create({ key: "fire-burn", frames: this.anims.generateFrameNumbers("campfire", { start: 0, end: 3 }), frameRate: 8, repeat: -1 });
    this.fire = this.add.sprite(FIRE_X, FIRE_Y, "campfire").setOrigin(0.5, 1).setDepth(FIRE_Y).play("fire-burn");
    this.setFire(this.client.fire, false);

    const kb = this.input.keyboard!;
    this.keys = {
      ...(kb.addKeys("UP,DOWN,LEFT,RIGHT", true) as Record<"UP" | "DOWN" | "LEFT" | "RIGHT", Phaser.Input.Keyboard.Key>),
      // no capture for letters: keep the page usable (e.g. typing elsewhere)
      ...(kb.addKeys("W,A,S,D", false) as Record<"W" | "A" | "S" | "D", Phaser.Input.Keyboard.Key>),
    };
    this.input.on(Phaser.Input.Events.POINTER_DOWN, (p: Phaser.Input.Pointer) => {
      this.target = { x: clampX(p.worldX), y: clampY(p.worldY) };
    });

    const c = this.client;
    this.unsub.push(
      c.on("init", () => this.rebuild()),
      c.on("join", ({ p }) => this.addAvatar(p)),
      c.on("leave", ({ id }) => this.removeAvatar(id)),
      c.on("st", ({ ps }) => {
        const now = performance.now();
        for (const [id, x, y] of ps) {
          if (id === c.you) this.correctSelf(x, y, now);
          else {
            const a = this.avatars.get(id);
            if (a) pushSample(a.samples, { t: now, x, y });
          }
        }
      }),
      c.on("emo", ({ id, e }) => {
        if (id !== c.you) this.showEmote(id, e); // own emote was shown when the button was pressed
      }),
      c.on("burned", ({ fire }) => this.setFire(fire, true)),
    );
    this.events.once(Phaser.Scenes.Events.DESTROY, () => this.unsub.splice(0).forEach((u) => u()));
    if (c.you) this.rebuild(); // init arrived before the scene finished loading
    if (new URLSearchParams(location.search).get("fps") === "1") {
      this.fpsText = this.add.text(4, 4, "", { fontFamily: "monospace", fontSize: "12px", color: "#9f9", backgroundColor: "#000a" }).setDepth(1e6);
    }
    this.ready = true;
    if (this.queuedFly) this.flyPaper();
  }

  update(_time: number, deltaMs: number): void {
    const now = performance.now();
    if (this.fpsText && now - this.fpsAt > 500) {
      this.fpsAt = now;
      this.fpsText.setText(`${this.game.loop.actualFps.toFixed(0)} fps · ${this.avatars.size}명`);
    }
    const dt = Math.min(deltaMs, 100) / 1000;
    this.stepSelf(dt, now);
    const renderT = now - INTERP_DELAY_MS;
    for (const [id, a] of this.avatars) {
      if (id === this.client.you) continue;
      const { x, y } = interpolate(a.samples, renderT);
      this.place(a, x, y, dt);
    }
  }

  // ───────── public API for the page ─────────

  showSelfEmote(e: Emote): void {
    if (this.client.you) this.showEmote(this.client.you, e);
  }

  /** Paper flies from my avatar into the fire (reduced motion: it just fades where I stand). */
  flyPaper(): void {
    if (!this.ready || !this.self) {
      this.queuedFly = true;
      return;
    }
    this.queuedFly = false;
    const from = { x: this.self.x, y: this.self.y - 20 };
    const paper = this.add.rectangle(from.x, from.y, 8, 10, 0xfff3d6).setStrokeStyle(1, 0x3b2f24).setDepth(5000);
    if (reducedMotion()) {
      this.tweens.add({ targets: paper, alpha: 0, duration: 900, onComplete: () => paper.destroy() });
      return;
    }
    const to = { x: FIRE_X, y: FIRE_Y - 18 };
    const arc = Math.min(from.y, to.y) - 50;
    const t = { k: 0 };
    this.tweens.add({
      targets: t,
      k: 1,
      duration: 1000,
      ease: "Sine.easeInOut",
      onUpdate: () => {
        const k = t.k;
        // quadratic Bézier: from → (mid, arc) → fire
        const mx = (from.x + to.x) / 2;
        paper.x = (1 - k) ** 2 * from.x + 2 * (1 - k) * k * mx + k * k * to.x;
        paper.y = (1 - k) ** 2 * from.y + 2 * (1 - k) * k * arc + k * k * to.y;
        paper.angle = k * 540;
        paper.setScale(1 - k * 0.6);
      },
      onComplete: () => {
        paper.destroy();
        this.tweens.add({ targets: this.fire, scale: this.fire.scale * 1.25, duration: 160, yoyo: true });
      },
    });
  }

  // ───────── internals ─────────

  private setFire(level: number, animate: boolean): void {
    const scale = 1 + Phaser.Math.Clamp(level, 0, MAX_FIRE) / MAX_FIRE;
    if (animate) this.tweens.add({ targets: this.fire, scale, duration: 600, ease: "Sine.easeOut" });
    else this.fire.setScale(scale);
  }

  /** One recoloured sheet per (species, color) — at most 10, shared by every avatar using it. */
  private texture(species: Species, color: HanbokColor): string {
    const key = `${species}-${color}`;
    if (this.textures.exists(key)) return key;
    const src = this.textures.get(`${species}-raw`).getSourceImage() as HTMLImageElement;
    const canvas = document.createElement("canvas");
    canvas.width = src.width;
    canvas.height = src.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(src, 0, 0);
    ctx.putImageData(recolor(ctx.getImageData(0, 0, canvas.width, canvas.height), color), 0, 0);
    const tex = this.textures.addCanvas(key, canvas)!;
    const cols = Math.floor(canvas.width / FRAME);
    for (let i = 0; i < cols * Math.floor(canvas.height / FRAME); i++) tex.add(i, 0, (i % cols) * FRAME, Math.floor(i / cols) * FRAME, FRAME, FRAME);
    const frames = (ns: number[]) => ns.map((frame) => ({ key, frame }));
    this.anims.create({ key: `${key}-idle`, frames: frames([0, 1]), frameRate: 2, repeat: -1 });
    this.anims.create({ key: `${key}-walk`, frames: frames([cols, cols + 1, cols + 2, cols + 3]), frameRate: 8, repeat: -1 });
    return key;
  }

  /** `init` (first connect or reconnect): the peer map is replaced wholesale — no ghosts survive. */
  private rebuild(): void {
    for (const id of [...this.avatars.keys()]) this.removeAvatar(id);
    const c = this.client;
    const me = c.you ? c.peers.get(c.you) : undefined;
    if (me) {
      if (!this.self) this.self = { x: me.x, y: me.y }; // first time: the server's spawn point
      else c.move(Math.round(this.self.x), Math.round(this.self.y)); // reconnect: stay where we were
    }
    for (const p of c.peers.values()) this.addAvatar(p);
    this.setFire(c.fire, false); // resync after reconnect / room change
  }

  private addAvatar(p: Peer): void {
    this.removeAvatar(p.id);
    const tex = this.texture(p.species, p.color);
    const isMe = p.id === this.client.you;
    const pos = isMe && this.self ? this.self : p;
    const sprite = this.add.sprite(pos.x, pos.y, tex, 0).setOrigin(0.5, 30 / FRAME).play(`${tex}-idle`);
    const label = this.add
      .text(pos.x, pos.y - 30, p.nick, {
        fontFamily: FONT,
        fontSize: "11px",
        color: isMe ? "#ffe9a8" : "#f3ead7",
        stroke: "#1a1410",
        strokeThickness: 3,
        resolution: 2,
      })
      .setOrigin(0.5, 1)
      .setDepth(10000);
    label.texture.setFilter(Phaser.Textures.FilterMode.LINEAR); // pixelArt would make Hangul jagged

    const now = performance.now();
    this.avatars.set(p.id, { sprite, label, emote: null, emoteTimer: null, samples: [{ t: now, x: p.x, y: p.y }], tex, drawn: { ...pos } });
  }

  private removeAvatar(id: string): void {
    const a = this.avatars.get(id);
    if (!a) return;
    a.emoteTimer?.remove();
    a.emote?.destroy();
    a.sprite.destroy();
    a.label.destroy();
    this.avatars.delete(id);
  }

  private showEmote(id: string, e: Emote): void {
    const a = this.avatars.get(id);
    if (!a) return;
    a.emoteTimer?.remove();
    a.emote?.destroy();
    a.emote = this.add.image(a.drawn.x, a.drawn.y - 52, "emotes", EMOTES.indexOf(e)).setDepth(10001);
    a.emoteTimer = this.time.delayedCall(EMOTE_MS, () => {
      a.emote?.destroy();
      a.emote = null;
      a.emoteTimer = null;
    });
  }

  private correctSelf(x: number, y: number, now: number): void {
    if (!this.self || now - this.lastLocalMove < SETTLE_MS) return;
    if (Math.hypot(this.self.x - x, this.self.y - y) > SNAP_PX) {
      this.self = { x, y };
      this.target = null;
    }
  }

  /** Client-side prediction: the local avatar moves at once; the server hears about it via throttled `mv`. */
  private stepSelf(dt: number, now: number): void {
    const me = this.client.you ? this.avatars.get(this.client.you) : undefined;
    if (!me || !this.self) return;
    const k = this.keys;
    let dx = (k.RIGHT.isDown || k.D.isDown ? 1 : 0) - (k.LEFT.isDown || k.A.isDown ? 1 : 0);
    let dy = (k.DOWN.isDown || k.S.isDown ? 1 : 0) - (k.UP.isDown || k.W.isDown ? 1 : 0);
    let step = SPEED * dt;
    if (dx || dy) this.target = null;
    else if (this.target) {
      dx = this.target.x - this.self.x;
      dy = this.target.y - this.self.y;
      const d = Math.hypot(dx, dy);
      if (d <= step) {
        step = d;
        this.target = null;
      }
    }
    const len = Math.hypot(dx, dy);
    if (len > 0 && step > 0) {
      const nx = clampX(this.self.x + (dx / len) * step);
      const ny = clampY(this.self.y + (dy / len) * step);
      if (nx !== this.self.x || ny !== this.self.y) {
        this.self = { x: nx, y: ny };
        this.lastLocalMove = now;
        this.client.move(Math.round(nx), Math.round(ny));
      }
    }
    this.place(me, this.self.x, this.self.y, dt);
  }

  private place(a: Avatar, x: number, y: number, dt: number): void {
    const dx = x - a.drawn.x;
    const moving = dt > 0 && Math.hypot(dx, y - a.drawn.y) / dt > 5;
    if (dx < -0.01) a.sprite.setFlipX(true);
    else if (dx > 0.01) a.sprite.setFlipX(false);
    const anim = `${a.tex}-${moving ? "walk" : "idle"}`;
    if (a.sprite.anims.currentAnim?.key !== anim) a.sprite.play(anim);
    a.drawn = { x, y };
    a.sprite.setPosition(Math.round(x), Math.round(y)).setDepth(y);
    a.label.setPosition(Math.round(x), Math.round(y) - 30);
    a.emote?.setPosition(Math.round(x), Math.round(y) - 52);
  }
}

export interface CampfireView {
  showSelfEmote(e: Emote): void;
  flyPaper(): void;
  destroy(): void;
}

export function createCampfireGame(parent: HTMLElement, client: CampfireClient): CampfireView {
  const scene = new CampfireScene(client);
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: MAP_W,
    height: MAP_H,
    pixelArt: true,
    render: { antialias: false },
    backgroundColor: "#0b1420",
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    banner: false,
    audio: { noAudio: true },
    scene,
  });
  return {
    showSelfEmote: (e) => scene.showSelfEmote(e),
    flyPaper: () => scene.flyPaper(),
    destroy: () => game.destroy(true),
  };
}
