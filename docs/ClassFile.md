# class 文件速查

J2ME（CLDC）class 文件的格式要点，作为解析器实现的对照。
权威定义见 [JVMS 第 2 版](https://docs.oracle.com/javase/specs/jvms/se8/html/jvms-4.html) 与
[CLDC Byte Code Typechecker](https://docs.oracle.com/javame/8.0/api/cldc/api/doc-files/CLDCtypechecker.html)。

## 版本

| 版本（major.minor） | 来源 | 本项目 |
|---|---|---|
| 45.3 | CLDC preverify 的经典产物（彩虹城堡 1） | 接受 |
| 48.0 | 较新的 J2ME 构建（彩虹城堡 2 / 3） | 接受 |
| 45–52 | 预验证产物与 `javac --release 8` 的产物 | 接受 |
| 53+ | 含 `invokedynamic` / 模块信息等 | 拒绝并报错 |

读取顺序：`magic(4)`、`minor(2)`、`major(2)`。**注意 minor 在前**。

## 顶层结构

```
magic u4 = 0xCAFEBABE
minor u2
major u2
constant_pool_count u2
constant_pool[count-1]
access_flags u2
this_class u2
super_class u2
interfaces_count u2 + interfaces[]
fields_count u2 + field_info[]
methods_count u2 + method_info[]
attributes_count u2 + attribute_info[]
```

`field_info` / `method_info` 都是 `access_flags(2) + name_index(2) + descriptor_index(2) + attributes`。

## 常量池

CLDC 产物只需要以下 tag（其余直接报错）：

| tag | 名称 | 负载 |
|---|---|---|
| 1 | Utf8 | `length u2 + bytes`（modified UTF-8：`U+0000` 写成 `C0 80`，增补平面字符按代理对拆成两个三字节序列） |
| 3 | Integer | `u4` |
| 4 | Float | `u4` |
| 5 | Long | `u8`，**占两个槽位** |
| 6 | Double | `u8`，**占两个槽位** |
| 7 | Class | `name_index u2` |
| 8 | String | `string_index u2` |
| 9 | Fieldref | `class_index u2 + name_and_type_index u2` |
| 10 | Methodref | 同上 |
| 11 | InterfaceMethodref | 同上 |
| 12 | NameAndType | `name_index u2 + descriptor_index u2` |

## Code 属性

```
max_stack u2
max_locals u2
code_length u4
code[code_length]
exception_table_length u2
  start_pc u2, end_pc u2, handler_pc u2, catch_type u2   × n
attributes_count u2
  attribute_info × n
```

`attribute_info` = `attribute_name_index u2 + attribute_length u4 + info[]`。

## 预验证相关

CLDC preverify 做两件事：

1. **内联子程序**：移除 `jsr` / `jsr_w` / `ret` / `wide ret`，替换为等价字节码；
2. **加 `StackMap`**：在 `Code` 的子属性里记录每个分支目标处的局部变量与操作数栈类型。

本项目：**只跳过、不解析** `StackMap`，也不做类型校验（ADR-0004）；
`jsr` / `jsr_w` / `ret` / `wide ret` 按 JVM 语义执行，兼容未预验证或保留子程序的老式 JAR
（ADR-0058）。

## 解析器实际校验什么

不做类型校验（ADR-0004），但结构上会拒绝：

- 魔数不是 `0xCAFEBABE`，或类版本不在 45–52；
- 常量池 tag 不在支持列表，或常量池索引越界；
- 字节码在指令中间截断、出现未知操作码；
- 分支目标（含 `tableswitch` / `lookupswitch`）不是指令边界或越界；
- 异常表的 `startPc / endPc / handlerPc` 不合法；
- `jsr` / `jsr_w` / `ret` / `wide ret` 不报错，会标记 `hasSubroutines` 供检视与诊断；
  解释器执行时校验分支目标与 `ret` 返回地址。

跳过的属性：`StackMap`、`StackMapTable`、`LineNumberTable`、`LocalVariableTable`、`ConstantValue`、`Exceptions`。
`StackMap` 只记录是否存在，用于判断是否为预验证产物。

查看真实 JAR 的结构（不启动 VM）：

```bash
pnpm inspect                                  # 默认 .tmp/roms/*.jar
node scripts/inspect.mjs path/to/game.jar     # 指定文件
```

## 首批样本的统计

| 样本 | 类数 | 常量池 float/double | Code 带 StackMap | jsr/ret |
|---|---|---|---|---|
| 彩虹城堡1 | 36 | 0 / 0 | 202 | 无 |
| 彩虹城堡2 | 44 | 0 / 0 | 265 | 无 |
| 彩虹城堡3 | 41 | 0 / 0 | 251 | 无 |

结论：结构校验 + 跳过 `StackMap` 的策略对这批准目标成立。
