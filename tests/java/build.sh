#!/bin/sh
# 构建 text-acid / key-test / benchmark_2d / benchmark_3d（J2ME MIDlet 测试包）。
# 用法：tests/java/build.sh [输出目录，默认 .tmp/roms]
# 环境变量：JAVA_HOME（JDK 17，可选）
#
# 编译使用 tests/java/api 下的 MIDP 编译桩（与 scripts/build-test-jars.mjs 共用），
# 不需要 KEmulator；桩只作编译期 classpath，不会打进 JAR。
#
# 注意：KEmulator 的 CustomClassAdapter 拒绝主版本号 >= 49 的 class（见其 visit 检查），
# 因此编译后把主版本号降为 48（Java 4）。这些源码不使用 invokedynamic 等 Java 7+ 特性，降级安全。
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
OUT=${1:-$ROOT/.tmp/roms}
# 打包时会在子目录里执行 jar，输出路径必须是绝对路径。
case "$OUT" in
  /*) ;;
  *) OUT="$ROOT/$OUT" ;;
esac
if [ -n "${JAVA_HOME:-}" ]; then
  JAVAC="$JAVA_HOME/bin/javac"; JAR="$JAVA_HOME/bin/jar"
else
  JAVAC=javac; JAR=jar
fi
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT" "$WORK/stubs"

# 编译 MIDP 桩（仅作 classpath）
find "$HERE/api" -name '*.java' > "$WORK/stub-sources.txt"
"$JAVAC" --release 7 -encoding UTF-8 -nowarn -d "$WORK/stubs" @"$WORK/stub-sources.txt"

build() {
  name=$1; main=$2
  cls="$WORK/$name"; mkdir -p "$cls"
  "$JAVAC" --release 7 -encoding UTF-8 -nowarn -cp "$WORK/stubs" -d "$cls" "$HERE/$main.java"
  printf 'Manifest-Version: 1.0\nMIDlet-Name: %s\nMIDlet-Vendor: test\nMIDlet-Version: 1.0\nMIDlet-1: %s, , %s\n' \
    "$name" "$name" "$main" > "$WORK/$name.mf"
  # 把主版本号（字节 6-7）降为 48
  find "$cls" -name '*.class' | while read -r f; do
    printf '\000\060' | dd of="$f" bs=1 seek=6 count=2 conv=notrunc 2>/dev/null
  done
  (cd "$cls" && "$JAR" cfm "$OUT/$name.jar" "$WORK/$name.mf" .)
  echo "built $OUT/$name.jar"
}

build text-acid TextAcid
build key-test KeyTest
build benchmark_2d Benchmark2D
build benchmark_3d Benchmark3D
