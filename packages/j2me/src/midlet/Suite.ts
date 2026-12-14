import { ClassPath } from "../ClassPath.ts";
import { Jar } from "../Jar.ts";
import { Attributes } from "../manifest/Attributes.ts";

/** `MIDlet-N: 名称, 图标, 主类` 解析结果。 */
export interface MidletInfo {
  readonly index: number;
  readonly name: string;
  readonly icon: string | null;
  readonly className: string;
}

const MANIFEST = "META-INF/MANIFEST.MF";

/**
 * MIDlet 套件：JAR 里的 manifest +（可选的）JAD。
 *
 * 合并规则：JAD 的同名属性覆盖 manifest（MIDP 规范），键大小写不敏感。
 */
export class Suite {
  readonly attributes: Attributes;
  readonly midlets: readonly MidletInfo[];
  readonly classes: ClassPath;
  readonly jar: Jar;

  /**
   * 资源来源。让 `Suite` 在结构上满足内核的 `ProgramSource`，
   * 于是 `runtime.loadProgram(suite)` 无需内核认识 `Suite` 这个类型。
   */
  get resources(): Jar {
    return this.jar;
  }

  private constructor(
    attributes: Attributes,
    midlets: MidletInfo[],
    classes: ClassPath,
    jar: Jar,
  ) {
    this.attributes = attributes;
    this.midlets = midlets;
    this.classes = classes;
    this.jar = jar;
  }

  static fromJar(jar: Jar, jadText?: string): Suite {
    const manifest = new Attributes();
    if (jar.has(MANIFEST)) {
      for (const [key, value] of Attributes.parse(
        jar.readText(MANIFEST),
      ).entries()) {
        manifest.set(key, value);
      }
    }

    if (jadText !== undefined) {
      for (const [key, value] of Attributes.parse(jadText).entries()) {
        manifest.set(key, value); // JAD 覆盖 manifest
      }
    }

    const globalIcon = manifest.get("MIDlet-Icon") ?? null;
    const midlets: MidletInfo[] = [];

    for (let index = 1; ; index += 1) {
      const value = manifest.get(`MIDlet-${index}`);
      if (value === undefined) break;

      const parts = value.split(",").map((part) => part.trim());
      if (parts.length < 3) {
        throw new Error(`MIDlet-${index} 格式非法：${value}`);
      }

      midlets.push({
        index,
        name: parts[0],
        icon: parts[1] !== "" ? parts[1] : globalIcon,
        className: parts[2],
      });
    }

    return new Suite(manifest, midlets, new ClassPath(jar), jar);
  }

  get name(): string | undefined {
    return this.attributes.get("MIDlet-Name");
  }

  get vendor(): string | undefined {
    return this.attributes.get("MIDlet-Vendor");
  }

  get version(): string | undefined {
    return this.attributes.get("MIDlet-Version");
  }

  get configuration(): string | undefined {
    return this.attributes.get("MicroEdition-Configuration");
  }

  get profile(): string | undefined {
    return this.attributes.get("MicroEdition-Profile");
  }
}
