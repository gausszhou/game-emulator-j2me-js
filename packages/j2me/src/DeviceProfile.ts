/** 设备档案：把屏幕尺寸、平台字符串与厂商扩展绑定在一起。 */
export interface DeviceProfile {
  /** 档案 id，用于 `?device=` 或 API 选择。 */
  readonly id: string;
  /** 人类可读名称。 */
  readonly name: string;
  /** `microedition.platform` 的值。 */
  readonly platform: string;
  /** 屏幕宽高（像素）。 */
  readonly width: number;
  readonly height: number;
}

export const DEVICE_PROFILES: readonly DeviceProfile[] = [
  {
    id: "sony-ericsson-s700",
    name: "Sony Ericsson S700",
    platform: "SonyEricssonS700",
    width: 240,
    height: 320,
  },
  {
    id: "sony-ericsson-s700i",
    name: "Sony Ericsson S700i",
    platform: "SonyEricssonS700i",
    width: 240,
    height: 320,
  },
  {
    id: "sony-ericsson-w900i",
    name: "Sony Ericsson W900i",
    platform: "SonyEricssonW900i",
    width: 240,
    height: 320,
  },
  {
    id: "nokia-6230",
    name: "Nokia 6230",
    platform: "Nokia6230/2.0 (04.44) Profile/MIDP-2.0 Configuration/CLDC-1.1",
    width: 208,
    height: 208,
  },
  {
    id: "nokia-ngage",
    name: "Nokia N-Gage",
    platform: "NokiaN-Gage/1.0 Profile/MIDP-2.0 Configuration/CLDC-1.1",
    width: 176,
    height: 208,
  },
  {
    id: "nokia-6600",
    name: "Nokia 6600",
    platform: "Nokia6600/2.0 (4.03.38) Profile/MIDP-2.0 Configuration/CLDC-1.1",
    width: 176,
    height: 220,
  },
  {
    id: "nokia-e71",
    name: "Nokia E61/E71 (320×240)",
    platform: "NokiaE71-1/100.07.76 Profile/MIDP-2.0 Configuration/CLDC-1.1",
    width: 320,
    height: 240,
  },
  {
    id: "nokia-n97",
    name: "Nokia N97 (360×640)",
    platform: "NokiaN97/21.1.107 Profile/MIDP-2.0 Configuration/CLDC-1.1",
    width: 360,
    height: 640,
  },
  {
    id: "samsung-sgh-e700",
    name: "Samsung SGH-E700",
    platform: "SAMSUNG-SGH-E700/1.0 Profile/MIDP-2.0 Configuration/CLDC-1.1",
    width: 128,
    height: 160,
  },
];

export const DEFAULT_DEVICE_PROFILE: DeviceProfile = DEVICE_PROFILES[0]!;

export function findDeviceProfile(id: string): DeviceProfile | undefined {
  return DEVICE_PROFILES.find((profile) => profile.id === id);
}

/** 按屏幕尺寸找一份匹配的设备档案（用于把分辨率选择回填到档案 UI）。 */
export function findDeviceProfileBySize(
  width: number,
  height: number,
): DeviceProfile | undefined {
  return DEVICE_PROFILES.find((profile) => profile.width === width && profile.height === height);
}

/** 把档案写入运行时的系统属性。 */
export function applyDeviceProfile(
  runtime: { setSystemProperty(name: string, value: string): void },
  profile: DeviceProfile,
): void {
  runtime.setSystemProperty("microedition.platform", profile.platform);
  runtime.setSystemProperty("microedition.profiles", "MIDP-2.0");
  runtime.setSystemProperty("microedition.configuration", "CLDC-1.1");
  runtime.setSystemProperty("j2me.screen.width", String(profile.width));
  runtime.setSystemProperty("j2me.screen.height", String(profile.height));
}
