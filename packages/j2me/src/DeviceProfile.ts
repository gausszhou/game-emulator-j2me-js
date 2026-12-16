/** 设备物理键/虚拟键对应的 MIDP 键码名。 */
export type DeviceKeyName =
  | "up"
  | "down"
  | "left"
  | "right"
  | "fire"
  | "softLeft"
  | "softRight"
  | "key0"
  | "key1"
  | "key2"
  | "key3"
  | "key4"
  | "key5"
  | "key6"
  | "key7"
  | "key8"
  | "key9"
  | "star"
  | "pound";

/** 一份完整的键码表：动作/数字键 → MIDP 键码。 */
export type DeviceKeymap = Readonly<Record<DeviceKeyName, number>>;

/** 左右软键码（宿主软键/外壳按键透传使用）。 */
export interface DeviceSoftkeys {
  readonly left: number;
  readonly right: number;
}

/** 设备字体集：三档点阵字号（px）与字体集标识。 */
export interface DeviceFontSet {
  readonly id: string;
  readonly small: number;
  readonly medium: number;
  readonly large: number;
}

/** 设备档案：把屏幕尺寸、平台字符串、键码表与字体集绑定在一起。 */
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
  /** 键码表：方向/选择/软键/数字键的 MIDP 键码。 */
  readonly keymap: DeviceKeymap;
  /** 左右软键码（与键码表一致，供只关心软键的宿主直接读取）。 */
  readonly softkeys: DeviceSoftkeys;
  /** 字体集：small / medium / large 字号。 */
  readonly fontSet: DeviceFontSet;
}

const STANDARD_KEYMAP: DeviceKeymap = {
  up: -1,
  down: -2,
  left: -3,
  right: -4,
  fire: -5,
  softLeft: -6,
  softRight: -7,
  key0: 48,
  key1: 49,
  key2: 50,
  key3: 51,
  key4: 52,
  key5: 53,
  key6: 54,
  key7: 55,
  key8: 56,
  key9: 57,
  star: 42,
  pound: 35,
};

const STANDARD_SOFTKEYS: DeviceSoftkeys = {
  left: STANDARD_KEYMAP.softLeft,
  right: STANDARD_KEYMAP.softRight,
};

const STANDARD_FONTSET: DeviceFontSet = {
  id: "ark-pixel",
  small: 12,
  medium: 14,
  large: 16,
};

const COMPACT_FONTSET: DeviceFontSet = {
  id: "ark-pixel-compact",
  small: 10,
  medium: 12,
  large: 16,
};

function profile(
  id: string,
  name: string,
  platform: string,
  width: number,
  height: number,
  fontSet: DeviceFontSet = STANDARD_FONTSET,
): DeviceProfile {
  return {
    id,
    name,
    platform,
    width,
    height,
    keymap: STANDARD_KEYMAP,
    softkeys: STANDARD_SOFTKEYS,
    fontSet,
  };
}

export const DEVICE_PROFILES: readonly DeviceProfile[] = [
  profile("sony-ericsson-s700", "Sony Ericsson S700", "SonyEricssonS700", 240, 320),
  profile("sony-ericsson-s700i", "Sony Ericsson S700i", "SonyEricssonS700i", 240, 320),
  profile("sony-ericsson-w900i", "Sony Ericsson W900i", "SonyEricssonW900i", 240, 320),
  profile(
    "nokia-6230",
    "Nokia 6230",
    "Nokia6230/2.0 (04.44) Profile/MIDP-2.0 Configuration/CLDC-1.1",
    208,
    208,
  ),
  profile(
    "nokia-ngage",
    "Nokia N-Gage",
    "NokiaN-Gage/1.0 Profile/MIDP-2.0 Configuration/CLDC-1.1",
    176,
    208,
  ),
  profile(
    "nokia-6600",
    "Nokia 6600",
    "Nokia6600/2.0 (4.03.38) Profile/MIDP-2.0 Configuration/CLDC-1.1",
    176,
    220,
  ),
  profile(
    "nokia-e71",
    "Nokia E61/E71 (320×240)",
    "NokiaE71-1/100.07.76 Profile/MIDP-2.0 Configuration/CLDC-1.1",
    320,
    240,
  ),
  profile(
    "nokia-n97",
    "Nokia N97 (360×640)",
    "NokiaN97/21.1.107 Profile/MIDP-2.0 Configuration/CLDC-1.1",
    360,
    640,
  ),
  profile(
    "samsung-sgh-e700",
    "Samsung SGH-E700",
    "SAMSUNG-SGH-E700/1.0 Profile/MIDP-2.0 Configuration/CLDC-1.1",
    128,
    160,
    COMPACT_FONTSET,
  ),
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

/** 按动作名取该档案对应的 MIDP 键码。 */
export function deviceKeyCode(profile: DeviceProfile, key: DeviceKeyName): number {
  return profile.keymap[key];
}

/** 把档案的平台串、屏幕属性、键码表与字体集写入运行时系统属性。 */
export function applyDeviceProfile(
  runtime: { setSystemProperty(name: string, value: string): void },
  profile: DeviceProfile,
): void {
  runtime.setSystemProperty("microedition.platform", profile.platform);
  runtime.setSystemProperty("microedition.profiles", "MIDP-2.0");
  runtime.setSystemProperty("microedition.configuration", "CLDC-1.1");
  runtime.setSystemProperty("j2me.screen.width", String(profile.width));
  runtime.setSystemProperty("j2me.screen.height", String(profile.height));
  runtime.setSystemProperty("j2me.softkey.left", String(profile.softkeys.left));
  runtime.setSystemProperty("j2me.softkey.right", String(profile.softkeys.right));
  for (const [name, code] of Object.entries(profile.keymap)) {
    runtime.setSystemProperty(`j2me.key.${name}`, String(code));
  }
  runtime.setSystemProperty("j2me.font.set", profile.fontSet.id);
  runtime.setSystemProperty("j2me.font.small", String(profile.fontSet.small));
  runtime.setSystemProperty("j2me.font.medium", String(profile.fontSet.medium));
  runtime.setSystemProperty("j2me.font.large", String(profile.fontSet.large));
}
