import * as Phaser from "phaser";
import type { HanbokColor } from "@shared/types";
import type { WallLock } from "../api";
import { HANBOK_HEX, recolor } from "./palette";
import { LOCK_SIZE, WALL_H, WALL_VIEW_W, layoutLocks, wallWidthFor } from "./wall-layout";

const FONT = '-apple-system,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif';
const TAP_PX = 6;
const KEY_SPEED = 240; // px/s
const NEAR_END_PX = 200;
const PRIVATE_TEXT = "잠긴 감사";
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Entry {
  lock: WallLock;
  img: Phaser.GameObjects.Image;
  spark: Phaser.GameObjects.Star | null;
  tween: Phaser.Tweens.Tween | null;
}

export interface WallHandlers {
  /** The camera is near the right end; the page decides whether there is a next page to fetch. */
  onNearEnd(): void;
}

class WallScene extends Phaser.Scene {
  private entries: Entry[] = [];
  private mine = new Set<string>();
  private bg!: Phaser.GameObjects.TileSprite;
  private worldW = WALL_VIEW_W;
  private bubble: Phaser.GameObjects.Container | null = null;
  private keys!: Record<"LEFT" | "RIGHT", Phaser.Input.Keyboard.Key>;
  private dragged = 0;
  private ready = false;
  private queue: WallLock[] = [];

  constructor(private readonly handlers: WallHandlers) {
    super("wall");
  }

  preload(): void {
    const base = `${import.meta.env.BASE_URL}sprites/`;
    this.load.image("bg", `${base}bg-wall.png`);
    this.load.image("lock-raw", `${base}lock.png`);
  }

  create(): void {
    this.bg = this.add.tileSprite(0, 0, WALL_VIEW_W, WALL_H, "bg").setOrigin(0, 0);
    this.cameras.main.setBounds(0, 0, WALL_VIEW_W, WALL_H);
    const kb = this.input.keyboard!;
    this.keys = kb.addKeys("LEFT,RIGHT", true) as typeof this.keys;

    this.input.on(Phaser.Input.Events.POINTER_DOWN, () => (this.dragged = 0));
    this.input.on(Phaser.Input.Events.POINTER_MOVE, (p: Phaser.Input.Pointer) => {
      if (!p.isDown) return;
      const dx = p.x - p.prevPosition.x;
      this.dragged += Math.abs(dx);
      if (this.dragged > TAP_PX) this.scrollBy(-dx);
    });
    this.input.on(Phaser.Input.Events.POINTER_UP, () => {
      if (this.dragged <= TAP_PX && this.bubble && !this.tappedLock) this.hideBubble();
      this.tappedLock = false;
    });
    this.input.on(Phaser.Input.Events.POINTER_WHEEL, (_p: unknown, _o: unknown, dx: number, dy: number) => this.scrollBy(Math.abs(dx) > Math.abs(dy) ? dx : dy));

    this.ready = true;
    if (this.queue.length) this.append(this.queue.splice(0));
  }

  update(_t: number, deltaMs: number): void {
    const dir = (this.keys.RIGHT.isDown ? 1 : 0) - (this.keys.LEFT.isDown ? 1 : 0);
    if (dir) this.scrollBy(dir * KEY_SPEED * (Math.min(deltaMs, 100) / 1000));
    const cam = this.cameras.main;
    if (cam.scrollX + WALL_VIEW_W >= this.worldW - NEAR_END_PX) this.handlers.onNearEnd();
  }

  // ───────── public API for the page ─────────

  /** Adds locks after the existing ones; positions of the existing ones never change. */
  append(locks: WallLock[]): void {
    if (!this.ready) {
      this.queue.push(...locks);
      return;
    }
    const all = [...this.entries.map((e) => e.lock), ...locks];
    this.worldW = wallWidthFor(all.length);
    this.bg.setSize(this.worldW, WALL_H);
    this.cameras.main.setBounds(0, 0, this.worldW, WALL_H);
    const pos = layoutLocks(all.map((l) => l.id), this.worldW);
    for (let i = this.entries.length; i < all.length; i++) this.entries.push(this.makeEntry(all[i]!, pos[i]!));
    this.entries.forEach((e) => this.applyMine(e));
  }

  setMine(ids: Iterable<string>): void {
    this.mine = new Set(ids);
    this.entries.forEach((e) => this.applyMine(e));
  }

  // ───────── internals ─────────

  private tappedLock = false;

  private scrollBy(dx: number): void {
    const cam = this.cameras.main;
    cam.scrollX = Phaser.Math.Clamp(cam.scrollX + dx, 0, Math.max(0, this.worldW - WALL_VIEW_W));
  }

  /** One recoloured lock texture per hanbok color (5 at most), cached. */
  private texture(color: string): string {
    const c = (color in HANBOK_HEX ? color : "dahong") as HanbokColor;
    const key = `lock-${c}`;
    if (this.textures.exists(key)) return key;
    const src = this.textures.get("lock-raw").getSourceImage() as HTMLImageElement;
    const canvas = document.createElement("canvas");
    canvas.width = src.width;
    canvas.height = src.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(src, 0, 0);
    ctx.putImageData(recolor(ctx.getImageData(0, 0, canvas.width, canvas.height), c), 0, 0);
    this.textures.addCanvas(key, canvas);
    return key;
  }

  private makeEntry(lock: WallLock, p: { x: number; y: number }): Entry {
    const img = this.add.image(Math.round(p.x), Math.round(p.y), this.texture(lock.color)).setDepth(p.y);
    img.setInteractive(new Phaser.Geom.Rectangle(-3, -3, LOCK_SIZE + 6, LOCK_SIZE + 6), Phaser.Geom.Rectangle.Contains);
    const entry: Entry = { lock, img, spark: null, tween: null };
    img.on(Phaser.Input.Events.POINTER_UP, () => {
      if (this.dragged > TAP_PX) return;
      this.tappedLock = true;
      this.showBubble(entry);
    });
    return entry;
  }

  private applyMine(e: Entry): void {
    const mine = this.mine.has(e.lock.id);
    if (mine && !e.spark) {
      e.spark = this.add.star(e.img.x, e.img.y, 4, 1.5, 9, 0xffe9a8, 0.55).setDepth(e.img.depth + 1);
      if (!reducedMotion())
        e.tween = this.tweens.add({ targets: e.spark, alpha: 0.1, scale: 1.4, angle: 45, duration: 900, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    } else if (!mine && e.spark) {
      e.tween?.remove();
      e.spark.destroy();
      e.spark = null;
      e.tween = null;
    }
  }

  private showBubble(e: Entry): void {
    this.hideBubble();
    const isPublic = e.lock.text !== null;
    const style = { fontFamily: FONT, fontSize: "11px", color: "#3b2f24", wordWrap: { width: 150 }, resolution: 2 };
    const body = this.add.text(0, 0, isPublic ? e.lock.text! : PRIVATE_TEXT, style).setOrigin(0.5, 0);
    const nick = isPublic && e.lock.authorNick ? this.add.text(0, 0, `— ${e.lock.authorNick}`, { ...style, color: "#7a5a3a", fontSize: "10px" }).setOrigin(1, 0) : null;
    for (const t of [body, nick]) t?.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
    const w = Math.max(body.width, nick ? nick.width : 0) + 12;
    const h = body.height + (nick ? nick.height + 2 : 0) + 10;
    body.setPosition(0, 5);
    nick?.setPosition(w / 2 - 6, 5 + body.height + 2);
    const bg = this.add.rectangle(0, 0, w, h, 0xfff3d6).setOrigin(0.5, 0).setStrokeStyle(1, 0x3b2f24);
    const cam = this.cameras.main;
    const x = Phaser.Math.Clamp(e.img.x, cam.scrollX + w / 2 + 2, cam.scrollX + WALL_VIEW_W - w / 2 - 2);
    const y = Math.max(2, e.img.y - LOCK_SIZE / 2 - 6 - h);
    this.bubble = this.add.container(x, y, nick ? [bg, body, nick] : [bg, body]).setDepth(100000);
  }

  private hideBubble(): void {
    this.bubble?.destroy();
    this.bubble = null;
  }
}

export interface WallView {
  append(locks: WallLock[]): void;
  setMine(ids: Iterable<string>): void;
  destroy(): void;
}

export function createWallGame(parent: HTMLElement, handlers: WallHandlers): WallView {
  const scene = new WallScene(handlers);
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: WALL_VIEW_W,
    height: WALL_H,
    pixelArt: true,
    render: { antialias: false },
    backgroundColor: "#0b1420",
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    banner: false,
    audio: { noAudio: true },
    scene,
  });
  return {
    append: (l) => scene.append(l),
    setMine: (ids) => scene.setMine(ids),
    destroy: () => game.destroy(true),
  };
}
