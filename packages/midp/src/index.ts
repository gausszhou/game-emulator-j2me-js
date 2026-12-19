export * from "./Vendor.ts";
/**
 * `@gausszhou/j2me-midp` 的公共出口。
 *
 * MIDP 层与核心一样不依赖 DOM：渲染只写 RGBA surface，事件由宿主注入。
 *
 * 包依赖链为 `j2me → midp → cldc → jvm`（`midp` 另有平台端口 `pal`）。
 * MIDP 作为 CLDC 之上的 profile 类库，再导出 CLDC（连同其透传的 JVM 内核接口）
 * 与 PAL 的公共 API，避免上层直接跨过本层依赖 JDK 内核包。
 */
export * from "@gausszhou/j2me-cldc";
export * from "@gausszhou/j2me-pal";
export { Displayable } from "./Displayable.ts";
export { Canvas } from "./Canvas.ts";
export { Display } from "./Display.ts";
export { Graphics } from "./Graphics.ts";
export {
  setCanvas2DFactory,
  canvas2dCanvasOf,
  canvas2dCurrentCanvasOf,
  syncPixelBuffer,
  markPixelBufferDirty,
  copyCanvas2D,
  type Canvas2DContext,
  type Canvas2DImageData,
  type Canvas2DSurface,
  type Canvas2DFactory,
} from "./Canvas2DGraphics.ts";
export { Font, type TextClip, type TextPainter } from "./Font.ts";
export { Image } from "./Image.ts";
export { decodePng, encodePng, PngError } from "./png.ts";
export { decodeGif, isGif, GifError } from "./gif.ts";
export { decodeJpeg, isJpeg, JpegError } from "./jpeg.ts";
export { DisplayHost, installLcdui } from "./Lcdui.ts";
export { type RmsStorage } from "./Rms.ts";
export { installIo } from "./Io.ts";
export { installPki } from "./Pki.ts";
export { installFileConnection } from "./FileConnection.ts";
export { attachPimStorage, installPim } from "./Pim.ts";
export { dispatchBluetoothEvents, installBluetooth, openBluetoothConnection } from "./Bluetooth.ts";
export { dispatchWirelessEvents, installWirelessMessaging } from "./WirelessMessaging.ts";
export { dispatchSensorEvents, installSensor } from "./Sensor.ts";
export { installLegacyVendor } from "./LegacyVendor.ts";
export { readVirtualFile, writeVirtualFile, listVirtualEntries } from "./FileSystem.ts";
export { parseMidi, MidiError } from "./midi.ts";
export { installMedia, dispatchMediaEvents, clearMediaEvents, decodeWav, decodeTtl, sniffAudioType, type AudioOutput, type ToneEvent } from "./Media.ts";
export { installM3g, M3G_UNSUPPORTED_MESSAGE } from "./m3g/index.ts";
export type {
  M3dBackendClip,
  M3dBackendLine,
  M3dBackendPoint,
  M3dBackendPrimitive,
  M3dBackendPrimitiveBase,
  M3dBackendSurface,
  M3dBackendTarget,
  M3dBackendTexture,
  M3dBackendTriangle,
  M3dBackendVertex,
  M3dRenderBackend,
  M3dRenderFrame,
} from "./m3d/backend.ts";
export type { M3gClearSpec, M3gRenderBackend, M3gRenderFrame } from "./m3g/backend.ts";
export {
  prepareM3gBackendDraw,
  prepareM3gBackendGeometry,
  prepareM3gBackendLighting,
  prepareM3gBackendTextures,
} from "./m3g/rasterizer.ts";
export type {
  M3gBackendDrawData,
  M3gBackendGeometryData,
  M3gBackendLightingData,
  TextureUnitInfo,
} from "./m3g/rasterizer.ts";
