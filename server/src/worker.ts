import { setTimeout as delay } from "node:timers/promises";
import { runDueSchedules } from "./lib/case-scheduler";
import { runDueComparisonSchedules } from "./lib/comparisons";
import { processNextComparison } from "./lib/comparison-worker";
import { DB_PATH } from "./lib/paths";

const POLL_MS = 15_000;
const abort = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => abort.abort());
}

async function main() {
  console.log(`[case-worker] 评估服务已启动，空闲检查间隔 ${POLL_MS / 1000} 秒；数据：${DB_PATH}`);
  console.log("[case-worker] 保留案例规则复评；仅对明确提交的平台调用任务或已开启的调用计划执行外部建模。");
  while (!abort.signal.aborted) {
    const tick = runDueSchedules();
    for (const run of tick.runs) console.log(`[case-worker] 已完成定期检查 case=${run.case_id} run=${run.run_id}`);
    for (const error of tick.errors) console.error(`[case-worker] 检查失败 case=${error.case_id}: ${error.message}`);
    const comparisons = runDueComparisonSchedules();
    if (comparisons.created) console.log(`[case-worker] 已创建 ${comparisons.created} 个定期平台对比`);
    for (const error of comparisons.errors) console.error(`[case-worker] 对比计划失败 case=${error.case_id}: ${error.message}`);
    const processed = await processNextComparison();
    if (processed) continue;
    try {
      await delay(POLL_MS, undefined, {signal: abort.signal});
    } catch (error) {
      if (!abort.signal.aborted) throw error;
    }
  }
  console.log("[case-worker] 已停止");
}

main().catch((error) => {
  console.error("[case-worker] 无法继续执行", error);
  process.exitCode = 1;
});
