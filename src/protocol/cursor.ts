/** Rubylight `control` cursor frames. Port of `reference/rubylight/rust/web/src/lib/webrtc/cursor.ts`. */

export const CURSOR_SHAPE_MESSAGE_TYPE = 0x5541;
export const CURSOR_POSITION_MESSAGE_TYPE = 0x5542;
export const CURSOR_CACHE_ENTRIES = 32;
export const CURSOR_MAX_EDGE = 96;
export const CURSOR_HIDE_DELAY_MS = 150;

const FORMAT_RGBA = 1;
const MIN_SCALE = 100;
const MAX_SCALE = 400;

export type CursorImageData = {
  width: number;
  height: number;
  hotspotX: number;
  hotspotY: number;
  /** Host display scale in percent, from 100 to 400. */
  scale: number;
  rgba: Uint8Array;
};

export type CursorShapeMessage =
  | { type: "hide" }
  | { type: "default" }
  | { type: "show"; id: number }
  | { type: "image"; id: number; image: CursorImageData };

export type CursorPositionMessage = {
  visible: boolean;
  /** Hotspot X normalized to 0..65535 across the streamed picture. */
  xNorm: number;
  /** Hotspot Y normalized to 0..65535 across the streamed picture. */
  yNorm: number;
  seq: number;
};

export type CursorMessage =
  | { kind: "shape"; shape: CursorShapeMessage }
  | { kind: "position"; position: CursorPositionMessage };

export type EncodedCursor = {
  overlayUrl: string;
  width: number;
  height: number;
  hotspotX: number;
  hotspotY: number;
  /** CSS `cursor` value. The stream draws a sprite and leaves this unread. */
  css: string;
};

export type OverlayCursor = {
  url: string;
  width: number;
  height: number;
  hotspotX: number;
  hotspotY: number;
  xNorm: number;
  yNorm: number;
  visible: boolean;
};

export type CursorEncoder = (image: CursorImageData) => EncodedCursor | null;

export type CursorSchedule = (fn: () => void, ms: number) => () => void;

export type Norm = { xNorm: number; yNorm: number };

export type Sprite = {
  url: string;
  width: number;
  height: number;
  hotspotX: number;
  hotspotY: number;
};

export type CursorView =
  | { kind: "off" }
  | { kind: "hidden" }
  | { kind: "default"; at: Norm | null }
  | { kind: "image"; sprite: Sprite; at: Norm | null };

export type CursorAnchor = "local" | "host";

export type StreamCursor =
  | { kind: "none" }
  | { kind: "sprite"; url: string; width: number; height: number; x: number; y: number };

export type CursorBox = { left: number; top: number; width: number; height: number };
export type CursorSize = { width: number; height: number };
export type CursorPoint = { x: number; y: number };

/** White arrow. The hotspot is the tip at 0, 0. */
export const DEFAULT_ARROW: Sprite = {
  url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAASklEQVR4nGP4////fwZKwH8ooMgAZJpsA8g2BF0TyYZg00CSIbgUE20IPoVEGUJIEUFDiLEFrxpcgYgNEDSAonRAUUqkSl4YMAAAGzyDfU7nzZgAAAAASUVORK5CYII=",
  width: 16,
  height: 16,
  hotspotX: 0,
  hotspotY: 0,
};

export function cursorShapeRequest(enabled: boolean): string {
  return JSON.stringify({
    type: "cursor-shape-request",
    enabled,
    wantPosition: enabled,
  });
}

export function decodeCursorFrame(data: ArrayBuffer | Uint8Array): CursorMessage | null {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength < 2) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const msgType = view.getUint16(0, true);
  const payload = bytes.subarray(2);
  if (msgType === CURSOR_SHAPE_MESSAGE_TYPE) {
    const shape = decodeCursorShape(payload);
    return shape ? { kind: "shape", shape } : null;
  }
  if (msgType === CURSOR_POSITION_MESSAGE_TYPE) {
    const position = decodeCursorPosition(payload);
    return position ? { kind: "position", position } : null;
  }
  return null;
}

export function decodeCursorShape(payload: Uint8Array): CursorShapeMessage | null {
  if (payload.byteLength < 8 || payload[0] === 0) {
    return null;
  }
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const kind = payload[1] ?? 0;
  const id = view.getUint32(4, true);
  if (kind === 0) {
    return id === 0 ? { type: "hide" } : null;
  }
  if (kind === 1) {
    return id === 0 ? { type: "default" } : null;
  }
  if (kind === 2) {
    return id !== 0 ? { type: "show", id } : null;
  }
  if (kind !== 3 || id === 0 || payload.byteLength < 20 || payload[16] !== FORMAT_RGBA) {
    return null;
  }
  const width = view.getUint16(8, true);
  const height = view.getUint16(10, true);
  const hotspotX = view.getUint16(12, true);
  const hotspotY = view.getUint16(14, true);
  const scale = view.getUint16(18, true);
  if (
    width < 1
    || width > CURSOR_MAX_EDGE
    || height < 1
    || height > CURSOR_MAX_EDGE
    || hotspotX >= width
    || hotspotY >= height
    || scale < MIN_SCALE
    || scale > MAX_SCALE
  ) {
    return null;
  }
  const pixelBytes = width * height * 4;
  if (payload.byteLength !== 20 + pixelBytes) {
    return null;
  }
  return {
    type: "image",
    id,
    image: {
      width,
      height,
      hotspotX,
      hotspotY,
      scale,
      rgba: payload.subarray(20),
    },
  };
}

export function decodeCursorPosition(payload: Uint8Array): CursorPositionMessage | null {
  if (payload.byteLength < 12 || payload[0] === 0) {
    return null;
  }
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  return {
    visible: ((payload[1] ?? 0) & 1) !== 0,
    xNorm: view.getUint16(2, true),
    yNorm: view.getUint16(4, true),
    seq: view.getUint32(8, true),
  };
}

export function logicalCursorMetrics(
  image: Pick<CursorImageData, "width" | "height" | "hotspotX" | "hotspotY" | "scale">,
): { width: number; height: number; hotspotX: number; hotspotY: number; scale: number } {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, image.scale || MIN_SCALE));
  const width = Math.max(1, Math.round((image.width * 100) / scale));
  const height = Math.max(1, Math.round((image.height * 100) / scale));
  const hotspotX = Math.min(width - 1, Math.max(0, Math.round((image.hotspotX * 100) / scale)));
  const hotspotY = Math.min(height - 1, Math.max(0, Math.round((image.hotspotY * 100) / scale)));
  return { width, height, hotspotX, hotspotY, scale };
}

export function encodeBrowserCursor(image: CursorImageData): EncodedCursor | null {
  if (typeof document === "undefined") {
    return null;
  }
  const src = document.createElement("canvas");
  src.width = image.width;
  src.height = image.height;
  const ctx = src.getContext("2d");
  if (!ctx) {
    return null;
  }
  const copy = new Uint8ClampedArray(image.rgba.byteLength);
  copy.set(image.rgba);
  ctx.putImageData(new ImageData(copy, image.width, image.height), 0, 0);
  const overlayUrl = src.toDataURL("image/png");
  const metrics = logicalCursorMetrics(image);
  let cssUrl = overlayUrl;
  if (metrics.width !== image.width || metrics.height !== image.height) {
    const scaled = document.createElement("canvas");
    scaled.width = metrics.width;
    scaled.height = metrics.height;
    const scaledCtx = scaled.getContext("2d");
    if (scaledCtx) {
      scaledCtx.imageSmoothingEnabled = true;
      scaledCtx.imageSmoothingQuality = "high";
      scaledCtx.drawImage(src, 0, 0, metrics.width, metrics.height);
      cssUrl = scaled.toDataURL("image/png");
    }
  }
  return {
    overlayUrl,
    width: metrics.width,
    height: metrics.height,
    hotspotX: metrics.hotspotX,
    hotspotY: metrics.hotspotY,
    css: `url("${cssUrl}") ${metrics.hotspotX} ${metrics.hotspotY}, auto`,
  };
}

/** Host cursor `0..65535` inside the video box, including `object-fit: contain` bars. */
export function overlayPosition(
  xNorm: number,
  yNorm: number,
  videoBox: CursorBox,
  video: CursorSize,
  shown: CursorSize = video,
): CursorPoint | null {
  if (!video.width || !video.height || !videoBox.width || !videoBox.height || !shown.width || !shown.height) {
    return null;
  }
  const scale = Math.min(videoBox.width / video.width, videoBox.height / video.height);
  const left = videoBox.left + (videoBox.width - video.width * scale) / 2;
  const top = videoBox.top + (videoBox.height - video.height * scale) / 2;
  const nx = Math.min(1, Math.max(0, xNorm / 65535));
  const ny = Math.min(1, Math.max(0, yNorm / 65535));
  return {
    x: left + nx * shown.width * scale,
    y: top + ny * shown.height * scale,
  };
}

/** True when `seq` is strictly newer than `lastSeq` inside half the uint32 range. */
export function isNewerSeq(seq: number, lastSeq: number): boolean {
  const diff = (seq - lastSeq) >>> 0;
  return diff !== 0 && diff < 0x80000000;
}

export type CursorControllerOptions = {
  encode?: CursorEncoder;
  hideDelayMs?: number;
  schedule?: CursorSchedule;
};

function browserCursorSchedule(fn: () => void, ms: number): () => void {
  const timer = setTimeout(fn, ms);
  return () => {
    clearTimeout(timer);
  };
}

/**
 * One stream's cursor. Keeps a 32-entry image cache and waits 150 ms before a hide,
 * so a shape that returns immediately does not flicker.
 */
export class CursorController {
  active = false;
  css = "";
  private cache = new Map<number, EncodedCursor>();
  private currentId: number | null = null;
  private hidden = false;
  private hideEpoch = 0;
  private hideCancel: (() => void) | null = null;
  private lastPos: CursorPositionMessage | null = null;
  private readonly onchange: (() => void) | undefined;
  private readonly encode: CursorEncoder;
  private readonly hideDelayMs: number;
  private readonly schedule: CursorSchedule;

  constructor(onchange?: () => void, options?: CursorControllerOptions) {
    this.onchange = onchange;
    this.encode = options?.encode ?? encodeBrowserCursor;
    this.hideDelayMs = options?.hideDelayMs ?? CURSOR_HIDE_DELAY_MS;
    this.schedule = options?.schedule ?? browserCursorSchedule;
  }

  view(): CursorView {
    if (!this.active) {
      return { kind: "off" };
    }
    if (this.hidden) {
      return { kind: "hidden" };
    }
    const at = this.placedAt();
    if (this.currentId === null) {
      return { kind: "default", at };
    }
    const entry = this.cache.get(this.currentId);
    if (!entry) {
      return { kind: "default", at };
    }
    return {
      kind: "image",
      sprite: {
        url: entry.overlayUrl,
        width: entry.width,
        height: entry.height,
        hotspotX: entry.hotspotX,
        hotspotY: entry.hotspotY,
      },
      at,
    };
  }

  get overlay(): OverlayCursor | null {
    if (!this.active || this.hidden || !this.lastPos || !this.lastPos.visible || this.currentId === null) {
      return null;
    }
    const entry = this.cache.get(this.currentId);
    if (!entry) {
      return null;
    }
    return {
      url: entry.overlayUrl,
      width: entry.width,
      height: entry.height,
      hotspotX: entry.hotspotX,
      hotspotY: entry.hotspotY,
      xNorm: this.lastPos.xNorm,
      yNorm: this.lastPos.yNorm,
      visible: true,
    };
  }

  apply(data: ArrayBuffer | Uint8Array): boolean {
    const message = decodeCursorFrame(data);
    if (!message) {
      return false;
    }
    if (message.kind === "shape") {
      return this.applyShape(message.shape);
    }
    return this.applyPosition(message.position);
  }

  reset(): void {
    this.cancelHide();
    const hadState = this.active || this.css !== "" || this.lastPos !== null;
    this.active = false;
    this.css = "";
    this.hidden = false;
    this.currentId = null;
    this.lastPos = null;
    this.cache.clear();
    if (hadState) {
      this.onchange?.();
    }
  }

  private placedAt(): Norm | null {
    if (!this.lastPos || !this.lastPos.visible) {
      return null;
    }
    return { xNorm: this.lastPos.xNorm, yNorm: this.lastPos.yNorm };
  }

  private applyShape(shape: CursorShapeMessage): boolean {
    const wasActive = this.active;
    this.active = true;
    if (shape.type === "hide") {
      if (this.hidden) {
        return !wasActive;
      }
      if (this.hideDelayMs <= 0) {
        this.hidden = true;
        this.css = "none";
        this.onchange?.();
        return true;
      }
      if (!this.hideCancel) {
        const epoch = this.hideEpoch;
        this.hideCancel = this.schedule(() => {
          this.hideCancel = null;
          if (epoch !== this.hideEpoch || !this.active) {
            return;
          }
          this.hidden = true;
          this.css = "none";
          this.onchange?.();
        }, this.hideDelayMs);
      }
      return !wasActive;
    }

    this.cancelHide();
    this.hidden = false;

    if (shape.type === "default") {
      const changed = this.css !== "" || this.currentId !== null || this.lastPos !== null || !wasActive;
      this.currentId = null;
      this.css = "";
      this.lastPos = null;
      if (changed) {
        this.onchange?.();
      }
      return changed;
    }

    if (shape.type === "image") {
      const encoded = this.encode(shape.image);
      if (!encoded) {
        const changed = this.css !== "" || this.currentId !== null || !wasActive;
        this.currentId = null;
        this.css = "";
        if (changed) {
          this.onchange?.();
        }
        return changed;
      }
      this.remember(shape.id, encoded);
      this.currentId = shape.id;
      this.css = encoded.css;
      this.onchange?.();
      return true;
    }

    const cached = this.touch(shape.id);
    if (!cached) {
      const changed = this.css !== "" || this.currentId !== null || !wasActive;
      this.currentId = null;
      this.css = "";
      if (changed) {
        this.onchange?.();
      }
      return changed;
    }
    this.currentId = shape.id;
    this.css = cached.css;
    this.onchange?.();
    return true;
  }

  private applyPosition(position: CursorPositionMessage): boolean {
    if (this.lastPos && !isNewerSeq(position.seq, this.lastPos.seq)) {
      return false;
    }
    const prev = this.lastPos;
    this.lastPos = position;
    const changed = !prev
      || prev.visible !== position.visible
      || prev.xNorm !== position.xNorm
      || prev.yNorm !== position.yNorm;
    if (changed) {
      this.onchange?.();
    }
    return changed;
  }

  private cancelHide(): void {
    this.hideEpoch += 1;
    this.hideCancel?.();
    this.hideCancel = null;
  }

  private remember(id: number, entry: EncodedCursor): void {
    this.cache.delete(id);
    this.cache.set(id, entry);
    while (this.cache.size > CURSOR_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.cache.delete(oldest);
    }
  }

  private touch(id: number): EncodedCursor | null {
    const entry = this.cache.get(id);
    if (!entry) {
      return null;
    }
    this.cache.delete(id);
    this.cache.set(id, entry);
    return entry;
  }
}

/** `host` while locked, while the host is moving the cursor, or before the TV has a pointer point. */
export function cursorAnchor(input: {
  locked: boolean;
  mouseMode: boolean;
  point: CursorPoint | null;
}): CursorAnchor {
  if (input.locked || input.mouseMode || input.point === null) {
    return "host";
  }
  return "local";
}

export function streamCursor(input: {
  view: CursorView;
  anchor: CursorAnchor;
  point: CursorPoint | null;
  box: CursorBox;
  video: CursorSize;
  menuOpen: boolean;
}): StreamCursor {
  if (input.menuOpen || input.view.kind === "off" || input.view.kind === "hidden") {
    return { kind: "none" };
  }
  const sprite = input.view.kind === "default" ? DEFAULT_ARROW : input.view.sprite;
  const origin = input.anchor === "local"
    ? input.point
    : input.view.at
      ? hostOrigin(input.view.at, input.box, input.video)
      : null;
  if (!origin) {
    return { kind: "none" };
  }
  return {
    kind: "sprite",
    url: sprite.url,
    width: sprite.width,
    height: sprite.height,
    x: origin.x - sprite.hotspotX,
    y: origin.y - sprite.hotspotY,
  };
}

function hostOrigin(at: Norm, box: CursorBox, video: CursorSize): CursorPoint | null {
  const picture = video.width > 0 && video.height > 0 ? video : { width: box.width, height: box.height };
  return overlayPosition(at.xNorm, at.yNorm, box, picture);
}
