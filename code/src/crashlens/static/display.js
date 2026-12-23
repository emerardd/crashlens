const $ = (id) => document.getElementById(id);
const categories = {
  exception: "未捕获异常",
  crash: "进程崩溃",
  timeout: "超时",
  abnormal_exit: "异常退出",
  output_limit: "输出超限",
  passed: "通过",
  rejected: "正常拒绝",
  cancelled: "已停止",
};
const spectrumOrder = [
  "passed",
  "rejected",
  "exception",
  "crash",
  "abnormal_exit",
  "output_limit",
  "timeout",
  "cancelled",
];
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const prefersDark = () => matchMedia("(prefers-color-scheme: dark)").matches;
function applyTheme(mode) {
  if (mode) document.documentElement.dataset.theme = mode;
  else delete document.documentElement.dataset.theme;
  $("theme-toggle").textContent = (mode ? mode === "dark" : prefersDark())
    ? "切换浅色界面"
    : "切换深色界面";
}
try {
  applyTheme(localStorage.getItem("crashlens-theme"));
} catch {
  applyTheme(null);
}
$("theme-toggle").onclick = () => {
  const mode = document.documentElement.dataset.theme;
  const next = (mode ? mode === "dark" : prefersDark()) ? "light" : "dark";
  try {
    localStorage.setItem("crashlens-theme", next);
  } catch {}
  applyTheme(next);
};
// 证据谱带：按分类切分本次运行的全部结果，未执行的预算留作条纹留白。
function spectrum(job) {
  const strip = $("spectrum"),
    counts = job.counts;
  const parts = spectrumOrder
    .filter((key) => counts[key] > 0)
    .map((key) => [key, counts[key]]);
  const done = parts.reduce((sum, [, n]) => sum + n, 0);
  const total = Math.max(job.source ? 1 : job.config.fuzz.max_cases, done, 1);
  const remaining = Math.max(total - done, 0);
  const segment = (className, grow, title) => {
    const node = document.createElement("i");
    node.className = className;
    node.title = title;
    node.style.flexGrow = grow;
    return node;
  };
  strip.replaceChildren(
    ...parts.map(([key, n]) =>
      segment(key, n, `${categories[key] || key} · ${n}`),
    ),
    ...(remaining
      ? [segment("remaining", remaining, `未执行预算 · ${remaining}`)]
      : []),
  );
  strip.setAttribute("aria-valuemin", "0");
  strip.setAttribute("aria-valuemax", total);
  strip.setAttribute("aria-valuenow", done);
  strip.setAttribute("aria-valuetext", `已执行 ${done} / ${total} 个用例`);
  $("spectrum-legend").innerHTML =
    parts
      .map(
        ([key, n]) =>
          `<b class="${esc(key)}">${esc(categories[key] || key)} <span>${n}</span></b>`,
      )
      .join("") +
    (remaining ? `<b>未执行预算 <span>${remaining}</span></b>` : "");
}

export { $, categories, esc, spectrum };
