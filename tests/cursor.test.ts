import assert from "node:assert/strict";
import test from "node:test";
import {
  CURSOR_HIDE_DELAY_MS,
  CURSOR_POSITION_MESSAGE_TYPE,
  CURSOR_SHAPE_MESSAGE_TYPE,
  DEFAULT_ARROW,
  CursorController,
  cursorAnchor,
  cursorShapeRequest,
  decodeCursorFrame,
  encodeBrowserCursor,
  isNewerSeq,
  logicalCursorMetrics,
  streamCursor,
  type CursorImageData,
  type CursorPoint,
  type CursorView,
  type EncodedCursor,
} from "../src/protocol/cursor.ts";

const PIXELS = Uint8Array.of(10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160);

test("a 2 by 2 cursor image decodes to its size, hotspot, scale, and pixels, and a position lands on the view", () => {
  const decoded = decodeCursorFrame(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({
    id: 4,
    hotspotX: 1,
    hotspotY: 0,
    scale: 100,
    rgba: PIXELS,
  })));
  assert.equal(decoded?.kind, "shape");
  if (decoded?.kind !== "shape" || decoded.shape.type !== "image") {
    assert.fail("expected an image shape");
  }
  assert.equal(decoded.shape.id, 4);
  assert.equal(decoded.shape.image.width, 2);
  assert.equal(decoded.shape.image.height, 2);
  assert.equal(decoded.shape.image.hotspotX, 1);
  assert.equal(decoded.shape.image.hotspotY, 0);
  assert.equal(decoded.shape.image.scale, 100);
  assert.deepEqual(Array.from(decoded.shape.image.rgba), Array.from(PIXELS));

  const { cursor } = openCursor();
  assert.equal(cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({
    id: 4,
    hotspotX: 1,
    hotspotY: 0,
    rgba: PIXELS,
  }))), true);
  assert.equal(cursor.apply(frame(CURSOR_POSITION_MESSAGE_TYPE, positionPayload(1000, 2000, 1))), true);
  const seen = cursor.view();
  assert.equal(seen.kind, "image");
  if (seen.kind !== "image") {
    return;
  }
  assert.deepEqual(seen.at, { xNorm: 1000, yNorm: 2000 });
  assert.equal(seen.sprite.url, stamp(PIXELS));
  assert.equal(seen.sprite.width, 2);
  assert.equal(seen.sprite.height, 2);
  assert.equal(seen.sprite.hotspotX, 1);
  assert.equal(seen.sprite.hotspotY, 0);
});

test("a rejected cursor frame leaves the view where it was", () => {
  const { cursor } = openCursor();
  for (const payload of badPayloads()) {
    assert.equal(decodeCursorFrame(frame(CURSOR_SHAPE_MESSAGE_TYPE, payload)), null);
    assert.equal(cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, payload)), false);
  }
  assert.deepEqual(cursor.view(), { kind: "off" });

  cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({ id: 2, rgba: PIXELS })));
  cursor.apply(frame(CURSOR_POSITION_MESSAGE_TYPE, positionPayload(8, 9, 3)));
  const kept = cursor.view();
  for (const payload of badPayloads()) {
    assert.equal(cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, payload)), false);
    assert.deepEqual(cursor.view(), kept);
  }
  assert.equal(cursor.apply(frame(CURSOR_POSITION_MESSAGE_TYPE, positionPayload(1, 1, 1, true, 0))), false);
  assert.deepEqual(cursor.view(), kept);
});

test("show uses a cached image, and a missing or evicted id becomes the default arrow", () => {
  const { cursor } = openCursor();
  cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({ id: 7, rgba: PIXELS })));
  cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({
    id: 8,
    rgba: Uint8Array.of(1, 2, 3, 4),
    width: 1,
    height: 1,
  })));
  assert.equal(cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, shapePayload(2, 7))), true);
  const shown = cursor.view();
  assert.equal(shown.kind, "image");
  if (shown.kind === "image") {
    assert.equal(shown.sprite.url, stamp(PIXELS));
  }

  assert.equal(cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, shapePayload(2, 99))), true);
  assert.equal(cursor.view().kind, "default");

  for (let id = 1; id <= 33; id += 1) {
    const pixel = Uint8Array.of(id, 0, 0, 255);
    cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({
      id,
      width: 1,
      height: 1,
      rgba: pixel,
    })));
  }
  cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, shapePayload(2, 1)));
  assert.equal(cursor.view().kind, "default");
  cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, shapePayload(2, 33)));
  const newest = cursor.view();
  assert.equal(newest.kind, "image");
  if (newest.kind === "image") {
    assert.equal(newest.sprite.url, stamp(Uint8Array.of(33, 0, 0, 255)));
  }
});

test("hide waits 150 ms, and a shape or a reset during the wait does not hide", () => {
  assert.equal(CURSOR_HIDE_DELAY_MS, 150);
  const waiting = openCursor();
  waiting.cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({ id: 1, rgba: PIXELS })));
  assert.equal(waiting.cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, shapePayload(0, 0))), false);
  assert.equal(waiting.cursor.view().kind, "image");
  assert.equal(waiting.queued.length, 1);
  assert.equal(waiting.queued[0]?.ms, 150);
  waiting.cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({ id: 1, rgba: PIXELS })));
  const lateHide = waiting.queued[0]?.fn;
  assert.equal(waiting.queued.length, 0);
  lateHide?.();
  assert.equal(waiting.cursor.view().kind, "image");

  const hidden = openCursor();
  hidden.cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({ id: 1, rgba: PIXELS })));
  hidden.cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, shapePayload(0, 0)));
  hidden.queued[0]?.fn();
  assert.deepEqual(hidden.cursor.view(), { kind: "hidden" });

  const reset = openCursor();
  reset.cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({ id: 1, rgba: PIXELS })));
  reset.cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, shapePayload(0, 0)));
  const pending = reset.queued[0]?.fn;
  reset.cursor.reset();
  pending?.();
  assert.deepEqual(reset.cursor.view(), { kind: "off" });
  reset.cursor.reset();
  assert.deepEqual(reset.cursor.view(), { kind: "off" });
});

test("a cursor position moves only when its sequence is newer inside half the uint32 range", () => {
  assert.equal(isNewerSeq(1, 0), true);
  assert.equal(isNewerSeq(0, 0), false);
  assert.equal(isNewerSeq(0x7fffffff, 0), true);
  assert.equal(isNewerSeq(0x80000000, 0), false);
  assert.equal(isNewerSeq(0, 0xffffffff), true);
  assert.equal(isNewerSeq(0xffffffff, 0), false);

  const { cursor } = openCursor();
  cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({ id: 1, rgba: PIXELS })));
  cursor.apply(frame(CURSOR_POSITION_MESSAGE_TYPE, positionPayload(10, 20, 5)));
  assert.equal(cursor.apply(frame(CURSOR_POSITION_MESSAGE_TYPE, positionPayload(1, 1, 4))), false);
  assert.deepEqual(norm(cursor.view()), { xNorm: 10, yNorm: 20 });
  assert.equal(cursor.apply(frame(CURSOR_POSITION_MESSAGE_TYPE, positionPayload(30, 40, 6))), true);
  assert.deepEqual(norm(cursor.view()), { xNorm: 30, yNorm: 40 });

  const wrap = openCursor();
  wrap.cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({ id: 1, rgba: PIXELS })));
  wrap.cursor.apply(frame(CURSOR_POSITION_MESSAGE_TYPE, positionPayload(1, 1, 0xffffffff)));
  assert.deepEqual(norm(wrap.cursor.view()), { xNorm: 1, yNorm: 1 });
  assert.equal(wrap.cursor.apply(frame(CURSOR_POSITION_MESSAGE_TYPE, positionPayload(2, 3, 0))), true);
  assert.deepEqual(norm(wrap.cursor.view()), { xNorm: 2, yNorm: 3 });
  assert.equal(wrap.cursor.apply(frame(CURSOR_POSITION_MESSAGE_TYPE, positionPayload(9, 9, 0x80000000))), false);
  assert.deepEqual(norm(wrap.cursor.view()), { xNorm: 2, yNorm: 3 });

  cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, shapePayload(1, 0)));
  assert.equal(cursor.view().kind, "default");
  assert.equal(norm(cursor.view()), null);
  cursor.apply(frame(CURSOR_POSITION_MESSAGE_TYPE, positionPayload(5, 6, 1)));
  const afterDefault = cursor.view();
  assert.equal(afterDefault.kind, "default");
  assert.deepEqual(norm(afterDefault), { xNorm: 5, yNorm: 6 });

  cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, imagePayload({ id: 3, rgba: PIXELS })));
  cursor.apply(frame(CURSOR_POSITION_MESSAGE_TYPE, positionPayload(7, 8, 2)));
  cursor.apply(frame(CURSOR_SHAPE_MESSAGE_TYPE, shapePayload(2, 404)));
  const missing = cursor.view();
  assert.equal(missing.kind, "default");
  assert.deepEqual(norm(missing), { xNorm: 7, yNorm: 8 });
});

test("the stream sprite follows the pointer or the host point, and the menu hides it", () => {
  const point = { x: 80, y: 50 };
  const box = { left: 0, top: 0, width: 200, height: 100 };
  const video = { width: 100, height: 100 };
  const at = { xNorm: 0, yNorm: 65535 };
  const image: CursorView = {
    kind: "image",
    sprite: { url: "cursor:image", width: 4, height: 6, hotspotX: 1, hotspotY: 2 },
    at,
  };

  assert.equal(cursorAnchor({ locked: true, mouseMode: false, point }), "host");
  assert.equal(cursorAnchor({ locked: false, mouseMode: true, point }), "host");
  assert.equal(cursorAnchor({ locked: false, mouseMode: false, point: null }), "host");
  assert.equal(cursorAnchor({ locked: false, mouseMode: false, point }), "local");

  const local = streamCursor({
    view: image,
    anchor: "local",
    point,
    box,
    video,
    menuOpen: false,
  });
  assert.deepEqual(local, {
    kind: "sprite",
    url: "cursor:image",
    width: 4,
    height: 6,
    x: 79,
    y: 48,
  });

  const host = streamCursor({
    view: image,
    anchor: cursorAnchor({ locked: true, mouseMode: false, point }),
    point,
    box,
    video,
    menuOpen: false,
  });
  assert.deepEqual(host, {
    kind: "sprite",
    url: "cursor:image",
    width: 4,
    height: 6,
    x: 49,
    y: 98,
  });

  const fallback = streamCursor({
    view: { kind: "default", at: { xNorm: 0, yNorm: 65535 } },
    anchor: "host",
    point: null,
    box: { left: 8, top: 4, width: 100, height: 50 },
    video: { width: 0, height: 0 },
    menuOpen: false,
  });
  assert.deepEqual(fallback, {
    kind: "sprite",
    url: DEFAULT_ARROW.url,
    width: DEFAULT_ARROW.width,
    height: DEFAULT_ARROW.height,
    x: 8,
    y: 54,
  });

  const arrow = streamCursor({
    view: { kind: "default", at: null },
    anchor: "local",
    point,
    box,
    video,
    menuOpen: false,
  });
  assert.equal(arrow.kind, "sprite");
  if (arrow.kind === "sprite") {
    assert.equal(arrow.url, DEFAULT_ARROW.url);
    assert.equal(arrow.x, point.x);
    assert.equal(arrow.y, point.y);
  }

  for (const view of [{ kind: "off" } as const, { kind: "hidden" } as const, image]) {
    assert.deepEqual(streamCursor({
      view,
      anchor: "local",
      point,
      box,
      video,
      menuOpen: view.kind === "image",
    }), { kind: "none" });
  }
  assert.deepEqual(streamCursor({
    view: { kind: "off" },
    anchor: "host",
    point,
    box,
    video,
    menuOpen: false,
  }), { kind: "none" });
  assert.deepEqual(streamCursor({
    view: { kind: "hidden" },
    anchor: "local",
    point,
    box,
    video,
    menuOpen: false,
  }), { kind: "none" });
});

test("logical cursor metrics divide host pixels by the scale, and Node has no PNG encoder", () => {
  assert.deepEqual(logicalCursorMetrics({
    width: 2,
    height: 2,
    hotspotX: 0,
    hotspotY: 0,
    scale: 200,
  }), { width: 1, height: 1, hotspotX: 0, hotspotY: 0, scale: 200 });
  assert.equal(encodeBrowserCursor({
    width: 1,
    height: 1,
    hotspotX: 0,
    hotspotY: 0,
    scale: 100,
    rgba: Uint8Array.of(0, 0, 0, 255),
  }), null);
  assert.equal(cursorShapeRequest(true), '{"type":"cursor-shape-request","enabled":true,"wantPosition":true}');
  assert.equal(cursorShapeRequest(false), '{"type":"cursor-shape-request","enabled":false,"wantPosition":false}');
});

function norm(view: CursorView): CursorPoint | { xNorm: number; yNorm: number } | null {
  if (view.kind === "image" || view.kind === "default") {
    return view.at;
  }
  return null;
}

function stamp(rgba: Uint8Array): string {
  return `cursor:${Array.from(rgba).join(",")}`;
}

function openCursor(): {
  cursor: CursorController;
  queued: Array<{ fn: () => void; ms: number }>;
} {
  const queued: Array<{ fn: () => void; ms: number }> = [];
  const cursor = new CursorController(undefined, {
    encode(image: CursorImageData): EncodedCursor {
      const metrics = logicalCursorMetrics(image);
      return {
        overlayUrl: stamp(image.rgba),
        width: metrics.width,
        height: metrics.height,
        hotspotX: metrics.hotspotX,
        hotspotY: metrics.hotspotY,
        css: `url("${stamp(image.rgba)}") ${metrics.hotspotX} ${metrics.hotspotY}, auto`,
      };
    },
    schedule(fn, ms) {
      const entry = { fn, ms };
      queued.push(entry);
      return () => {
        const index = queued.indexOf(entry);
        if (index >= 0) {
          queued.splice(index, 1);
        }
      };
    },
  });
  return { cursor, queued };
}

function frame(type: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(2 + payload.byteLength);
  new DataView(out.buffer).setUint16(0, type, true);
  out.set(payload, 2);
  return out;
}

function shapePayload(kind: number, id: number, version = 1): Uint8Array {
  const payload = new Uint8Array(8);
  payload[0] = version;
  payload[1] = kind;
  new DataView(payload.buffer).setUint32(4, id, true);
  return payload;
}

function imagePayload(options: {
  id?: number;
  width?: number;
  height?: number;
  hotspotX?: number;
  hotspotY?: number;
  scale?: number;
  format?: number;
  version?: number;
  rgba?: Uint8Array;
}): Uint8Array {
  const width = options.width ?? 2;
  const height = options.height ?? 2;
  const rgba = options.rgba ?? new Uint8Array(width * height * 4);
  const payload = new Uint8Array(20 + rgba.byteLength);
  payload[0] = options.version ?? 1;
  payload[1] = 3;
  const view = new DataView(payload.buffer);
  view.setUint32(4, options.id ?? 1, true);
  view.setUint16(8, width, true);
  view.setUint16(10, height, true);
  view.setUint16(12, options.hotspotX ?? 0, true);
  view.setUint16(14, options.hotspotY ?? 0, true);
  payload[16] = options.format ?? 1;
  view.setUint16(18, options.scale ?? 100, true);
  payload.set(rgba, 20);
  return payload;
}

function positionPayload(x: number, y: number, seq: number, visible = true, version = 1): Uint8Array {
  const payload = new Uint8Array(12);
  payload[0] = version;
  payload[1] = visible ? 1 : 0;
  const view = new DataView(payload.buffer);
  view.setUint16(2, x, true);
  view.setUint16(4, y, true);
  view.setUint32(8, seq >>> 0, true);
  return payload;
}

function badPayloads(): Uint8Array[] {
  return [
    shapePayload(0, 0, 0),
    shapePayload(0, 4),
    shapePayload(1, 4),
    shapePayload(2, 0),
    imagePayload({ id: 0 }),
    imagePayload({ version: 0 }),
    imagePayload({ width: 97, height: 1, rgba: new Uint8Array(97 * 4) }),
    imagePayload({ hotspotX: 2 }),
    imagePayload({ hotspotY: 2 }),
    imagePayload({ scale: 99 }),
    imagePayload({ scale: 401 }),
    imagePayload({ format: 2 }),
    imagePayload({ rgba: Uint8Array.of(1, 2, 3) }),
    shapePayload(3, 1).subarray(0, 6),
  ];
}
