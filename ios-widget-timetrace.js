// Variables used by Scriptable.
// icon-color: deep-purple; icon-glyph: calendar-check;
// 时光待办 (TimeTrace Todo) · iPhone 桌面小组件脚本（仅展示今日待办事项）
// 推荐直接在「时光待办」App ->【我的】->【多端云同步】底部点击「📱 复制 iPhone 小组件脚本」（会自动填入你的令牌与同步库 ID）。

const GITEE_TOKEN = "请填入你的Gitee私人令牌";
const GIST_ID = "请填入你的云端同步库ID";
const APP_URL = "https://bibubibu1106.github.io/timetrace/";

function pad2(n) { return n < 10 ? "0" + n : "" + n; }
const now = new Date();
const todayKey = now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate());
const shortToday = pad2(now.getMonth() + 1) + "-" + pad2(now.getDate());

let todayOpen = [];
try {
  const url = "https://gitee.com/api/v5/gists/" + encodeURIComponent(GIST_ID) + "?access_token=" + encodeURIComponent(GITEE_TOKEN) + "&_t=" + Date.now();
  const req = new Request(url);
  req.timeoutInterval = 8;
  const gist = await req.loadJSON();
  const content = gist && gist.files && gist.files["timetrace_todo_sync_v1.json"] && gist.files["timetrace_todo_sync_v1.json"].content;
  if (content) {
    const store = JSON.parse(content);
    const tasks = Array.isArray(store.tasks) ? store.tasks : [];
    todayOpen = tasks.filter(t => {
      if (!t || t.deletedAt || t.completedAt || t.expiredAt) return false;
      const isList = t.taskKind === "list" || (!t.taskKind && !t.dueDate);
      if (t.dueDate === todayKey) return true;
      if (!isList && t.dueDate && t.dueDate < todayKey) return true;
      return false;
    });
    todayOpen.sort((a, b) => {
      const aOver = !!(a.dueDate && a.dueDate < todayKey);
      const bOver = !!(b.dueDate && b.dueDate < todayKey);
      if (aOver !== bOver) return aOver ? -1 : 1;
      if (!!a.starred !== !!b.starred) return a.starred ? -1 : 1;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }
} catch (e) {}

const w = new ListWidget();
w.url = APP_URL;
const grad = new LinearGradient();
grad.colors = [new Color("#261B4D"), new Color("#3B276B")];
grad.locations = [0, 1];
w.backgroundGradient = grad;
w.setPadding(14, 15, 14, 15);

const head = w.addStack();
head.layoutHorizontally();
head.centerAlignContent();
const titleTxt = head.addText("📅 今日待办 · " + shortToday);
titleTxt.font = Font.boldSystemFont(13);
titleTxt.textColor = new Color("#FFFFFF");
head.addSpacer();
const badgeTxt = head.addText(todayOpen.length > 0 ? ("待办 " + todayOpen.length + " 项") : "今日已清");
badgeTxt.font = Font.boldSystemFont(11);
badgeTxt.textColor = new Color("#FDE68A");

w.addSpacer(8);
const maxShow = config.widgetFamily === "small" ? 3 : 5;
if (todayOpen.length === 0) {
  const empty = w.addText("✨ 今日待办事项已全部完成");
  empty.font = Font.systemFont(12);
  empty.textColor = new Color("#CBD5E1");
} else {
  const slice = todayOpen.slice(0, maxShow);
  for (let i = 0; i < slice.length; i++) {
    const t = slice[i];
    const isOver = t.dueDate && t.dueDate < todayKey;
    const suffix = isOver ? " (超期)" : (t.dueTime ? (" " + t.dueTime) : "");
    const row = w.addText("○ " + (t.title || "") + suffix);
    row.font = Font.systemFont(12.5);
    row.textColor = isOver ? new Color("#FCA5A5") : new Color("#F8FAFC");
    row.lineLimit = 1;
    if (i < slice.length - 1) w.addSpacer(4);
  }
}
w.addSpacer();
Script.setWidget(w);
if (config.runsInApp) await w.presentMedium();
Script.complete();
