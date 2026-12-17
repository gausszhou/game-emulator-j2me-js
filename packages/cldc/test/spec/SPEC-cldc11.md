# CLDC 1.1 规范用例（已对照 JSR-139，基线 JSR-30）

> **依据**：CLDC 1.1 由 **JSR-139** 定义，基线 CLDC 1.0 由 **JSR-30** 定义。
> 参考页：`java.lang` / `java.io` / `java.util` 的 CLDC 1.1 Javadoc
> （`https://docs.oracle.com/javame/config/cldc/ref-impl/cldc1.1/jsr139/`）。
>
> **写法约束**（沿用 `packages/midp/test/spec/` 的约定）：
> 1. 用例是对规范要求的**改写**，不引用原文；
> 2. 只断言规范明确要求的行为；「规范未明确」或「实现自由」的不做断言；
> 3. 每条用例的 ID 与本文表格一一对应，可用 `vitest -t CLDC-XXX-NNN` 单独运行。
>
> **范围**：CLDC 1.1 相对 1.0 的增补（浮点、`java.lang.ref.WeakReference`、
> `String`/`StringBuffer`/`Math` 的扩充、`Timer`、`Reader`/`Writer`）与
> 两个版本都要求的基础语义（异常、`System.arraycopy`、集合、装箱类）。

## CLDC 1.1 相对 1.0 的增补（本套用例的重点）

| 增补项 | 说明 | 对应用例 |
|---|---|---|
| 浮点类型 | 1.1 起 `float` / `double` 是必需类型（1.0 没有） | CLDC-NUM-001..003 |
| `java.lang.ref.WeakReference` | 1.1 新增的弱引用 | CLDC-REF-001..002 |
| `Math` 扩充 | 三角函数、`ceil`/`floor`/`sqrt`/`round`、`toRadians`/`toDegrees` | CLDC-MATH-001..005 |
| `String`/`StringBuffer` 扩充 | `regionMatches`、`compareTo`、`insert`/`reverse`/`delete` 等 | CLDC-LANG-003..010 |
| `java.util.Timer`/`TimerTask` | 1.1 新增的定时器 | CLDC-UTIL-007 |

## 用例

| ID | 规范依据 | 规范要求（改写） | 可测断言 | 类型 | 覆盖 |
|---|---|---|---|---|---|
| CLDC-LANG-001 | `Object.equals` / `hashCode` | 默认实现按同一性：同一对象相等且哈希相同 | 同一句柄断言；不同对象不因内容相同而相等 | 必须 | 已实现 |
| CLDC-LANG-002 | `String.hashCode` | 哈希按 `s[0]*31^(n-1)+…` 计算，空串为 0 | 已知值逐条比对 | 必须 | 新增 |
| CLDC-LANG-003 | `String.equals` | 与任意 `Object` 比较返回布尔，不抛异常 | 传入非 String 返回 false | 必须 | 新增 |
| CLDC-LANG-004 | `String.substring` | 下标越界抛 `StringIndexOutOfBoundsException` | begin<0 / end>length / begin>end 三种越界均抛 | 必须 | 新增 |
| CLDC-LANG-005 | `String.compareTo` | 按字典序返回负/零/正 | 三类结果各断言一次 | 必须 | 新增 |
| CLDC-LANG-006 | `String.regionMatches` | `ignoreCase` 时大小写不敏感地比较子串 | 大小写不同的两串在 ignoreCase 下相等 | 必须 | 新增 |
| CLDC-LANG-007 | `String.trim` | 去掉首尾码值 ≤ U+0020 的字符 | 空格/制表/换行都被去掉，中间内容不变 | 必须 | 新增 |
| CLDC-LANG-008 | `String.intern` | 内容相同的字符串驻留后是同一实例 | 两次 intern 同一内容返回同一句柄 | 必须 | 新增 |
| CLDC-LANG-009 | `StringBuffer.append` | `append` 返回自身，可链式调用 | 返回的句柄与接收者相同 | 必须 | 新增 |
| CLDC-LANG-010 | `StringBuffer.reverse` | 反转字符序列 | "abc" → "cba" | 必须 | 新增 |
| CLDC-LANG-011 | `String.valueOf` | 各种类型的 `valueOf` 都返回非 null 且内容正确 | boolean/int/char/Object 各一条 | 必须 | 新增 |
| CLDC-BOXED-001 | `Integer.parseInt` | 非法输入抛 `NumberFormatException`，不静默截断 | "12x" / "" / 非数字均抛 | 必须 | 已实现（`Integer.parseInt` 用例） |
| CLDC-BOXED-002 | `Integer.equals` / `hashCode` | 值相同则相等、哈希相同 | 两个不同实例、同值 | 必须 | 已实现（`Hashtable` 用例间接覆盖） |
| CLDC-BOXED-003 | `Long.hashCode` | `(int)(v ^ (v >>> 32))` | 取一个跨越高低位的值比对 | 必须 | 已实现 |
| CLDC-BOXED-004 | `Boolean.hashCode` | true→1231，false→1237 | 两个常量值 | 必须 | 新增 |
| CLDC-BOXED-005 | `Long.parseLong` | 解析失败抛 `NumberFormatException` | 非法字符串 | 必须 | 新增 |
| CLDC-NUM-001 | 浮点必需 | `float` 运算按 32 位精度舍入 | `0.1f + 0.2f` 的结果与 `double` 结果不同，且等于 32 位舍入值 | 必须 | 新增 |
| CLDC-NUM-002 | 整数除法/取余 | 向零截断；余数符号与被除数一致 | `-7/2 == -3`、`-7%2 == -1`、`7%-2 == 1` | 必须 | 新增 |
| CLDC-NUM-003 | `long` 语义 | 64 位运算、比较、移位 | 高位参与运算的用例（超出 32 位） | 必须 | 新增 |
| CLDC-MATH-001 | `Math.abs` | `Integer.MIN_VALUE` 取绝对值回绕为自身 | 断言等于 `MIN_VALUE` | 必须 | 新增 |
| CLDC-MATH-002 | `Math.floor` / `ceil` | 负数向负/正方向取整 | `floor(-1.5)=-2`、`ceil(-1.5)=-1` | 必须 | 新增 |
| CLDC-MATH-003 | `Math.round` | 语义为 `floor(x+0.5)`：`round(-1.5)=-1`、`round(-1.6)=-2`、`round(-0.5)=0` | 三个边界值 | 必须 | 新增 |
| CLDC-MATH-004 | `Math.max` / `min` | 浮点版本遇 `NaN` 结果为 `NaN` | `max(NaN,1)` 为 NaN | 必须 | 新增 |
| CLDC-MATH-005 | `Math.sqrt` / `toRadians` | `sqrt(-1)` 为 NaN；角度换算按 π/180 | 两条 | 必须 | 新增 |
| CLDC-IO-001 | `DataInput.readFully` | 数据不足时抛 `EOFException` | 读超过剩余字节 | 必须 | 已实现（`readFully 读满` 用例） |
| CLDC-IO-002 | `DataInput.readUnsignedByte` / `readUnsignedShort` | 返回值范围 0..255 / 0..65535 | 读 0xFF 得 255 | 必须 | 已实现 |
| CLDC-IO-003 | `ByteArrayInputStream.skip` | 不会跳过末尾之外 | 剩余 3 字节时 skip(10) 返回 3 | 必须 | 已实现 |
| CLDC-IO-004 | `DataInput.readUTF` / `DataOutput.writeUTF` | 写出的内容能被读回（含非 ASCII） | 中文往返 | 必须 | 已实现 |
| CLDC-IO-005 | `Reader` / `Writer`（1.1 新增） | `OutputStreamWriter`→`InputStreamReader` 往返 UTF-8 | 中文往返 | 必须 | 已实现 |
| CLDC-UTIL-001 | `Vector.elementAt` | 下标越界抛 `ArrayIndexOutOfBoundsException` | 空/负/过长三种 | 必须 | 已实现 |
| CLDC-UTIL-002 | `Hashtable` null 参数 | null 键或 null 值抛 `NullPointerException` | put/get 各一条 | 必须 | 已实现 |
| CLDC-UTIL-003 | `Hashtable.get` / `put` | 键按 `equals`/`hashCode` 判定，不是对象身份 | 两个不同实例、内容相等 → 命中同一项 | 必须 | 已实现 |
| CLDC-UTIL-004 | `Stack.pop` / `peek` | 空栈时抛 `EmptyStackException` | 空栈 pop | 必须 | 已实现 |
| CLDC-UTIL-005 | `Random` | 同一 seed 产生同一序列 | 两次同 seed 序列相等 | 必须 | 已实现（`Random` 用例） |
| CLDC-UTIL-006 | `Date` / `Calendar` | `Date.getTime` 与 `Calendar.getTime` 自洽 | 往返一致 | 必须 | 已实现 |
| CLDC-UTIL-007 | `Timer` / `TimerTask` | 周期任务按周期顺延；`cancel` 后不再触发 | 假时钟下断言到期顺序 | 必须 | 已实现（`BufferPolicy` 用例） |
| CLDC-SYS-001 | `System.arraycopy` | 区间重叠时等价于先复制到临时数组（memmove 语义） | 源与目标重叠的左移各一条 | 必须 | 已实现 |
| CLDC-SYS-002 | `System.arraycopy` | 越界或 null 数组抛**Java 异常** | 目标过短抛 `ArrayIndexOutOfBoundsException`；null 数组抛 `NullPointerException` | 必须 | 已实现 |
| CLDC-SYS-003 | `System.currentTimeMillis` | 返回毫秒时间戳，单调不减 | 连续两次调用非递减 | 必须 | 已实现 |
| CLDC-REF-001 | `WeakReference`（1.1 新增） | 构造后 `get()` 返回原对象，`clear()` 后返回 null | 三条断言 | 必须 | 已实现 |
| CLDC-THREAD-001 | `Thread.sleep(long)` | 负值抛 `IllegalArgumentException` | sleep(-1) | 必须 | 已实现 |
| CLDC-THREAD-002 | `Thread.currentThread` | 同一线程内多次调用返回同一实例 | 两次句柄相等 | 必须 | 已实现 |
| CLDC-THREAD-003 | `Thread.start` / `run` | `start` 后新线程执行 `run`；直接调 `run` 不新建线程 | 断言 `run` 体被执行一次 | 必须 | 已有（`线程` 相关用例），此处仅登记 |

### 第二轮补充用例

| ID | 规范依据 | 规范要求（改写） | 可测断言 | 类型 | 覆盖 |
|---|---|---|---|---|---|
| CLDC-LANG-012 | `String.lastIndexOf` 三个重载 | 找不到返回 -1 | 字符/字符+起点/子串三种重载各一条 | 必须 | 已实现 |
| CLDC-LANG-013 | `String.indexOf` 三个重载 | 找不到返回 -1 | 同上 | 必须 | 已实现 |
| CLDC-LANG-014 | `String.replace` | 替换全部出现 | "a-b-c" → "a_b_c" | 必须 | 已实现 |
| CLDC-LANG-015 | `String.toUpperCase` / `toLowerCase` | 不依赖 locale 的 ASCII 转换 | 大小写各一条 | 必须 | 已实现 |
| CLDC-LANG-016 | `StringBuffer.insert` | 在指定位置插入 | "ac" + insert(1,"b") → "abc" | 必须 | 已实现 |
| CLDC-LANG-017 | `StringBuffer.delete` | 区间左闭右开 | "abcdef" delete(1,4) → "aef" | 必须 | 已实现 |
| CLDC-LANG-018 | `StringBuffer.setLength` | 缩短截断、加长补 NUL | 两种方向的 `length()` | 必须 | 已实现 |
| CLDC-IO-006 | `DataInput.readUTF` | 长度声明与实际字节不符时抛异常 | 声明 5 只给 2 字节 | 必须 | 已实现 |
| CLDC-REF-002 | `WeakReference` | 可包装任意对象，包括 null | 两条 | 必须 | 已实现 |
| CLDC-THREAD-003 | `Thread.start` / `run` | `start` 后新线程执行 `run` | `run` 被执行一次 | 必须 | 已有（`threads.test.ts`） |

## 建这套用例时发现并修掉的实现缺陷

写用例的过程本身就是查错，这一套抓出 5 个真实缺陷（都不是「没实现」，而是「实现了但语义不对」）：

| 缺陷 | 后果 | 修法 |
|---|---|---|
| `System.arraycopy` 越界抛的是宿主 `Error` | MIDlet 的 `catch` 接不住，表现为「游戏莫名中断」 | 改为抛 `ArrayIndexOutOfBoundsException` / `NullPointerException` |
| `Thread.sleep` 负值被当成 0 | 参数算错时静默变成「等 0 毫秒」，bug 被吞掉 | 抛 `IllegalArgumentException` |
| `java.lang.ref.WeakReference` 完全缺失 | 用它做图片缓存的游戏在类加载阶段就失败 | 补 `Reference` / `WeakReference` |
| `Timer.schedule` 的 long 参数只取高 32 位、周期恒为 0 | **周期任务永不重复**，依赖定时器的动画/逻辑循环全废 | 按槽位取 `延迟`/`周期` 两个 long |
| `Thread.currentThread` 每次返回新对象 | 拿它当身份的代码（锁、回调表）全部失配 | 每个运行时缓存同一实例 |
| `Math.abs(Integer.MIN_VALUE)` 返回 2147483648 | 溢出未回绕，算术结果超出 int 范围 | 末尾补 `| 0` 转 int32 |

### 第三轮补充用例：整数解析的边界

游戏里 `Integer.parseInt` 出现 257 次（三款样本合计），是调用最多的平台方法之一。
逐条对照 Java 语义后发现三处偏差，已修：

| 偏差 | 旧行为 | Java 行为 |
|---|---|---|
| 做了 `trim()` | `" 42"` 被接受 | 抛 `NumberFormatException` |
| 不接受前导 `+` | `"+42"` 抛异常 | 返回 `42` |
| 不检查范围 | `"2147483648"` 返回超范围值 | 抛 `NumberFormatException` |

`Long.parseLong` 原先直接复用 int 的解析，因此既不校验 64 位范围，也会被 int 截断。

| ID | 规范依据 | 断言 | 覆盖 |
|---|---|---|---|
| CLDC-BOXED-006 | `Integer.parseInt` | 接受前导 `+`；前后空白一律非法 | 已实现 |
| CLDC-BOXED-007 | `Integer.parseInt` | 边界值可取，越界抛异常；不接受 `0x` 前缀 | 已实现 |
| CLDC-BOXED-008 | `Integer.parseInt` | 空串/只有符号/含非法字符都抛异常；前导零合法 | 已实现 |
| CLDC-BOXED-009 | `Integer.parseInt(String,int)` | 进制 16/36 可用；非法进制（1、37）抛异常 | 已实现 |
| CLDC-BOXED-010 | `Long.parseLong` | 64 位范围内可解析（含超出 int 的值）；超出 64 位抛异常 | 已实现 |

### 第四轮补充：字符串与字节的编码转换

`String(byte[], String)` / `getBytes(String)` 这两个重载原先**完全忽略编码参数**，
一律按 UTF-8 处理。于是 `getBytes("ISO-8859-1")` 输出的仍是 UTF-8 字节，
写定长文本记录的游戏会算错字节数；读取按 Latin-1 写入的数据也会错位。
`java.io.UnsupportedEncodingException` 当时也缺失——CLDC 1.1 要求它存在。

| ID | 规范依据 | 断言 | 覆盖 |
|---|---|---|---|
| CLDC-LANG-022 | `String.getBytes()` | 默认与 `getBytes("UTF-8")` 一致 | 已实现 |
| CLDC-LANG-023 | `String.getBytes(String)` / `String(byte[], String)` | ISO-8859-1 一字符一字节；不可表示时为 `?`；解码按同码位映射 | 已实现 |
| CLDC-LANG-024 | 编码名 | 不区分大小写与 `-`/`_` 分隔符 | 已实现 |
| CLDC-LANG-025 | `UnsupportedEncodingException` | 未知编码（如 GBK）抛该异常 | 已实现 |
| CLDC-LANG-026 | 往返 | UTF-8 编码再解码保持中文；每个汉字 3 字节 | 已实现 |

### 关于 GBK：查证后决定暂不支持

**证据**：三款样本反编译后，编码名词只出现 `"UTF-8"`（3 处，都是
`new String(bytes, 0, len, "UTF-8")`），`getBytes` 调用**一律不带编码参数**，
没有任何 `GBK` / `GB2312` / `GB18030` 的字面量。

**规范**：CLDC 1.1 只强制要求 `UTF-8`，其余编码可选；不支持的编码名抛
`UnsupportedEncodingException` 是**规范内的正确行为**，游戏可以据此走回退路径。

**成本是不对称的**：

| 方向 | 实现方式 | 代价 |
|---|---|---|
| 解码 GBK | `new TextDecoder("gbk")` 直接可用（Node 与浏览器都内置） | 零字节 |
| 编码 GBK | `TextEncoder` 只支持 UTF-8 | 需约 20–40 KB 映射表，或在首次使用时惰性反查（约 2.4 万次解码） |

按当前目标（三款游戏只用 UTF-8）不引入；若将来有读 GBK 文本资源的游戏，
解码侧可以零成本加上，编码侧再按需补反查表。

### 一个容易踩的坑：`TextDecoder("iso-8859-1")` 不是 Latin-1

WHATWG 规范把 `iso-8859-1` 标签映射到 **windows-1252**，两者在 `0x80–0x9F`
区间不同（例如 `0x80` 在 Latin-1 是控制字符，在 windows-1252 是 `€`）。
Java 的 `ISO-8859-1` 是真正的单字节直映。

所以本实现没有用 `TextDecoder` 处理 Latin-1，而是手写「字节即码位」的映射——
这样才和 Java 一致。这一点已由用例覆盖（`CLDC-LANG-023`）。

支持的编码：`UTF-8`、`ISO-8859-1`（含 `latin1`、`8859_1` 等别名）、`US-ASCII`。
**默认编码选 UTF-8**（规范说「平台默认」由实现决定）：这样不传编码的往返对我们自洽，
且中文不会在 `getBytes()` 时静默变成 `?`。差异记录在此。

### 第五轮补充：`System.arraycopy` 的类型检查

原先只检查 null 与越界，**不看元素类型**：把 `Object[]` 拷进 `String[]` 会静默写入
非法元素，直到后面某次 `checkcast` 才炸，现场早已远离肇事点。规范的错误类型是
`ArrayStoreException`。

| ID | 规范依据 | 断言 | 覆盖 |
|---|---|---|---|
| CLDC-SYS-004 | `System.arraycopy` | 引用类型按协变规则：`String[] → Object[]` 合法 | 已实现 |
| CLDC-SYS-005 | `System.arraycopy` | 反向（`Object[] → String[]`）抛 `ArrayStoreException` | 已实现 |
| CLDC-SYS-006 | `System.arraycopy` | 基本类型之间必须完全相同；基本类型与引用类型不能互拷 | 已实现 |
| CLDC-SYS-007 | `System.arraycopy` | 参数不是数组时抛 `ArrayStoreException` | 已实现 |

类型判定复用内核的 `Runtime.isAssignable`（`instanceof` / `checkcast` / 异常匹配
共用同一份规则，含数组协变与父类链环检测）。

### 第六轮补充：修改版 UTF-8（`writeUTF` / `readUTF`）

反编译统计里 `readUTF` 46 次、`writeUTF` 17 次，是存档与资源解析的主力。
Java 用的是**修改版** UTF-8，和标准 UTF-8 差两点：`U+0000` 写成 `0xC0 0x80`，
增补平面字符按代理对拆成两个 3 字节序列。两处缺陷：

1. `writeUTF` **不检查 65535 上限**——编码后超长的字符串会把长度前缀截断
   （`bytes.length >> 8 & 0xff`），读回来是错位乱码，而且**不报错**；
2. `readUTF` 对畸形字节「尽量解」——截断的序列被悄悄拼成错字；
3. `java.io.UTFDataFormatException` 这个类当时**不存在**，即使想抛也抛不出来。

| ID | 规范依据 | 断言 | 覆盖 |
|---|---|---|---|
| CLDC-IO-001 | 修改版 UTF-8 | `U+0000`（`0xC0 0x80`）与代理对（`😀`）都能原样往返 | 已实现 |
| CLDC-IO-002 | `DataOutputStream.writeUTF` | 65535 字节可以写，65536 字节抛 `UTFDataFormatException` | 已实现 |
| CLDC-IO-003 | `DataInputStream.readUTF` | 双字节缺续字节 / 三字节末位非续字节 / 非法首字节（0xFF）都抛 `UTFDataFormatException` | 已实现 |

三条用例都做过**变异验证**：去掉上限检查 → `CLDC-IO-002` 失败；
放开续字节校验 → `CLDC-IO-003` 失败。（第一版 `CLDC-IO-003` 只覆盖了双字节分支，
放开三字节分支时它照样通过，补了样例才抓得住。）

### 第七轮补充：装箱类的进制转换

`Integer.toHexString` / `toOctalString` / `toBinaryString` / `toString(int,int)` 与
`Long` 的同名方法**全都没有实现**——调用会得到「找不到方法」。游戏里没用到，
但它们是 CLDC 1.1 的正式 API。

| ID | 规范依据 | 断言 | 覆盖 |
|---|---|---|---|
| CLDC-BOXED-011 | `Integer.toHexString/toOctalString/toBinaryString` | 按**无符号**解释：`toHexString(-1)` = `ffffffff`，`toBinaryString(MIN_VALUE)` 是 1 后接 31 个 0 | 已实现 |
| CLDC-BOXED-012 | `Integer.toString(int,int)` | 进制 2–36；负数拼 `-`；进制越界**按 10 处理而不是抛异常**；`MIN_VALUE` 取绝对值不溢出 | 已实现 |
| CLDC-BOXED-013 | `Long` 的同名方法 | 同上，且用 BigInt 拼 hi/lo，**不受 2^53 精度限制** | 已实现 |

`Long` 这几条是这次唯一在数值上**精确**的路径：内部其它地方用 `number` 表示
64 位整数，超过 2^53 会丢低位；进制转换直接拼 `hi`/`lo` 两个槽，能准确打印
`0xF12345678` 这种低位有含义的大数。

### 第八轮补充：对着规范清单扫「规范有、我们没有」

新增 `scripts/api-spec-gap.mjs`：抓 JSR-139 Javadoc 的每类方法清单，与源码里的
`coreClass(...)` / `nativeMethod(...)` 声明做差集。

和 `api-gap.mjs` 的分工是互补的——后者只看**样本游戏实际调用的** API，
所以「规范里有、游戏没调用、我们也没实现」的方法它永远看不见；
本脚本对着文档扫，第一次跑就找出 74 个缺失方法。

本轮补掉其中行为风险最高的一批：

| ID | 规范依据 | 断言 | 覆盖 |
|---|---|---|---|
| CLDC-UTIL-001 | `Vector.firstElement/lastElement` | 空集合上抛 `NoSuchElementException`（不是返回 null） | 已实现 |
| CLDC-UTIL-002 | `Vector.indexOf(Object,int)` / `lastIndexOf` | 负起点按 0 处理；反向查找从指定位置往前找 | 已实现 |
| CLDC-UTIL-003 | `Vector.copyInto/capacity/setSize/ensureCapacity/trimToSize` | 复制到数组、容量查询、扩容与截断 | 已实现 |
| CLDC-IO-004 | `DataInputStream.readFloat/readDouble` | IEEE-754 大端往返 | 已实现 |
| CLDC-IO-005 | `DataOutputStream.writeFloat` | 字节序与 Java 一致（`1.0f` = `3F 80 00 00`） | 已实现 |
| CLDC-IO-006 | `InputStream.mark/reset/markSupported` | `DataInputStream` 委托底层流；`ByteArrayInputStream` 默认标记在起点；不支持 mark 的流 `reset` 抛 `IOException` | 已实现 |
| CLDC-IO-007 | `writeChars` / `skip` | `writeChars` 写 UTF-16 大端；`skip` 不超过剩余字节 | 已实现 |

顺带补上 `java.util.NoSuchElementException` 这个类（此前缺失）。

### 两处容易踩的实现细节

- **`double` 参数占两个槽**：按 IEEE-754 位模式拆成高低两个 32 位字传进来，
  不是 JS number。`writeDouble` 直接按位写字节，绕开浮点转换；
- **方法声明与原生注册必须落在同一个类上**：`mark/reset/skip` 的声明落到了
  `DataInputStream`，实现却注册在 `InputStream`，调用时报「找不到原生方法」。
  两个类在 CLDC 里都声明了这些方法，所以两边都要注册。

### 第九轮补充：`Class` 反射、装箱转换与 `Random`

| ID | 规范依据 | 断言 | 覆盖 |
|---|---|---|---|
| CLDC-LANG-027 | `Class.forName` | 接受点号名（`java.lang.String`）与数组描述符；找不到抛 `ClassNotFoundException` | 已实现 |
| CLDC-LANG-028 | `Class.isArray/isInterface/isAssignableFrom` | 数组判定；`Object.isAssignableFrom(String)` 为真、反向为假；`Object[].isAssignableFrom(String[])` 为真 | 已实现 |
| CLDC-LANG-029 | `Class.isInstance` | 数组与对象都成立，`null` 为假 | 已实现 |
| CLDC-BOXED-014 | `Integer.byteValue/shortValue/longValue/floatValue/doubleValue` | 按位截断并保留符号 | 已实现 |
| CLDC-BOXED-015 | `Integer.digit(char,int)` | 只认 2–36 进制与 ASCII 数字/字母，其余返回 -1 | 已实现 |
| CLDC-BOXED-016 | `Random.nextFloat/nextDouble/nextLong` | 落在 `[0,1)`；同种子序列可复现 | 已实现 |
| CLDC-BOXED-017 | `Character.valueOf` / `System.identityHashCode` | 装箱值与身份哈希 | 已实现 |

顺带补上 `java.lang.ClassNotFoundException` 与 `java.lang.InstantiationException`
两个类（`Class.forName` / `newInstance` 的规范错误类型）。

### 一个「静态方法没有接收者槽」的坑

`Integer.digit(char,int)` 与 `System.identityHashCode(Object)` 是**静态**方法，
参数从 `args[0]` 开始；我按实例方法的习惯从 `args[1]` 取，结果拿到的是错的槽。
实例方法的参数表里第一个位置是接收者，静态方法没有——两者混用会让代码「跑得通
但值不对」，比直接报错更难查。

### 守卫测试抓到了我自己的疏漏

加了 `Class.forName` / `newInstance` 之后，上一轮建的
`exception-presence.test.ts` 立刻失败，指出
`java/lang/ClassNotFoundException` 与 `java/lang/InstantiationException`
在源码里被 `throwJava` 引用却没有定义——正是它设计时要防的那类问题。
两个类补上后恢复全绿。

### 第十轮：CLDC 清单清零

扫描器补了三处解析能力（继承链、`classDef` 常量、大小写），最终 CLDC 关注的 24 个类
**缺口清零**。这一轮补上的：

- `Thread.activeCount` / `Thread.exit`（线程状态在解释器里，按 `currentThread`/`sleep` 的既有做法特判）
- `Calendar.getTimeInMillis/setTimeInMillis/after/before`、`TimeZone.useDaylightTime/getAvailableIDs`
- `PrintStream.write/checkError/setError`、`Runtime.exit`
- `Graphics.copyArea`（重叠按快照）、`drawChars`、`getDisplayColor`、`getGrayScale/setGrayScale`
- `Font.getFace/getStyle/getSize/isPlain/isBold/isItalic/isUnderlined`
- `Display.numColors/numAlphaLevels/isColor/getColor/getBorderStyle/getBestImageWidth/getBestImageHeight/vibrate/flashBacklight`

### 扫描器的三次假阴性

这个工具本身踩了三个坑，每个都会让「有缺口」变成「没缺口」：

1. **旧版 javadoc 用大写 `<A HREF="…">`**，正则只写了小写 `href` → MIDP 页面解析出 0 个方法，
   报告「无缺口」；
2. **`javax/*` 查错了文档源**（CLDC 站没有 MIDP 类），404 页被当成空方法表；
   现在按包名选源、缓存分目录，抓取失败单独计数并返回退出码 2；
3. **继承来的方法被算成缺失**：`Stack` 继承 `Vector`、`Canvas` 继承 `Displayable`，
   不解析父类链就会报 20 多个假缺口；而 MIDP 的父类也是常量
   （`classDef(CANVAS, DISPLAYABLE, …)`），要再解析一层。

教训：**扫描器的假阴性比没有扫描器更危险**——它会让你以为已经扫干净了。

### 第十四轮：`Vector` 的边界与相等语义

从「调用频次 ÷ 用例覆盖」排序挑出来的第一站：`elementAt` 三款样本共调用 168 次，
但变异方法几乎没有用例。一测就发现四个缺陷：

| 缺陷 | 后果 |
|---|---|
| `setElementAt` 无下标检查 | JS 的 `arr[5] = x` 会**静默把数组撑长**，Java 要抛 `ArrayIndexOutOfBoundsException` |
| `removeElementAt(-1)` 无检查 | JS 的 `splice(-1)` 会**删掉最后一个元素** |
| `insertElementAt` 无检查 | 越界插入被静默追加 |
| `contains` / `indexOf` / `removeElement` / `lastIndexOf` / `Stack.search` 用**身份比较** | 两个内容相同的 `String`/`Integer` 实例查不到、删不掉，而且不报错 |

前三条和第四条属于两类问题：**JS 容器的默认行为比 Java 宽松**（静默扩容、负下标从尾部算），
以及**JS 的 `===` 不等于 Java 的 `equals()`**。

| ID | 规范依据 | 断言 | 覆盖 |
|---|---|---|---|
| CLDC-UTIL-006 | `Vector.setElementAt/removeElementAt/insertElementAt` | 越界抛 `ArrayIndexOutOfBoundsException`；`insertElementAt` 允许落在 `size` | 已实现 |
| CLDC-UTIL-007 | `Vector.contains/indexOf/lastIndexOf/removeElement` | 走 `equals()`：两个不同句柄的相同内容必须命中 | 已实现 |
| CLDC-UTIL-008 | `Vector.indexOf(null)` | `null` 元素能被找到，`equals` 不会对 null 调用 | 已实现 |
| CLDC-UTIL-009 | `Stack.search` | 返回离栈顶的距离，比较同样走 `equals()` | 已实现 |

### 第十五轮：数据流原语的符号与大端

`readBoolean` 调用 30 次、`readByte` 50 次、`readInt` 105 次，用例却几乎没有。补测时确认
实现是对的，但固定住这些行为：

| ID | 断言 |
|---|---|
| CLDC-IO-010 | 有符号/无符号读取区分：`0xff` 作为 `byte` 是 -1、作为 `unsignedByte` 是 255 |
| CLDC-IO-011 | `readBoolean` 把任何非 0 字节都当 `true` |
| CLDC-IO-012 | 写入大端且截断到低 8/16 位（`0x123456` 的 short 是 `0x3456`） |
| CLDC-IO-013 | 数据不足时抛 `EOFException`，不能悄悄返回 0 |

写这批用例时我自己错了两次：把 `writeChar` 的形参写成 `(C)V`（规范是 `int`），
又把 `0x123456` 的低 16 位算成 `0x1234`——**实现是对的，测试是错的**。

### 第十六轮：`StringBuffer` 的下标检查

`charAt` 在三款样本里调用 42 次。一测就发现 `StringBuffer` 的变异方法**一律静默夹取**：

| 方法 | 旧行为 | 规范 |
|---|---|---|
| `deleteCharAt(-1)` | JS 的 `slice(-1)` **删掉最后一个字符** | 抛 `StringIndexOutOfBoundsException` |
| `delete(-1, 2)` / `delete(4, 2)` | 静默变形 | 同上 |
| `insert(9, …)` | 钳到末尾 | 同上 |
| `charAt(3)`（长度 3） | 返回 `NaN` | 同上 |
| `setLength(-1)` | 变成 `""` | 同上 |

| ID | 断言 |
|---|---|
| CLDC-TEXT-001 | `charAt` / `setCharAt` 越界抛异常，且文本保持不变 |
| CLDC-TEXT-002 | `deleteCharAt(-1)` 抛异常且**不能**删掉最后一个字符 |
| CLDC-TEXT-003 | `delete` 的 `start > end`、负数、`end > length` 都抛 |
| CLDC-TEXT-004 | `insert` 允许落在末尾，越界抛 |
| CLDC-TEXT-005 | `setLength` 缩短/补空格符合规范，负值抛 |

### 第十七轮：扫描器补上「重载数量」比较

只比方法名会漏掉**重载缺失**——`String.valueOf(char[])` 就是整个缺失却查不出来
（我们只有 7 个 `valueOf`，规范有 9 个）。现在扫描器额外统计同名方法的重载数，
规则是「规范的重载数 > 我们的」就报。

这一改立刻暴露一批真实缺口：

| 类 | 缺的重载 | 处理 |
|---|---|---|
| `StringBuffer.insert` | 9 个只实现了 2 个 | 补齐（Object/char[]/char[],int,int/boolean/int/long/float/double） |
| `Integer.valueOf` | 缺 `(String)` | 补齐（等价 parseInt） |
| `Display.setCurrent` | 缺 `(Alert, Displayable)` | 补齐（先显示 Alert，确认后切到目标屏） |
| `GameCanvas.flushGraphics` | 缺 `(int,int,int,int)` | 补齐 |

写「只认本类锚点」这条判据时也踩了坑：Javadoc 的 See Also 会链接到别的类
（`Character.toLowerCase(char)` 出现在 `String` 页面），不排除就会报出
「`toLowerCase` 规范 2 个、我们 1 个」这种假阳性。

### 第十八轮：字符串的 null 与偏移语义

按「调用频次」继续打 `String` / `StringBuffer`，一测又出四个：

| 缺陷 | 旧行为 | 规范 |
|---|---|---|
| `StringBuffer.append((String) null)` | 抛**宿主错误**（`不是字符串句柄：0`） | 追加 `"null"` |
| `StringBuffer.append(char[], off, len)` 越界 | 静默截断 | `StringIndexOutOfBoundsException` |
| `String.concat(null)` | 抛**宿主错误** | `NullPointerException` |
| `String.startsWith(prefix, -1)` | 返回 `true`（JS 把负偏移钳成 0） | `false` |

前两条是同一类：**宿主层用 `stringAt(0)` 直接取句柄**，遇到 null 就抛 JS 异常——
它不进 Java 异常表，游戏的 `catch (NullPointerException)` 接不住。

第三、四条是 **JS 与 Java 的默认行为差异**：`String.prototype.startsWith` 把负偏移
钳成 0（Java 返回 false），`concat` 之前没有 null 检查。

| ID | 断言 |
|---|---|
| CLDC-TEXT-009 | `append(null)` 打印 `"null"`（String 与 Object 两个重载） |
| CLDC-TEXT-010 | `append(char[],off,len)` 越界抛异常，合法区间照常追加 |
| CLDC-TEXT-011 | `append(float)` 的特殊值用 Java 写法（`NaN`/`Infinity`） |
| CLDC-TEXT-012 | `equals` 对 null / 非字符串返回 false；`concat(null)` 抛 NPE |
| CLDC-TEXT-013 | `trim` 去掉所有 ≤ U+0020 的首尾字符，不碰中间与全角空格 |
| CLDC-TEXT-014 | `replace` 替换所有出现 |
| CLDC-TEXT-015 | `startsWith` 的负偏移返回 false |

**变异验证**：恢复旧的宽松行为后，`CLDC-TEXT-009/012/015` 立刻失败。

## 实现相关条目（不做数值断言，记录到偏差表）

- **`Math.round(double)` 极值**：规范要求超出 `long` 范围时饱和到 `Long.MIN/MAX`，
  但 JS 的 number 只有 53 位精度，极值处低位不准确。只断言饱和方向，不断言精确值。
- **`long` 的极值精度**：内部用 JS `number` 表示 64 位整数，超过 2^53 后低位不准确。
  `Long.MAX_VALUE` 解析成功但无法逐位打印；范围校验本身是精确的（用 BigInt 实现）。
- **`Math.random`**：规范不保证分布与算法，只断言值域 `[0,1)`。
- **`WeakReference` 的回收时机**：规范允许实现自由决定何时清除引用，
  因此只断言「构造后 get 返回原对象」与「clear 后 get 返回 null」。
- **`Calendar` 的时区与夏令时**：依赖宿主时区数据库，只断言同一次运行内的自洽性。
- **`Thread` 调度顺序**：规范不保证线程交替顺序，只断言最终结果。

## 尚未覆盖（下一步）

| 区域 | 缺什么 | 原因 |
|---|---|---|
| `String` 剩余重载 | `getChars`、`valueOf(char[],int,int)`、`compareToIgnoreCase` | 逐条对照 Javadoc 的边界语义 |
| `StringBuffer` 剩余重载 | `insert` 的 int/char 版本、`deleteCharAt`、`charAt` | 同上 |
| `DataInput.readUTF` 其余边界 | 超长字符串（>64KB）与多字节序列截断 | 需要约定错误类型 |
| `Throwable.printStackTrace` | 输出格式 | 规范不规定格式，只断言不抛错 |
| `Runtime` 内存查询 | `freeMemory` 等返回值 | 规范允许返回近似值 |

### 第七轮补充：Javadoc 参数描述符审计（CLDC-API-001..005）

`api-spec-gap` 只比方法名和重载数量，抓不到「同名同数量但参数类型不同」。新增
`scripts/api-descriptor-gap.mjs`：从 Javadoc 方法锚点 `#name(params)` 还原 JVM
参数描述符，再沿父类链比较实现。首次运行抓出 5 个公开 API 缺口，已补齐：

| ID | API | 缺口 | 修法 |
|---|---|---|---|
| CLDC-API-001 | `Integer.valueOf(String,int)` | 只有单参版本 | 按指定进制解析并返回 Integer |
| CLDC-API-002 | `String(StringBuffer)` | 构造器缺失 | `String` 复制 buffer 当时的字符序列，之后互不影响 |
| CLDC-API-003 | `Thread(String)` / `Thread(Runnable,String)` | 构造器缺失 | 保存名称，`getName`/`toString` 可读 |
| CLDC-API-004 | `PrintStream(OutputStream)` | 构造器缺失 | 保存底层 OutputStream，构造不抛错 |
| CLDC-API-005 | `Vector(int,int)` | 构造器缺失 | 接受初始容量/增量参数，元素语义不变 |

剩余扫描结果只有 `Calendar.computeFields/computeTime`、`Hashtable.rehash` 三个
protected 方法——游戏代码不能直接调用，登记为已知例外；扫描退出码为 0。
