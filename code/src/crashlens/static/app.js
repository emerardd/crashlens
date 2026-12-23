import { api } from "./api.js";
import { $, categories, esc, spectrum } from "./display.js";
let previousHistory, previousCards, previousJob;
const states = {
  queued: "排队中",
  running: "运行中",
  completed: "已完成",
  cancelled: "已停止",
  failed: "执行失败",
  interrupted: "运行中断",
};
let selected = null,
  lastJob = null,
  loadedConfig = null,
  loading = false;
function notice(message) {
  $("notice").textContent = message;
  $("notice").hidden = !message;
}
function fill(config) {
  loadedConfig = config;
  const t = config.target,
    f = config.fuzz;
  $("command").value = JSON.stringify(t.command);
  $("input-mode").value = t.input_mode;
  $("timeout").value = t.timeout_seconds;
  $("seed-dir").value = f.seed_directory;
  $("max-cases").value = f.max_cases;
  $("random-seed").value = f.random_seed;
  $("max-seconds").value = f.max_seconds;
  $("minimize").checked = f.minimize;
  $("reject-codes").value = t.reject_codes.join(",");
}
async function inspect() {
  notice("");
  try {
    const data = await api("/api/inspect", "POST", {
      directory: $("directory").value,
    });
    if (data.config) {
      fill(data.config);
      notice("已读取 crashlens.toml，请确认启动方式与测试预算。");
    } else {
      loadedConfig = null;
      notice(
        `没有配置文件。候选入口：${data.candidates.join("、") || "未识别"}。请填写命令并准备正常种子。`,
      );
    }
  } catch (error) {
    notice(error.message);
  }
}
$("inspect").onclick = inspect;
$("use-buggy").onclick = () => {
  $("directory").value = document.body.dataset.buggy;
  inspect();
};
$("use-fixed").onclick = () => {
  $("directory").value = document.body.dataset.fixed;
  inspect();
};
$("directory").oninput = () => {
  loadedConfig = null;
};
function newView() {
  selected = null;
  lastJob = null;
  schedule();
  $("create-view").hidden = false;
  $("job-view").hidden = true;
  $("page-label").textContent = "创建测试";
  notice("");
  history.replaceState(null, "", location.pathname);
  refreshHistory();
}
$("nav-new").onclick = newView;
$("back").onclick = newView;
$("create-form").onsubmit = async (event) => {
  event.preventDefault();
  $("start").disabled = true;
  notice("");
  try {
    const config = loadedConfig
      ? structuredClone(loadedConfig)
      : { target: {}, fuzz: {} };
    Object.assign(config.target, {
      command: JSON.parse($("command").value),
      input_mode: $("input-mode").value,
      timeout_seconds: Number($("timeout").value),
      reject_codes: $("reject-codes")
        .value.split(",")
        .filter((x) => x.trim() !== "")
        .map(Number),
    });
    Object.assign(config.fuzz, {
      seed_directory: $("seed-dir").value,
      max_cases: Number($("max-cases").value),
      random_seed: Number($("random-seed").value),
      max_seconds: Number($("max-seconds").value),
      minimize: $("minimize").checked,
    });
    const job = await api("/api/jobs", "POST", {
      directory: $("directory").value,
      config,
    });
    await selectJob(job.id);
  } catch (error) {
    notice(error.message);
  } finally {
    $("start").disabled = false;
  }
};
async function refreshHistory() {
  const jobs = await api("/api/jobs");
  $("history-count").textContent = jobs.length;
  const html =
    jobs
      .map(
        (j) =>
          `<button data-job="${esc(j.id)}" class="${esc(j.state)}${j.id === selected ? " selected" : ""}">${esc(j.directory.split(/[\\/]/).pop())}<small>${esc(states[j.state] || j.state)} · ${j.finding_count} 个分组 · ${esc(j.created_at.slice(11, 19))} UTC</small></button>`,
      )
      .join("") || '<p class="hint">完成第一项测试后，记录会显示在这里。</p>';
  if (previousHistory !== html) {
    const focusedJob = document.activeElement?.dataset.job;
    previousHistory = html;
    $("history").innerHTML = html;
    if (focusedJob)
      Array.from($("history").querySelectorAll("button"))
        .find((b) => b.dataset.job === focusedJob)
        ?.focus({ preventScroll: true });
    $("history")
      .querySelectorAll("button")
      .forEach(
        (button) =>
          (button.onclick = () =>
            selectJob(button.dataset.job).catch((e) => notice(e.message))),
      );
  }
}
async function selectJob(id) {
  selected = id;
  $("create-view").hidden = true;
  $("job-view").hidden = false;
  $("page-label").textContent = "测试详情";
  notice("");
  history.replaceState(null, "", `#${id}`);
  await refreshJob();
  schedule();
  await refreshHistory();
}
function render(job) {
  // 只更新时间时保留列表及进度图的 DOM，避免打断键盘操作。
  const sameRun = lastJob?.id === job.id;
  const sameCounts =
    sameRun &&
    lastJob.executed === job.executed &&
    JSON.stringify(lastJob.counts) === JSON.stringify(job.counts);
  if (!sameRun || lastJob.state !== job.state) {
    $("state-badge").textContent = states[job.state] || job.state;
  }
  lastJob = job;
  const counts = job.counts,
    active = ["running", "queued"].includes(job.state);
  $("job-id").textContent = `TEST RUN / ${job.id}`;
  $("job-title").textContent = job.source
    ? job.source.kind === "regression"
      ? "修复版本回归"
      : "失败用例重放"
    : "动态测试结果";
  $("job-directory").textContent = job.directory;
  $("state-badge").className = `badge ${job.state}`;
  $("current").textContent = job.current;
  $("elapsed").textContent = `${(job.elapsed_seconds || 0).toFixed(1)} s`;
  $("stop").hidden = !active;
  if (!sameCounts) spectrum(job);
  $("metric-cases").textContent = job.executed;
  $("aux-count").textContent =
    `另有 ${job.auxiliary_executions} 次重放 / 缩减执行`;
  $("metric-findings").textContent = job.finding_count;
  $("metric-normal").textContent =
    `${counts.passed || 0} / ${counts.rejected || 0}`;
  $("metric-errors").textContent =
    `${(counts.exception || 0) + (counts.crash || 0)} / ${counts.timeout || 0}`;
  $("finding-total").textContent = job.findings.length;
  $("json-report").href = `/api/jobs/${job.id}/report.json`;
  $("html-report").href = `/api/jobs/${job.id}/report.html`;
  $("zip-report").href = `/api/jobs/${job.id}/evidence.zip`;
  $("zip-report").hidden = active;
  $("comparison").hidden = !job.comparison;
  if (job.comparison) {
    const c = job.comparison,
      v = c.verdict || (c.same_failure ? "reproduced" : "inconclusive");
    const titles = {
      reproduced: "再次观察到相同失败签名",
      handled: "此输入已正常处理或拒绝",
      different_failure: "出现了不同的失败",
      inconclusive: "无法得出回归结论",
    };
    const explanations = {
      reproduced: "同一输入再次触发了原来的失败。",
      handled: "该输入已通过测试或被程序正常拒绝。可以继续测试其他输入。",
      different_failure: "查看本次错误日志，排查新出现的问题。",
      inconclusive: "请检查任务错误和正常样例的运行结果，再重新执行。",
    };
    $("comparison").innerHTML =
      `<strong>${titles[v] || titles.inconclusive}</strong>
        <p>${c.category ? `当前分类：${esc(categories[c.category] || c.category)}。` : ""}${explanations[v] || explanations.inconclusive}</p>`;
  }
  if (job.error) notice(job.error);

  const cards =
    job.findings
      .map(
        (f) =>
          `<article class="card finding ${esc(f.category)}">
        <div>
        <div class="finding-title"><span class="badge ${esc(f.category)}">${esc(categories[f.category])}</span><strong>${esc(f.identity.split(":")[0])}</strong>
        </div>
        <p>出现 <span class="mono">${f.occurrences}</span> 次 · 首次用例 <span class="mono">#${f.first_case}</span> · <span class="mono">${esc(f.strategy)}</span> · ${f.stable ? "2/2 重放一致" : "重放待完成或不稳定"}${f.minimization?.verified ? ` · 输入 <span class="mono">${f.minimization.original_bytes} → ${f.minimization.reduced_bytes} B</span>` : ""}</p>
        </div>
        <button class="secondary" data-finding="${f.id}">查看证据 ↗</button>
        </article>`,
      )
      .join("") ||
    `<div class="empty"><b>${active ? "正在执行并收集证据" : "本次没有观察到目标失败"}</b>${active ? "发现的异常会在这里实时显示。" : "可查看分类计数，或调整种子与测试预算继续探索。"}</div>`;

  if (previousJob !== job.id || cards !== previousCards) {
    const focusId = document.activeElement?.dataset.finding;
    $("findings").innerHTML = cards;
    previousCards = cards;
    previousJob = job.id;
    if (focusId)
      Array.from($("findings").querySelectorAll("button"))
        .find((b) => b.dataset.finding === focusId)
        ?.focus({ preventScroll: true });
  }
}
$("findings").onclick = (event) => {
  const button = event.target.closest("button[data-finding]");
  if (button && previousJob === selected)
    showEvidence(selected, button.dataset.finding).catch((e) =>
      notice(e.message),
    );
};
async function refreshJob() {
  if (!selected) return;
  const id = selected;
  const job = await api(`/api/jobs/${id}`);
  if (id === selected) render(job);
}
$("stop").onclick = async () => {
  try {
    await api(`/api/jobs/${selected}/stop`, "POST", {});
    notice("已请求停止，正在清理当前测试进程。");
  } catch (e) {
    notice(e.message);
  }
};
$("close-evidence").onclick = () => $("evidence-dialog").close();
async function showEvidence(jobId, findingId) {
  const data = await api(`/api/jobs/${jobId}/findings/${findingId}/preview`),
    f = data.finding;
  $("evidence-title").textContent =
    `${categories[f.category]} · ${f.identity.split(":")[0]}`;
  const reductionMethod =
    f.minimization?.method === "json-structure"
      ? "JSON 结构化缩减"
      : "字节片段删除";
  $("evidence-content").innerHTML =
    `<p>签名 ${esc(f.id)} · 退出状态 ${esc(f.result.returncode)} · ${f.result.duration_seconds} s · ${f.stable ? "两次验证均复现" : "尚未确认稳定性"}</p>
        <h3>触发输入 ${f.result.input_bytes} B ${data.truncated ? "（仅预览前 16 KiB）" : ""}</h3>
        <pre>${esc(data.input) || "（空输入）"}</pre>
        <p>SHA-256：${esc(f.result.input_sha256)}</p>
        <details><summary>前 128 字节十六进制</summary>
        <pre>${esc(data.hex)}</pre></details>
        <h3>标准错误 / 堆栈</h3>
        <pre>${esc(f.result.stderr) || "（无标准错误输出）"}</pre>
        <h3>标准输出</h3>
        <pre>${esc(f.result.stdout) || "（无标准输出）"}</pre>${f.result.output_truncated ? "<p>输出超过上限，此处显示截取内容。</p>" : ""}${
          data.minimized !== null
            ? `<h3>已验证的缩减输入 ${f.minimization.reduced_bytes} B</h3>
        <pre>${esc(data.minimized) || "（空输入）"}</pre>
        <p>${reductionMethod} · 尝试 ${f.minimization.attempts} 次，缩减后已重放验证。</p>`
            : ""
        }<div class="evidence-actions">
        <a class="secondary link-button" href="/api/jobs/${jobId}/findings/${findingId}/input">下载原始输入</a>${data.minimized !== null ? `<a class="secondary link-button" href="/api/jobs/${jobId}/findings/${findingId}/input?minimized=true">下载缩减输入</a>` : ""}<button class="primary" id="replay-evidence">重放失败用例</button>
        </div>
        <h3>修复版本回归</h3>
        <p>填写修复版本目录，使用该目录的 crashlens.toml 运行同一输入。</p>
        <div class="regression-row"><input id="regression-directory" placeholder="修复版本所在目录" value="${esc(document.body.dataset.fixed)}">
        <button class="secondary" id="regression-evidence">运行回归验证</button>
        </div>
        <h3>独立复现</h3>
        <pre>crashlens replay ${esc(JSON.stringify(lastJob.directory))} "下载的 input.bin 路径"</pre>`;
  const replay = async (directory) => {
    try {
      const job = await api(
        `/api/jobs/${jobId}/findings/${findingId}/replay`,
        "POST",
        { directory: directory || null, minimized: true },
      );
      $("evidence-dialog").close();
      await selectJob(job.id);
    } catch (e) {
      $("evidence-dialog").close();
      notice(e.message);
    }
  };
  $("replay-evidence").onclick = () => replay(null);
  $("regression-evidence").onclick = () => {
    const value = $("regression-directory").value.trim();
    if (!value) {
      $("regression-directory").focus();
      return;
    }
    replay(value);
  };
  $("evidence-dialog").showModal();
}

let timer;
function schedule() {
  clearTimeout(timer);
  if (!document.hidden)
    timer = setTimeout(
      poll,
      ["running", "queued"].includes(lastJob?.state) ? 1200 : 10000,
    );
}
async function poll() {
  if (loading || document.hidden) return;
  loading = true;
  try {
    await Promise.all([refreshHistory(), refreshJob()]);
  } catch (e) {
    notice(e.message);
  } finally {
    loading = false;
    schedule();
  }
}
document.addEventListener("visibilitychange", () => {
  clearTimeout(timer);
  if (!document.hidden) poll();
});
if (location.hash.match(/^#[a-f0-9]{16}$/))
  selectJob(location.hash.slice(1)).catch((e) => notice(e.message));
else refreshHistory().catch((e) => notice(e.message));
schedule();
