#!/usr/bin/env node
import { suites } from "./registry.mjs";
import { runSuites } from "./lib/runner.mjs";

function parseArgs(argv) {
  const options = {
    group: "all",
    suiteFilters: [],
    only: undefined,
    strict: false,
    skipBuild: false,
    downloadSamples: false,
    verbose: false,
    list: false,
    sampleOnly: undefined,
    seconds: undefined,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") continue;
    if (arg === "--group" || arg === "-g") options.group = argv[++index];
    else if (arg === "--suite") options.suiteFilters.push(...argv[++index].split(","));
    else if (arg === "--only") options.only = argv[++index];
    else if (arg === "--sample-only") options.sampleOnly = argv[++index];
    else if (arg === "--seconds") options.seconds = Number(argv[++index]);
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--skip-build") options.skipBuild = true;
    else if (arg === "--download-samples") options.downloadSamples = true;
    else if (arg === "--verbose" || arg === "-v") options.verbose = true;
    else if (arg === "--list") options.list = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(`用法：node tests/e2e/cli.mjs [选项]

选项：
  --group <all|no-rom|rom|diagnostics>  选择套件分组（默认 all）
  --suite <id[,id...]>                 只运行指定套件（可重复）
  --only <关键字>                       按套件 id/title 过滤
  --sample-only <关键字>                商店样本套件按名称/uid 过滤
  --seconds <秒>                        商店样本套件每个样本运行时长（默认 6）
  --strict                              缺少 ROM 时视为失败
  --skip-build                          跳过 Web 构建（复用已有 apps/web/dist）
  --download-samples                    允许下载商店样本 ROM
  --verbose, -v                         输出全部通过判据
  --list                                列出套件
`);
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
const selected = suites.filter((suite) => {
  if (options.group === "all") {
    if (suite.group === "diagnostics") return false;
  } else if (suite.group !== options.group) {
    return false;
  }
  if (
    options.suiteFilters.length > 0 &&
    !options.suiteFilters.includes(suite.id)
  ) {
    return false;
  }
  if (
    options.only &&
    !suite.id.includes(options.only) &&
    !suite.title.includes(options.only)
  ) {
    return false;
  }
  return true;
});

if (options.list) {
  for (const suite of selected) {
    const requires = [
      suite.requires?.web ? "web" : null,
      suite.requires?.chrome ? "chrome" : null,
      suite.requires?.roms?.length ? `roms=${suite.requires.roms.join(",")}` : null,
      suite.requires?.downloadable ? "roms=downloadable" : null,
    ].filter(Boolean);
    console.log(
      `${suite.group.padEnd(11)} ${suite.id.padEnd(20)} ${suite.title}${
        requires.length ? ` [${requires.join("; ")}]` : ""
      }`,
    );
  }
  process.exit(0);
}

if (selected.length === 0) {
  console.error("没有匹配的 e2e 套件");
  process.exit(1);
}

const { summary } = await runSuites(selected, options);
process.exitCode = summary.failed > 0 ? 1 : 0;
