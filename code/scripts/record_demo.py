"""Record the current read-only UI with archived data and insert original run footage."""
import json
import subprocess
from pathlib import Path

from jinja2 import Environment
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "video/raw"
UI = ROOT / "code/src/crashlens"
ARCHIVE = ROOT / "code/examples/acceptance/acceptance.json"
OLD = "c67b9fc77d236cd4572c773dd72122c957520bd8:video/demo.mp4"
ORIGIN = "http://demo.local"
SOURCE = "验收记录回看   /   2026.10.10"


def record(browser):
    data = json.loads(ARCHIVE.read_text(encoding="utf-8"))
    buggy = dict(data["buggy"], findings=data["findings"])
    fixed = dict(data["fixed"], findings=[])
    assert buggy["counts"] == dict(passed=20, rejected=43, exception=15, timeout=2)
    assert fixed["counts"] == dict(passed=20, rejected=60)
    assert len(data["regressions"]) == len(buggy["findings"]) == 6
    assert all(r["fixed"]["category"] == "rejected" for r in data["regressions"])
    env = Environment(autoescape=True)

    def template(name, **kwargs):
        return env.from_string((UI / "templates" / name).read_text(encoding="utf-8")).render(**kwargs)

    pages = {
        "/": Path(__file__).with_name("demo_stage.html").read_text(encoding="utf-8"),
        "/app": template("index.html", buggy="code/examples/datacraft-buggy"),
        "/report": template("report.html", job=buggy),
    }
    responses = {"/api/jobs": [fixed, buggy], "/api/inspect": {"config": buggy["config"]}}
    for job in (buggy, fixed):
        responses["/api/jobs/" + job["id"]] = job

    def offline(route):
        url = route.request.url.removeprefix(ORIGIN)
        if url in pages:
            route.fulfill(content_type="text/html; charset=utf-8", body=pages[url])
        elif url in responses:
            route.fulfill(json=responses[url])
        elif url in ("/static/app.css", "/static/app.js", "/static/display.js", "/static/api.js"):
            route.fulfill(path=UI / url[1:])
        else:
            route.abort()

    page = browser.new_page(viewport=dict(width=1920, height=1080), color_scheme="light",
                            reduced_motion="reduce")
    page.set_default_timeout(5000)
    page.route("**/*", offline)
    page.goto(ORIGIN)
    app = page.frames[1]
    app.wait_for_selector("[data-job]")
    timeline = []
    frames = 0

    def shot(n):
        nonlocal frames
        filename = f"shot-{len(timeline):04}.jpg"
        page.screenshot(path=RAW / filename, quality=95)
        timeline.append(f"file {filename}\nduration {n / 25:.3f}\n")
        frames += n

    def hold(until):
        assert 25 * until > frames
        shot(25 * until - frames)

    def caption(step, text, source=SOURCE):
        print(frames / 25, step, text, flush=True)
        page.evaluate("""([s,t,r])=>{
          for(const [id,v] of Object.entries({step:s,text:t,source:r}))
            document.getElementById(id).textContent=v;
          highlight.style.display=cursor.style.display='none';
        }""", [step, text, source])

    def mark(selector):
        box = app.locator(selector).first.bounding_box()
        page.evaluate("""b=>Object.assign(highlight.style,{display:'block',
            left:b.x-72+'px',top:b.y-104+'px',width:b.width+16+'px',height:b.height+16+'px'})""", box)

    def animate(js, count=15):
        for i in range(1, count + 1):
            x = i / count
            page.evaluate("t=>{" + js + "}", x*x*(3-2*x))
            shot(1)

    def scroll(target):
        start = app.evaluate("scrollY")
        end = app.locator(target).first.evaluate(
            "e=>Math.max(0,Math.min(scrollY+e.getBoundingClientRect().top-65,document.documentElement.scrollHeight-innerHeight))")
        animate(f"frames[0].scrollTo(0,{start}+({end}-{start})*t)", 20)

    caption("开场  /  00", "DataCraft 是一个处理 JSON 的命令行程序，演示使用人工设置缺陷的教学版本。")
    animate("orbit.style.transform='scale('+(0.86+0.14*t)+')';orbit.style.opacity=t", 20)
    hold(5)
    page.locator("#open").evaluate("e=>e.hidden=true")
    caption("输入  /  01", "选择教学示例，把待测软件的目录填入工作区。", "新版界面   /   归档配置")
    button = app.locator("#use-buggy")
    box = button.bounding_box()
    x, y = box["x"] + box["width"]/2 - 64, box["y"] + box["height"]/2 - 96
    animate(f"Object.assign(cursor.style,{{display:'block',left:({x}-23+260*(1-t))+'px',top:({y}-23-170*(1-t))+'px'}})", 18)
    button.click()
    app.wait_for_selector("#notice:not([hidden])")
    page.evaluate("cursor.style.display='none'")
    mark("#directory")
    hold(10)
    caption("配置  /  01", "本次配置共 80 个用例，单次执行时限为 1 秒。", "新版界面   /   归档配置")
    scroll("#command")
    mark(".fields.three")
    hold(14)
    mark("#start")
    hold(15)
    caption("执行  /  02", "上方是用例进度，下方的分组会随运行结果更新。", "原始运行录像   /   3 倍速")
    hold(20)
    caption("执行  /  02", "红色代表异常，黄色代表超时。蓝色表示程序按约定拒绝了输入。", "原始运行录像   /   3 倍速")
    hold(25)

    def history(job):
        app.locator('[data-job="' + job["id"] + '"]').click()
        app.wait_for_function("id=>document.querySelector('#job-id').textContent.includes(id)", arg=job["id"])
        app.evaluate("window.scrollTo(0,0)")

    history(buggy)
    caption("统计  /  03", "80 个用例中有 15 次异常、2 次超时，合计 17 次。")
    mark(".metrics")
    hold(30)
    caption("分组  /  03", "同一类失败可以反复出现。每张卡片都记录了这一组出现的次数。")
    scroll("#findings")
    hold(35)
    caption("分组  /  03", "前三组都叫 KeyError，分别出现 1、3、5 次。分组还考虑了调用位置。")
    for index in range(1, 4):
        mark(f"#findings article:nth-child({index})")
        hold(35 + 2 * index)
    caption("输出  /  04", "任务结果可以导出。这里打开软件生成的离线 HTML，查看这次运行的汇总。")
    scroll("#html-report")
    mark("#html-report")
    hold(44)
    page.evaluate("highlight.style.display='none'")
    app.goto(ORIGIN + "/report")
    app.wait_for_selector(".facts")
    hold(47)
    mark(".counts")
    hold(49)
    app.goto(ORIGIN + "/app")
    history(fixed)
    caption("对照  /  05", "切换到修复版记录。20 次通过，60 次正常拒绝，没有观察到异常或超时。")
    mark(".metrics")
    hold(53)
    mark(".metric.is-findings")
    hold(55)
    caption("结论  /  06", "17 是发生次数，6 是按失败签名合并后的组数。")
    page.evaluate("document.querySelector('#compare').hidden=false")
    animate("document.querySelectorAll('.bar').forEach(e=>e.style.clipPath='inset(0 '+(100-100*t)+'% 0 0)')", 22)
    hold(60)
    caption("结论  /  06", "这次核对覆盖六份代表输入，结论仅适用于这里展示的教学实验。")
    hold(65)
    (RAW / "timeline.txt").write_text("".join(timeline) + f"file shot-{len(timeline)-1:04}.jpg\n", encoding="utf-8")


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    source = RAW / "original.mp4"
    if not source.is_file() or not source.stat().st_size:
        source.write_bytes(subprocess.check_output(["git", "show", OLD], cwd=ROOT))
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        record(browser)
        browser.close()
    subprocess.run([
        "ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-i", "timeline.txt",
        "-ss", "23.64", "-t", "30", "-i", source.name, "-filter_complex",
        "[0:v]fps=25,format=yuv420p[base];"
        "[1:v]crop=1152:540:268:210,scale=1792:840:flags=lanczos,"
        "setpts=(PTS-STARTPTS)/3+15/TB[run];"
        "[base][run]overlay=64:96:enable='gte(t,15)*lt(t,25)',"
        "fade=t=in:d=0.32,fade=t=out:st=64.4:d=0.6",
        "-an", "-t", "65", "-c:v", "libx264", "-crf", "16", "-preset", "veryfast",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", "candidate.mp4",
    ], cwd=RAW, check=True)


if __name__ == "__main__":
    main()
