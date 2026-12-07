// Variables used by Scriptable.
// icon-color: deep-purple; icon-glyph: calendar-check;
// 时光待办 (TimeTrace Todo) · iPhone 桌面小组件脚本（大字号 + 点击事项直接完成 + 点击打开日程页）
// 推荐直接在「时光待办」App ->【我的】->【多端云同步】底部点击「📱 复制 iPhone 小组件脚本」（会自动填入你的令牌与同步库 ID）。

const GITEE_TOKEN = "请填入你的Gitee私人令牌";
const GIST_ID = "请填入你的云端同步库ID";
const APP_URL = "https://bibubibu1106.github.io/timetrace/?from=widget";

function pad2(n) { return n < 10 ? "0" + n : "" + n; }
const now = new Date();
const todayKey = now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate());
const curYPrefix = now.getFullYear() + "-";

let todayOpen = [];
let todayDoneCnt = 0;
let catMap = { cat_work: "工作", cat_life: "生活", cat_shop: "购物", cat_idea: "灵感" };
try {
  const url = "https://gitee.com/api/v5/gists/" + encodeURIComponent(GIST_ID) + "?access_token=" + encodeURIComponent(GITEE_TOKEN) + "&_t=" + Date.now();
  const req = new Request(url);
  req.timeoutInterval = 8;
  const gist = await req.loadJSON();
  const content = gist && gist.files && gist.files["timetrace_todo_sync_v1.json"] && gist.files["timetrace_todo_sync_v1.json"].content;
  if (content) {
    const store = JSON.parse(content);
    if (Array.isArray(store.categories)) {
      store.categories.forEach(c => { if (c && c.id && !c.deletedAt) catMap[c.id] = c.name || "默认"; });
    }
    const tasks = Array.isArray(store.tasks) ? store.tasks : [];
    tasks.forEach(t => {
      if (!t || t.deletedAt || String(t.id || "").startsWith("t_welcome_")) return;
      if (t.completedAt) {
        const d = new Date(t.completedAt);
        const dk = d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
        if (dk === todayKey || t.dueDate === todayKey) todayDoneCnt++;
        return;
      }
      if (t.expiredAt) return;
      const isList = t.taskKind === "list" || (!t.taskKind && !t.dueDate);
      if (t.dueDate === todayKey || (!isList && t.dueDate && t.dueDate < todayKey)) {
        todayOpen.push(t);
      }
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

const totalCnt = todayOpen.length + todayDoneCnt;
const w = new ListWidget();
w.url = APP_URL;
const grad = new LinearGradient();
grad.colors = [new Color("#261B4D"), new Color("#3B276B")];
grad.locations = [0, 1];
w.backgroundGradient = grad;
w.setPadding(13, 15, 12, 15);

const head = w.addStack();
head.layoutHorizontally();
head.centerAlignContent();
head.url = APP_URL;
const titleTxt = head.addText("今日待办");
titleTxt.font = Font.boldSystemFont(15.5);
titleTxt.textColor = new Color("#FFFFFF");
head.addSpacer(6);
const cntTxt = head.addText(todayOpen.length + "/" + totalCnt);
cntTxt.font = Font.boldSystemFont(13);
cntTxt.textColor = new Color("#CBD5E1");
head.addSpacer();
const moreTxt = head.addText("日程 ›");
moreTxt.font = Font.boldSystemFont(12);
moreTxt.textColor = new Color("#FDE68A");

w.addSpacer(8);
const maxShow = config.widgetFamily === "small" ? 2 : (config.widgetFamily === "large" ? 6 : 3);
if (todayOpen.length === 0) {
  const empty = w.addText("✨ 今日待办事项已全部完成");
  empty.font = Font.systemFont(14);
  empty.textColor = new Color("#CBD5E1");
} else {
  const slice = todayOpen.slice(0, maxShow);
  for (let i = 0; i < slice.length; i++) {
    const t = slice[i];
    const isOver = t.dueDate && t.dueDate < todayKey;
    const shortDue = t.dueDate ? (t.dueDate.startsWith(curYPrefix) ? t.dueDate.slice(5) : t.dueDate) : "";
    const cName = catMap[t.categoryId] || "默认";
    const subStr = cName + " · 日程:" + shortDue + (t.dueTime ? (" " + t.dueTime) : " 全天") + (isOver ? " · 超期" : "");
    const row = w.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();
    row.url = APP_URL + "&completeId=" + encodeURIComponent(t.id);
    const circle = row.addText("◯");
    circle.font = Font.boldSystemFont(16);
    circle.textColor = new Color("#7DD3FC");
    row.addSpacer(8);
    const col = row.addStack();
    col.layoutVertically();
    const tLine = col.addText(t.title || "未命名事项");
    tLine.font = Font.boldSystemFont(14.5);
    tLine.textColor = new Color("#FFFFFF");
    tLine.lineLimit = 1;
    const sLine = col.addText(subStr);
    sLine.font = Font.systemFont(11.5);
    sLine.textColor = isOver ? new Color("#FCA5A5") : new Color("#CBD5E1");
    sLine.lineLimit = 1;
    row.addSpacer();
    if (i < slice.length - 1) w.addSpacer(6);
  }
}
w.addSpacer();
Script.setWidget(w);
if (config.runsInApp) await w.presentMedium();
Script.complete();
